import { IcmClient, IcmError } from '@/icm/client';
import { LABEL_TIMEOUT_MS, REMOVE_TIMEOUT_MS, REPLY_TIMEOUT_MS } from '@/icm/constants';
import type { Incoming } from '@/icm/messages';
import type { Transport } from '@/icm/transport';

const LAMP = '11:22:33:44:55:01';
const LAMP2 = '11:22:33:44:55:02';

/** A transport the test drives by hand: records writes, and `push` delivers ICM lines. */
function fakeTransport() {
  const written: string[] = [];
  let listener: ((text: string) => void) | null = null;
  const transport: Transport = {
    mtu: 247,
    writeCommand: async (text) => {
      written.push(text);
    },
    onMessage: (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    writeData: async () => {},
    onData: () => () => {},
    onLost: () => () => {},
    disconnect: () => {},
  };
  return { transport, written, push: (...lines: string[]) => lines.forEach((line) => listener?.(line)) };
}

const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

describe('IcmClient', () => {
  it('sends one command at a time and matches replies', async () => {
    const { transport, written, push } = fakeTransport();
    const client = new IcmClient(transport);

    const version = client.version();
    const time = client.time(new Date(1796140800_000));
    await flush();
    expect(written).toEqual(['VERSION']); // TIME waits for VERSION's reply

    push('VERSION 2026.12.01 1 AA:BB:CC:DD:1A:2B');
    await expect(version).resolves.toMatchObject({ protocol: 1, serial: 'AA:BB:CC:DD:1A:2B' });
    await flush();
    expect(written).toEqual(['VERSION', 'TIME 1796140800']);

    push('OK TIME 41 95');
    await expect(time).resolves.toMatchObject({ trip: 41, uptimeS: 95 });
  });

  it('collects LIST, ALERTS and STATUS replies by their count', async () => {
    const { transport, push } = fakeTransport();
    const client = new IcmClient(transport);

    const list = client.list();
    await flush();
    push('LIST 2', `PAIRED ${LAMP} RUN,LEFT ONLINE left tail light`, `PAIRED ${LAMP2} RUN,RIGHT OFFLINE right tail light`);
    await expect(list).resolves.toEqual([
      { mac: LAMP, signals: ['RUN', 'LEFT'], online: true, label: 'left tail light' },
      { mac: LAMP2, signals: ['RUN', 'RIGHT'], online: false, label: 'right tail light' },
    ]);

    const empty = client.list();
    await flush();
    push('LIST 0');
    await expect(empty).resolves.toEqual([]);

    const alerts = client.alerts();
    await flush();
    push('ALERTS 1', `ALERT WARNING LAMP_FAULT ${LAMP} STOP_TURN 42 ON`);
    await expect(alerts).resolves.toHaveLength(1);

    const status = client.status();
    await flush();
    push('STATUS 1', `STATUS ${LAMP} ONLINE -62 AB - 4870 2026.12.01 0`);
    await expect(status).resolves.toEqual([expect.objectContaining({ mac: LAMP, rssi: -62 })]);
  });

  it('routes events to listeners, even between a command and its reply', async () => {
    const { transport, push } = fakeTransport();
    const client = new IcmClient(transport);
    const events: Incoming[] = [];
    client.onEvent((e) => events.push(e));

    const label = client.label(LAMP, ['RUN'], 'left tail light');
    await flush();
    push(`FOUND ${LAMP2} -52`, `FAIL ${LAMP} NOT_SELECTED`, `ALERT WARNING LAMP_FAULT ${LAMP} RUN 0 ON`, `OK ${LAMP}`);
    await expect(label).resolves.toBeUndefined();
    expect(events.map((e) => e.kind)).toEqual(['found', 'fail', 'alert']);
  });

  it('treats ALERT and STATUS lines outside a reply as events', async () => {
    const { transport, push } = fakeTransport();
    const client = new IcmClient(transport);
    const events: Incoming[] = [];
    client.onEvent((e) => events.push(e));
    push(`STATUS ${LAMP} ONLINE -62 AB - 4870 2026.12.01 0`, 'CLEAR UNPLUGGED - -');
    expect(events.map((e) => e.kind)).toEqual(['status', 'clear']);
  });

  it('ignores a stray reply that does not answer the command in flight', async () => {
    const { transport, push } = fakeTransport();
    const client = new IcmClient(transport);
    const pair = client.pairStart();
    await flush();
    push('OK NAME', 'OK PAIR');
    await expect(pair).resolves.toBeUndefined();
  });

  it('rejects FAIL and ERR replies with their reason', async () => {
    const { transport, push } = fakeTransport();
    const client = new IcmClient(transport);

    const flash = client.flash(LAMP);
    await flush();
    push(`FAIL ${LAMP} NOT_REACHED`);
    await expect(flash).rejects.toMatchObject({ code: 'FAIL', reason: 'NOT_REACHED', mac: LAMP });

    const pair = client.pairStart();
    await flush();
    push('ERR PAIR NOT_NOW');
    await expect(pair).rejects.toMatchObject({ code: 'ERR', reason: 'NOT_NOW' });

    const silence = client.silence({ type: 'UNPLUGGED', mac: null, detail: null });
    await flush();
    push('ERR SILENCE NOT_FOUND');
    await expect(silence).rejects.toMatchObject({ code: 'ERR', reason: 'NOT_FOUND' });
  });

  it('reports REMOVE results, including NOT_REACHED', async () => {
    const { transport, push } = fakeTransport();
    const client = new IcmClient(transport);

    const one = client.remove(LAMP);
    await flush();
    push(`OK ${LAMP} NOT_REACHED`);
    await expect(one).resolves.toBe(true);

    const all = client.removeAll();
    await flush();
    push(`OK ${LAMP}`, `OK ${LAMP2} NOT_REACHED`, 'OK ALL');
    await expect(all).resolves.toEqual([
      { mac: LAMP, notReached: false },
      { mac: LAMP2, notReached: true },
    ]);
  });

  describe('timeouts', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('uses 5 s by default and 15 s for LABEL', async () => {
      const { transport } = fakeTransport();
      const client = new IcmClient(transport);

      const version = client.version();
      const versionError = expect(version).rejects.toMatchObject({ code: 'TIMEOUT' });
      await jest.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);
      await versionError;

      const label = client.label(LAMP, ['RUN'], 'x');
      let settled = false;
      label.catch(() => (settled = true));
      await jest.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(LABEL_TIMEOUT_MS - REPLY_TIMEOUT_MS);
      expect(settled).toBe(true);
    });

    it('gives REMOVE ALL a fresh 10 s per lamp', async () => {
      const { transport, push } = fakeTransport();
      const client = new IcmClient(transport);
      const all = client.removeAll();
      await jest.advanceTimersByTimeAsync(REMOVE_TIMEOUT_MS - 100);
      push(`OK ${LAMP}`);
      await jest.advanceTimersByTimeAsync(REMOVE_TIMEOUT_MS - 100);
      push(`OK ${LAMP2}`, 'OK ALL');
      await expect(all).resolves.toHaveLength(2);
    });

    it('keeps going after a timeout', async () => {
      const { transport, push } = fakeTransport();
      const client = new IcmClient(transport);
      const first = client.version();
      const firstError = expect(first).rejects.toBeInstanceOf(IcmError);
      await jest.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS);
      await firstError;
      const second = client.pairDone();
      await jest.advanceTimersByTimeAsync(0);
      push('OK DONE');
      await expect(second).resolves.toBeUndefined();
    });
  });

  it('fails waiting commands when closed', async () => {
    const { transport } = fakeTransport();
    const client = new IcmClient(transport);
    const version = client.version();
    await flush();
    client.close();
    await expect(version).rejects.toMatchObject({ code: 'DISCONNECTED' });
  });

  it('refuses commands over 128 bytes without sending them', async () => {
    const { transport, written } = fakeTransport();
    const client = new IcmClient(transport);
    await expect(client.setName('x'.repeat(130))).rejects.toMatchObject({ code: 'TOO_LONG' });
    expect(written).toEqual([]);
  });
});
