// The notification history: what happened with the trailer (connected, connection lost, alerts raised
// and cleared), newest first. Kept on this phone per account until the cloud alert history arrives
// with company accounts (HANDOFF 9.6, M5).
//
// The functions at the top are pure so they can be unit tested; the store below adds saving and
// subscribing.
import { useSyncExternalStore } from 'react';

import type { AlertLevel } from '@/icm/constants';
import { alertTitle } from '@/icm/describe';
import { sameAlert, type Alert, type AlertKey, type PairedLamp } from '@/icm/messages';
import { authStorage } from '@/lib/authStorage';

export type NotificationKind =
  | 'connected'
  | 'disconnected'
  | 'connection-lost'
  | 'connect-failed'
  | 'icm-outdated'
  | 'alert'
  | 'cleared'
  | 'silenced';

export type NotificationEntry = {
  id: string;
  kind: NotificationKind;
  /** Milliseconds since 1970, from the phone's clock. */
  at: number;
  /** The trailer (ICM) name, or null if not known yet. */
  trailer: string | null;
  title: string;
  body: string | null;
  /** Set for alerts, clears and silences. */
  level: AlertLevel | null;
  /** Set for alerts, clears and silences, to match them up. */
  alert: AlertKey | null;
};

export type NewNotification = Omit<NotificationEntry, 'id' | 'at' | 'body' | 'level' | 'alert'> &
  Partial<Pick<NotificationEntry, 'body' | 'level' | 'alert'>>;

/** Oldest entries are dropped past this. */
export const MAX_ENTRIES = 200;

export type History = { entries: NotificationEntry[]; lastReadAt: number };

export const emptyHistory: History = { entries: [], lastReadAt: 0 };

/** True while the newest entry about this alert on this trailer is the alert itself (not a clear). */
export function isAlertOpen(entries: NotificationEntry[], trailer: string | null, key: AlertKey) {
  const latest = entries.find(
    (e) => e.trailer === trailer && e.alert && sameAlert(e.alert, key) && (e.kind === 'alert' || e.kind === 'cleared'),
  );
  return latest?.kind === 'alert';
}

/**
 * Adds an entry, newest first. An alert that is already open on that trailer isn't added again, so
 * reconnecting (which reads ALERTS again) doesn't repeat it.
 */
export function addEntry(history: History, entry: NotificationEntry): History {
  if (entry.kind === 'alert' && entry.alert && isAlertOpen(history.entries, entry.trailer, entry.alert)) {
    return history;
  }
  return { ...history, entries: [entry, ...history.entries].slice(0, MAX_ENTRIES) };
}

export function unreadCount(history: History) {
  return history.entries.filter((e) => e.at > history.lastReadAt).length;
}

export function alertNotification(trailer: string | null, alert: Alert, lamps: PairedLamp[]): NewNotification {
  return { kind: 'alert', trailer, title: alertTitle(alert, lamps), level: alert.level, alert };
}

/** For CLEAR and SILENCED: the level comes from the alert as it was, when the app still has it. */
export function alertChangeNotification(
  kind: 'cleared' | 'silenced',
  trailer: string | null,
  key: AlertKey,
  alerts: Alert[],
  lamps: PairedLamp[],
): NewNotification {
  const known = alerts.find((a) => sameAlert(a, key));
  return {
    kind,
    trailer,
    title: `${kind === 'cleared' ? 'Cleared' : 'Silenced'}: ${alertTitle(key, lamps)}`,
    level: known?.level ?? null,
    alert: { type: key.type, mac: key.mac, detail: key.detail },
  };
}

function parse(text: string | null | undefined): History {
  if (!text) return emptyHistory;
  try {
    const value = JSON.parse(text) as Partial<History>;
    if (!Array.isArray(value.entries)) return emptyHistory;
    return { entries: value.entries.slice(0, MAX_ENTRIES), lastReadAt: Number(value.lastReadAt) || 0 };
  } catch {
    return emptyHistory;
  }
}

// ---- Store, saved per account ----

const storageKey = (account: string) => `notifications.${account}`;
const cache = new Map<string, History>();
const listeners = new Set<() => void>();
let counter = 0;

export function getHistory(account: string): History {
  let history = cache.get(account);
  if (!history) {
    history = parse(authStorage?.getItem(storageKey(account)));
    cache.set(account, history);
  }
  return history;
}

function save(account: string, history: History) {
  cache.set(account, history);
  try {
    authStorage?.setItem(storageKey(account), JSON.stringify(history));
  } catch (e) {
    console.warn("Couldn't save notification history:", e);
  }
  listeners.forEach((listener) => listener());
}

/** Returns true if it was added (false for an alert that's already open, e.g. after reconnecting). */
export function recordNotification(account: string, notification: NewNotification): boolean {
  const entry: NotificationEntry = {
    body: null,
    level: null,
    alert: null,
    ...notification,
    at: Date.now(),
    id: `${Date.now().toString(36)}-${(counter++).toString(36)}`,
  };
  const before = getHistory(account);
  const after = addEntry(before, entry);
  if (after === before) return false;
  save(account, after);
  return true;
}

export function markAllRead(account: string) {
  const history = getHistory(account);
  const newest = history.entries[0]?.at ?? 0;
  if (newest > history.lastReadAt) save(account, { ...history, lastReadAt: newest });
}

export function clearHistory(account: string) {
  save(account, { entries: [], lastReadAt: Date.now() });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The account's history; empty when signed out. */
export function useNotificationHistory(account: string | null | undefined) {
  return useSyncExternalStore(subscribe, () => (account ? getHistory(account) : emptyHistory));
}
