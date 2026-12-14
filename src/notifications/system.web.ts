// Web: expo-notifications supports only Android and iOS. Web is for admins (D33); alerts show in the
// app and in the notification history only.
import type { AlertLevel } from '@/icm/constants';

export type NotificationPermission = 'granted' | 'denied' | 'undetermined' | 'unsupported';

export async function getNotificationPermission(): Promise<NotificationPermission> {
  return 'unsupported';
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  return 'unsupported';
}

export async function presentAlertNotification(
  _level: AlertLevel,
  _trailer: string | null,
  _alertTitle: string,
  _mac: string | null,
) {}

export async function presentConnectionNotification(
  _kind: 'connected' | 'connection-lost',
  _trailer: string,
  _title: string,
  _body: string | null,
) {}

export function useNotificationTaps(_signedIn: boolean) {}
