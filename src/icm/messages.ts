// Text messages between the app and the ICM: docs/app_protocol.md sections 5–9.
// Pure functions only, so every message can be unit tested.

import {
  ALERT_LEVELS,
  LABEL_MAX,
  MAX_MESSAGE_BYTES,
  NAME_MAX,
  OUTPUTS,
  SIGNALS,
  SOUNDS,
  type AlertLevel,
  type AlertType,
  type ErrReason,
  type FailReason,
  type Output,
  type Signal,
  type Sound,
} from './constants';

// ---- Shared field types ----

export type Mac = string;

/** One alert is identified by type + MAC + detail (section 8.1). */
export type AlertKey = { type: AlertType; mac: Mac | null; detail: string | null };

export type Alert = AlertKey & { level: AlertLevel; ageS: number; sound: Sound };

export type PairedLamp = { mac: Mac; signals: Signal[]; online: boolean; label: string };

export type LampStatus = {
  mac: Mac;
  online: boolean;
  /** dBm at the ICM; null if never heard. */
  rssi: number | null;
  feedA: boolean;
  feedB: boolean;
  faults: Output[];
  capMv: number;
  firmware: string | null;
  ageS: number;
};

// ---- Commands (section 6) ----

export type Command =
  | { type: 'VERSION' }
  | { type: 'TIME'; utcSeconds: number }
  | { type: 'NAME'; name: string }
  | { type: 'LIST' }
  | { type: 'REMOVE'; mac: Mac }
  | { type: 'REMOVE ALL' }
  | { type: 'LABEL'; mac: Mac; signals: Signal[]; label: string }
  | { type: 'FLASH'; mac: Mac }
  | { type: 'FLASH STOP' }
  | { type: 'PAIR START' }
  | { type: 'DONE' }
  | { type: 'PAIR CANCEL' }
  | { type: 'ALERTS' }
  | { type: 'SILENCE'; alert: AlertKey }
  | { type: 'STATUS' }
  | { type: 'STATUS ON' }
  | { type: 'STATUS OFF' }
  | { type: 'LOG'; mac: Mac; from: number }
  | { type: 'LOG CANCEL' }
  | { type: 'UPDATE START'; target: 'ICM' | 'OTM'; size: number; sha256: string; version: string }
  | { type: 'UPDATE STATUS' }
  | { type: 'UPDATE FINISH' }
  | { type: 'UPDATE INSTALL' }
  | { type: 'UPDATE RETRY' }
  | { type: 'UPDATE CANCEL' };

const dash = (value: string | null) => value ?? '-';

/** Signals in protocol order, comma-separated (section 5.4). */
export function formatSignals(signals: readonly Signal[]) {
  const list = SIGNALS.filter((s) => signals.includes(s));
  return list.length ? list.join(',') : '-';
}

export function formatCommand(command: Command): string {
  switch (command.type) {
    case 'TIME':
      return `TIME ${Math.floor(command.utcSeconds)}`;
    case 'NAME':
      return `NAME ${command.name}`;
    case 'REMOVE':
      return `REMOVE ${command.mac}`;
    case 'LABEL':
      return `LABEL ${command.mac} ${formatSignals(command.signals)} ${command.label}`;
    case 'FLASH':
      return `FLASH ${command.mac}`;
    case 'SILENCE':
      return `SILENCE ${alertKeyText(command.alert)}`;
    case 'LOG':
      return `LOG ${command.mac} FROM ${command.from}`;
    case 'UPDATE START':
      return `UPDATE START ${command.target} ${command.size} ${command.sha256} ${command.version}`;
    default:
      return command.type;
  }
}

export function alertKeyText({ type, mac, detail }: AlertKey) {
  return `${type} ${dash(mac)} ${dash(detail)}`;
}

export function sameAlert(a: AlertKey, b: AlertKey) {
  return a.type === b.type && a.mac === b.mac && a.detail === b.detail;
}

// ---- Text fields (section 5.3) ----

const TEXT_CHARS = /^[A-Za-z0-9 \-'/&]*$/;

/** Removes characters the ICM doesn't accept, for filtering input as the user types. */
export function filterTextInput(text: string, max: number) {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[^A-Za-z0-9 \-'/&]/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ /, '')
    .slice(0, max);
}

/** Null when valid, otherwise a message for the user. */
function validateText(text: string, max: number, what: string): string | null {
  if (text.length === 0) return `Enter a ${what}.`;
  if (text.length > max) return `Use ${max} characters or fewer.`;
  if (!TEXT_CHARS.test(text)) return "Use letters, numbers, spaces and - ' / & only.";
  if (text !== text.trim()) return 'Remove the space at the start or end.';
  if (text.includes('  ')) return 'Use single spaces only.';
  return null;
}

export const validateLabel = (label: string) => validateText(label, LABEL_MAX, 'label');
export const validateName = (name: string) => validateText(name, NAME_MAX, 'name');

/** Null when the ICM will accept this signal set, otherwise a message (section 5.4). */
export function validateSignals(signals: readonly Signal[]): string | null {
  if (signals.length === 0) return 'Choose at least one signal.';
  if (signals.includes('BACKUP')) return 'Backup is not implemented yet.';
  if (signals.includes('LEFT') && signals.includes('RIGHT')) return 'A lamp can follow left or right, not both.';
  return null;
}

/** Messages are printable ASCII, at most 128 bytes (section 5.1). ASCII is one byte per character. */
export function isSendable(text: string) {
  return text.length <= MAX_MESSAGE_BYTES && /^[\x20-\x7e]*$/.test(text);
}

// ---- Incoming lines (sections 6–9) ----

export type Incoming =
  // Replies
  | { kind: 'version'; firmware: string; protocol: number; serial: Mac }
  | { kind: 'okTime'; trip: number; uptimeS: number }
  | { kind: 'ok'; what: string } // OK NAME, OK PAIR, OK DONE, OK CANCEL, OK SILENCE, OK STATUS, OK VERIFIED, OK INSTALL, OK ALL, OK FLASH STOP
  | { kind: 'okFlash'; mac: Mac }
  | { kind: 'okLamp'; mac: Mac; notReached: boolean }
  | { kind: 'okUpdate'; bytesHave: number }
  | { kind: 'fail'; mac: Mac | null; reason: FailReason }
  | { kind: 'err'; command: string; reason: ErrReason }
  | { kind: 'listHeader'; count: number }
  | { kind: 'paired'; lamp: PairedLamp }
  | { kind: 'alertsHeader'; count: number }
  | { kind: 'statusHeader'; count: number }
  | { kind: 'logHeader'; mac: Mac; count: number; bytes: number; firstRecord: number }
  // Lines that can be reply lines or events
  | { kind: 'alert'; alert: Alert }
  | { kind: 'status'; status: LampStatus }
  // Events
  | { kind: 'found'; mac: Mac; rssi: number }
  | { kind: 'lost'; mac: Mac }
  | { kind: 'pairEnded'; reason: string }
  | { kind: 'clear'; key: AlertKey }
  | { kind: 'silenced'; key: AlertKey }
  | { kind: 'logEnd'; mac: Mac; lastRecord: number; crc32: number }
  | { kind: 'updateProgress'; mac: Mac; percent: number }
  | { kind: 'updateDone'; mac: Mac; ok: boolean; reason: string | null }
  | { kind: 'updateSummary'; ok: number; failed: number }
  | { kind: 'updateRebooting' };

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const isMac = (word: string | undefined): word is string => !!word && MAC.test(word);
const optMac = (word: string | undefined) => (word === '-' ? null : isMac(word) ? word : undefined);
const optText = (word: string | undefined) => (word === undefined ? undefined : word === '-' ? null : word);

function int(word: string | undefined) {
  return word !== undefined && /^-?\d+$/.test(word) ? Number(word) : undefined;
}

function list<T extends string>(word: string | undefined, allowed: readonly T[]): T[] | undefined {
  if (word === '-') return [];
  if (!word) return undefined;
  const items = word.split(',');
  return items.every((item) => (allowed as readonly string[]).includes(item)) ? (items as T[]) : undefined;
}

function parseAlertKey(words: string[]): AlertKey | null {
  const [type, macWord, detailWord] = words;
  const mac = optMac(macWord);
  const detail = optText(detailWord);
  if (!type || mac === undefined || detail === undefined) return null;
  return { type, mac, detail };
}

function parseStatus(w: string[]): LampStatus | null {
  // STATUS <MAC> <ONLINE|OFFLINE> <RSSI> <FEEDS> <FAULTS> <CAP_MV> <FW> <AGE_S>
  const [, mac, link, rssiWord, feeds, faultsWord, capWord, fw, ageWord] = w;
  const rssi = rssiWord === '-' ? null : int(rssiWord);
  const faults = list(faultsWord, OUTPUTS);
  const capMv = int(capWord);
  const ageS = int(ageWord);
  if (
    w.length !== 9 ||
    !isMac(mac) ||
    (link !== 'ONLINE' && link !== 'OFFLINE') ||
    rssi === undefined ||
    !/^(AB|A|B|-)$/.test(feeds) ||
    !faults ||
    capMv === undefined ||
    ageS === undefined
  ) {
    return null;
  }
  return {
    mac,
    online: link === 'ONLINE',
    rssi,
    feedA: feeds.includes('A'),
    feedB: feeds.includes('B'),
    faults,
    capMv,
    firmware: fw === '-' ? null : fw,
    ageS,
  };
}

/** Parses one message from the ICM. Returns null for anything malformed or unknown. */
export function parseIncoming(line: string): Incoming | null {
  const w = line.split(' ');
  const [k, a, b, c] = w;
  const rest = (n: number) => w.slice(n).join(' ');

  switch (k) {
    case 'VERSION': {
      const protocol = int(b);
      return w.length === 4 && a && protocol !== undefined && isMac(c)
        ? { kind: 'version', firmware: a, protocol, serial: c }
        : null;
    }
    case 'OK': {
      if (a === 'TIME') {
        const trip = int(b);
        const uptimeS = int(c);
        return trip !== undefined && uptimeS !== undefined && w.length === 4 ? { kind: 'okTime', trip, uptimeS } : null;
      }
      if (a === 'FLASH' && isMac(b) && w.length === 3) return { kind: 'okFlash', mac: b };
      if (a === 'UPDATE') {
        const bytesHave = int(b);
        return bytesHave !== undefined && w.length === 3 ? { kind: 'okUpdate', bytesHave } : null;
      }
      if (isMac(a)) {
        if (w.length === 2) return { kind: 'okLamp', mac: a, notReached: false };
        if (w.length === 3 && b === 'NOT_REACHED') return { kind: 'okLamp', mac: a, notReached: true };
        return null;
      }
      return a ? { kind: 'ok', what: rest(1) } : null;
    }
    case 'FAIL': {
      const mac = optMac(a);
      return w.length === 3 && mac !== undefined && b ? { kind: 'fail', mac, reason: b } : null;
    }
    case 'ERR':
      // ERR <COMMAND> <REASON>. Reason is the last word, so a two-word command name still parses.
      return w.length >= 3 ? { kind: 'err', command: w.slice(1, -1).join(' '), reason: w[w.length - 1] } : null;
    case 'LIST': {
      const count = int(a);
      return count !== undefined && w.length === 2 ? { kind: 'listHeader', count } : null;
    }
    case 'PAIRED': {
      const signals = list(b, SIGNALS);
      const label = rest(4);
      return isMac(a) && signals && (c === 'ONLINE' || c === 'OFFLINE') && label
        ? { kind: 'paired', lamp: { mac: a, signals, online: c === 'ONLINE', label } }
        : null;
    }
    case 'ALERTS': {
      const count = int(a);
      return count !== undefined && w.length === 2 ? { kind: 'alertsHeader', count } : null;
    }
    case 'ALERT': {
      // ALERT <LEVEL> <TYPE> <MAC|-> <DETAIL|-> <AGE_S> <SOUND>
      const key = parseAlertKey(w.slice(2, 5));
      const ageS = int(w[5]);
      const sound = w[6] as Sound;
      if (
        w.length !== 7 ||
        !(ALERT_LEVELS as readonly string[]).includes(a) ||
        !key ||
        ageS === undefined ||
        !SOUNDS.includes(sound)
      ) {
        return null;
      }
      return { kind: 'alert', alert: { ...key, level: a as AlertLevel, ageS, sound } };
    }
    case 'STATUS': {
      if (w.length === 2) {
        const count = int(a);
        return count !== undefined ? { kind: 'statusHeader', count } : null;
      }
      const status = parseStatus(w);
      return status ? { kind: 'status', status } : null;
    }
    case 'LOG': {
      if (a === 'END') {
        const lastRecord = int(c);
        const crc = w[4];
        return w.length === 5 && isMac(b) && lastRecord !== undefined && /^[0-9A-Fa-f]{8}$/.test(crc ?? '')
          ? { kind: 'logEnd', mac: b, lastRecord, crc32: Number.parseInt(crc, 16) }
          : null;
      }
      const count = int(b);
      const bytes = int(c);
      const firstRecord = int(w[4]);
      return w.length === 5 && isMac(a) && count !== undefined && bytes !== undefined && firstRecord !== undefined
        ? { kind: 'logHeader', mac: a, count, bytes, firstRecord }
        : null;
    }
    case 'FOUND': {
      const rssi = int(b);
      return w.length === 3 && isMac(a) && rssi !== undefined ? { kind: 'found', mac: a, rssi } : null;
    }
    case 'LOST':
      return w.length === 2 && isMac(a) ? { kind: 'lost', mac: a } : null;
    case 'PAIR':
      return a === 'ENDED' && b && w.length === 3 ? { kind: 'pairEnded', reason: b } : null;
    case 'CLEAR':
    case 'SILENCED': {
      const key = w.length === 4 ? parseAlertKey(w.slice(1)) : null;
      return key ? { kind: k === 'CLEAR' ? 'clear' : 'silenced', key } : null;
    }
    case 'UPDATE': {
      if (a === 'PROGRESS') {
        const percent = int(c);
        return w.length === 4 && isMac(b) && percent !== undefined ? { kind: 'updateProgress', mac: b, percent } : null;
      }
      if (a === 'DONE' && isMac(b)) {
        if (c === 'OK' && w.length === 4) return { kind: 'updateDone', mac: b, ok: true, reason: null };
        if (c === 'FAIL' && w.length === 5) return { kind: 'updateDone', mac: b, ok: false, reason: w[4] };
        return null;
      }
      if (a === 'SUMMARY') {
        const ok = int(b);
        const failed = int(c);
        return w.length === 4 && ok !== undefined && failed !== undefined ? { kind: 'updateSummary', ok, failed } : null;
      }
      return a === 'REBOOTING' && w.length === 2 ? { kind: 'updateRebooting' } : null;
    }
    default:
      return null;
  }
}

/**
 * Whether a line is an event rather than a reply to the command in flight (section 5.2).
 * ALERT and STATUS lines are events unless the client is collecting them for an ALERTS/STATUS reply.
 */
export function isEvent(message: Incoming) {
  switch (message.kind) {
    case 'found':
    case 'lost':
    case 'pairEnded':
    case 'clear':
    case 'silenced':
    case 'logEnd':
    case 'updateProgress':
    case 'updateDone':
    case 'updateSummary':
    case 'updateRebooting':
    case 'alert':
    case 'status':
      return true;
    case 'fail':
      return message.reason === 'NOT_SELECTED';
    default:
      return false;
  }
}
