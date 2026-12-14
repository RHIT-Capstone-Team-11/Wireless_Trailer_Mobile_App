// Log downloads and firmware updates against the mock ICM (protocol sections 10 and 11).
import { IcmClient } from '@/icm/client';
import { buildDataPacket, sha256Hex, STREAM_FIRMWARE } from '@/icm/data';
import type { Incoming } from '@/icm/messages';
import { decodeRecords } from '@/icm/records';
import { downloadLog, isRebooting, isSummary, sendFirmware, TransferCancelled, waitForUpdate } from '@/icm/transfers';
import { MockIcm, mockOptions, newLamp } from '@/icm/transports/mock';

const text = (s: string) => new TextEncoder().encode(s);
const LAMP_A = '11:22:33:44:55:01';
const LAMP_B = '11:22:33:44:55:02';

beforeAll(() => {
  mockOptions.replyDelayMs = 1;
});

function setUp() {
  const icm = new MockIcm('AA:BB:CC:DD:3C:4D', 'Trailer 3', {
    bonded: true,
    lamps: [newLamp(LAMP_A, 'left tail light', ['RUN', 'LEFT']), newLamp(LAMP_B, 'right tail light', ['RUN', 'RIGHT'])],
  });
  const client = new IcmClient(icm.connect());
  return { icm, client };
}

function firmware(size: number) {
  return Uint8Array.from({ length: size }, (_, i) => (i * 31 + 7) & 0xff);
}

describe('sha256Hex', () => {
  it('matches the standard test vectors', () => {
    expect(sha256Hex(text(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(text('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
});

describe('log download', () => {
  it('downloads every record with a matching CRC', async () => {
    const { client } = setUp();
    const result = await downloadLog(client, LAMP_A, 0, () => {});
    const records = decodeRecords(result.records);
    expect(records.length).toBeGreaterThan(50);
    expect(records[0].record).toBe(result.firstRecord);
    expect(records[records.length - 1].record).toBe(result.lastRecord);
  });

  it('resumes after a dropped packet without losing or repeating records', async () => {
    const { client } = setUp();
    mockOptions.dropLogPacket = true;
    const result = await downloadLog(client, LAMP_A, 0, () => {});
    const numbers = decodeRecords(result.records).map((r) => r.record);
    numbers.forEach((n, i) => expect(n).toBe(numbers[0] + i));
    expect(numbers[numbers.length - 1]).toBe(result.lastRecord);
  });

  it('asks only for new records', async () => {
    const { client } = setUp();
    const first = await downloadLog(client, LAMP_A, 0, () => {});
    const next = await downloadLog(client, LAMP_A, first.lastRecord! + 1, () => {});
    expect(decodeRecords(next.records)[0]?.record).toBe(first.lastRecord! + 1);
  });

  it('stops when cancelled', async () => {
    const { client } = setUp();
    const controller = new AbortController();
    controller.abort();
    await expect(downloadLog(client, LAMP_A, 0, () => {}, controller.signal)).rejects.toBeInstanceOf(TransferCancelled);
  });

  it('reports a lamp that is out of reach', async () => {
    const { icm, client } = setUp();
    icm.lamps[0].online = false;
    await expect(downloadLog(client, LAMP_A, 0, () => {})).rejects.toMatchObject({ reason: 'NOT_REACHED' });
  });
});

describe('firmware update', () => {
  it('updates the lamps, retries one that failed, then installs on the ICM', async () => {
    const { icm, client } = setUp();
    mockOptions.failLampUpdateOnce = true;
    const otm = firmware(70_000);

    await sendFirmware(client, { target: 'OTM', bytes: otm, version: '2026.12.20' }, () => {});
    const events: Incoming[] = [];
    let summary = waitForUpdate(client, isSummary, (e) => events.push(e));
    await client.updateInstall();
    expect(await summary).toMatchObject({ ok: 1, failed: 1 });
    expect(events.some((e) => e.kind === 'updateDone' && e.mac === LAMP_A && !e.ok)).toBe(true);

    // Anything else waits while the update is open.
    await expect(client.list()).rejects.toMatchObject({ reason: 'NOT_NOW' });

    summary = waitForUpdate(client, isSummary);
    await client.updateRetry();
    expect(await summary).toMatchObject({ ok: 1, failed: 0 });
    expect(icm.lamps.every((l) => l.firmware === '2026.12.20')).toBe(true);

    await sendFirmware(client, { target: 'ICM', bytes: firmware(50_000), version: '2026.12.20' }, () => {});
    const rebooting = waitForUpdate(client, isRebooting);
    await client.updateInstall();
    await rebooting;
    expect(icm.firmware).toBe('2026.12.20');
  });

  it('refuses lamp edits while an update is open, and allows them again after UPDATE CANCEL', async () => {
    const { icm, client } = setUp();
    const lamp = icm.lamps[0];
    const bytes = firmware(10_000);
    await client.updateStart('OTM', bytes.length, sha256Hex(bytes), '2026.12.20');

    // What the lamp screen's Save sends (protocol 11.2: lamp commands wait during an update).
    await expect(client.label(lamp.mac, ['RIGHT'], 'Right turn')).rejects.toMatchObject({ reason: 'NOT_NOW' });

    // The firmware screen sends this when left before INSTALL.
    await client.updateCancel();
    await client.label(lamp.mac, ['RIGHT'], 'Right turn');
    expect(icm.lamps[0]).toMatchObject({ label: 'Right turn', signals: ['RIGHT'] });
  });

  it('resends from bytes_have when a packet is lost', async () => {
    const { client } = setUp();
    mockOptions.dropFirmwarePacket = true;
    const sent: number[] = [];
    await sendFirmware(client, { target: 'OTM', bytes: firmware(80_000), version: '2026.12.20' }, (n) => sent.push(n));
    expect(sent.some((n, i) => i > 0 && n < sent[i - 1])).toBe(true); // went back once
    await client.updateCancel();
  });

  it('resumes the same file after a dropped connection', async () => {
    const { icm, client } = setUp();
    const bytes = firmware(100_000);
    const controller = new AbortController();
    await expect(
      sendFirmware(client, { target: 'OTM', bytes, version: '2026.12.20' }, (n) => n > 40_000 && controller.abort(), controller.signal),
    ).rejects.toBeInstanceOf(TransferCancelled);
    icm.dropConnection();

    const again = new IcmClient(icm.connect());
    expect(await again.updateStart('OTM', bytes.length, sha256Hex(bytes), '2026.12.20')).toBeGreaterThan(40_000);
    await sendFirmware(again, { target: 'OTM', bytes, version: '2026.12.20' }, () => {});
    await again.updateCancel().catch(() => {});
  });

  it('rejects a damaged file at UPDATE FINISH', async () => {
    const { client } = setUp();
    const bytes = firmware(10_000);
    await client.updateStart('OTM', bytes.length, '0'.repeat(64), '2026.12.20');
    await client.transport.writeData(buildDataPacket(STREAM_FIRMWARE, 0, bytes));
    await expect(client.updateFinish()).rejects.toMatchObject({ code: 'FAIL', reason: 'BAD_CHECKSUM' });
  });
});
