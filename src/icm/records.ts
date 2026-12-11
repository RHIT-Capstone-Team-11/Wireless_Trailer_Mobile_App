// 16-byte lamp log records (docs/app_protocol.md section 10.3) and CSV export (HANDOFF section 9.8).

import type { Output } from './constants';

export const RECORD_BYTES = 16;

type RecordBase = { record: number; trip: number; uptimeS: number };

export type LogRecord =
  | (RecordBase & { type: 'event'; code: number; detail: number })
  | (RecordBase & {
      type: 'status';
      feedA: boolean;
      feedB: boolean;
      faults: Output[];
      capMv: number;
      /** ICM packets at the lamp, dBm. */
      rssi: number;
    })
  | (RecordBase & { type: 'unknown'; typeByte: number });

export function decodeRecord(bytes: Uint8Array): LogRecord {
  const view = new DataView(bytes.buffer, bytes.byteOffset, RECORD_BYTES);
  const base = { record: view.getUint32(1, true), trip: view.getUint16(5, true), uptimeS: view.getUint32(7, true) };
  if (bytes[0] === 0x01) return { ...base, type: 'event', code: bytes[11], detail: bytes[12] };
  if (bytes[0] === 0x02) {
    const flags = bytes[11];
    const faults: Output[] = [];
    if (flags & 0x04) faults.push('RUN');
    if (flags & 0x08) faults.push('STOP_TURN');
    if (flags & 0x10) faults.push('BACKUP');
    return {
      ...base,
      type: 'status',
      feedA: !!(flags & 0x01),
      feedB: !!(flags & 0x02),
      faults,
      capMv: view.getUint16(12, true),
      rssi: view.getInt8(14),
    };
  }
  return { ...base, type: 'unknown', typeByte: bytes[0] };
}

/** Splits a transfer into records; a partial record at the end is ignored. */
export function decodeRecords(bytes: Uint8Array): LogRecord[] {
  const records: LogRecord[] = [];
  for (let i = 0; i + RECORD_BYTES <= bytes.length; i += RECORD_BYTES) {
    records.push(decodeRecord(bytes.subarray(i, i + RECORD_BYTES)));
  }
  return records;
}

const OUTPUT_BY_DETAIL: Output[] = ['RUN', 'STOP_TURN', 'BACKUP'];
const FEED_BY_DETAIL = ['A', 'B'];

/** Plain text for an event record. Codes the firmware adds later show as "Event 0x0A". */
export function describeEvent(code: number, detail: number): { event: string; detail: string } {
  const output = OUTPUT_BY_DETAIL[detail] ?? String(detail);
  const feed = FEED_BY_DETAIL[detail] ?? String(detail);
  switch (code) {
    case 0x01:
      return { event: 'Lamp fault set', detail: output };
    case 0x02:
      return { event: 'Lamp fault cleared', detail: output };
    case 0x03:
      return { event: 'Feed lost', detail: feed };
    case 0x04:
      return { event: 'Feed restored', detail: feed };
    case 0x05:
      return { event: 'Power lost', detail: '' };
    case 0x06:
      return { event: 'Link lost', detail: '' };
    case 0x07:
      return { event: 'Link restored', detail: '' };
    case 0x08:
      return { event: 'Lamp started', detail: '' };
    case 0x09:
      return { event: 'Time received from ICM', detail: '' };
    default:
      return {
        event: `Event 0x${code.toString(16).toUpperCase().padStart(2, '0')}`,
        detail: detail ? String(detail) : '',
      };
  }
}

/** Real start time of a trip, from a TIME reply: utc = trip start + uptime. */
export type TripClock = Map<number, { uptimeS: number; utc: Date }>;

function formatDuration(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

/** UTC time if the trip is known, otherwise "Trip N +hh:mm:ss" (trip 0 = time unknown). */
export function recordTime(record: LogRecord, clock: TripClock) {
  const known = record.trip !== 0 ? clock.get(record.trip) : undefined;
  if (known) return new Date(known.utc.getTime() + (record.uptimeS - known.uptimeS) * 1000).toISOString();
  if (record.trip === 0) return `Unknown +${formatDuration(record.uptimeS)}`;
  return `Trip ${record.trip} +${formatDuration(record.uptimeS)}`;
}

const csvCell = (value: string | number) => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const CSV_COLUMNS = [
  'trailer',
  'lamp label',
  'lamp MAC',
  'record #',
  'trip #',
  'time',
  'record type',
  'event / status',
  'detail',
  'feed A',
  'feed B',
  'faults',
  'supercap mV',
  'RSSI',
];

export function recordsToCsv(
  records: LogRecord[],
  lamp: { trailer: string; label: string; mac: string },
  clock: TripClock,
) {
  const rows = records.map((r) => {
    const common = [lamp.trailer, lamp.label, lamp.mac, r.record, r.trip, recordTime(r, clock)];
    if (r.type === 'event') {
      const { event, detail } = describeEvent(r.code, r.detail);
      return [...common, 'event', event, detail, '', '', '', '', ''];
    }
    if (r.type === 'status') {
      const yesNo = (b: boolean) => (b ? 'yes' : 'no');
      return [...common, 'status', 'status', '', yesNo(r.feedA), yesNo(r.feedB), r.faults.join(' '), r.capMv, r.rssi];
    }
    return [...common, `unknown 0x${r.typeByte.toString(16)}`, '', '', '', '', '', '', ''];
  });
  return [CSV_COLUMNS, ...rows].map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}
