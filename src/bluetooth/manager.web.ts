// Web builds resolve to this file instead of manager.ts, because react-native-ble-manager is native-only.
// It uses Web Bluetooth instead, which works in Chrome and Edge on computers and Android but not on iPhone.
// Browsers can't scan in the background, so pairing and connecting open the browser's device picker.
import { CONNECT_TIMEOUT_MS, DEVICE_NAME, SERVICE_UUIDS } from './config';
import type { ScannedTrailer, TrailerConnection } from './manager';

// TypeScript's DOM types don't include Web Bluetooth, so this covers just the parts used here.
type WebBluetoothDevice = EventTarget & {
  id: string;
  name?: string;
  gatt?: { connected: boolean; connect(): Promise<unknown>; disconnect(): void };
};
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
    return await bluetooth.requestDevice({ filters: [{ name: DEVICE_NAME }], optionalServices: SERVICE_UUIDS });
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
    await Promise.race([gatt.connect(), timeout]);
  } catch (e) {
    gatt.disconnect();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function connectToTrailer(onLost: () => void, deviceId?: string): Promise<TrailerConnection> {
  const bluetooth = getBluetooth();

  // Reconnects without the picker when the browser remembers this trailer. Web IDs differ from phone IDs,
  // so a trailer paired in the phone app always goes through the picker here.
  const remembered =
    deviceId && bluetooth.getDevices ? (await bluetooth.getDevices()).find(({ id }) => id === deviceId) : undefined;
  const device = remembered ?? (await chooseTrailer(bluetooth));

  await connectWithTimeout(device);

  const handleLost = () => {
    device.removeEventListener('gattserverdisconnected', handleLost);
    onLost();
  };
  device.addEventListener('gattserverdisconnected', handleLost);

  return {
    deviceId: device.id,
    disconnect: () => {
      device.removeEventListener('gattserverdisconnected', handleLost);
      device.gatt?.disconnect();
    },
  };
}
