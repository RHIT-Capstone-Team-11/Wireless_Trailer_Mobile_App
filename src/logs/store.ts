// Saved on this phone until the cloud tables exist (HANDOFF 6.1: log_cursors, trip_clock). Keyed by
// ICM serial, so they follow the trailer, not the phone's Bluetooth ID.
import type { Mac } from '@/icm/messages';
import type { TripClock } from '@/icm/records';
import { authStorage } from '@/lib/authStorage';

const cursorKey = (serial: Mac, lamp: Mac) => `logs.cursor.${serial}.${lamp}`;
const clockKey = (serial: Mac) => `logs.tripclock.${serial}`;

/** The last record downloaded from this lamp, or null if none yet. */
export function getLogCursor(serial: Mac, lamp: Mac): number | null {
  const value = authStorage?.getItem(cursorKey(serial, lamp));
  return value && /^\d+$/.test(value) ? Number(value) : null;
}

export function setLogCursor(serial: Mac, lamp: Mac, lastRecord: number) {
  authStorage?.setItem(cursorKey(serial, lamp), String(lastRecord));
}

type SavedTrip = { trip: number; uptimeS: number; utc: string };

/** Each trip's real start time, from TIME replies (protocol 10.4). */
export function getTripClock(serial: Mac): TripClock {
  const clock: TripClock = new Map();
  try {
    const saved = JSON.parse(authStorage?.getItem(clockKey(serial)) ?? '[]') as SavedTrip[];
    for (const t of saved) clock.set(t.trip, { uptimeS: t.uptimeS, utc: new Date(t.utc) });
  } catch {
    // Unreadable: start again.
  }
  return clock;
}

/** Records one TIME reply: at `utc` the ICM had been on for `uptimeS` in trip `trip`. Keeps the latest 200 trips. */
export function saveTripTime(serial: Mac, trip: number, uptimeS: number, utc: Date) {
  if (trip === 0) return;
  const clock = getTripClock(serial);
  clock.set(trip, { uptimeS, utc });
  const saved: SavedTrip[] = [...clock.entries()]
    .sort(([a], [b]) => b - a)
    .slice(0, 200)
    .map(([t, v]) => ({ trip: t, uptimeS: v.uptimeS, utc: v.utc.toISOString() }));
  authStorage?.setItem(clockKey(serial), JSON.stringify(saved));
}
