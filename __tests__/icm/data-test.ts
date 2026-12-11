import {
  buildDataPacket,
  crc32,
  maxDataPayload,
  parseDataPacket,
  Reassembler,
  STREAM_FIRMWARE,
  STREAM_LOG,
} from '@/icm/data';
import { decodeRecord, decodeRecords, describeEvent, recordsToCsv, recordTime, RECORD_BYTES } from '@/icm/records';

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

describe('crc32', () => {
  it('matches the IEEE 802.3 / zlib check value', () => {
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe('Data packets (section 10.2)', () => {
  it('round-trips the 5-byte little-endian header', () => {
    const packet = buildDataPacket(STREAM_LOG, 0x01020304, Uint8Array.of(9, 8, 7));
    expect(Array.from(packet)).toEqual([0x01, 0x04, 0x03, 0x02, 0x01, 9, 8, 7]);
    const parsed = parseDataPacket(packet)!;
    expect(parsed.stream).toBe(STREAM_LOG);
    expect(parsed.offset).toBe(0x01020304);
    expect(Array.from(parsed.payload)).toEqual([9, 8, 7]);
    expect(parseDataPacket(Uint8Array.of(1, 2))).toBeNull();
  });

  it('fits payloads to the MTU', () => {
    expect(maxDataPayload(247)).toBe(239);
  });

  it('reassembles in order and flags a gap', () => {
    const r = new Reassembler(STREAM_LOG, 6);
    expect(r.add({ stream: STREAM_FIRMWARE, offset: 0, payload: Uint8Array.of(1) })).toBe(false);
    expect(r.add({ stream: STREAM_LOG, offset: 0, payload: Uint8Array.of(1, 2) })).toBe(true);
    expect(r.add({ stream: STREAM_LOG, offset: 0, payload: Uint8Array.of(1, 2) })).toBe(false); // duplicate
    expect(r.add({ stream: STREAM_LOG, offset: 4, payload: Uint8Array.of(5, 6) })).toBe(false); // gap
    expect(r.gap).toBe(true);
    expect(r.received).toBe(2);
    expect(r.done).toBe(false);

    const ok = new Reassembler(STREAM_LOG, 4);
    ok.add({ stream: STREAM_LOG, offset: 0, payload: Uint8Array.of(1, 2) });
    ok.add({ stream: STREAM_LOG, offset: 2, payload: Uint8Array.of(3, 4) });
    expect(ok.done).toBe(true);
    expect(Array.from(ok.bytes)).toEqual([1, 2, 3, 4]);
  });
});

function record(bytes: number[]) {
  const out = new Uint8Array(RECORD_BYTES);
  out.set(bytes);
  return out;
}

describe('log records (section 10.3)', () => {
  const event = record([0x01, 0x9d, 0x13, 0, 0, 41, 0, 0x5f, 0, 0, 0, 0x01, 1]);
  const status = record([0x02, 0x9e, 0x13, 0, 0, 41, 0, 0x69, 0, 0, 0, 0b01001, 0x06, 0x13, 0xc2]);

  it('decodes an event record', () => {
    expect(decodeRecord(event)).toEqual({ type: 'event', record: 5021, trip: 41, uptimeS: 95, code: 1, detail: 1 });
  });

  it('decodes a status record', () => {
    expect(decodeRecord(status)).toEqual({
      type: 'status',
      record: 5022,
      trip: 41,
      uptimeS: 105,
      feedA: true,
      feedB: false,
      faults: ['STOP_TURN'],
      capMv: 0x1306,
      rssi: -62,
    });
  });

  it('keeps unknown record types and event codes instead of failing', () => {
    expect(decodeRecord(record([0x07, 1])).type).toBe('unknown');
    expect(describeEvent(0x0a, 0)).toEqual({ event: 'Event 0x0A', detail: '' });
    expect(describeEvent(0x03, 1)).toEqual({ event: 'Feed lost', detail: 'B' });
  });

  it('splits a transfer into records, ignoring a partial one', () => {
    const bytes = new Uint8Array(RECORD_BYTES * 2 + 5);
    bytes.set(event, 0);
    bytes.set(status, RECORD_BYTES);
    expect(decodeRecords(bytes)).toHaveLength(2);
  });

  it('shows real time only for trips with a known clock', () => {
    const clock = new Map([[41, { uptimeS: 95, utc: new Date('2026-12-04T15:00:00Z') }]]);
    expect(recordTime(decodeRecord(status), clock)).toBe('2026-12-04T15:00:10.000Z');
    expect(recordTime({ ...decodeRecord(status), trip: 12 }, clock)).toBe('Trip 12 +00:01:45');
  });

  it('exports CSV with the handoff columns', () => {
    const csv = recordsToCsv(
      decodeRecords(Uint8Array.from([...event, ...status])),
      { trailer: 'Trailer 3', label: 'left tail, rear', mac: '11:22:33:44:55:01' },
      new Map(),
    );
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe(
      'trailer,lamp label,lamp MAC,record #,trip #,time,record type,event / status,detail,feed A,feed B,faults,supercap mV,RSSI',
    );
    expect(lines[1]).toBe('Trailer 3,"left tail, rear",11:22:33:44:55:01,5021,41,Trip 41 +00:01:35,event,Lamp fault set,STOP_TURN,,,,,');
    expect(lines[2]).toContain(',status,status,,yes,no,STOP_TURN,4870,-62');
  });
});
