// Phone notifications (lock screen, notification tray) for trailer alerts (HANDOFF 9.7).
// Local notifications only: alerts arrive over Bluetooth, so no push server is involved.
// The web build uses system.web.ts instead.

// The enums (AndroidImportance, IosAuthorizationStatus…) come through a chain of `export *` that the
// import plugin can't follow; they are exported at runtime and TypeScript checks them.
/* eslint-disable import/namespace */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';

import type { AlertLevel } from '@/icm/constants';
import { CHANNELS, alertNotificationContent, channelFor, screenForNotification } from './policy';

export type NotificationPermission = 'granted' | 'denied' | 'undetermined' | 'unsupported';

// Show alerts as banners even while the app is open: the driver may be on another screen.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let channelsReady: Promise<unknown> | null = null;

/** Android 8+ needs channels before notifying, and Android 13+ won't ask for permission without one. */
function ensureChannels() {
  if (Platform.OS !== 'android') return Promise.resolve();
  channelsReady ??= Promise.all([
    Notifications.setNotificationChannelAsync(CHANNELS.urgent.id, {
      name: CHANNELS.urgent.name,
      description: 'Problems that need attention now, such as a trailer unplugged or a lamp out.',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 400, 200, 400],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }),
    Notifications.setNotificationChannelAsync(CHANNELS.warning.id, {
      name: CHANNELS.warning.name,
      description: 'Problems to check soon, such as a lamp not reporting.',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }),
    Notifications.setNotificationChannelAsync(CHANNELS.connection.id, {
      name: CHANNELS.connection.name,
      description: 'When the phone connects to a trailer or loses the connection.',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }),
  ]).catch((e) => {
    channelsReady = null;
    console.warn("Couldn't set up notification channels:", e);
  });
  return channelsReady;
}

function toPermission(result: Notifications.NotificationPermissionsStatus): NotificationPermission {
  if (Platform.OS === 'ios' && result.ios) {
    const { status } = result.ios;
    if (
      status === Notifications.IosAuthorizationStatus.AUTHORIZED ||
      status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
      status === Notifications.IosAuthorizationStatus.EPHEMERAL
    ) {
      return 'granted';
    }
    return status === Notifications.IosAuthorizationStatus.NOT_DETERMINED ? 'undetermined' : 'denied';
  }
  return result.granted ? 'granted' : result.status === 'undetermined' ? 'undetermined' : 'denied';
}

export async function getNotificationPermission(): Promise<NotificationPermission> {
  try {
    return toPermission(await Notifications.getPermissionsAsync());
  } catch (e) {
    console.warn("Couldn't read the notification permission:", e);
    return 'undetermined';
  }
}

/** Asks once; after the user answers, the system won't ask again and this returns their answer. */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  try {
    await ensureChannels();
    const current = await Notifications.getPermissionsAsync();
    if (toPermission(current) === 'granted' || !current.canAskAgain) return toPermission(current);
    return toPermission(
      await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } }),
    );
  } catch (e) {
    console.warn("Couldn't ask for notification permission:", e);
    return 'undetermined';
  }
}

/**
 * Shows one notification right away. Does nothing (no error) if notifications aren't allowed.
 * `sound: 'default'` is the phone's own notification sound: on iPhone it plays with the ringer on and
 * only vibrates with the silent switch on; on Android the channel's sound and the phone's mode apply.
 */
async function present(
  content: { title: string; body: string | null; data: Record<string, unknown> },
  channelId: string,
  priority: Notifications.AndroidNotificationPriority,
) {
  try {
    await ensureChannels();
    await Notifications.scheduleNotificationAsync({
      content: { ...content, sound: 'default', priority },
      trigger: Platform.OS === 'android' ? { channelId } : null,
    });
  } catch (e) {
    console.warn("Couldn't show the notification:", e);
  }
}

/** A trailer alert (D18). `mac` is the lamp, for alerts about one lamp, so a tap can open it. */
export function presentAlertNotification(
  level: AlertLevel,
  trailer: string | null,
  alertTitle: string,
  mac: string | null,
) {
  return present(
    { ...alertNotificationContent(level, trailer, alertTitle), data: { kind: 'alert', level, trailer, mac } },
    channelFor(level).id,
    level === 'WARNING' ? Notifications.AndroidNotificationPriority.HIGH : Notifications.AndroidNotificationPriority.MAX,
  );
}

/** The phone connected to a trailer, or lost the connection. */
export function presentConnectionNotification(
  kind: 'connected' | 'connection-lost',
  trailer: string,
  title: string,
  body: string | null,
) {
  return present(
    { title, body, data: { kind, trailer } },
    CHANNELS.connection.id,
    kind === 'connection-lost'
      ? Notifications.AndroidNotificationPriority.MAX
      : Notifications.AndroidNotificationPriority.HIGH,
  );
}

/**
 * Opens the screen a tapped notification is about: the lamp for a one-lamp alert, otherwise Home.
 * Also handles the tap that launched the app from closed. Only while signed in: the screens are
 * protected, and a tap before sign-in just opens the sign-in screen.
 */
export function useNotificationTaps(signedIn: boolean) {
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!signedIn || !response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    // Cleared so the same tap isn't handled again on the next render or app start.
    Notifications.clearLastNotificationResponse();
    router.push(screenForNotification(response.notification.request.content.data));
  }, [signedIn, response]);
}
