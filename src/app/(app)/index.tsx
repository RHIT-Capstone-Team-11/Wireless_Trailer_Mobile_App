import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { useBluetooth } from '@/bluetooth/connection';
import { confirmAction } from '@/components/dialogs';
import { Wordmark } from '@/components/Wordmark';
import { TrailerLayout } from '@/components/TrailerLayout';
import { TrailerFaults, TrailerStatus } from '@/components/TrailerStatus';
import { ViewSwitch } from '@/components/ViewSwitch';
import { Button, Card, IconTile, Pill, SectionHeader } from '@/components/ui';
import type { Equipment } from '@/equipment/api';
import { useEquipment } from '@/equipment/useEquipment';
import { NAME_MAX } from '@/icm/constants';
import { filterTextInput, validateName } from '@/icm/messages';
import { colors, radius, type } from '@/theme';

export default function Home() {
  const { status, error, icm, client, connect, disconnect } = useBluetooth();
  const equipment = useEquipment();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  // Overview: trailer and lamp lists. Layout: the trailer diagram. Alerts and the connection card show in both.
  const [view, setView] = useState<'overview' | 'layout'>('overview');
  const connectedDeviceId = icm?.id ?? null;
  // An outdated ICM is still connected (for its update), so it can be disconnected too.
  const linkUp = status === 'connected' || status === 'icm-outdated';
  const connected = status === 'connected';
  const connecting = status === 'connecting';
  const connectedItem = equipment.items.find((item) => !!connectedDeviceId && item.bleDeviceId === connectedDeviceId);
  // Home shows one trailer: the connected one, or else the one picked, so the lamps below are always its own.
  const shown =
    connectedItem ??
    equipment.items.find((item) => item.id === selectedId) ??
    equipment.items.find((item) => item.bleDeviceId) ??
    equipment.items[0] ??
    null;
  const others = equipment.items.filter((item) => item.id !== shown?.id);
  const connectedName = connectedItem?.name ?? icm?.name ?? 'your trailer';
  const cardName = linkUp ? connectedName : (shown?.name ?? null);
  // Under the status line only when there's something to say; lamps and faults are shown elsewhere.
  const cardDetail =
    status === 'icm-outdated' ? error : connecting ? 'Looking for the in-cab module…' : connected ? null : error;
  // While connected to a module no trailer uses yet, trailers without a module can be linked to it.
  const linkableId = connected && connectedDeviceId && !connectedItem ? connectedDeviceId : null;

  // NAME (protocol section 6): the saved trailer name wins over the advertised one. The ICM saves it and
  // advertises it after this phone disconnects. Sent once per connection and name.
  const namedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!connected || !client || !icm || !connectedItem) return;
    const wanted = filterTextInput(connectedItem.name, NAME_MAX).trim();
    if (!wanted || validateName(wanted) || wanted === icm.name) return;
    const key = `${icm.serial}|${wanted}`;
    if (namedRef.current === key) return;
    namedRef.current = key;
    client.setName(wanted).catch((e) => console.warn("Couldn't rename the ICM:", e));
  }, [connected, client, icm, connectedItem]);

  const connectTo = (item: Equipment | null) => {
    // Keeps showing this trailer while connecting and after the link drops.
    if (item) setSelectedId(item.id);
    connect(item?.bleDeviceId ?? undefined);
  };

  const switchTo = (item: Equipment) => {
    setSwitcherOpen(false);
    setSelectedId(item.id);
    if (item.bleDeviceId) {
      if (linkUp) disconnect();
      connectTo(item);
    } else if (!linkUp || connectedItem) {
      // Nothing to connect to. Drop the other trailer so its lamps and errors aren't shown under this one;
      // a module no trailer uses stays connected, so this trailer can be linked to it.
      disconnect();
    }
  };

  const removeItem = (item: Equipment) => {
    confirmAction('Remove trailer', `Remove ${item.name} from your trailers?`, 'Remove', () => {
      if (item.id === connectedItem?.id) disconnect();
      equipment.remove(item.id);
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Wordmark />
          {/* The account menu is in the tab bar. */}
          <ViewSwitch
            options={[
              { value: 'overview', label: 'Overview', icon: 'list' },
              { value: 'layout', label: 'Layout', icon: 'map' },
            ]}
            value={view}
            onChange={setView}
          />
        </View>

        <TrailerFaults />

        <View style={styles.statusCard}>
          <View style={styles.statusTop}>
            <View style={styles.statusLine}>
              <Text style={styles.statusWord}>
                {connected
                  ? 'Connected'
                  : status === 'icm-outdated'
                    ? 'Update needed'
                    : connecting
                      ? 'Connecting'
                      : 'Disconnected'}
              </Text>
              {cardName && (
                <>
                  <View style={[styles.chipDot, { backgroundColor: linkUp ? colors.amber : colors.textMuted }]} />
                  <Text style={styles.statusName} numberOfLines={1}>
                    {cardName}
                  </Text>
                </>
              )}
            </View>
            <Feather name="bluetooth" size={22} color={colors.textOnInk} />
          </View>
          {cardDetail && <Text style={styles.statusDetail}>{cardDetail}</Text>}
          <Pressable
            onPress={linkUp ? disconnect : () => connectTo(shown)}
            disabled={connecting}
            accessibilityState={{ busy: connecting, disabled: connecting }}
            style={({ pressed }) => [styles.connectButton, (pressed || connecting) && { opacity: 0.85 }]}>
            {connecting ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <Feather name="wifi" size={16} color={colors.ink} />
            )}
            <Text style={styles.connectText}>
              {linkUp ? 'Disconnect' : connecting ? 'Connecting…' : 'Connect'}
            </Text>
          </Pressable>
        </View>

        {view === 'layout' ? (
          <LayoutView trailerName={linkUp ? connectedName : (shown?.name ?? null)} />
        ) : (
          <>
          <SectionHeader
            eyebrow="Connections"
            title="Your trailer"
            right={
              shown ? (
                <Pressable
                  onPress={() => setSwitcherOpen((open) => !open)}
                  accessibilityRole="button"
                  accessibilityLabel="Switch trailer"
                  accessibilityState={{ expanded: switcherOpen }}
                  hitSlop={8}
                  style={styles.switchButton}>
                  <Text style={styles.addText}>Switch</Text>
                  <Feather name={switcherOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.text} />
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => router.push('/add-equipment')}
                  accessibilityRole="button"
                  accessibilityLabel="Add a trailer"
                  hitSlop={8}>
                  <Text style={styles.addText}>+ Add</Text>
                </Pressable>
              )
            }
          />
          {shown && switcherOpen && (
            <Card style={styles.switcher}>
              {others.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => switchTo(item)}
                  disabled={connecting}
                  accessibilityRole="button"
                  accessibilityLabel={item.bleDeviceId ? `Switch to and connect ${item.name}` : `Switch to ${item.name}`}
                  accessibilityState={{ disabled: connecting }}
                  style={({ pressed }) => [styles.option, (pressed || connecting) && { opacity: 0.6 }]}>
                  <Feather name="truck" size={18} color={colors.text} />
                  <Text style={styles.optionText} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={type.caption}>{item.bleDeviceId ? 'Connect' : 'No module'}</Text>
                </Pressable>
              ))}
              <Pressable
                onPress={() => {
                  setSwitcherOpen(false);
                  router.push('/add-equipment');
                }}
                accessibilityRole="button"
                style={({ pressed }) => [styles.option, styles.lastOption, pressed && { opacity: 0.6 }]}>
                <Feather name="plus" size={18} color={colors.text} />
                <Text style={styles.optionText}>Add a trailer</Text>
              </Pressable>
            </Card>
          )}
          {equipment.isLoading && <ActivityIndicator color={colors.amber} style={{ marginVertical: 16 }} />}
          {equipment.error && (
            <Pressable onPress={equipment.refresh} accessibilityRole="button" style={{ marginBottom: 12 }}>
              <Text style={styles.listError}>{equipment.error}</Text>
              <Text style={styles.retryText}>Tap to try again</Text>
            </Pressable>
          )}
          {!equipment.isLoading && !equipment.error && equipment.items.length === 0 && (
            <Card style={styles.empty}>
              <Text style={styles.rowTitle}>No trailers yet</Text>
              <Text style={type.caption}>Tap + Add to set up a trailer and its in-cab module.</Text>
            </Card>
          )}
          <View>
            {[shown].filter((item) => item !== null).map((item) => {
              const deviceId = item.bleDeviceId;
              const isConnected = connected && !!deviceId && deviceId === connectedDeviceId;
              const canConnect = status === 'disconnected' && !!deviceId;
              const canLink = !deviceId && !!linkableId;
              const onPress = canConnect
                ? () => connectTo(item)
                : canLink
                  ? () => equipment.link(item.id, linkableId, icm?.name ?? 'In-cab module')
                  : undefined;
              return (
                <Pressable
                  key={item.id}
                  onPress={onPress}
                  disabled={!onPress}
                  accessibilityLabel={
                    canConnect ? `Connect to ${item.name}` : canLink ? `Link ${item.name} to ${icm?.name ?? 'the connected in-cab module'}` : item.name
                  }>
                  <Card style={styles.row}>
                    <IconTile name="truck" size={46} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{item.name}</Text>
                      <Text style={type.caption}>
                        {deviceId
                          ? `In-cab module ending ${deviceId.slice(-5)}`
                          : canLink
                            ? 'Tap to link the connected in-cab module'
                            : 'No in-cab module linked'}
                      </Text>
                    </View>
                    <Pill
                      label={
                        isConnected
                          ? 'Connected'
                          : canConnect
                            ? 'Connect'
                            : canLink
                              ? 'Link'
                              : deviceId
                                ? 'Offline'
                                : 'No module'
                      }
                    />
                    <Pressable
                      onPress={() => removeItem(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${item.name}`}
                      hitSlop={8}>
                      <Feather name="trash-2" size={18} color={colors.textMuted} />
                    </Pressable>
                  </Card>
                </Pressable>
              );
            })}
          </View>

          <TrailerStatus trailerName={linkUp ? connectedName : (shown?.name ?? null)} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Home's Layout view: the connected trailer's diagram, or what to do first. */
function LayoutView({ trailerName }: { trailerName: string | null }) {
  const { status, trailer } = useBluetooth();
  return (
    <View style={{ marginTop: 16 }}>
      <SectionHeader eyebrow={trailerName ?? 'Trailer'} title="Layout" />
      {status !== 'connected' ? (
        <Card style={styles.empty}>
          <Text style={styles.rowTitle}>Not connected</Text>
          <Text style={type.caption}>
            Connect to {trailerName ?? 'a trailer'} above to see where its lamps are.
          </Text>
        </Card>
      ) : trailer.lamps.length === 0 ? (
        <Card style={styles.empty}>
          <Text style={styles.rowTitle}>No lamps set up yet</Text>
          <Text style={type.caption}>Set up this trailer&apos;s lamps, then place them on the layout.</Text>
          <Button label="Set up lamps" icon="plus" variant="secondary" onPress={() => router.push('/setup-lamps')} style={{ marginTop: 12 }} />
        </Card>
      ) : (
        <TrailerLayout mode="overview" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 32 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28 },
  statusCard: { backgroundColor: colors.ink, borderRadius: radius.lg, padding: 16 },
  statusTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusLine: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 12 },
  statusWord: { color: colors.textOnInk, fontWeight: '700', fontSize: 16 },
  statusName: { flexShrink: 1, color: colors.textOnInk, fontWeight: '700', fontSize: 16 },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  statusDetail: { color: colors.textOnInkMuted, marginTop: 12, fontSize: 14 },
  connectButton: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: colors.amber,
    borderRadius: radius.sm,
    paddingVertical: 13,
  },
  connectText: { fontWeight: '700', fontSize: 15, color: colors.ink },
  addText: { fontWeight: '700', fontSize: 13, color: colors.text },
  switchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingLeft: 14,
    paddingRight: 10,
    paddingVertical: 8,
  },
  switcher: { marginBottom: 12, overflow: 'hidden' },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  lastOption: { borderBottomWidth: 0 },
  optionText: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  empty: { padding: 16 },
  listError: { fontSize: 13, color: colors.danger },
  retryText: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: 4 },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 3 },
});
