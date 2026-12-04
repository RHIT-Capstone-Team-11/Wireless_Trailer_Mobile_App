// The in-cab module (ICM) is the only module the app talks to; it relays to the trailer modules over ESP-NOW.
// DEVICE_NAME must match the name the firmware advertises, character for character.
export const DEVICE_NAME = 'WireLess-ICM';

// The ICM's GATT service and its two characteristics. The firmware must use these exact UUIDs.
// Spec: docs/ble-protocol.md.
export const SERVICE_UUID = 'b5d1d7ee-0884-45e0-8793-65930ee6f5e8';
/** The app writes one text command per write. */
export const COMMAND_UUID = 'b5d1d7ef-0884-45e0-8793-65930ee6f5e8';
/** The ICM notifies text lines, each ending in \n. */
export const EVENTS_UUID = 'b5d1d7f0-0884-45e0-8793-65930ee6f5e8';

// Scans match on name only: a 128-bit UUID plus the name doesn't fit in one advertising packet.
export const SCAN_SERVICE_UUIDS: string[] = [];

export const SCAN_SECONDS = 10;
export const CONNECT_TIMEOUT_MS = 15_000;

/** Asked for on Android so most lines fit in one notification. iOS picks its own, usually 185. */
export const REQUESTED_MTU = 247;
/**
 * BLE's largest value. Commands up to this size go as one write; the phone uses a long write when it's
 * bigger than the MTU, so the ICM still receives the whole command at once.
 */
export const MAX_COMMAND_BYTES = 512;
