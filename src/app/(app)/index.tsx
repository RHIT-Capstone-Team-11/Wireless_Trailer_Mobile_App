import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';

import { initials, useSession } from '@/auth/session';
import { DEVICE_NAME } from '@/bluetooth/config';
import { useBluetooth } from '@/bluetooth/connection';
import { confirmAction } from '@/components/dialogs';
import { Wordmark } from '@/components/Wordmark';
import { Card, IconTile, Pill, SectionHeader, type IconName } from '@/components/ui';
import type { Equipment } from '@/equipment/api';
import { useEquipment } from '@/equipment/useEquipment';
import { colors, radius, type } from '@/theme';

type HealthItem = { label: string; icon: IconName; ok: boolean };

export default function Home() {
  const { user } = useSession();
  const { status, error, connectedDeviceId, connect, disconnect } = useBluetooth();
  const equipment = useEquipment();
  const connected = status === 'connected';
  const connecting = status === 'connecting';
  const connectedName = equipment.items.find((item) => item.bleDeviceId === connectedDeviceId)?.name ?? DEVICE_NAME;
  const firstPairedId = equipment.items.find((item) => item.bleDeviceId)?.bleDeviceId ?? undefined;
  // While connected to a module no equipment uses yet, unpaired rows can be paired with it.
  const pairableId =
    connected && connectedDeviceId && !equipment.items.some((item) => item.bleDeviceId === connectedDeviceId)
      ? connectedDeviceId
      : null;

  const removeItem = (item: Equipment) => {
    confirmAction('Remove equipment', `Remove ${item.name} from your equipment?`, 'Remove', () => {
      if (item.bleDeviceId && item.bleDeviceId === connectedDeviceId) disconnect();
      equipment.remove(item.id);
    });
  };

  const health: HealthItem[] = [
    { label: 'Running lights', icon: 'shield', ok: true },
    { label: 'Trailer/Truck connection', icon: 'wifi', ok: false },
  ];
  const needsAttention = health.filter((h) => !h.ok).length;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Wordmark />
          <Pressable onPress={() => router.navigate('/menu')} accessibilityLabel="Open account menu">
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(user?.name ?? '')}</Text>
              <View style={styles.onlineDot} />
            </View>
          </Pressable>
        </View>

        <View style={styles.statusCard}>
          <View style={styles.statusTop}>
            <View style={styles.statusChip}>
              <View style={[styles.chipDot, { backgroundColor: connected ? colors.amber : colors.textMuted }]} />
              <Text style={styles.chipText}>
                {connected ? 'Connected' : connecting ? 'Connecting' : 'Disconnected'}
              </Text>
            </View>
            <Feather name="bluetooth" size={22} color={colors.textOnInk} />
          </View>
          <Text style={styles.statusDetail}>
            {connected
              ? `Connected to ${connectedName}`
              : connecting
                ? 'Looking for your trailer…'
                : (error ?? 'No device connected')}
          </Text>
          <Pressable
            onPress={connected ? disconnect : () => connect(firstPairedId)}
            disabled={connecting}
            accessibilityState={{ busy: connecting, disabled: connecting }}
            style={({ pressed }) => [styles.connectButton, (pressed || connecting) && { opacity: 0.85 }]}>
            {connecting ? (
              <ActivityIndicator size="small" color={colors.ink} />
            ) : (
              <Feather name="wifi" size={16} color={colors.ink} />
            )}
            <Text style={styles.connectText}>
              {connected ? 'Disconnect' : connecting ? 'Connecting…' : 'Connect'}
            </Text>
          </Pressable>
        </View>

        <SectionHeader
          eyebrow="Connections"
          title="Your equipment"
          right={
            <Pressable
              onPress={() => router.push('/add-equipment')}
              accessibilityRole="button"
              accessibilityLabel="Add equipment"
              hitSlop={8}>
              <Text style={styles.addText}>+ Add</Text>
            </Pressable>
          }
        />
        {equipment.isLoading && <ActivityIndicator color={colors.amber} style={{ marginVertical: 16 }} />}
        {equipment.error && (
          <Pressable onPress={equipment.refresh} accessibilityRole="button" style={{ marginBottom: 12 }}>
            <Text style={styles.listError}>{equipment.error}</Text>
            <Text style={styles.retryText}>Tap to try again</Text>
          </Pressable>
        )}
        {!equipment.isLoading && !equipment.error && equipment.items.length === 0 && (
          <Card style={styles.empty}>
            <Text style={styles.rowTitle}>No equipment yet</Text>
            <Text style={type.caption}>Tap + Add to set up your truck and trailer.</Text>
          </Card>
        )}
        <View style={{ gap: 12 }}>
          {equipment.items.map((item) => {
            const deviceId = item.bleDeviceId;
            const isConnected = connected && !!deviceId && deviceId === connectedDeviceId;
            const canConnect = status === 'disconnected' && !!deviceId;
            const canPair = !deviceId && !!pairableId;
            const onPress = canConnect
              ? () => connect(deviceId)
              : canPair
                ? () => equipment.pair(item.id, pairableId, DEVICE_NAME)
                : undefined;
            return (
              <Pressable
                key={item.id}
                onPress={onPress}
                disabled={!onPress}
                accessibilityLabel={
                  canConnect ? `Connect to ${item.name}` : canPair ? `Pair ${item.name} with ${DEVICE_NAME}` : item.name
                }>
                <Card style={styles.row}>
                  <IconTile name="truck" size={46} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{item.name}</Text>
                    <Text style={type.caption}>
                      {item.truckName} + {item.trailerName}
                      {deviceId ? ' · Bluetooth' : ''}
                    </Text>
                  </View>
                  <Pill
                    label={
                      isConnected
                        ? 'Connected'
                        : canConnect
                          ? 'Connect'
                          : canPair
                            ? 'Pair'
                            : deviceId
                              ? 'Offline'
                              : 'Not paired'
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

        <SectionHeader
          eyebrow="Health"
          title="System status"
          right={needsAttention > 0 ? <Pill label={`${needsAttention} needs attention`} /> : undefined}
        />
        <View style={{ gap: 12 }}>
          {health.map((item) => (
            <Card key={item.label} style={styles.row}>
              <IconTile name={item.icon} size={34} />
              <View style={{ flex: 1 }}>
                <Text style={type.caption}>{item.label}</Text>
                <Text style={[styles.rowStatus, !item.ok && { color: colors.amberText }]}>
                  {item.ok ? 'Healthy' : 'Needs attention'}
                </Text>
              </View>
            </Card>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 32 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.textOnInk, fontWeight: '700', fontSize: 15 },
  onlineDot: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.success,
    borderWidth: 2,
    borderColor: colors.background,
  },
  statusCard: { backgroundColor: colors.ink, borderRadius: radius.lg, padding: 16 },
  statusTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.inkSoft,
    borderColor: '#33414C',
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipDot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { color: colors.textOnInk, fontWeight: '700', fontSize: 12 },
  statusDetail: { color: colors.textOnInkMuted, marginTop: 18, fontSize: 14 },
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  empty: { padding: 16 },
  listError: { fontSize: 13, color: colors.danger },
  retryText: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: 4 },
  rowTitle: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 3 },
  rowStatus: { fontSize: 14, fontWeight: '700', color: colors.text, marginTop: 2 },
});
