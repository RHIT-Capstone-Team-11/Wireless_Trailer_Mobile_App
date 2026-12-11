// Binary Data characteristic packets (docs/app_protocol.md section 10.2) and CRC-32 (section 10.1).
// SHA-256 for firmware files comes with the firmware update milestone.

export const STREAM_LOG = 0x01;
export const STREAM_FIRMWARE = 0x02;
export const DATA_HEADER_BYTES = 5;

export type DataPacket = { stream: number; offset: number; payload: Uint8Array };

/** Largest payload per packet for a given MTU. */
export const maxDataPayload = (mtu: number) => mtu - 3 - DATA_HEADER_BYTES;

export function parseDataPacket(bytes: Uint8Array): DataPacket | null {
  if (bytes.length < DATA_HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { stream: bytes[0], offset: view.getUint32(1, true), payload: bytes.subarray(DATA_HEADER_BYTES) };
}

export function buildDataPacket(stream: number, offset: number, payload: Uint8Array) {
  const bytes = new Uint8Array(DATA_HEADER_BYTES + payload.length);
  bytes[0] = stream;
  new DataView(bytes.buffer).setUint32(1, offset, true);
  bytes.set(payload, DATA_HEADER_BYTES);
  return bytes;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3, as in zlib). */
export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Collects one transfer's packets in order. Notifications aren't acknowledged, so a jump in the offset
 * means a packet was lost: everything after it is dropped and the caller resumes from `received`.
 */
export class Reassembler {
  private buffer: Uint8Array;
  /** Bytes received in order from the start. */
  received = 0;
  /** True once a packet was missing; later packets are ignored. */
  gap = false;

  constructor(
    readonly stream: number,
    readonly totalBytes: number,
  ) {
    this.buffer = new Uint8Array(totalBytes);
  }

  get done() {
    return this.received >= this.totalBytes;
  }

  get bytes() {
    return this.buffer.subarray(0, this.received);
  }

  /** Adds a packet. Returns false if it was ignored (other stream, duplicate, after a gap, or out of range). */
  add(packet: DataPacket) {
    if (packet.stream !== this.stream || this.gap) return false;
    if (packet.offset < this.received) return false; // duplicate
    if (packet.offset > this.received) {
      this.gap = true;
      return false;
    }
    const end = Math.min(this.totalBytes, packet.offset + packet.payload.length);
    this.buffer.set(packet.payload.subarray(0, end - packet.offset), packet.offset);
    this.received = end;
    return true;
  }
}
