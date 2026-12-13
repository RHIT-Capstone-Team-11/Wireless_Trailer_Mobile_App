import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { useBluetooth } from '@/bluetooth/connection';
import { IcmError } from '@/icm/client';
import type { AlertLevel, Signal } from '@/icm/constants';
import { alertTitle, OUTPUT_NAMES } from '@/icm/describe';
import { sameAlert, type Alert, type AlertKey, type LampStatus, type PairedLamp } from '@/icm/messages';
import { groupLamps, lampDisconnected, lampNeedsAttention, lampsWithoutAlert, sortAlerts, type LampGroup } from '@/icm/trailerState';
import { Button, Card, Pill, SectionHeader, type IconName } from '@/components/ui';
import { colors, radius, type } from '@/theme';

const SIGNAL_NAMES: Record<Signal, string> = { RUN: 'Running', LEFT: 'Left', RIGHT: 'Right', BACKUP: 'Backup' };

export const LEVEL_STYLE: Record<AlertLevel, { word: string; icon: IconName; color: string; background: string }> = {
  CRITICAL: { word: 'Critical', icon: 'alert-octagon', color: colors.critical, background: colors.criticalSoft },
  URGENT: { word: 'Urgent', icon: 'alert-triangle', color: colors.urgent, background: colors.urgentSoft },
  WARNING: { word: 'Warning', icon: 'alert-circle', color: colors.amberText, background: colors.amberSoft },
  INFO: { word: 'Info', icon: 'info', color: colors.info, background: colors.infoSoft },
};

const DISCONNECTED_STYLE: { icon: IconName; color: string; background: string } = {
  icon: 'wifi-off',
  color: colors.critical,
  background: colors.dangerBorder,
};

/**
 * Every current fault once: active alerts, most severe first, each with Silence while it's sounding
 * (D16), then any lamp problem no alert reports yet. Disconnected lamps are red. Nothing when all is well.
 */
export function TrailerFaults() {
  const { status, trailer, silence } = useBluetooth();
  const [silencing, setSilencing] = useState<AlertKey | null>(null);
  const [silenceError, setSilenceError] = useState<string | null>(null);

  const lampsOnly = lampsWithoutAlert(trailer);
  if (status !== 'connected' || trailer.alerts.length + lampsOnly.length === 0) return null;

  const onSilence = async (alert: Alert) => {
    setSilencing(alert);
    setSilenceError(null);
    try {
      await silence(alert);
    } catch (e) {
      // NOT_FOUND: it cleared in the meantime, which the CLEAR event will show.
      if (!(e instanceof IcmError && e.reason === 'NOT_FOUND')) {
        setSilenceError("Couldn't silence that alert. Try again.");
      }
    } finally {
      setSilencing(null);
    }
  };

  return (
    <View style={styles.alerts} accessibilityLiveRegion="polite">
      {sortAlerts(trailer.alerts).map((alert) => {
        const lamp = trailer.lamps.find((l) => l.mac === alert.mac);
        const disconnected = !!lamp && lampDisconnected(lamp, trailer.status[lamp.mac]);
        const level = disconnected ? { ...LEVEL_STYLE[alert.level], ...DISCONNECTED_STYLE } : LEVEL_STYLE[alert.level];
        const title = alertTitle(alert, trailer.lamps);
        const busy = !!silencing && sameAlert(silencing, alert);
        return (
          <Card
            key={`${alert.type}-${alert.mac}-${alert.detail}`}
            style={{ ...styles.alertCard, backgroundColor: level.background, borderLeftColor: level.color }}>
            <Feather name={level.icon} size={20} color={level.color} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.alertLevel, { color: level.color }]}>{level.word}</Text>
              <Text style={styles.title}>{title}</Text>
              {disconnected && <Text style={styles.disconnectedText}>Disconnected</Text>}
              {alert.sound === 'SILENCED' && <Text style={type.caption}>Silenced</Text>}
            </View>
            {alert.sound === 'ON' && (
              <Pressable
                onPress={() => onSilence(alert)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`Silence: ${title}`}
                accessibilityState={{ busy }}
                hitSlop={8}
                style={styles.silenceButton}>
                {busy ? (
                  <ActivityIndicator size="small" color={colors.text} />
                ) : (
                  <Feather name="volume-x" size={16} color={colors.text} />
                )}
                <Text style={styles.silenceText}>Silence</Text>
              </Pressable>
            )}
          </Card>
        );
      })}
      {lampsOnly.map((lamp) => {
        const disconnected = lampDisconnected(lamp, trailer.status[lamp.mac]);
        const look = disconnected ? DISCONNECTED_STYLE : LEVEL_STYLE.WARNING;
        const details = lampProblems(trailer.status[lamp.mac]).join(' · ');
        return (
          <Card
            key={lamp.mac}
            style={{ ...styles.alertCard, backgroundColor: look.background, borderLeftColor: look.color }}>
            <Feather name={look.icon} size={20} color={look.color} />
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{lamp.label}</Text>
              {disconnected && <Text style={styles.disconnectedText}>Disconnected</Text>}
              {!!details && <Text style={type.caption}>{details}</Text>}
            </View>
          </Card>
        );
      })}
      {silenceError && <Text style={styles.errorText}>{silenceError}</Text>}
    </View>
  );
}

/** What's wrong with a lamp, from its status. */
function lampProblems(status: LampStatus | undefined) {
  const problems: string[] = [];
  if (!status) return problems;
  if (status.faults.length > 0) problems.push(`Fault: ${status.faults.map((f) => OUTPUT_NAMES[f]).join(', ')}`);
  const missing = [!status.feedA && 'A', !status.feedB && 'B'].filter(Boolean);
  if (missing.length > 0) problems.push(`12 V feed ${missing.join(' and ')} missing`);
  return problems;
}

function signalStrength(rssi: number | null) {
  if (rssi === null) return null;
  if (rssi >= -60) return 'strong signal';
  if (rssi >= -75) return 'fair signal';
  return 'weak signal';
}

/** The connected trailer's lamps, grouped by what they do. `trailerName` labels whose lamps these are. */
export function TrailerStatus({ trailerName }: { trailerName: string | null }) {
  const { status, error, trailer, refresh } = useBluetooth();
  const connected = status === 'connected';
  const attention = connected
    ? trailer.lamps.filter((lamp) => lampNeedsAttention(lamp, trailer.status[lamp.mac])).length
    : 0;
  const badge =
    attention > 0
      ? `${attention} ${attention === 1 ? 'needs' : 'need'} attention`
      : connected && trailer.lamps.length > 0
        ? `All ${trailer.lamps.length} OK`
        : null;

  return (
    <>
      <SectionHeader eyebrow={trailerName ?? 'Health'} title="Lamps" right={badge ? <Pill label={badge} /> : undefined} />
      <View style={{ gap: 12 }}>{renderBody()}</View>
      {connected && (
        <Button
          label="Set up lamps"
          icon="plus"
          variant="secondary"
          onPress={() => router.push('/setup-lamps')}
          style={{ marginTop: 12 }}
        />
      )}
      {connected && (
        <View style={styles.links}>
          <Pressable onPress={() => router.push('/firmware-update')} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>Update firmware</Text>
          </Pressable>
          {trailer.lamps.length > 0 && (
            <Pressable onPress={() => router.push('/remove-all-lamps')} accessibilityRole="button" hitSlop={8}>
              <Text style={[styles.link, { color: colors.danger }]}>Remove all lamps</Text>
            </Pressable>
          )}
        </View>
      )}
    </>
  );

  function renderBody() {
    if (status === 'icm-outdated') {
      return (
        <Card style={styles.notice}>
          <Text style={type.caption}>{error ?? 'This ICM needs a firmware update.'}</Text>
          <Button label="Update firmware" icon="upload" onPress={() => router.push('/firmware-update')} style={{ marginTop: 10 }} />
        </Card>
      );
    }
    if (status === 'connecting') {
      return (
        <Card style={styles.row}>
          <ActivityIndicator color={colors.amber} />
          <Text style={type.caption}>Reading the trailer…</Text>
        </Card>
      );
    }
    if (!connected) return <Notice text={`Connect to ${trailerName ?? 'a trailer'} to see its lamps.`} />;
    if (trailer.lamps.length === 0) {
      return (
        <Pressable onPress={refresh} accessibilityRole="button" accessibilityHint="Checks the trailer again">
          <Card style={styles.notice}>
            <Text style={styles.title}>No lamps set up yet</Text>
            <Text style={type.caption}>Tap Set up lamps to add this trailer&apos;s lamps.</Text>
          </Card>
        </Pressable>
      );
    }
    return groupLamps(trailer.lamps).map((group) => (
      <LampGroupCard key={group.id} group={group} statuses={trailer.status} />
    ));
  }
}

function Notice({ text }: { text: string }) {
  return (
    <Card style={styles.notice}>
      <Text style={type.caption}>{text}</Text>
    </Card>
  );
}

/**
 * One group of lamps, collapsed until tapped. The header says how many are OK rather than counting
 * faults: a two-job lamp is in two groups, so fault counts here would look like extra faults.
 */
function LampGroupCard({ group, statuses }: { group: LampGroup; statuses: Record<string, LampStatus> }) {
  const [open, setOpen] = useState(false);
  const attention = group.lamps.filter((l) => lampNeedsAttention(l, statuses[l.mac])).length;
  const total = group.lamps.length;
  const summary = attention > 0 ? `${total - attention} of ${total} OK` : 'All OK';
  // Problems first; the sort is stable, so the rest keep the in-cab module's order.
  const rank = (l: PairedLamp) =>
    lampDisconnected(l, statuses[l.mac]) ? 0 : lampNeedsAttention(l, statuses[l.mac]) ? 1 : 2;
  const lamps = [...group.lamps].sort((a, b) => rank(a) - rank(b));

  return (
    <Card style={{ overflow: 'hidden' }}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel={`${group.title} lamps, ${summary}`}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.groupHeader, pressed && { backgroundColor: colors.background }]}>
        <Text style={styles.groupTitle}>
          {group.title}
        </Text>
        <Text style={styles.groupSummary}>{summary}</Text>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
      </Pressable>
      {open && lamps.map((lamp) => (
        <LampRow key={lamp.mac} lamp={lamp} status={statuses[lamp.mac]} />
      ))}
    </Card>
  );
}

function LampRow({ lamp, status }: { lamp: PairedLamp; status: LampStatus | undefined }) {
  const problem = lampNeedsAttention(lamp, status);
  const disconnected = lampDisconnected(lamp, status);
  const state = disconnected
    ? 'Disconnected'
    : [problem ? 'Needs attention' : 'OK', signalStrength(status?.rssi ?? null)].filter(Boolean).join(' · ');
  const stateColor = disconnected ? colors.critical : problem ? colors.amberText : colors.text;

  const details = lampProblems(status);

  return (
    <Pressable
      onPress={() => router.push({ pathname: '/lamp/[mac]', params: { mac: lamp.mac } })}
      accessibilityRole="button"
      accessibilityLabel={`${lamp.label}, ${state}`}
      accessibilityHint="Opens diagnostics, edit, find and log for this lamp"
      style={({ pressed }) => [styles.lampRow, disconnected && styles.lampRowRed, pressed && { opacity: 0.7 }]}>
      <Feather name={disconnected ? 'wifi-off' : problem ? 'alert-circle' : 'sun'} size={18} color={stateColor} />
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>{lamp.label}</Text>
        <Text style={type.caption}>{lamp.signals.map((s) => SIGNAL_NAMES[s]).join(' + ')}</Text>
        <Text style={[styles.status, { color: stateColor }]}>{state}</Text>
        {details.length > 0 && <Text style={[type.caption, { marginTop: 2 }]}>{details.join(' · ')}</Text>}
      </View>
      <Feather name="chevron-right" size={18} color={colors.textMuted} style={{ alignSelf: 'center' }} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 15 },
  groupTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.text },
  groupSummary: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  lampRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  lampRowRed: { backgroundColor: colors.dangerBorder },
  links: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16, paddingHorizontal: 4 },
  link: { fontSize: 14, fontWeight: '700', color: colors.text },
  notice: { padding: 16, gap: 4 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 2 },
  status: { fontSize: 14, fontWeight: '700', marginTop: 4 },
  alerts: { gap: 10, marginBottom: 20 },
  disconnectedText: { fontSize: 14, fontWeight: '700', color: colors.critical, marginTop: 2 },
  alertCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderLeftWidth: 4 },
  alertLevel: { fontSize: 11, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  silenceButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  silenceText: { fontSize: 13, fontWeight: '700', color: colors.text },
  errorText: { color: colors.danger, fontSize: 13, textAlign: 'center' },
});
