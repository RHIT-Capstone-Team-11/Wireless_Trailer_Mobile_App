import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

import { useSession } from '@/auth/session';
import { confirmAction, showMessage } from '@/components/dialogs';
import { LEVEL_STYLE } from '@/components/TrailerStatus';
import { Card, FormScreen, ScreenHeader, SectionHeader, type IconName } from '@/components/ui';
import {
  clearHistory,
  markAllRead,
  useNotificationHistory,
  type NotificationEntry,
  type NotificationKind,
} from '@/notifications/history';
import { getNotificationPermission, type NotificationPermission } from '@/notifications/system';
import { colors, radius, type } from '@/theme';

function openPhoneSettings() {
  Linking.openSettings().catch(() =>
    showMessage("Couldn't open Settings", "Open your phone's Settings app and find Wire[Less]."),
  );
}

/** The phone's notification permission, checked again when the app comes back from Settings. */
function useNotificationPermission() {
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const check = useCallback(() => {
    getNotificationPermission().then(setPermission);
  }, []);
  useEffect(() => {
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => subscription.remove();
  }, [check]);
  return permission;
}

const KIND_STYLE: Record<Exclude<NotificationKind, 'alert'>, { icon: IconName; color: string; background: string }> = {
  connected: { icon: 'bluetooth', color: colors.text, background: colors.background },
  disconnected: { icon: 'log-out', color: colors.textMuted, background: colors.background },
  'connection-lost': { icon: 'wifi-off', color: colors.urgent, background: colors.urgentSoft },
  'connect-failed': { icon: 'x-circle', color: colors.textMuted, background: colors.background },
  'icm-outdated': { icon: 'download', color: colors.amberText, background: colors.amberSoft },
  cleared: { icon: 'check-circle', color: colors.text, background: colors.background },
  silenced: { icon: 'volume-x', color: colors.textMuted, background: colors.background },
};

function entryStyle(entry: NotificationEntry) {
  if (entry.kind === 'alert') return LEVEL_STYLE[entry.level ?? 'INFO'];
  return KIND_STYLE[entry.kind];
}

function dayLabel(at: number, now: Date) {
  const day = new Date(at);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (at >= startOfToday) return 'Today';
  if (at >= startOfToday - 24 * 60 * 60 * 1000) return 'Yesterday';
  return day.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: day.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function timeLabel(at: number) {
  return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Entries split into days, keeping newest first. */
function groupByDay(entries: NotificationEntry[], now: Date) {
  const groups: { day: string; entries: NotificationEntry[] }[] = [];
  for (const entry of entries) {
    const day = dayLabel(entry.at, now);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}

export default function Notifications() {
  const { user, updateProfile } = useSession();
  const account = user?.email ?? null;
  const history = useNotificationHistory(account);
  // What was unread when the screen opened stays highlighted while it's open.
  const [readBefore] = useState(history.lastReadAt);
  const [now] = useState(() => new Date());

  useEffect(() => {
    if (account) markAllRead(account);
  }, [account, history.entries]);

  // Shows the new value while it saves, then follows the saved one.
  const [pending, setPending] = useState<boolean | null>(null);
  const enabled = pending ?? user?.warningAlerts ?? true;
  const permission = useNotificationPermission();

  const toggle = async (value: boolean) => {
    setPending(value);
    const error = await updateProfile({ warningAlerts: value });
    setPending(null);
    if (error) showMessage("Couldn't save your notification setting", error);
  };

  const confirmClear = () =>
    confirmAction('Clear history', 'Remove every notification from this phone?', 'Clear', () => {
      if (account) clearHistory(account);
    });

  return (
    <FormScreen>
      <ScreenHeader eyebrow="Account & settings" title="Notifications" />

      {permission === 'denied' && (
        <Card style={{ ...styles.settingRow, alignItems: 'flex-start', marginBottom: 12, backgroundColor: colors.urgentSoft }}>
          <Feather name="bell-off" size={20} color={colors.urgent} />
          <View style={{ flex: 1, gap: 8 }}>
            <Text style={styles.title}>Notifications are off for Wire[Less]</Text>
            <Text style={type.caption}>
              Trailer alerts can&apos;t reach your lock screen. Turn notifications on in your phone&apos;s settings.
            </Text>
            <Pressable onPress={openPhoneSettings} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.clear}>Open phone settings</Text>
            </Pressable>
          </View>
        </Card>
      )}

      <Card style={{ overflow: 'hidden' }}>
        <View style={styles.settingRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Warning alerts</Text>
            <Text style={type.caption}>
              {permission === 'unsupported'
                ? 'Phone notifications are available in the iPhone and Android apps.'
                : 'Notify me about warnings. Critical and urgent alerts always notify.'}
            </Text>
          </View>
          <Switch
            value={enabled}
            onValueChange={toggle}
            accessibilityLabel="Warning alerts"
            trackColor={{ true: colors.ink, false: colors.border }}
            thumbColor={colors.surface}
          />
        </View>
      </Card>

      <View style={{ marginTop: 28 }}>
        <SectionHeader
          eyebrow="Trailer"
          title="History"
          right={
            history.entries.length > 0 ? (
              <Pressable onPress={confirmClear} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.clear}>Clear</Text>
              </Pressable>
            ) : undefined
          }
        />
      </View>

      {history.entries.length === 0 ? (
        <Card style={styles.empty}>
          <Feather name="bell-off" size={22} color={colors.textMuted} />
          <Text style={styles.title}>No notifications yet</Text>
          <Text style={[type.caption, { textAlign: 'center' }]}>
            Connections, lost connections and trailer alerts show up here.
          </Text>
        </Card>
      ) : (
        groupByDay(history.entries, now).map((group) => (
          <View key={group.day} style={{ marginBottom: 18 }}>
            <Text style={styles.day}>{group.day}</Text>
            <Card style={{ overflow: 'hidden' }}>
              {group.entries.map((entry, index) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  unread={entry.at > readBefore}
                  last={index === group.entries.length - 1}
                />
              ))}
            </Card>
          </View>
        ))
      )}

      <Text style={[type.caption, { marginTop: 4 }]}>Saved on this phone. Keeps the latest 200.</Text>
    </FormScreen>
  );
}

function EntryRow({ entry, unread, last }: { entry: NotificationEntry; unread: boolean; last: boolean }) {
  const style = entryStyle(entry);
  const meta = [entry.trailer, timeLabel(entry.at)].filter(Boolean).join(' · ');
  return (
    <View
      style={[styles.entry, !last && styles.divider, unread && { backgroundColor: colors.amberSoft }]}
      accessible
      accessibilityLabel={[unread && 'New', entry.title, entry.body, meta].filter(Boolean).join('. ')}>
      <View style={[styles.entryIcon, { backgroundColor: style.background }]}>
        <Feather name={style.icon} size={18} color={style.color} />
      </View>
      <View style={{ flex: 1 }}>
        {entry.kind === 'alert' && (
          <Text style={[styles.level, { color: style.color }]}>{LEVEL_STYLE[entry.level ?? 'INFO'].word}</Text>
        )}
        <Text style={styles.title}>{entry.title}</Text>
        {entry.body && <Text style={type.caption}>{entry.body}</Text>}
        <Text style={styles.meta}>{meta}</Text>
      </View>
      {unread && <View style={styles.dot} />}
    </View>
  );
}

const styles = StyleSheet.create({
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  clear: { fontSize: 14, fontWeight: '700', color: colors.text },
  empty: { alignItems: 'center', gap: 6, padding: 24 },
  day: { ...type.eyebrow, marginBottom: 8 },
  entry: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  entryIcon: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  level: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 2 },
  meta: { fontSize: 12, color: colors.textMuted, marginTop: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.amber, marginTop: 6 },
});
