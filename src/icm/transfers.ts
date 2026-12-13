// Binary transfers over the Data characteristic: log downloads (docs/app_protocol.md section 10) and
// firmware updates (section 11). Built on IcmClient for the text commands.
import { IcmError, type IcmClient } from './client';
import {
  LOG_IDLE_TIMEOUT_MS,
  LOG_MAX_ATTEMPTS,
  UPDATE_EVENT_TIMEOUT_MS,
  UPDATE_STATUS_EVERY_BYTES,
} from './constants';
import {
  buildDataPacket,
  crc32,
  maxDataPayload,
  parseDataPacket,
  Reassembler,
  sha256Hex,
  STREAM_FIRMWARE,
  STREAM_LOG,
} from './data';
import type { Incoming, Mac } from './messages';
import { RECORD_BYTES } from './records';

export class TransferCancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'TransferCancelled';
  }
}

function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new TransferCancelled();
}

// ---- Logs ----

type LogAttempt = {
  firstRecord: number;
  count: number;
  /** Records received in order from the start (may stop short on a gap or a timeout). */
  bytes: Uint8Array;
  /** All bytes arrived, LOG END came and its CRC matched. */
  complete: boolean;
  lastRecord: number | null;
};

/** One LOG request: collects Data packets until LOG END, a gap, a quiet spell or cancel. */
async function logOnce(
  client: IcmClient,
  mac: Mac,
  from: number,
  onBytes: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<LogAttempt> {
  let assembler: Reassembler | null = null;
  const early: Uint8Array[] = [];
  let finish: (end: Extract<Incoming, { kind: 'logEnd' }> | null) => void = () => {};
  const ended = new Promise<Extract<Incoming, { kind: 'logEnd' }> | null>((resolve) => (finish = resolve));
  let idle: ReturnType<typeof setTimeout> | undefined;
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => finish(null), LOG_IDLE_TIMEOUT_MS);
  };

  const add = (raw: Uint8Array) => {
    const packet = parseDataPacket(raw);
    if (!packet || !assembler) return;
    assembler.add(packet);
    onBytes(assembler.received, assembler.totalBytes);
    resetIdle();
  };
  const stopData = client.transport.onData((raw) => (assembler ? add(raw) : early.push(raw)));
  const stopEvents = client.onEvent((message) => {
    if (message.kind === 'logEnd' && message.mac === mac) finish(message);
  });
  const onAbort = () => finish(null);
  signal?.addEventListener('abort', onAbort);

  try {
    const header = await client.logStart(mac, from);
    assembler = new Reassembler(STREAM_LOG, header.bytes);
    early.forEach(add);
    early.length = 0;
    if (header.count === 0) return { firstRecord: header.firstRecord, count: 0, bytes: new Uint8Array(), complete: true, lastRecord: null };

    resetIdle();
    const end = await ended;
    if (signal?.aborted) {
      await client.logCancel().catch(() => {});
      throw new TransferCancelled();
    }
    if (!end) await client.logCancel().catch(() => {}); // went quiet: stop it before asking again
    const bytes = assembler.bytes.slice();
    const complete = !!end && assembler.done && !assembler.gap && crc32(bytes) === end.crc32;
    return { firstRecord: header.firstRecord, count: header.count, bytes, complete, lastRecord: end?.lastRecord ?? null };
  } finally {
    clearTimeout(idle);
    stopData();
    stopEvents();
    signal?.removeEventListener('abort', onAbort);
  }
}

export type LogDownload = {
  /** Every record downloaded, 16 bytes each, in order. */
  records: Uint8Array;
  /** Number of the first record received, or null if there were none. */
  firstRecord: number | null;
  /** Number of the last record received, or null if there were none. */
  lastRecord: number | null;
  /** Older records than asked for were already overwritten on the lamp (its log wraps around). */
  wrapped: boolean;
};

/**
 * Downloads a lamp's log from `from` on. On a missing packet, a bad CRC or a quiet spell it asks again
 * from the record after the last complete one (section 10.1). `onProgress` reports bytes of the
 * current request.
 */
export async function downloadLog(
  client: IcmClient,
  mac: Mac,
  from: number,
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<LogDownload> {
  const parts: Uint8Array[] = [];
  let next = from;
  let firstRecord: number | null = null;
  let lastRecord: number | null = null;
  let wrapped = false;

  for (let attempt = 0; attempt < LOG_MAX_ATTEMPTS; attempt++) {
    throwIfCancelled(signal);
    const result = await logOnce(client, mac, next, onProgress, signal);
    if (attempt === 0 && result.firstRecord > from && from > 0) wrapped = true;
    if (result.count === 0) break;
    if (firstRecord === null) firstRecord = result.firstRecord;

    if (result.complete) {
      parts.push(result.bytes);
      lastRecord = result.lastRecord ?? result.firstRecord + result.count - 1;
      break;
    }
    // Keep the whole records that arrived in order before the gap. With a bad CRC and no gap there
    // is no telling which bytes are wrong, so that attempt is dropped.
    const crcOnly = result.bytes.length === result.count * RECORD_BYTES;
    const whole = crcOnly ? 0 : Math.floor(result.bytes.length / RECORD_BYTES) * RECORD_BYTES;
    if (whole > 0) {
      parts.push(result.bytes.subarray(0, whole));
      lastRecord = result.firstRecord + whole / RECORD_BYTES - 1;
      next = lastRecord + 1;
    } else {
      next = result.firstRecord;
    }
    if (attempt === LOG_MAX_ATTEMPTS - 1) {
      throw new Error("The log download kept getting cut off. Move closer to the trailer and try again.");
    }
  }

  const records = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    records.set(part, offset);
    offset += part.length;
  }
  if (records.length === 0) firstRecord = null;
  return { records, firstRecord, lastRecord, wrapped };
}

// ---- Firmware ----

export type FirmwareFile = { target: 'ICM' | 'OTM'; bytes: Uint8Array; version: string };

/**
 * UPDATE START, Data packets (resuming from bytes_have), UPDATE STATUS every 32 KB, UPDATE FINISH
 * (section 11.2). Doesn't install.
 */
export async function sendFirmware(
  client: IcmClient,
  file: FirmwareFile,
  onProgress: (sent: number, total: number) => void,
  signal?: AbortSignal,
) {
  const { bytes } = file;
  const sha = sha256Hex(bytes);
  let offset = await client.updateStart(file.target, bytes.length, sha, file.version);
  const chunk = maxDataPayload(client.transport.mtu);
  let sinceCheck = 0;
  let stalls = 0;
  let lastHave = offset;
  onProgress(offset, bytes.length);

  while (offset < bytes.length) {
    throwIfCancelled(signal);
    const payload = bytes.subarray(offset, offset + chunk);
    await client.transport.writeData(buildDataPacket(STREAM_FIRMWARE, offset, payload));
    offset += payload.length;
    sinceCheck += payload.length;
    onProgress(offset, bytes.length);

    if (sinceCheck >= UPDATE_STATUS_EVERY_BYTES || offset >= bytes.length) {
      const have = await client.updateStatus();
      sinceCheck = 0;
      if (have < offset) {
        // Packets were lost: resend from what the ICM has.
        stalls = have <= lastHave ? stalls + 1 : 0;
        if (stalls > 5) throw new Error("The trailer isn't receiving the file. Move closer and try again.");
        offset = have;
        onProgress(offset, bytes.length);
      }
      lastHave = have;
    }
  }
  await client.updateFinish();
}

export type UpdateEvent = Extract<Incoming, { kind: 'updateProgress' | 'updateDone' | 'updateSummary' | 'updateRebooting' }>;

/** Resolves with the first UPDATE event `until` accepts, passing every UPDATE event to `onEvent`. */
export function waitForUpdate<T extends UpdateEvent>(
  client: IcmClient,
  until: (event: UpdateEvent) => event is T,
  onEvent: (event: UpdateEvent) => void = () => {},
  signal?: AbortSignal,
) {
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => done(new IcmError('TIMEOUT')), UPDATE_EVENT_TIMEOUT_MS);
    };
    const stop = client.onEvent((message) => {
      if (
        message.kind !== 'updateProgress' &&
        message.kind !== 'updateDone' &&
        message.kind !== 'updateSummary' &&
        message.kind !== 'updateRebooting'
      ) {
        return;
      }
      arm();
      onEvent(message);
      if (until(message)) done(message);
    });
    const onAbort = () => done(new TransferCancelled());
    signal?.addEventListener('abort', onAbort);
    function done(result: T | Error) {
      clearTimeout(timer);
      stop();
      signal?.removeEventListener('abort', onAbort);
      if (result instanceof Error) reject(result);
      else resolve(result);
    }
    arm();
  });
}

export const isSummary = (e: UpdateEvent): e is Extract<UpdateEvent, { kind: 'updateSummary' }> => e.kind === 'updateSummary';
export const isRebooting = (e: UpdateEvent): e is Extract<UpdateEvent, { kind: 'updateRebooting' }> =>
  e.kind === 'updateRebooting';
