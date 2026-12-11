// The pure functions don't touch storage; this keeps expo-sqlite out of the test.
jest.mock('@/lib/authStorage', () => ({ authStorage: undefined }));

import type { Alert, PairedLamp } from '@/icm/messages';
import {
  addEntry,
  alertChangeNotification,
  alertNotification,
  emptyHistory,
  isAlertOpen,
  MAX_ENTRIES,
  unreadCount,
  type History,
  type NewNotification,
  type NotificationEntry,
} from '@/notifications/history';

const LAMPS: PairedLamp[] = [{ mac: '11:22:33:44:55:01', signals: ['RUN', 'LEFT'], online: true, label: 'Left tail' }];
const FAULT: Alert = {
  type: 'LAMP_FAULT',
  mac: '11:22:33:44:55:01',
  detail: 'STOP_TURN',
  level: 'URGENT',
  ageS: 3,
  sound: 'ON',
};

let clock = 1000;
function entry(n: NewNotification): NotificationEntry {
  clock += 1000;
  return { body: null, level: null, alert: null, ...n, at: clock, id: String(clock) };
}

describe('notification history', () => {
  it('words an alert with the lamp label and level', () => {
    const n = alertNotification('Trailer 3', FAULT, LAMPS);
    expect(n).toMatchObject({ kind: 'alert', title: 'Left tail: stop/turn lamp fault', level: 'URGENT' });
  });

  it('words a clear with the level of the alert it clears', () => {
    const n = alertChangeNotification('cleared', 'Trailer 3', FAULT, [FAULT], LAMPS);
    expect(n).toMatchObject({ title: 'Cleared: Left tail: stop/turn lamp fault', level: 'URGENT' });
    expect(n.alert).toEqual({ type: 'LAMP_FAULT', mac: FAULT.mac, detail: 'STOP_TURN' });
  });

  it('adds newest first', () => {
    let h: History = emptyHistory;
    h = addEntry(h, entry({ kind: 'connected', trailer: 'T', title: 'Connected to T' }));
    h = addEntry(h, entry({ kind: 'connection-lost', trailer: 'T', title: 'Lost connection to T' }));
    expect(h.entries.map((e) => e.kind)).toEqual(['connection-lost', 'connected']);
  });

  it("doesn't repeat an alert that is still open, but does after it clears", () => {
    let h: History = emptyHistory;
    h = addEntry(h, entry(alertNotification('T', FAULT, LAMPS)));
    const again = addEntry(h, entry(alertNotification('T', FAULT, LAMPS)));
    expect(again).toBe(h);
    expect(isAlertOpen(h.entries, 'T', FAULT)).toBe(true);

    h = addEntry(h, entry(alertChangeNotification('cleared', 'T', FAULT, [FAULT], LAMPS)));
    expect(isAlertOpen(h.entries, 'T', FAULT)).toBe(false);
    h = addEntry(h, entry(alertNotification('T', FAULT, LAMPS)));
    expect(h.entries.filter((e) => e.kind === 'alert')).toHaveLength(2);
  });

  it('keeps alerts on different trailers apart', () => {
    let h: History = emptyHistory;
    h = addEntry(h, entry(alertNotification('T1', FAULT, LAMPS)));
    h = addEntry(h, entry(alertNotification('T2', FAULT, LAMPS)));
    expect(h.entries).toHaveLength(2);
  });

  it('a silence keeps the alert open', () => {
    let h: History = emptyHistory;
    h = addEntry(h, entry(alertNotification('T', FAULT, LAMPS)));
    h = addEntry(h, entry(alertChangeNotification('silenced', 'T', FAULT, [FAULT], LAMPS)));
    expect(isAlertOpen(h.entries, 'T', FAULT)).toBe(true);
  });

  it(`keeps at most ${MAX_ENTRIES}`, () => {
    let h: History = emptyHistory;
    for (let i = 0; i < MAX_ENTRIES + 5; i++) h = addEntry(h, entry({ kind: 'connected', trailer: 'T', title: `${i}` }));
    expect(h.entries).toHaveLength(MAX_ENTRIES);
    expect(h.entries[0].title).toBe(`${MAX_ENTRIES + 4}`);
  });

  it('counts entries newer than the last read time', () => {
    let h: History = emptyHistory;
    h = addEntry(h, entry({ kind: 'connected', trailer: 'T', title: 'a' }));
    h = { ...h, lastReadAt: h.entries[0].at };
    h = addEntry(h, entry({ kind: 'connection-lost', trailer: 'T', title: 'b' }));
    expect(unreadCount(h)).toBe(1);
  });
});
