import { ActivityIndicator, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { SessionProvider, useSession } from '@/auth/session';
import { BluetoothProvider } from '@/bluetooth/connection';
import { DEV_TOOLS } from '@/lib/devSettings';
import { useNotificationTaps } from '@/notifications/system';
import { colors } from '@/theme';

function RootNavigator() {
  const { user, isLoading } = useSession();
  // Tapping a notification opens the lamp or Home. Waits until the session (and so the routes) is ready.
  useNotificationTaps(!isLoading && !!user);

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.amber} />
      </View>
    );
  }

  return (
    // Wraps every screen so trailer detail, lamp setup and diagnostics share one ICM connection.
    // Keyed by account: signing out (or in as someone else) remounts it, which drops the link.
    <BluetoothProvider key={user?.email ?? 'signed-out'}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(app)" />
          <Stack.Screen name="add-equipment" options={{ presentation: 'modal' }} />
          <Stack.Screen name="settings" />
          <Stack.Screen name="setup-lamps" />
          <Stack.Screen name="lamp/[mac]" />
          <Stack.Screen name="remove-all-lamps" />
          <Stack.Screen name="firmware-update" />
        </Stack.Protected>
        <Stack.Protected guard={!!user && DEV_TOOLS}>
          <Stack.Screen name="debug-icm" />
        </Stack.Protected>
        <Stack.Protected guard={!user}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
    </BluetoothProvider>
  );
}

export default function RootLayout() {
  return (
    <SessionProvider>
      <StatusBar style="dark" />
      <RootNavigator />
    </SessionProvider>
  );
}
