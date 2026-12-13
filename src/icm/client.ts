// IcmClient: sends one command at a time over a Transport, matches replies, collects multi-line replies
// and routes events to listeners (docs/app_protocol.md section 5.2).

import { LABEL_TIMEOUT_MS, MAX_MESSAGE_BYTES, REMOVE_TIMEOUT_MS, REPLY_TIMEOUT_MS, type Signal } from './constants';
import {
  formatCommand,
  isEvent,
  isSendable,
  parseIncoming,
  type Alert,
  type AlertKey,
  type Command,
  type Incoming,
  type LampStatus,
  type Mac,
  type PairedLamp,
} from './messages';
import type { Transport } from './transport';

export type IcmErrorCode = 'FAIL' | 'ERR' | 'TIMEOUT' | 'DISCONNECTED' | 'BAD_REPLY' | 'TOO_LONG' | 'BAD_TEXT';

export class IcmError extends Error {
  constructor(
    readonly code: IcmErrorCode,
    /** The FAIL or ERR reason, e.g. NOT_REACHED or NOT_NOW. */
    readonly reason: string | null = null,
    readonly mac: Mac | null = null,
  ) {
    super(reason ? `${code} ${reason}` : code);
    this.name = 'IcmError';
  }
}

type Pending = {
  command: Command;
  lines: Incoming[];
  resolve: (lines: Incoming[]) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  timeoutMs: number;
};

const firstWord = (text: string) => text.split(' ')[0];

/** Whether `message` can be the (first) reply to `command`. Anything else is ignored as stray. */
function answers(command: Command, message: Incoming): boolean {
  if (message.kind === 'err') return firstWord(message.command) === firstWord(command.type);
  const ok = (what: string) => message.kind === 'ok' && message.what === what;
  switch (command.type) {
    case 'VERSION':
      return message.kind === 'version';
    case 'TIME':
      return message.kind === 'okTime';
    case 'NAME':
      return ok('NAME');
    case 'LIST':
      return message.kind === 'listHeader';
    case 'REMOVE':
    case 'LABEL':
      return (message.kind === 'okLamp' || message.kind === 'fail') && message.mac === command.mac;
    case 'REMOVE ALL':
      return message.kind === 'okLamp' || ok('ALL');
    case 'FLASH':
      return (message.kind === 'okFlash' || message.kind === 'fail') && message.mac === command.mac;
    case 'FLASH STOP':
      return ok('FLASH STOP');
    case 'PAIR START':
      return ok('PAIR');
    case 'DONE':
      return ok('DONE');
    case 'PAIR CANCEL':
    case 'LOG CANCEL':
    case 'UPDATE CANCEL':
      return ok('CANCEL');
    case 'ALERTS':
      return message.kind === 'alertsHeader';
    case 'SILENCE':
      return ok('SILENCE');
    case 'STATUS':
      return message.kind === 'statusHeader';
    case 'STATUS ON':
    case 'STATUS OFF':
      return ok('STATUS');
    case 'LOG':
      return (message.kind === 'logHeader' || message.kind === 'fail') && message.mac === command.mac;
    case 'UPDATE START':
      return message.kind === 'okUpdate' || (message.kind === 'fail' && message.mac === null);
    case 'UPDATE STATUS':
      return message.kind === 'okUpdate';
    case 'UPDATE FINISH':
      return ok('VERIFIED') || (message.kind === 'fail' && message.mac === null);
    case 'UPDATE INSTALL':
    case 'UPDATE RETRY':
      return ok('INSTALL');
  }
}

/** How many more lines a reply needs after `lines`, or 'more' when it ends on a marker line. */
function remaining(command: Command, lines: Incoming[]): number | 'more' {
  const [first] = lines;
  if (first.kind === 'err' || first.kind === 'fail') return 0;
  if (first.kind === 'listHeader' || first.kind === 'alertsHeader' || first.kind === 'statusHeader') {
    return first.count - (lines.length - 1);
  }
  if (command.type === 'REMOVE ALL') {
    const last = lines[lines.length - 1];
    return last.kind === 'ok' && last.what === 'ALL' ? 0 : 'more';
  }
  return 0;
}

/** Whether `message` belongs to the multi-line reply being collected. */
function continues(command: Command, message: Incoming) {
  switch (command.type) {
    case 'LIST':
      return message.kind === 'paired';
    case 'ALERTS':
      return message.kind === 'alert';
    case 'STATUS':
      return message.kind === 'status';
    case 'REMOVE ALL':
      return message.kind === 'okLamp' || (message.kind === 'ok' && message.what === 'ALL');
    default:
      return false;
  }
}

function timeoutFor(command: Command) {
  if (command.type === 'LABEL') return LABEL_TIMEOUT_MS;
  if (command.type === 'REMOVE' || command.type === 'REMOVE ALL') return REMOVE_TIMEOUT_MS;
  return REPLY_TIMEOUT_MS;
}

export class IcmClient {
  private queue: Promise<unknown> = Promise.resolve();
  private pending: Pending | null = null;
  private listeners = new Set<(message: Incoming) => void>();
  private closed = false;
  private readonly unsubscribe: () => void;

  constructor(readonly transport: Transport) {
    this.unsubscribe = transport.onMessage((text) => this.receive(text));
  }

  /** Every event, plus ALERT/STATUS lines that arrive outside an ALERTS/STATUS reply. */
  onEvent(listener: (message: Incoming) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Stops listening and fails anything waiting. Doesn't disconnect the transport. */
  close() {
    this.closed = true;
    this.unsubscribe();
    this.listeners.clear();
    this.settle(new IcmError('DISCONNECTED'));
  }

  /** Sends a command once the previous one is answered. Resolves to the reply lines (FAIL and ERR included). */
  request(command: Command): Promise<Incoming[]> {
    const run = () => this.send(command);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  private send(command: Command) {
    if (this.closed) return Promise.reject(new IcmError('DISCONNECTED'));
    const text = formatCommand(command);
    if (!isSendable(text)) {
      return Promise.reject(new IcmError(text.length > MAX_MESSAGE_BYTES ? 'TOO_LONG' : 'BAD_TEXT'));
    }

    return new Promise<Incoming[]>((resolve, reject) => {
      const timeoutMs = timeoutFor(command);
      this.pending = {
        command,
        lines: [],
        resolve,
        reject,
        timeoutMs,
        timer: setTimeout(() => this.settle(new IcmError('TIMEOUT')), timeoutMs),
      };
      this.transport.writeCommand(text).catch((e) => this.settle(e instanceof Error ? e : new Error(String(e))));
    });
  }

  private settle(result: Incoming[] | Error) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    if (result instanceof Error) pending.reject(result);
    else pending.resolve(result);
  }

  private receive(text: string) {
    const message = parseIncoming(text);
    if (!message) {
      console.warn('ICM: ignored line:', text);
      return;
    }

    const pending = this.pending;
    if (pending) {
      const collecting = pending.lines.length > 0;
      const belongs = collecting ? continues(pending.command, message) : answers(pending.command, message);
      // ALERT/STATUS lines are reply lines while an ALERTS/STATUS reply is open, events otherwise.
      if (belongs && (collecting || !isEvent(message))) {
        pending.lines.push(message);
        if (remaining(pending.command, pending.lines) === 0) {
          this.settle(pending.lines);
        } else {
          // Long replies (REMOVE ALL: 10 s per lamp) get a fresh timeout per line.
          clearTimeout(pending.timer);
          pending.timer = setTimeout(() => this.settle(new IcmError('TIMEOUT')), pending.timeoutMs);
        }
        return;
      }
    }

    if (isEvent(message)) {
      for (const listener of this.listeners) listener(message);
    } else {
      console.warn('ICM: reply with no matching command:', text);
    }
  }

  // ---- Typed helpers. FAIL and ERR replies reject with IcmError. ----

  private async one(command: Command) {
    const [reply] = await this.request(command);
    if (reply.kind === 'fail') throw new IcmError('FAIL', reply.reason, reply.mac);
    if (reply.kind === 'err') throw new IcmError('ERR', reply.reason);
    return reply;
  }

  private async expect<K extends Incoming['kind']>(command: Command, kind: K) {
    const reply = await this.one(command);
    if (reply.kind !== kind) throw new IcmError('BAD_REPLY');
    return reply as Extract<Incoming, { kind: K }>;
  }

  private async lines<K extends Incoming['kind']>(command: Command, kind: K) {
    const [header, ...rest] = await this.request(command);
    if (header.kind === 'err') throw new IcmError('ERR', header.reason);
    return rest.filter((line): line is Extract<Incoming, { kind: K }> => line.kind === kind);
  }

  version() {
    return this.expect({ type: 'VERSION' }, 'version');
  }

  time(date = new Date()) {
    return this.expect({ type: 'TIME', utcSeconds: date.getTime() / 1000 }, 'okTime');
  }

  async setName(name: string) {
    await this.one({ type: 'NAME', name });
  }

  async list(): Promise<PairedLamp[]> {
    return (await this.lines({ type: 'LIST' }, 'paired')).map((line) => line.lamp);
  }

  async alerts(): Promise<Alert[]> {
    return (await this.lines({ type: 'ALERTS' }, 'alert')).map((line) => line.alert);
  }

  async status(): Promise<LampStatus[]> {
    return (await this.lines({ type: 'STATUS' }, 'status')).map((line) => line.status);
  }

  async setStatusStream(on: boolean) {
    await this.one({ type: on ? 'STATUS ON' : 'STATUS OFF' });
  }

  /** Resolves to whether the lamp couldn't be told to forget the ICM (it needs its button pressed). */
  async remove(mac: Mac) {
    return (await this.expect({ type: 'REMOVE', mac }, 'okLamp')).notReached;
  }

  /** Per-lamp results. */
  async removeAll() {
    const lines = await this.request({ type: 'REMOVE ALL' });
    if (lines[0].kind === 'err') throw new IcmError('ERR', lines[0].reason);
    return lines.flatMap((line) => (line.kind === 'okLamp' ? [{ mac: line.mac, notReached: line.notReached }] : []));
  }

  async label(mac: Mac, signals: Signal[], label: string) {
    await this.expect({ type: 'LABEL', mac, signals, label }, 'okLamp');
  }

  async flash(mac: Mac) {
    await this.expect({ type: 'FLASH', mac }, 'okFlash');
  }

  async flashStop() {
    await this.one({ type: 'FLASH STOP' });
  }

  async pairStart() {
    await this.one({ type: 'PAIR START' });
  }

  async pairDone() {
    await this.one({ type: 'DONE' });
  }

  async pairCancel() {
    await this.one({ type: 'PAIR CANCEL' });
  }

  // ---- Logs (section 10). The Data packets and LOG END are handled in transfers.ts. ----

  /** LOG <MAC> FROM <record>: resolves to the header; FAIL (NOT_REACHED, UNKNOWN_MAC) rejects. */
  logStart(mac: Mac, from: number) {
    return this.expect({ type: 'LOG', mac, from }, 'logHeader');
  }

  async logCancel() {
    await this.one({ type: 'LOG CANCEL' });
  }

  // ---- Firmware update (section 11) ----

  /** Resolves to bytes_have (> 0 when a transfer of the same file can resume). */
  async updateStart(target: 'ICM' | 'OTM', size: number, sha256: string, version: string) {
    return (await this.expect({ type: 'UPDATE START', target, size, sha256, version }, 'okUpdate')).bytesHave;
  }

  async updateStatus() {
    return (await this.expect({ type: 'UPDATE STATUS' }, 'okUpdate')).bytesHave;
  }

  /** Rejects with FAIL BAD_CHECKSUM if the ICM's SHA-256 doesn't match. */
  async updateFinish() {
    await this.one({ type: 'UPDATE FINISH' });
  }

  async updateInstall() {
    await this.one({ type: 'UPDATE INSTALL' });
  }

  async updateRetry() {
    await this.one({ type: 'UPDATE RETRY' });
  }

  async updateCancel() {
    await this.one({ type: 'UPDATE CANCEL' });
  }

  async silence(key: AlertKey) {
    await this.one({ type: 'SILENCE', alert: key });
  }
}
