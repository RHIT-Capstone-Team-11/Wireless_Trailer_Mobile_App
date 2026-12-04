import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

import { useBluetooth } from '@/bluetooth/connection';
import type { Alert, AlertLevel, Otm, Output, Signal } from '@/bluetooth/protocol';
import { Button, Card, IconTile, Pill, SectionHeader } from '@/components/ui';
import { colors, radius, type } from '@/theme';

const SIGNAL_NAMES: Record<Signal, string> = { RUN: 'Running', LEFT: 'Left', RIGHT: 'Right', BACKUP: 'Backup' };
const OUTPUT_NAMES: Record<Output, string> = { RUN: 'Running', STOP: 'Stop/turn', BACKUP: 'Backup' };
const ALERT_TITLES: Record<string, string> = {
  UNPLUGGED: 'Trailer unplugged',
  LINK_LOST: 'Lost link to a lamp',
  FEED_LOST: '12 V feed lost',
  LAMP_FAULT: 'Lamp fault',
  NO_RESPONSE: 'Lamp module not responding',
  VERSION_MISMATCH: 'Firmware update needed',
};

function alertTitle(code: string) {
  const title = ALERT_TITLES[code] ?? code.replaceAll('_', ' ').toLowerCase();
  return title[0].toUpperCase() + title.slice(1);
}

function signalStrength(rssi: number) {
  if (rssi >= -60) return 'strong signal';
  if (rssi >= -75) return 'fair signal';
  return 'weak signal';
}

function needsAttention(otm: Otm) {
  return !otm.online || otm.faults.length > 0 || otm.feedA === false || otm.feedB === false;
}

function otmName(otm: Otm) {
  return otm.label || `Module ${otm.mac.slice(-5)}`;
}

const LEVEL_ORDER: Record<AlertLevel, number> = { CRITICAL: 0, URGENT: 1, WARNING: 2 };

/** Active alerts, most serious first, with a button to silence the alarm. Shows nothing when there are none. */
export function TrailerAlerts() {
  const { status, trailer, silence } = useBluetooth();
  const [sending, setSending] = useState(false);
  const [silenceError, setSilenceError] = useState<string | null>(null);
  // The alert list that was showing when the alarm was silenced. Any new or changed alert replaces the
  // list, which brings the button back.
  const [silencedFor, setSilencedFor] = useState<Alert[] | null>(null);

  if (status !== 'connected' || trailer.alerts.length === 0) return null;
  const alerts = [...trailer.alerts].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const silenced = silencedFor === trailer.alerts;

  const onSilence = async () => {
    setSending(true);
    setSilenceError(null);
    try {
      await silence();
      setSilencedFor(trailer.alerts);
    } catch (e) {
      setSilenceError(e instanceof Error ? e.message : "Couldn't silence the alarm. Try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.alerts} accessibilityLiveRegion="polite">
      {alerts.map((alert) => (
        <AlertCard key={`${alert.code}-${alert.mac}`} alert={alert} otms={trailer.otms} />
      ))}
      {silenced ? (
        <Text style={[type.caption, { textAlign: 'center' }]}>
          Alarm silenced. Alerts stay here until the problem is fixed.
        </Text>
      ) : (
        <Button label="Silence alarm" icon="volume-x" variant="secondary" onPress={onSilence} busy={sending} />
      )}
      {silenceError && <Text style={styles.errorText}>{silenceError}</Text>}
    </View>
  );
}

/** Live truck signals and one card per lamp module, problems first. */
export function TrailerStatus() {
  const { status, trailer, dataNotice, refresh } = useBluetooth();
  const connected = status === 'connected';
  const attention = connected ? trailer.otms.filter(needsAttention).length : 0;
  const allHealthy = connected && trailer.listLoaded && trailer.otms.length > 0 && attention === 0;
  const badge =
    attention > 0
      ? `${attention} ${attention === 1 ? 'needs' : 'need'} attention`
      : allHealthy
        ? `All ${trailer.otms.length} healthy`
        : null;

  return (
    <>
      <SectionHeader eyebrow="Health" title="Lamp status" right={badge ? <Pill label={badge} /> : undefined} />
      <View style={{ gap: 12 }}>{renderBody()}</View>
    </>
  );

  function renderBody() {
    if (!connected) return <Notice text="Connect to your trailer to see live lamp status." />;
    if (dataNotice) return <Notice text={dataNotice} />;
    if (!trailer.listLoaded && trailer.otms.length === 0) {
      return (
        <Card style={styles.row}>
          <ActivityIndicator color={colors.amber} />
          <Text style={type.caption}>Loading trailer status…</Text>
        </Card>
      );
    }

    // Stable sort, so lamps keep the ICM's order within each group.
    const otms = [...trailer.otms].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)));

    return (
      <>
        {trailer.lights && <LightsCard on={trailer.lights} />}
        {trailer.otms.length === 0 ? (
          <Pressable onPress={refresh} accessibilityRole="button">
            <Card style={styles.notice}>
              <Text style={styles.title}>No lamps paired yet</Text>
              <Text style={type.caption}>
                {"Pair the trailer's lamp modules to this in-cab module. Tap to check again."}
              </Text>
            </Card>
          </Pressable>
        ) : (
          otms.map((otm) => <OtmCard key={otm.mac} otm={otm} />)
        )}
      </>
    );
  }
}

function Notice({ text }: { text: string }) {
  return (
    <Card style={styles.notice}>
      <Text style={type.caption}>{text}</Text>
    </Card>
  );
}

function AlertCard({ alert, otms }: { alert: Alert; otms: Otm[] }) {
  const otm = alert.mac ? otms.find((o) => o.mac === alert.mac) : undefined;
  const serious = alert.level !== 'WARNING';
  const where = otm ? otmName(otm) : alert.mac ? `Module ${alert.mac.slice(-5)}` : null;
  return (
    <Card style={{ ...styles.row, ...(serious ? styles.alertSerious : styles.alertWarning) }}>
      <Feather name="alert-triangle" size={20} color={serious ? colors.danger : colors.amberText} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, { color: serious ? colors.danger : colors.amberText }]}>{alertTitle(alert.code)}</Text>
        <Text style={type.caption}>{[where, alert.detail].filter(Boolean).join(' · ') || alert.level.toLowerCase()}</Text>
      </View>
    </Card>
  );
}

function LightsCard({ on }: { on: Signal[] }) {
  return (
    <Card style={styles.lightsCard}>
      <Text style={type.caption}>Truck signals now</Text>
      <View style={styles.chips}>
        {(Object.keys(SIGNAL_NAMES) as Signal[]).map((signal) => {
          const active = on.includes(signal);
          return (
            <View
              key={signal}
              style={[styles.chip, active && styles.chipOn]}
              accessibilityLabel={`${SIGNAL_NAMES[signal]} ${active ? 'on' : 'off'}`}>
              <Text style={[styles.chipText, active && styles.chipTextOn]}>{SIGNAL_NAMES[signal]}</Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function OtmCard({ otm }: { otm: Otm }) {
  const problem = needsAttention(otm);
  const link = otm.online
    ? ['Online', otm.rssi !== null ? signalStrength(otm.rssi) : null].filter(Boolean).join(', ')
    : 'Offline';

  const details: string[] = [];
  if (otm.faults.length > 0) details.push(`Fault: ${otm.faults.map((f) => OUTPUT_NAMES[f]).join(', ')}`);
  if (otm.feedA === false || otm.feedB === false) {
    const missing = [otm.feedA === false && 'A', otm.feedB === false && 'B'].filter(Boolean).join(' and ');
    details.push(`12 V feed ${missing} missing`);
  }
  if (otm.supercapMv !== null) details.push(`Backup cap ${(otm.supercapMv / 1000).toFixed(1)} V`);

  return (
    <Card style={styles.row}>
      <IconTile name="sun" size={34} />
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>{otmName(otm)}</Text>
        <Text style={type.caption}>{otm.signals.map((s) => SIGNAL_NAMES[s]).join(' + ') || 'No signals assigned'}</Text>
        <Text style={[styles.status, problem && { color: colors.amberText }]}>
          {problem ? 'Needs attention' : 'Healthy'} · {link}
        </Text>
        {details.length > 0 && <Text style={[type.caption, { marginTop: 2 }]}>{details.join(' · ')}</Text>}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  alerts: { gap: 10, marginTop: 16 },
  errorText: { color: colors.danger, fontSize: 13, textAlign: 'center' },
  notice: { padding: 16, gap: 4 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 3 },
  status: { fontSize: 14, fontWeight: '700', color: colors.text, marginTop: 4 },
  alertSerious: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerBorder },
  alertWarning: { backgroundColor: colors.amberSoft, borderColor: colors.amber },
  lightsCard: { padding: 16, gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipOn: { backgroundColor: colors.amber, borderColor: colors.amber },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  chipTextOn: { color: colors.ink },
});
