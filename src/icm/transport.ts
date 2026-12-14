// How the ICM client reaches an ICM: real Bluetooth (native or web) or the in-memory mock.
// Implementations: transports/ble.ts, transports/ble.web.ts, transports/mock.ts.

import type { Mac } from './messages';

/** An open, bonded connection with Events (and Data) subscribed. */
export interface Transport {
  /** Negotiated ATT MTU. Data packets carry up to mtu − 3 − 5 payload bytes. */
  readonly mtu: number;
  /** Writes one text command (write with response). */
  writeCommand(text: string): Promise<void>;
  /** Each text message the ICM notifies on Events. */
  onMessage(listener: (text: string) => void): () => void;
  /** Writes one Data packet (write without response). */
  writeData(packet: Uint8Array): Promise<void>;
  /** Each Data notification. */
  onData(listener: (packet: Uint8Array) => void): () => void;
  /** Fires once if the link drops any way other than `disconnect()`. */
  onLost(listener: () => void): () => void;
  disconnect(): void;
}

/** An ICM seen while scanning. */
export type ScannedIcm = {
  /** Platform Bluetooth ID, only good for connecting from this phone. Never stored as identity. */
  id: string;
  /** Advertised trailer name, e.g. "New Trailer 1A2B". Display only. */
  name: string;
  /** Factory MAC from the advertisement. Null on web, where the advertisement isn't readable before connecting. */
  serial: Mac | null;
  rssi: number | null;
};

export interface Connector {
  /**
   * Reports ICMs as they're seen (possibly repeatedly). `onFinished` fires when the scan ends for any
   * reason. Resolves to a function that stops the scan early.
   */
  scan(onFound: (icm: ScannedIcm) => void, onFinished: () => void): Promise<() => void>;
  /** Connects, requests the MTU, bonds and subscribes. Rejects with a message fit to show. */
  connect(icm: ScannedIcm): Promise<Transport>;
  /**
   * iOS state restoration: when the system relaunched the app with a trailer still connected, resolves
   * to its Bluetooth ID (connect to it as usual to pick the link back up); otherwise null.
   */
  restore?(): Promise<string | null>;
}
