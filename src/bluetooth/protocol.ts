// The text protocol between the app and the in-cab module (ICM). Spec: docs/ble-protocol.md.
// Pure functions only, so it can be tested without Bluetooth.

/** Truck signals a lamp can follow. */
export type Signal = 'RUN' | 'LEFT' | 'RIGHT' | 'BACKUP';
/** OTM lamp outputs that can report a fault. STOP is the shared stop/turn output. */
export type Output = 'RUN' | 'STOP' | 'BACKUP';
export type AlertLevel = 'CRITICAL' | 'URGENT' | 'WARNING';

export const SIGNALS: Signal[] = ['RUN', 'LEFT', 'RIGHT', 'BACKUP'];
const OUTPUTS: Output[] = ['RUN', 'STOP', 'BACKUP'];
const ALERT_LEVELS: AlertLevel[] = ['CRITICAL', 'URGENT', 'WARNING'];
const MAC_PATTERN = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;

/** One on-trailer module (one lamp). Fields are null until the ICM first reports them. */
export type Otm = {
  mac: string;
  label: string;
  signals: Signal[];
  online: boolean;
  /** Signal strength at the ICM, in dBm. */
  rssi: number | null;
  feedA: boolean | null;
  feedB: boolean | null;
  faults: Output[];
  supercapMv: number | null;
  firmware: string | null;
};

export type Alert = { level: AlertLevel; code: string; mac: string | null; detail: string };

export type IcmEvent =
  | { type: 'paired'; mac: string; signals: Signal[]; online: boolean; label: string }
  | { type: 'listEnd' }
  | { type: 'status'; mac: string; fields: Map<string, string> }
  | { type: 'lights'; on: Signal[] }
  | { type: 'alert'; alert: Alert }
  | { type: 'clear'; code: string; mac: string | null }
  | { type: 'found' | 'lost'; mac: string }
  | { type: 'result'; ok: boolean; target: string }
  | { type: 'error'; message: string };

// ---- Bytes <-> text ----
// Written by hand because Hermes doesn't reliably have TextDecoder.

export function encodeUtf8(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
  }
  return bytes;
}

export function decodeUtf8(bytes: ArrayLike<number>): string {
  let text = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    const extra = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : 0;
    let code = extra === 0 ? b : b & (0x3f >> extra);
    for (let k = 1; k <= extra; k++) code = (code << 6) | ((bytes[i + k] ?? 0) & 0x3f);
    text += b >= 0x80 && extra === 0 ? '�' : String.fromCodePoint(code);
    i += extra + 1;
  }
  return text;
}

/**
 * Joins notifications back into lines. The ICM ends every message with \n and may split a long one
 * across notifications, so a partial line is held until the rest arrives.
 */
export function createLineReader(onLine: (line: string) => void) {
  let pending: number[] = [];
  return (chunk: ArrayLike<number>) => {
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] === 0x0a) {
        const line = decodeUtf8(pending).replace(/\r$/, '');
        pending = [];
        if (line.trim()) onLine(line);
      } else {
        pending.push(chunk[i]);
        // A line this long means a lost \n; drop it rather than grow forever.
        if (pending.length > 1024) pending = [];
      }
    }
  };
}

// ---- Parsing ICM -> app ----

function parseMac(word: string | undefined): string | null {
  const mac = word?.toUpperCase();
  return mac && MAC_PATTERN.test(mac) ? mac : null;
}

function parseList<T extends string>(word: string | undefined, allowed: T[]): T[] {
  if (!word || word === '-') return [];
  return word
    .toUpperCase()
    .split(',')
    .filter((item): item is T => (allowed as string[]).includes(item));
}

/** Parses one line from the ICM. Returns null for anything malformed or unknown, which the app ignores. */
export function parseEvent(line: string): IcmEvent | null {
  const words = line.trim().split(/\s+/);
  const [command, a, b, c] = words;
  const rest = (n: number) => words.slice(n).join(' ');

  switch (command?.toUpperCase()) {
    case 'PAIRED': {
      const mac = parseMac(a);
      if (!mac || (c !== 'online' && c !== 'offline')) return null;
      return { type: 'paired', mac, signals: parseList(b, SIGNALS), online: c === 'online', label: rest(4) };
    }
    case 'STAT': {
      const mac = parseMac(a);
      if (!mac) return null;
      const fields = new Map<string, string>();
      for (const word of words.slice(2)) {
        const eq = word.indexOf('=');
        if (eq > 0) fields.set(word.slice(0, eq).toLowerCase(), word.slice(eq + 1));
      }
      return { type: 'status', mac, fields };
    }
    case 'LIGHTS':
      return { type: 'lights', on: parseList(a, SIGNALS) };
    case 'ALERT': {
      const level = a?.toUpperCase() as AlertLevel;
      if (!ALERT_LEVELS.includes(level) || !b) return null;
      return { type: 'alert', alert: { level, code: b.toUpperCase(), mac: parseMac(c), detail: rest(4) } };
    }
    case 'CLEAR':
      return a ? { type: 'clear', code: a.toUpperCase(), mac: parseMac(b) } : null;
    case 'FOUND':
    case 'LOST': {
      const mac = parseMac(a);
      return mac ? { type: command.toUpperCase() === 'FOUND' ? 'found' : 'lost', mac } : null;
    }
    case 'OK':
      if (a?.toUpperCase() === 'LIST') return { type: 'listEnd' };
      return a ? { type: 'result', ok: true, target: a.toUpperCase() } : null;
    case 'FAIL':
      return a ? { type: 'result', ok: false, target: a.toUpperCase() } : null;
    case 'ERR':
      return { type: 'error', message: rest(1) };
    default:
      return null;
  }
}

// ---- Building app -> ICM commands ----

export const commands = {
  list: () => 'LIST',
  /** The ICM uses this to timestamp OTM logs. */
  time: (date = new Date()) => `TIME ${Math.floor(date.getTime() / 1000)}`,
  /** Stops the alarm that's sounding, like the ICM's button. Alerts stay listed until they clear. */
  silence: () => 'SILENCE',
};

// ---- Trailer state ----

export type TrailerState = {
  otms: Otm[];
  /** False until the first full LIST reply arrives. */
  listLoaded: boolean;
  /** Truck signals that are on right now, or null before the ICM reports them. */
  lights: Signal[] | null;
  alerts: Alert[];
  /** PAIRED lines collected until OK LIST, so a module removed on the ICM disappears. Internal. */
  pendingList: Otm[] | null;
};

export const initialTrailerState: TrailerState = {
  otms: [],
  listLoaded: false,
  lights: null,
  alerts: [],
  pendingList: null,
};

function blankOtm(mac: string): Otm {
  return {
    mac,
    label: '',
    signals: [],
    online: false,
    rssi: null,
    feedA: null,
    feedB: null,
    faults: [],
    supercapMv: null,
    firmware: null,
  };
}

function applyStatus(otm: Otm, fields: Map<string, string>): Otm {
  const next = { ...otm };
  const int = (key: string) => {
    const n = Number.parseInt(fields.get(key) ?? '', 10);
    return Number.isFinite(n) ? n : undefined;
  };
  const link = fields.get('link');
  if (link === 'online' || link === 'offline') next.online = link === 'online';
  next.rssi = int('rssi') ?? next.rssi;
  const feeds = fields.get('feeds')?.toUpperCase();
  if (feeds !== undefined) {
    next.feedA = feeds.includes('A');
    next.feedB = feeds.includes('B');
  }
  if (fields.has('fault')) next.faults = parseList(fields.get('fault'), OUTPUTS);
  next.supercapMv = int('cap') ?? next.supercapMv;
  next.firmware = fields.get('fw') ?? next.firmware;
  return next;
}

const sameAlert = (x: { code: string; mac: string | null }, y: { code: string; mac: string | null }) =>
  x.code === y.code && x.mac === y.mac;

export function applyEvent(state: TrailerState, event: IcmEvent): TrailerState {
  switch (event.type) {
    case 'paired': {
      const existing = state.otms.find((otm) => otm.mac === event.mac) ?? blankOtm(event.mac);
      const otm = { ...existing, label: event.label, signals: event.signals, online: event.online };
      const pendingList = [...(state.pendingList ?? []).filter((o) => o.mac !== otm.mac), otm];
      const otms = state.otms.some((o) => o.mac === otm.mac)
        ? state.otms.map((o) => (o.mac === otm.mac ? otm : o))
        : [...state.otms, otm];
      return { ...state, otms, pendingList };
    }
    case 'listEnd':
      return { ...state, otms: state.pendingList ?? [], listLoaded: true, pendingList: null };
    case 'status': {
      // Status for a module not in the list yet (e.g. STAT arrived before LIST) still gets shown.
      const known = state.otms.some((otm) => otm.mac === event.mac);
      const otms = known ? state.otms : [...state.otms, blankOtm(event.mac)];
      return { ...state, otms: otms.map((otm) => (otm.mac === event.mac ? applyStatus(otm, event.fields) : otm)) };
    }
    case 'lights':
      return { ...state, lights: event.on };
    case 'alert':
      return { ...state, alerts: [...state.alerts.filter((a) => !sameAlert(a, event.alert)), event.alert] };
    case 'clear':
      return { ...state, alerts: state.alerts.filter((a) => !sameAlert(a, event)) };
    default:
      return state;
  }
}
