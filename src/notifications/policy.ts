// Which alerts put a notification on the phone (HANDOFF D18). Pure so it can be unit tested.
import type { AlertLevel } from '@/icm/constants';

/** Android notification channels. Users can tune each one in the phone's settings. */
export const CHANNELS = {
  urgent: { id: 'urgent-alerts', name: 'Critical and urgent alerts' },
  warning: { id: 'warning-alerts', name: 'Warning alerts' },
  connection: { id: 'trailer-connection', name: 'Trailer connection' },
} as const;

/** CRITICAL and URGENT always notify; WARNING unless muted; INFO never. */
export function shouldNotify(level: AlertLevel | null, warningAlerts: boolean) {
  if (level === 'CRITICAL' || level === 'URGENT') return true;
  if (level === 'WARNING') return warningAlerts;
  return false;
}

export function channelFor(level: AlertLevel) {
  return level === 'WARNING' ? CHANNELS.warning : CHANNELS.urgent;
}

/** What a notification carries so a tap can open the right screen. */
export type NotificationData = {
  kind?: unknown;
  /** Set for alerts about one lamp. */
  mac?: unknown;
};

/** The screen a tapped notification opens: the lamp for a one-lamp alert, otherwise Home (active alerts). */
export function screenForNotification(data: NotificationData | null | undefined) {
  if (data?.kind === 'alert' && typeof data.mac === 'string' && data.mac) {
    return { pathname: '/lamp/[mac]', params: { mac: data.mac } } as const;
  }
  return '/' as const;
}

const LEVEL_WORD: Record<AlertLevel, string> = {
  CRITICAL: 'Critical',
  URGENT: 'Urgent',
  WARNING: 'Warning',
  INFO: 'Info',
};

/** Notification title and body, e.g. "Critical · Trailer 12" / "Left tail light: lost power…". */
export function alertNotificationContent(level: AlertLevel, trailer: string | null, alertTitle: string) {
  return {
    title: trailer ? `${LEVEL_WORD[level]} · ${trailer}` : `${LEVEL_WORD[level]} alert`,
    body: alertTitle,
  };
}
