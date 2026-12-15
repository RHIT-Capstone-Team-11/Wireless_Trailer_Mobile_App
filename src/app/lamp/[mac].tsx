// One lamp: live diagnostics (HANDOFF 9.8, STATUS ON while open), edit its label and signals (LABEL
// outside pairing), find it on the trailer (FLASH / FLASH STOP), download its log (LOG, section 10)
// and remove it (REMOVE).
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { useBluetooth } from '@/bluetooth/connection';
import { confirmAction, showMessage } from '@/components/dialogs';
import { SIGNAL_NAMES, SignalChips } from '@/components/SignalChips';
import { TrailerLayout } from '@/components/TrailerLayout';
import { Button, Card, FormScreen, ProgressBar, ScreenHeader, TextField } from '@/components/ui';
import { IcmError } from '@/icm/client';
import { BLINK_TIMEOUT_S, FAIL_TEXT, LABEL_MAX, OUTPUTS, type Signal } from '@/icm/constants';
import { OUTPUT_NAMES, UPDATE_IN_PROGRESS_TEXT } from '@/icm/describe';
import { filterTextInput, validateLabel, validateSignals, type LampStatus } from '@/icm/messages';
import { decodeRecords, RECORD_BYTES, recordsToCsv } from '@/icm/records';
import { lampDisconnected } from '@/icm/trailerState';
import { downloadLog, TransferCancelled, type LogDownload } from '@/icm/transfers';
import { sideMismatch, type LampPosition } from '@/lamps/layout';
import { forgetLamps, useLampPositions } from '@/lamps/positions';
import { shareTextFile } from '@/lib/files';
import { getLogCursor, getTripClock, setLogCursor } from '@/logs/store';
import { colors, type } from '@/theme';

function errorText(e: unknown) {
  if (e instanceof IcmError) {
    if (e.reason && FAIL_TEXT[e.reason]) return FAIL_TEXT[e.reason];
    if (e.reason === 'NOT_NOW') return UPDATE_IN_PROGRESS_TEXT;
    if (e.code === 'TIMEOUT') return "The trailer didn't answer. Try again.";
    if (e.code === 'DISCONNECTED') return 'The connection to the trailer was lost.';
  }
  return e instanceof Error ? e.message : 'Something went wrong. Try again.';
}

function signalWord(rssi: number | null) {
  if (rssi === null) return 'Never heard';
  const word = rssi >= -60 ? 'strong' : rssi >= -75 ? 'fair' : 'weak';
  return `${rssi} dBm (${word})`;
}

function ago(seconds: number) {
  if (seconds <= 1) return 'Just now';
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}

function fileSafe(text: string) {
  return text.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'lamp';
}

export default function LampDetail() {
  const { mac } = useLocalSearchParams<{ mac: string }>();
  const { status: link, client, trailer, icm, refresh } = useBluetooth();
  const lamp = trailer.lamps.find((l) => l.mac === mac);
  const lampStatus = mac ? trailer.status[mac] : undefined;
  const [blinking, setBlinking] = useState(false);
  const { positions } = useLampPositions(icm?.serial);

  // Live view: the status stream runs only while this screen is open (protocol section 6).
  useEffect(() => {
    if (!client) return;
    client.setStatusStream(true).catch(() => {});
    return () => {
      client.setStatusStream(false).catch(() => {});
    };
  }, [client]);

  if (link !== 'connected' || !client || !icm) {
    return (
      <FormScreen>
        <ScreenHeader eyebrow="Lamp" title="Not connected" />
        <Text style={type.caption}>Connect to the trailer on Home to see this lamp.</Text>
      </FormScreen>
    );
  }
  if (!lamp || !mac) {
    return (
      <FormScreen>
        <ScreenHeader eyebrow={icm.name} title="Lamp not found" />
        <Text style={type.caption}>This lamp isn&apos;t set up on the trailer anymore.</Text>
      </FormScreen>
    );
  }

  return (
    <FormScreen>
      <ScreenHeader eyebrow={icm.name} title={lamp.label} />
      <View style={{ marginBottom: 16 }}>
        <TrailerLayout mode="lamp" mac={mac} blinking={blinking} />
      </View>
      <FindLamp mac={mac} onBlinkingChange={setBlinking} />
      <Diagnostics online={!lampDisconnected(lamp, lampStatus)} status={lampStatus} signals={lamp.signals} mac={mac} />
      <EditLamp
        key={`${lamp.label}|${lamp.signals.join()}`}
        mac={mac}
        label={lamp.label}
        signals={lamp.signals}
        position={positions[mac]}
      />
      <LampLog mac={mac} label={lamp.label} trailerName={icm.name} serial={icm.serial} />
      <RemoveLamp
        mac={mac}
        label={lamp.label}
        onRemoved={() => {
          void forgetLamps(icm.serial, [mac]);
          refresh().catch(() => {});
        }}
      />
    </FormScreen>
  );
}

function Row({ label, value, bad = false }: { label: string; value: string; bad?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, bad && { color: colors.critical }]}>{value}</Text>
    </View>
  );
}

function Diagnostics({
  online,
  status,
  signals,
  mac,
}: {
  online: boolean;
  status: LampStatus | undefined;
  signals: Signal[];
  mac: string;
}) {
  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>Live status</Text>
      <Row label="Link" value={online ? 'Online' : 'Disconnected'} bad={!online} />
      <Row label="Signal" value={signalWord(status?.rssi ?? null)} />
      <Row label="12 V feed A" value={status ? (status.feedA ? 'Present' : 'Missing') : '–'} bad={status ? !status.feedA : false} />
      <Row label="12 V feed B" value={status ? (status.feedB ? 'Present' : 'Missing') : '–'} bad={status ? !status.feedB : false} />
      {OUTPUTS.map((output) => {
        const fault = status?.faults.includes(output) ?? false;
        return (
          <Row
            key={output}
            label={`${OUTPUT_NAMES[output][0].toUpperCase()}${OUTPUT_NAMES[output].slice(1)} output`}
            value={status ? (fault ? 'Fault' : 'OK') : '–'}
            bad={fault}
          />
        );
      })}
      <Row label="Supercap" value={status ? `${(status.capMv / 1000).toFixed(2)} V` : '–'} />
      <Row label="Firmware" value={status?.firmware ?? '–'} />
      <Row label="Last heard" value={status ? ago(status.ageS) : '–'} />
      <Row label="Follows" value={signals.map((s) => SIGNAL_NAMES[s]).join(' + ')} />
      <Row label="MAC" value={mac} />
      <Text style={[type.caption, { marginTop: 8 }]}>Updates every second while this screen is open.</Text>
    </Card>
  );
}

function FindLamp({ mac, onBlinkingChange }: { mac: string; onBlinkingChange: (blinking: boolean) => void }) {
  const { client } = useBluetooth();
  const [blinking, setBlinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The diagram above blinks with the lamp.
  useEffect(() => onBlinkingChange(blinking), [blinking, onBlinkingChange]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setBlinking(false);
    await client?.flashStop().catch(() => {});
  }, [client]);

  // Leaving the screen stops the blink so the lamp follows the truck again.
  const blinkingRef = useRef(false);
  useEffect(() => {
    blinkingRef.current = blinking;
  }, [blinking]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (blinkingRef.current) client?.flashStop().catch(() => {});
    },
    [client],
  );

  const start = () =>
    confirmAction(
      'Is the truck parked?',
      "The lamp blinks for up to 60 seconds and ignores the truck's signals while it blinks.",
      'Blink lamp',
      async () => {
        if (!client) return;
        setBusy(true);
        setError(null);
        try {
          await client.flash(mac);
          setBlinking(true);
          timer.current = setTimeout(() => setBlinking(false), BLINK_TIMEOUT_S * 1000);
        } catch (e) {
          setError(errorText(e));
        } finally {
          setBusy(false);
        }
      },
    );

  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>Find this lamp</Text>
      <Text style={[type.caption, { marginBottom: 12 }]}>
        {blinking
          ? 'Blinking now: look for the blinking lamp on the trailer.'
          : 'Makes the lamp blink so you can spot it on the trailer.'}
      </Text>
      {error && <Text style={styles.error}>{error}</Text>}
      {blinking ? (
        <Button label="Stop blinking" icon="square" variant="secondary" onPress={stop} />
      ) : (
        <Button label="Blink lamp" icon="zap" variant="secondary" onPress={start} busy={busy} />
      )}
    </Card>
  );
}

function EditLamp({
  mac,
  label: savedLabel,
  signals: savedSignals,
  position,
}: {
  mac: string;
  label: string;
  signals: Signal[];
  position: LampPosition | undefined;
}) {
  const { client, refresh } = useBluetooth();
  const [label, setLabel] = useState(savedLabel);
  const [signals, setSignals] = useState<Signal[]>(savedSignals);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = label.trim() !== savedLabel || signals.join() !== savedSignals.join();

  const save = async () => {
    const trimmed = label.trim();
    const problem = validateLabel(trimmed) ?? validateSignals(signals);
    if (problem) return setError(problem);
    if (!client) return;
    setSaving(true);
    setError(null);
    try {
      await client.label(mac, signals, trimmed);
      setSaved(true);
      await refresh().catch(() => {});
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>Name and signals</Text>
      <TextField
        label="Lamp name"
        value={label}
        onChangeText={(text) => {
          setSaved(false);
          setLabel(filterTextInput(text, LABEL_MAX));
        }}
        maxLength={LABEL_MAX}
      />
      <SignalChips
        value={signals}
        onChange={(next) => {
          setSaved(false);
          setSignals(next);
        }}
      />
      {sideMismatch(position, signals) && <Text style={styles.warning}>{sideMismatch(position, signals)}</Text>}
      {error && <Text style={styles.error}>{error}</Text>}
      {saved && !changed && <Text style={styles.ok}>Saved on the trailer.</Text>}
      <Button label="Save changes" onPress={save} busy={saving} disabled={!changed} />
    </Card>
  );
}

function LampLog({ mac, label, trailerName, serial }: { mac: string; label: string; trailerName: string; serial: string }) {
  const { client } = useBluetooth();
  const [progress, setProgress] = useState<{ received: number; total: number } | null>(null);
  const [result, setResult] = useState<LogDownload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const cursor = getLogCursor(serial, mac);

  useEffect(() => () => controller.current?.abort(), []);

  const download = async (from: number) => {
    if (!client) return;
    controller.current = new AbortController();
    setError(null);
    setResult(null);
    setProgress({ received: 0, total: 0 });
    await activateKeepAwakeAsync('log-download').catch(() => {});
    try {
      const log = await downloadLog(
        client,
        mac,
        from,
        (received, total) => setProgress({ received, total }),
        controller.current.signal,
      );
      if (log.lastRecord !== null) setLogCursor(serial, mac, log.lastRecord);
      setResult(log);
    } catch (e) {
      if (!(e instanceof TransferCancelled)) setError(errorText(e));
    } finally {
      deactivateKeepAwake('log-download').catch(() => {});
      controller.current = null;
      setProgress(null);
    }
  };

  const share = async () => {
    if (!result) return;
    try {
      const csv = recordsToCsv(decodeRecords(result.records), { trailer: trailerName, label, mac }, getTripClock(serial));
      await shareTextFile(
        `${fileSafe(trailerName)}_${fileSafe(label)}_${result.firstRecord}-${result.lastRecord}.csv`,
        csv,
        'text/csv',
        `Log for ${label}`,
      );
    } catch (e) {
      showMessage("Couldn't share the log", e instanceof Error ? e.message : String(e));
    }
  };

  const count = result ? result.records.length / RECORD_BYTES : 0;

  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>Lamp log</Text>
      <Text style={[type.caption, { marginBottom: 12 }]}>
        {cursor === null
          ? 'Not downloaded on this phone yet.'
          : `Downloaded up to record ${cursor} on this phone.`}
      </Text>

      {progress ? (
        <>
          <ProgressBar
            value={progress.total ? progress.received / progress.total : 0}
            label={
              progress.total
                ? `${Math.round(progress.received / 1024)} of ${Math.round(progress.total / 1024)} KB`
                : 'Asking the lamp…'
            }
          />
          <Button label="Cancel" variant="secondary" onPress={() => controller.current?.abort()} style={{ marginTop: 12 }} />
        </>
      ) : (
        <View style={{ gap: 10 }}>
          <Button
            label={cursor === null ? 'Download log' : 'Download new records'}
            icon="download"
            variant="secondary"
            onPress={() => download(cursor === null ? 0 : cursor + 1)}
          />
          {cursor !== null && <Button label="Download everything stored" variant="secondary" onPress={() => download(0)} />}
        </View>
      )}

      {error && <Text style={[styles.error, { marginTop: 10 }]}>{error}</Text>}
      {result && (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Text style={styles.ok}>
            {count === 0
              ? 'No new records.'
              : `${count} ${count === 1 ? 'record' : 'records'} (${result.firstRecord} to ${result.lastRecord}).`}
          </Text>
          {result.wrapped && (
            <Text style={type.caption}>Some older records had already been overwritten on the lamp.</Text>
          )}
          {count > 0 && <Button label="Share CSV" icon="share" onPress={share} />}
        </View>
      )}
    </Card>
  );
}

function RemoveLamp({ mac, label, onRemoved }: { mac: string; label: string; onRemoved: () => void }) {
  const { client } = useBluetooth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = () =>
    confirmAction('Remove lamp', `Remove ${label} from this trailer?`, 'Remove', async () => {
      if (!client) return;
      setBusy(true);
      setError(null);
      try {
        const notReached = await client.remove(mac);
        onRemoved();
        if (notReached) {
          showMessage(
            'Lamp removed',
            "It's removed from the trailer, but the lamp itself couldn't be reached. Press its pairing button before using it again.",
          );
        }
        router.back();
      } catch (e) {
        setError(errorText(e));
        setBusy(false);
      }
    });

  return (
    <Card style={styles.card}>
      <Text style={styles.cardTitle}>Remove lamp</Text>
      <Text style={[type.caption, { marginBottom: 12 }]}>
        The lamp stops following this trailer and goes back to setup mode.
      </Text>
      {error && <Text style={styles.error}>{error}</Text>}
      <Button label="Remove lamp" icon="trash-2" variant="danger" onPress={remove} busy={busy} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, marginBottom: 16 },
  cardTitle: { fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 8 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowLabel: { fontSize: 14, color: colors.textMuted },
  rowValue: { fontSize: 14, fontWeight: '700', color: colors.text, flexShrink: 1, textAlign: 'right' },
  error: { color: colors.danger, fontSize: 13, marginBottom: 10 },
  ok: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 8 },
  warning: { color: colors.amberText, fontSize: 13, fontWeight: '600', marginBottom: 10 },
});
