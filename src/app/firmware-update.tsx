// Firmware update (protocol section 11, HANDOFF 9.9): the lamp (OTM) file first, installed on every
// lamp with retries for any that fail, then the in-cab module (ICM) file, which reboots it.
//
// Releases come from files picked on this phone until the cloud release list exists (HANDOFF 6.1,
// firmware_releases); the version is typed in and the SHA-256 is computed here.
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Feather from '@expo/vector-icons/Feather';

import { useBluetooth } from '@/bluetooth/connection';
import { confirmAction } from '@/components/dialogs';
import { Button, Card, FormScreen, ProgressBar, ScreenHeader, TextField } from '@/components/ui';
import { IcmError } from '@/icm/client';
import { FAIL_TEXT, FIRMWARE_VERSION_PATTERN } from '@/icm/constants';
import { sha256Hex } from '@/icm/data';
import { lampName } from '@/icm/describe';
import type { Mac } from '@/icm/messages';
import { isRebooting, isSummary, sendFirmware, TransferCancelled, waitForUpdate, type UpdateEvent } from '@/icm/transfers';
import { readPickedFile } from '@/lib/files';
import { colors, type } from '@/theme';

type Picked = { name: string; bytes: Uint8Array; sha: string };
type LampProgress = Record<Mac, { percent: number; ok: boolean | null; reason: string | null }>;
type Stage = 'otm' | 'retry' | 'icm';
type Step =
  | { kind: 'pick' }
  | { kind: 'sending'; target: 'OTM' | 'ICM'; sent: number; total: number }
  | { kind: 'installing' }
  | { kind: 'lampsFailed' }
  | { kind: 'icmInstalling' }
  | { kind: 'rebooting' }
  | { kind: 'error'; message: string; resume: Stage };

function errorText(e: unknown) {
  if (e instanceof IcmError) {
    if (e.reason && FAIL_TEXT[e.reason]) return FAIL_TEXT[e.reason];
    if (e.reason === 'NOT_NOW') return 'The trailer is busy (lamp setup or another update). Try again shortly.';
    if (e.code === 'TIMEOUT') return "The trailer stopped answering. Reconnect and resume.";
    if (e.code === 'DISCONNECTED') return 'The connection to the trailer was lost. Reconnect and resume: the transfer picks up where it stopped.';
  }
  return e instanceof Error ? e.message : 'Something went wrong. Try again.';
}

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;

export default function FirmwareUpdate() {
  const { status, client, icm, trailer, connect } = useBluetooth();
  const [version, setVersion] = useState('');
  const [otm, setOtm] = useState<Picked | null>(null);
  const [icmFile, setIcmFile] = useState<Picked | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [lamps, setLamps] = useState<LampProgress>({});
  const controller = useRef<AbortController | null>(null);
  // The ICM's phone Bluetooth ID, to reconnect after it reboots or the link drops.
  const [deviceId] = useState(icm?.id ?? null);
  const [lampList] = useState(trailer.lamps);

  const linked = (status === 'connected' || status === 'icm-outdated') && !!client;
  const working = step.kind === 'sending' || step.kind === 'installing' || step.kind === 'icmInstalling';

  // Keep the screen on during transfers and installs (HANDOFF 9.9 item 7).
  useEffect(() => {
    if (!working) return;
    activateKeepAwakeAsync('firmware-update').catch(() => {});
    return () => {
      deactivateKeepAwake('firmware-update').catch(() => {});
    };
  }, [working]);

  // True from UPDATE START until UPDATE INSTALL: the ICM is holding an unfinished update and refuses
  // lamp commands (protocol 11.2). Leaving the screen then cancels it, so lamps can be edited again.
  // (UPDATE CANCEL is only allowed before INSTALL.)
  const cancellable = useRef(false);
  const clientRef = useRef(client);
  useEffect(() => {
    clientRef.current = client;
  }, [client]);

  useEffect(
    () => () => {
      controller.current?.abort();
      if (cancellable.current) clientRef.current?.updateCancel().catch(() => {});
    },
    [],
  );

  const pick = async (target: 'OTM' | 'ICM') => {
    setPickError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      const bytes = await readPickedFile(asset);
      if (bytes.length === 0) throw new Error('That file is empty.');
      const picked = { name: asset.name, bytes, sha: sha256Hex(bytes) };
      if (target === 'OTM') setOtm(picked);
      else setIcmFile(picked);
    } catch (e) {
      setPickError(e instanceof Error ? e.message : "Couldn't read that file.");
    }
  };

  const fail = (e: unknown, resume: Stage) => {
    if (e instanceof TransferCancelled) return;
    setStep({ kind: 'error', message: errorText(e), resume });
  };

  const trackLamps = (event: UpdateEvent) => {
    if (event.kind !== 'updateProgress' && event.kind !== 'updateDone') return;
    const mac = event.mac;
    setLamps((current) => {
      const previous = current[mac] ?? { percent: 0, ok: null, reason: null };
      if (event.kind === 'updateProgress') return { ...current, [mac]: { ...previous, percent: event.percent } };
      return { ...current, [mac]: { percent: event.ok ? 100 : previous.percent, ok: event.ok, reason: event.reason } };
    });
  };

  const runIcm = async () => {
    if (!client || !icmFile) return;
    controller.current = new AbortController();
    try {
      setStep({ kind: 'sending', target: 'ICM', sent: 0, total: icmFile.bytes.length });
      cancellable.current = true;
      await sendFirmware(
        client,
        { target: 'ICM', bytes: icmFile.bytes, version },
        (sent, total) => setStep({ kind: 'sending', target: 'ICM', sent, total }),
        controller.current.signal,
      );
      setStep({ kind: 'icmInstalling' });
      const rebooting = waitForUpdate(client, isRebooting, undefined, controller.current.signal);
      cancellable.current = false;
      await client.updateInstall();
      await rebooting;
      setStep({ kind: 'rebooting' });
    } catch (e) {
      fail(e, 'icm');
    }
  };

  /** Installs the OTM file (or retries failed lamps), then moves on to the ICM once every lamp has it. */
  const install = async (retry: boolean) => {
    if (!client) return;
    controller.current = new AbortController();
    setStep({ kind: 'installing' });
    if (retry) {
      setLamps((current) =>
        Object.fromEntries(Object.entries(current).map(([mac, p]) => [mac, p.ok === false ? { percent: 0, ok: null, reason: null } : p])),
      );
    }
    try {
      const summary = waitForUpdate(client, isSummary, trackLamps, controller.current.signal);
      cancellable.current = false;
      if (retry) await client.updateRetry();
      else await client.updateInstall();
      const result = await summary;
      // The ICM file isn't installed until every lamp has updated (protocol 11.1), so versions stay matched.
      if (result.failed > 0) setStep({ kind: 'lampsFailed' });
      else await runIcm();
    } catch (e) {
      fail(e, retry ? 'retry' : 'otm');
    }
  };

  const runOtm = async () => {
    if (!client || !otm) return;
    controller.current = new AbortController();
    setLamps({});
    try {
      setStep({ kind: 'sending', target: 'OTM', sent: 0, total: otm.bytes.length });
      cancellable.current = true;
      await sendFirmware(
        client,
        { target: 'OTM', bytes: otm.bytes, version },
        (sent, total) => setStep({ kind: 'sending', target: 'OTM', sent, total }),
        controller.current.signal,
      );
    } catch (e) {
      return fail(e, 'otm');
    }
    await install(false);
  };

  const start = () => {
    if (!FIRMWARE_VERSION_PATTERN.test(version.trim())) {
      return setPickError('Enter the release version, e.g. 2026.12.20.');
    }
    if (!otm || !icmFile) return setPickError('Pick both files: the lamp (OTM) file and the in-cab module (ICM) file.');
    confirmAction(
      'Is the truck parked?',
      'Lamps may turn off briefly while they update. Keep the phone near the trailer until it finishes.',
      'Start update',
      () => runOtm(),
    );
  };

  const cancel = async () => {
    controller.current?.abort();
    cancellable.current = false;
    await client?.updateCancel().catch(() => {});
    setStep({ kind: 'pick' });
  };

  const resume = (stage: Stage) => (stage === 'otm' ? runOtm() : stage === 'retry' ? install(true) : runIcm());

  if (!linked && step.kind === 'pick') {
    return (
      <FormScreen>
        <ScreenHeader eyebrow="Trailer" title="Update firmware" />
        <Text style={type.caption}>Connect to the trailer on Home first.</Text>
      </FormScreen>
    );
  }

  const lampRows = Object.entries(lamps);
  const failed = lampRows.filter(([, p]) => p.ok === false);
  const updatedNow = step.kind === 'rebooting' && linked && icm?.firmware === version.trim();

  return (
    <FormScreen>
      <ScreenHeader eyebrow={icm?.name ?? 'Trailer'} title="Update firmware" />
      {icm && (
        <Text style={[type.caption, { marginBottom: 16 }]}>
          Installed now: {icm.firmware} (protocol {icm.protocol})
        </Text>
      )}

      {step.kind === 'pick' && (
        <>
          <TextField
            label="Release version"
            value={version}
            onChangeText={(t) => setVersion(t.replace(/[^0-9.]/g, '').slice(0, 16))}
            placeholder="2026.12.20"
            keyboardType="numbers-and-punctuation"
          />
          <FilePick label="Lamp (OTM) file" picked={otm} onPick={() => pick('OTM')} />
          <FilePick label="In-cab module (ICM) file" picked={icmFile} onPick={() => pick('ICM')} />
          {pickError && <Text style={styles.error}>{pickError}</Text>}
          <Text style={[type.caption, { marginVertical: 12 }]}>
            The lamps update first. The in-cab module updates last, only once every lamp has the new version, then
            restarts.
          </Text>
          <Button label="Start update" icon="upload" onPress={start} />
        </>
      )}

      {step.kind === 'sending' && (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>
            Sending the {step.target === 'OTM' ? 'lamp' : 'in-cab module'} file
          </Text>
          <ProgressBar value={step.total ? step.sent / step.total : 0} label={`${kb(step.sent)} of ${kb(step.total)}`} />
          <Button label="Cancel update" variant="secondary" onPress={cancel} style={{ marginTop: 12 }} />
        </Card>
      )}

      {(step.kind === 'installing' || step.kind === 'lampsFailed' || lampRows.length > 0) && step.kind !== 'pick' && (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>Lamps</Text>
          {lampRows.length === 0 && <Text style={type.caption}>Installing on the lamps…</Text>}
          {lampRows.map(([mac, p]) => (
            <View key={mac} style={styles.lampRow}>
              <Feather
                name={p.ok === true ? 'check-circle' : p.ok === false ? 'x-circle' : 'loader'}
                size={18}
                color={p.ok === true ? colors.success : p.ok === false ? colors.critical : colors.textMuted}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.lampName}>{lampName(lampList, mac)}</Text>
                <Text style={type.caption}>
                  {p.ok === true ? 'Updated' : p.ok === false ? `Failed${p.reason ? ` (${p.reason})` : ''}` : `${p.percent}%`}
                </Text>
              </View>
            </View>
          ))}
          {step.kind === 'lampsFailed' && (
            <>
              <Text style={[type.caption, { marginVertical: 10 }]}>
                {failed.length} {failed.length === 1 ? 'lamp' : 'lamps'} didn&apos;t update. The in-cab module waits until
                every lamp has the new version. Check those lamps have power, then retry.
              </Text>
              <Button label="Retry failed lamps" icon="refresh-cw" onPress={() => install(true)} />
            </>
          )}
        </Card>
      )}

      {step.kind === 'icmInstalling' && (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>Installing on the in-cab module…</Text>
          <Text style={type.caption}>It restarts when it&apos;s done.</Text>
        </Card>
      )}

      {step.kind === 'rebooting' && (
        <Card style={styles.card}>
          {updatedNow ? (
            <>
              <Text style={styles.cardTitle}>Update complete</Text>
              <Text style={type.caption}>The trailer is running {icm?.firmware}.</Text>
            </>
          ) : (
            <>
              <Text style={styles.cardTitle}>The in-cab module is restarting</Text>
              <Text style={[type.caption, { marginBottom: 12 }]}>
                {linked
                  ? `Connected, but it reports ${icm?.firmware}, not ${version}. Reconnect once it has restarted.`
                  : 'Wait a few seconds, then reconnect to check the new version.'}
              </Text>
              <Button
                label={status === 'connecting' ? 'Connecting…' : 'Reconnect'}
                icon="bluetooth"
                onPress={() => connect(deviceId ?? undefined)}
                busy={status === 'connecting'}
              />
            </>
          )}
        </Card>
      )}

      {step.kind === 'error' && (
        <Card style={styles.card}>
          <Text style={styles.cardTitle}>Update stopped</Text>
          <Text style={[styles.error, { marginBottom: 12 }]}>{step.message}</Text>
          {!linked && (
            <Button
              label={status === 'connecting' ? 'Connecting…' : 'Reconnect'}
              icon="bluetooth"
              variant="secondary"
              onPress={() => connect(deviceId ?? undefined)}
              busy={status === 'connecting'}
              style={{ marginBottom: 10 }}
            />
          )}
          <Button label="Resume" onPress={() => resume(step.resume)} disabled={!linked} />
          <Button label="Start over" variant="secondary" onPress={cancel} style={{ marginTop: 10 }} />
        </Card>
      )}
    </FormScreen>
  );
}

function FilePick({ label, picked, onPick }: { label: string; picked: Picked | null; onPick: () => void }) {
  return (
    <Card style={styles.fileCard}>
      <View style={{ flex: 1 }}>
        <Text style={styles.lampName}>{label}</Text>
        <Text style={type.caption} numberOfLines={2}>
          {picked ? `${picked.name} · ${kb(picked.bytes.length)} · SHA-256 ${picked.sha.slice(0, 12)}…` : 'No file chosen'}
        </Text>
      </View>
      <Button label={picked ? 'Change' : 'Choose'} variant="secondary" onPress={onPick} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, marginBottom: 16 },
  cardTitle: { fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 10 },
  fileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, marginBottom: 12 },
  lampRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  lampName: { fontSize: 15, fontWeight: '700', color: colors.text },
  error: { color: colors.danger, fontSize: 13, marginBottom: 6 },
});
