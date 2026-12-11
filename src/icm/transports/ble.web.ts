// Real ICM over Web Bluetooth (Chrome and Edge on computers and Android; not iPhone Safari).
// Web builds resolve to this file instead of ble.ts. Browsers can't scan in the background or read the
// advertisement before connecting, so "scan" opens the browser's device picker and the serial comes
// from the VERSION reply after connecting (docs/app_protocol.md section 6).
import { COMMAND_UUID, CONNECT_TIMEOUT_MS, DATA_UUID, EVENTS_UUID, SERVICE_UUID } from '../constants';
import type { Connector, ScannedIcm, Transport } from '../transport';

export const BONDING_REFUSED =
  "The ICM isn't accepting new phones. Press its button and try again within 30 seconds.";

/** Browsers don't report the MTU; this keeps Data packets small enough for the common 185. */
const WEB_ASSUMED_MTU = 185;

// TypeScript's DOM types don't include Web Bluetooth, so this covers just the parts used here.
type WebCharacteristic = EventTarget & {
  value?: DataView;
  startNotifications(): Promise<unknown>;
  writeValueWithResponse(value: Uint8Array): Promise<void>;
  writeValueWithoutResponse(value: Uint8Array): Promise<void>;
};
type WebGattServer = {
  connect(): Promise<WebGattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<WebCharacteristic> }>;
};
type WebBluetoothDevice = EventTarget & { id: string; name?: string; gatt?: WebGattServer };
type WebBluetooth = {
  requestDevice(options: { filters: { services: string[] }[]; optionalServices: string[] }): Promise<WebBluetoothDevice>;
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

// Devices picked this session, so connect() can find the one scan() returned.
const picked = new Map<string, WebBluetoothDevice>();

async function connectWithTimeout(device: WebBluetoothDevice) {
  const gatt = device.gatt;
  if (!gatt) throw new Error("Couldn't connect to the trailer. Try again.");

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out connecting to the trailer. Try again.')), CONNECT_TIMEOUT_MS);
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

const bytesOf = (view: DataView) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);

export const bleConnector: Connector = {
  // Must start from a tap or click, or the browser won't show its picker.
  async scan(onFound, onFinished) {
    let device: WebBluetoothDevice;
    try {
      device = await getBluetooth().requestDevice({
        filters: [{ services: [SERVICE_UUID] }],
        optionalServices: [SERVICE_UUID],
      });
    } catch (e) {
      onFinished();
      // Chrome reports a closed picker the same way as no matching devices.
      if (e instanceof DOMException && e.name === 'NotFoundError') return () => {};
      throw e;
    }
    picked.set(device.id, device);
    onFound({ id: device.id, name: device.name ?? 'Unnamed trailer', serial: null, rssi: null });
    onFinished();
    return () => {};
  },

  async connect(icm: ScannedIcm): Promise<Transport> {
    const bluetooth = getBluetooth();
    const remembered = bluetooth.getDevices
      ? (await bluetooth.getDevices()).find(({ id }) => id === icm.id)
      : undefined;
    const device = picked.get(icm.id) ?? remembered;
    if (!device) throw new Error('Choose the trailer again from the list.');

    const server = await connectWithTimeout(device);
    try {
      const service = await server.getPrimaryService(SERVICE_UUID);
      const [command, events, data] = await Promise.all(
        [COMMAND_UUID, EVENTS_UUID, DATA_UUID].map((uuid) => service.getCharacteristic(uuid)),
      );

      const messageListeners = new Set<(text: string) => void>();
      const dataListeners = new Set<(packet: Uint8Array) => void>();
      const lostListeners = new Set<() => void>();

      const onEvents = () => {
        if (!events.value) return;
        const text = String.fromCharCode(...bytesOf(events.value));
        messageListeners.forEach((listener) => listener(text));
      };
      const onDataValue = () => {
        if (!data.value) return;
        const packet = Uint8Array.from(bytesOf(data.value));
        dataListeners.forEach((listener) => listener(packet));
      };
      events.addEventListener('characteristicvaluechanged', onEvents);
      data.addEventListener('characteristicvaluechanged', onDataValue);
      try {
        // The characteristics are encrypted: the browser or OS asks to pair here if needed.
        await events.startNotifications();
        await data.startNotifications();
      } catch {
        throw new Error(BONDING_REFUSED);
      }

      const stopListening = () => {
        events.removeEventListener('characteristicvaluechanged', onEvents);
        data.removeEventListener('characteristicvaluechanged', onDataValue);
        device.removeEventListener('gattserverdisconnected', handleLost);
      };
      const handleLost = () => {
        stopListening();
        lostListeners.forEach((listener) => listener());
      };
      device.addEventListener('gattserverdisconnected', handleLost);

      const listen = <T,>(set: Set<T>, listener: T) => {
        set.add(listener);
        return () => {
          set.delete(listener);
        };
      };

      return {
        mtu: WEB_ASSUMED_MTU,
        writeCommand: (text) => command.writeValueWithResponse(Uint8Array.from(text, (c) => c.charCodeAt(0))),
        onMessage: (listener) => listen(messageListeners, listener),
        writeData: (packet) => data.writeValueWithoutResponse(packet),
        onData: (listener) => listen(dataListeners, listener),
        onLost: (listener) => listen(lostListeners, listener),
        disconnect: () => {
          stopListening();
          device.gatt?.disconnect();
        },
      };
    } catch (e) {
      device.gatt?.disconnect();
      throw e;
    }
  },
};
