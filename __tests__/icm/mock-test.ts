// The real IcmClient against the mock ICM: connection sequence (section 7), pairing, rules and alerts.
import { IcmClient } from '@/icm/client';
import { crc32, parseDataPacket, Reassembler, STREAM_LOG } from '@/icm/data';
import type { Incoming } from '@/icm/messages';
import { decodeRecords } from '@/icm/records';
import { MOCK_BONDING_REFUSED, MockIcm, mockOptions } from '@/icm/transports/mock';

const nextFound = (events: Incoming[]) =>
  new Promise<string>((resolve) => {
    const check = () => {
      const found = events.find((e) => e.kind === 'found');
      if (found && found.kind === 'found') resolve(found.mac);
      else setTimeout(check, 20);
    };
    check();
  });

beforeAll(() => {
  mockOptions.replyDelayMs = 1;
});

function setUp(options: { bonded?: boolean } = {}) {
  const icm = new MockIcm('AA:BB:CC:DD:1A:2B', 'New Trailer 1A2B', { bonded: options.bonded ?? true });
  const transport = icm.connect();
  const client = new IcmClient(transport);
  const events: Incoming[] = [];
  client.onEvent((e) => events.push(e));
  return { icm, transport, client, events };
}

afterEach(() => jest.useRealTimers());

describe('mock ICM', () => {
  it('needs the button pressed before a new phone can bond', () => {
    const icm = new MockIcm('AA:BB:CC:DD:1A:2B', 'New Trailer 1A2B', { bonded: false });
    expect(() => icm.connect()).toThrow(MOCK_BONDING_REFUSED);
    icm.pressButton();
    expect(() => icm.connect()).not.toThrow();
    expect(() => icm.connect()).toThrow(/another phone/); // one phone at a time
  });

  it('answers the connection sequence', async () => {
    const { client, transport } = setUp();
    await expect(client.version()).resolves.toMatchObject({ protocol: 1, serial: 'AA:BB:CC:DD:1A:2B' });
    await expect(client.time()).resolves.toMatchObject({ trip: expect.any(Number) });
    await client.setName('Trailer 3');
    await expect(client.list()).resolves.toEqual([]);
    await expect(client.alerts()).resolves.toEqual([]);
    await expect(client.status()).resolves.toEqual([]);
    transport.disconnect();
  });

  it('pairs a found lamp and enforces the rules', async () => {
    const { client, events, transport } = setUp();
    await expect(client.pairDone()).rejects.toMatchObject({ reason: 'NOT_NOW' });
    await client.pairStart();
    await expect(client.pairStart()).rejects.toMatchObject({ reason: 'NOT_NOW' });

    const mac = await nextFound(events);
    await client.flash(mac);
    await expect(client.label(mac, ['LEFT', 'RIGHT'], 'x')).rejects.toMatchObject({ reason: 'BAD_SIGNALS' });
    await expect(client.label(mac, ['BACKUP'], 'x')).rejects.toMatchObject({ reason: 'BAD_SIGNALS' });
    await expect(client.label(mac, ['RUN'], 'lamp #1')).rejects.toMatchObject({ reason: 'BAD_LABEL' });
    await expect(client.label(mac, ['RUN'], 'café')).rejects.toMatchObject({ code: 'BAD_TEXT' }); // not ASCII: never sent
    await expect(client.label('99:99:99:99:99:99', ['RUN'], 'x')).rejects.toMatchObject({ reason: 'UNKNOWN_MAC' });
    await client.label(mac, ['RUN', 'LEFT'], 'left tail light');
    await client.pairDone();

    await expect(client.list()).resolves.toEqual([
      { mac, signals: ['RUN', 'LEFT'], online: true, label: 'left tail light' },
    ]);
    transport.disconnect();
  });

  it('reports NOT_SELECTED when the blink times out', async () => {
    mockOptions.blinkTimeoutMs = 50;
    const { client, events, transport } = setUp();
    await client.pairStart();
    const mac = await nextFound(events);
    await client.flash(mac);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(events).toContainEqual({ kind: 'fail', mac, reason: 'NOT_SELECTED' });
    mockOptions.blinkTimeoutMs = 60_000;
    transport.disconnect();
  });

  it('rejects a 17th lamp with FULL', async () => {
    const { icm, client, events, transport } = setUp();
    await client.pairStart();
    const mac = await nextFound(events);
    for (let i = 0; i < 16; i++) {
      icm.lamps.push({ ...icm.lamps[0], mac: `22:00:00:00:00:${i.toString(16).padStart(2, '0').toUpperCase()}` } as never);
    }
    await expect(client.label(mac, ['RUN'], 'one too many')).rejects.toMatchObject({ reason: 'FULL' });
    transport.disconnect();
  });

  it('removes lamps, reporting NOT_REACHED when set', async () => {
    const { icm, client, transport } = setUp();
    icm.lamps.push({ mac: '11:22:33:44:55:01' } as never, { mac: '11:22:33:44:55:02' } as never);
    await expect(client.remove('11:22:33:44:55:01')).resolves.toBe(false);
    mockOptions.removeNotReached = true;
    await expect(client.removeAll()).resolves.toEqual([{ mac: '11:22:33:44:55:02', notReached: true }]);
    mockOptions.removeNotReached = false;
    await expect(client.remove('11:22:33:44:55:09')).rejects.toMatchObject({ reason: 'UNKNOWN_MAC' });
    transport.disconnect();
  });

  it('raises, silences and clears alerts', async () => {
    const { icm, client, events, transport } = setUp();
    icm.scenario('unplugged');
    await expect(client.alerts()).resolves.toEqual([
      expect.objectContaining({ level: 'URGENT', type: 'UNPLUGGED', mac: null, sound: 'ON' }),
    ]);
    await client.silence({ type: 'UNPLUGGED', mac: null, detail: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toContainEqual({ kind: 'silenced', key: { type: 'UNPLUGGED', mac: null, detail: null } });
    await expect(client.silence({ type: 'LINK_LOST', mac: null, detail: null })).rejects.toMatchObject({
      reason: 'NOT_FOUND',
    });
    icm.scenario('clearAll');
    expect(events).toContainEqual({ kind: 'clear', key: { type: 'UNPLUGGED', mac: null, detail: null } });
    transport.disconnect();
  });

  it('sends a log whose CRC matches, and leaves a gap when a packet is dropped', async () => {
    const { icm, client, transport } = setUp();
    icm.lamps.push({
      mac: '11:22:33:44:55:01',
      online: true,
      feedA: true,
      feedB: true,
      faults: [],
      capMv: 4900,
      rssi: -60,
      firstRecord: 1,
      lastRecord: 100,
    } as never);

    const download = async () => {
      let header: Incoming | undefined;
      let end: Incoming | undefined;
      let reassembler: Reassembler | null = null;
      const stopData = transport.onData((bytes) => {
        const packet = parseDataPacket(bytes);
        if (packet && reassembler) reassembler.add(packet);
      });
      const stopEvents = client.onEvent((e) => {
        if (e.kind === 'logEnd') end = e;
      });
      const [reply] = await client.request({ type: 'LOG', mac: '11:22:33:44:55:01', from: 0 });
      header = reply;
      if (header.kind === 'logHeader') reassembler = new Reassembler(STREAM_LOG, header.bytes);
      while (!end) await new Promise((resolve) => setTimeout(resolve, 10));
      stopData();
      stopEvents();
      return { header, end, reassembler: reassembler! };
    };

    const good = await download();
    expect(good.reassembler.done).toBe(true);
    expect(good.end.kind === 'logEnd' && good.end.crc32).toBe(crc32(good.reassembler.bytes));
    expect(decodeRecords(good.reassembler.bytes)[0].record).toBe(1);

    mockOptions.dropLogPacket = true;
    const bad = await download();
    expect(bad.reassembler.gap).toBe(true);
    transport.disconnect();
  });
});
