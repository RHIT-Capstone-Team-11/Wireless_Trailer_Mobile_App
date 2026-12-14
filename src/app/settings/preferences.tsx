import { Linking, Platform, StyleSheet, Switch, Text, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';

import { PROTOCOL_VERSION } from '@/icm/constants';
import { DEV_TOOLS, setUsesSimulatedTrailer, useSimulatedTrailerSetting } from '@/lib/devSettings';
import { showMessage } from '@/components/dialogs';
import { Button, Card, FormScreen, ScreenHeader } from '@/components/ui';
import { colors, type } from '@/theme';

function openPhoneSettings() {
  Linking.openSettings().catch(() =>
    showMessage("Couldn't open Settings", 'Open your phone\'s Settings app and find Wire[Less].'),
  );
}

export default function AppSettings() {
  return (
    <FormScreen>
      <ScreenHeader eyebrow="Account & settings" title="App settings" />

      <Text style={[type.heading, { marginBottom: 8 }]}>Permissions</Text>
      <Text style={[type.caption, { marginBottom: 14 }]}>
        Wire[Less] needs Bluetooth access to find and connect to your trailer.
      </Text>
      {Platform.OS === 'web' ? (
        <Card style={{ padding: 16 }}>
          <Text style={type.caption}>
            Your browser asks for Bluetooth access each time you connect. Manage it in your browser&apos;s site settings.
          </Text>
        </Card>
      ) : (
        <Button label="Open phone settings" icon="settings" variant="secondary" onPress={openPhoneSettings} />
      )}
      {Platform.OS === 'android' && (
        <Text style={[type.caption, { marginTop: 14 }]}>
          While you&apos;re connected to a trailer, Android shows a &quot;Connected to&quot; notification. It keeps the
          connection open in the background so trailer alerts still reach you. It goes away when you disconnect.
        </Text>
      )}

      <Text style={[type.heading, { marginTop: 32, marginBottom: 12 }]}>About</Text>
      <Card>
        <InfoRow label="Version" value={Constants.expoConfig?.version ?? '1.0.0'} />
        <InfoRow label="In-cab module protocol" value={String(PROTOCOL_VERSION)} last />
      </Card>

      {DEV_TOOLS && <DeveloperSettings />}
    </FormScreen>
  );
}

/** Development builds only. */
function DeveloperSettings() {
  const simulated = useSimulatedTrailerSetting();
  return (
    <>
      <Text style={[type.heading, { marginTop: 32, marginBottom: 8 }]}>Developer</Text>
      <Text style={[type.caption, { marginBottom: 14 }]}>
        Simulated trailers follow the app protocol, so everything can be tested before the in-cab module has
        Bluetooth. Takes effect the next time you connect.
      </Text>
      <Card>
        <View style={styles.row}>
          <Text style={styles.label}>Use simulated trailer</Text>
          <Switch
            value={simulated}
            onValueChange={setUsesSimulatedTrailer}
            accessibilityLabel="Use simulated trailer"
            trackColor={{ true: colors.amber, false: colors.border }}
          />
        </View>
      </Card>
      <Button
        label="Open ICM debug screen"
        icon="terminal"
        variant="secondary"
        onPress={() => router.push('/debug-icm')}
        style={{ marginTop: 12 }}
      />
    </>
  );
}

function InfoRow({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.row, !last && styles.rowDivider]}>
      <Text style={styles.label}>{label}</Text>
      <Text style={type.caption}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  label: { fontSize: 15, fontWeight: '700', color: colors.text },
});
