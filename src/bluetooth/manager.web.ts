// Web builds resolve to this file instead of manager.ts, because react-native-ble-manager is native-only.
// It uses Web Bluetooth instead, which works in Chrome and Edge on computers and Android but not on iPhone.
// Browsers can't scan in the background, so pairing and connecting open the browser's device picker.
import { COMMAND_UUID, CONNECT_TIMEOUT_MS, DEVICE_NAME, EVENTS_UUID, MAX_COMMAND_BYTES, SERVICE_UUID } from './config';
import type { ScannedTrailer, TrailerConnection, TrailerHandlers } from './manager';
import { createLineReader, encodeUtf8 } from './protocol';

export const NO_DATA_MESSAGE = "This module's firmware doesn't send trailer data yet.";

// TypeScript's DOM types don't include Web Bluetooth, so this covers just the parts used here.
type WebCharacteristic = EventTarget & {
  value?: DataView;
  startNotifications(): Promise<unknown>;
  writeValueWithResponse(value: Uint8Array): Promise<void>;
};
type WebGattServer = {
  connected: boolean;
  connect(): Promise<WebGattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<WebCharacteristic> }>;
};
type WebBluetoothDevice = EventTarget & { id: string; name?: string; gatt?: WebGattServer };
type WebBluetooth = {
  requestDevice(options: { filters: { name: string }[]; optionalServices: string[] }): Promise<WebBluetoothDevice>;
  /** Devices this site was allowed before. Missing in browsers that haven't shipped it. */
  getDevices?(): Promise<WebBluetoothDevice[]>;
};

function getBluetooth(): WebBluetooth {
  const bluetooth =
    typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { bluetooth?: WebBluetooth }).bluetooth;
  if (!bluetooth) {
    throw new Error("This browser can't use Bluetooth. Open the app in Chrome or Edge on a computer or Android phone.");
  }
  return bluetooth;
}

// Must start from a tap or click, or the browser won't show its picker.
async function chooseTrailer(bluetooth: WebBluetooth) {
  try {
    // Browsers only allow access to services listed here.
    return await bluetooth.requestDevice({ filters: [{ name: DEVICE_NAME }], optionalServices: [SERVICE_UUID] });
  } catch (e) {
    // Chrome reports a closed picker the same way as no matching devices.
    if (e instanceof DOMException && e.name === 'NotFoundError') {
      throw new Error(`No trailer was selected. Make sure ${DEVICE_NAME} is powered on and nearby, then try again.`);
    }
    throw e;
  }
}

export async function scanForTrailers(
  onFound: (trailer: ScannedTrailer) => void,
  onFinished: () => void,
): Promise<() => void> {
  const device = await chooseTrailer(getBluetooth());
  onFound({ id: device.id, name: device.name ?? DEVICE_NAME });
  onFinished();
  return () => {};
}

async function connectWithTimeout(device: WebBluetoothDevice) {
  const gatt = device.gatt;
  if (!gatt) throw new Error(`Couldn't connect to ${DEVICE_NAME}. Try again.`);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out connecting to ${DEVICE_NAME}. Try again.`)), CONNECT_TIMEOUT_MS);
  });
  try {
    return await Promise.race([gatt.connect(), timeout]);
  } catch (e) {
    gatt.disconnect();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** The command characteristic and an unsubscribe function, or null when the firmware has no data service. */
async function openData(server: WebGattServer, onLine: (line: string) => void) {
  try {
    const service = await server.getPrimaryService(SERVICE_UUID);
    const [command, events] = await Promise.all([
      service.getCharacteristic(COMMAND_UUID),
      service.getCharacteristic(EVENTS_UUID),
    ]);
    const read = createLineReader(onLine);
    const onValue = () => {
      if (events.value) read(new Uint8Array(events.value.buffer, events.value.byteOffset, events.value.byteLength));
    };
    events.addEventListener('characteristicvaluechanged', onValue);
    await events.startNotifications();
    return { command, close: () => events.removeEventListener('characteristicvaluechanged', onValue) };
  } catch (e) {
    console.warn('Trailer data service unavailable:', e);
    return null;
  }
}

export async function connectToTrailer(
  { onLine, onLost }: TrailerHandlers,
  deviceId?: string,
): Promise<TrailerConnection> {
  const bluetooth = getBluetooth();

  // Reconnects without the picker when the browser remembers this trailer. Web IDs differ from phone IDs,
  // so a trailer paired in the phone app always goes through the picker here.
  const remembered =
    deviceId && bluetooth.getDevices ? (await bluetooth.getDevices()).find(({ id }) => id === deviceId) : undefined;
  const device = remembered ?? (await chooseTrailer(bluetooth));

  const server = await connectWithTimeout(device);
  const data = await openData(server, onLine);

  const stopListening = () => {
    device.removeEventListener('gattserverdisconnected', handleLost);
    data?.close();
  };
  const handleLost = () => {
    stopListening();
    onLost();
  };
  device.addEventListener('gattserverdisconnected', handleLost);

  return {
    deviceId: device.id,
    hasData: data !== null,
    send: async (command) => {
      if (!data) throw new Error(NO_DATA_MESSAGE);
      const bytes = encodeUtf8(command);
      if (bytes.length > MAX_COMMAND_BYTES) throw new Error('That command is too long to send.');
      await data.command.writeValueWithResponse(new Uint8Array(bytes));
    },
    disconnect: () => {
      stopListening();
      device.gatt?.disconnect();
    },
  };
}
