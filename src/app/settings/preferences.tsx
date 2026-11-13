import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';

import { DEVICE_NAME } from '@/bluetooth/config';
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
            Your browser asks for Bluetooth access each time you connect. Manage it in your browser's site settings.
          </Text>
        </Card>
      ) : (
        <Button label="Open phone settings" icon="settings" variant="secondary" onPress={openPhoneSettings} />
      )}

      <Text style={[type.heading, { marginTop: 32, marginBottom: 12 }]}>About</Text>
      <Card>
        <InfoRow label="Version" value={Constants.expoConfig?.version ?? '1.0.0'} />
        <InfoRow label="In-cab module" value={DEVICE_NAME} last />
      </Card>
    </FormScreen>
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
