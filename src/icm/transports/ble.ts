// Real ICM over Bluetooth LE (iOS and Android) with react-native-ble-manager v12.
// Web builds use ble.web.ts instead. Protocol: docs/app_protocol.md sections 2–4.
import { PermissionsAndroid, Platform, TurboModuleRegistry } from 'react-native';
import type { BleState, Peripheral } from 'react-native-ble-manager';

import {
  COMMAND_UUID,
  COMPANY_ID,
  CONNECT_TIMEOUT_MS,
  DATA_UUID,
  EVENTS_UUID,
  MAX_MESSAGE_BYTES,
  MIN_TEXT_MTU,
  REQUESTED_MTU,
  SCAN_SECONDS,
  SERVICE_UUID,
} from '../constants';
import { authStorage } from '@/lib/authStorage';

import type { Mac } from '../messages';
import type { Connector, ScannedIcm, Transport } from '../transport';

type BleLibrary = typeof import('react-native-ble-manager');
type BleManager = BleLibrary['default'];

// The system Bluetooth prompt on iOS holds the state as unknown until it is answered.
const STATE_TIMEOUT_MS = 30_000;
/** iOS negotiates the MTU itself and doesn't report it; the protocol says it's usually 185 or more. */
const IOS_ASSUMED_MTU = 185;

export const BONDING_REFUSED =
  "The ICM isn't accepting new phones. Press its button and try again within 30 seconds.";

// Loaded on first use because importing it fails where the native module is missing (Expo Go).
// Checked up front because try/catch can't catch that failure: Metro reports it as a fatal error
// and require returns undefined.
function loadBle(): BleLibrary {
  if (!TurboModuleRegistry.get('BleManager')) {
    throw new Error("Bluetooth needs a development build. It doesn't work in Expo Go.");
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- must load lazily, see above
  return require('react-native-ble-manager');
}

async function requestAndroidPermissions() {
  if (Platform.OS !== 'android') return;

  const { ACCESS_FINE_LOCATION, BLUETOOTH_CONNECT, BLUETOOTH_SCAN } = PermissionsAndroid.PERMISSIONS;
  const permissions = Platform.Version >= 31 ? [BLUETOOTH_SCAN, BLUETOOTH_CONNECT] : [ACCESS_FINE_LOCATION];
  const results = await PermissionsAndroid.requestMultiple(permissions);

  if (permissions.some((permission) => results[permission] !== PermissionsAndroid.RESULTS.GRANTED)) {
    throw new Error('Allow the Bluetooth permission in Settings, then try again.');
  }
}

/** Resolves once the adapter leaves its transitional states. */
function settledState({ default: manager, BleState: states }: BleLibrary) {
  const transitional: BleState[] = [states.Unknown, states.Resetting, states.TurningOn];

  return new Promise<BleState>((resolve) => {
    const settle = (state: BleState) => {
      if (transitional.includes(state)) return;
      clearTimeout(timer);
      subscription.remove();
      resolve(state);
    };
    const timer = setTimeout(() => {
      subscription.remove();
      resolve(states.Unknown);
    }, STATE_TIMEOUT_MS);
    const subscription = manager.onDidUpdateState(({ state }) => settle(state));
    manager.checkState().then(settle);
  });
}

/**
 * iOS state restoration (HANDOFF 9.7). With this key, if iOS ends the app in the background while a
 * trailer is connected, it relaunches the app on the next Bluetooth event and hands the connection back.
 * The same key on every start also makes the library reuse one Bluetooth manager.
 * (Not after the user swipes the app away: iOS never relaunches an app the user closed.)
 */
const RESTORE_KEY = 'com.rhitcapstone.wireless.icm';
const startOptions = () =>
  Platform.OS === 'ios' ? { showAlert: false, restoreIdentifierKey: RESTORE_KEY } : { showAlert: false };

/** Set once real Bluetooth has connected, so app start can look for a restored link without prompting. */
const USED_KEY = 'ble.hasConnected';
/** iOS calls back with the restored connection right after the manager starts; this is plenty. */
const RESTORE_WAIT_MS = 3000;

async function ensureBluetoothOn(ble: BleLibrary) {
  const { default: manager, BleState: states } = ble;

  await manager.start(startOptions());
  let state = await settledState(ble);

  if (state === states.Off && Platform.OS === 'android') {
    // Shows the system prompt. Rejects if the user declines, which the check below reports.
    await manager.enableBluetooth().catch(() => {});
    state = await settledState(ble);
  }

  if (state === states.On) return;
  if (state === states.Off) throw new Error('Turn on Bluetooth, then try again.');
  if (state === states.Unauthorized) throw new Error('Allow Bluetooth access in Settings, then try again.');
  if (state === states.Unsupported) throw new Error("This phone doesn't support Bluetooth Low Energy.");
  throw new Error("Bluetooth isn't ready yet. Try again in a moment.");
}

const sameUuid = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const hex = (byte: number) => byte.toString(16).toUpperCase().padStart(2, '0');

/**
 * The serial from the advertisement: company ID 0xFFFF (little-endian FF FF) then 6 MAC bytes (section 2).
 * The library's manufacturer-data layout differs by platform and isn't fully documented, so this accepts
 * the bytes with or without the company ID in front. Confirm against the real ICM in milestone M9.
 */
export function serialFromAdvertising(peripheral: Peripheral): Mac | null {
  const { manufacturerData, manufacturerRawData } = peripheral.advertising ?? {};
  const candidates: number[][] = [];
  if (manufacturerRawData?.bytes) candidates.push(manufacturerRawData.bytes);
  for (const [key, value] of Object.entries(manufacturerData ?? {})) {
    if (!value?.bytes) continue;
    candidates.push(value.bytes);
    if (Number.parseInt(key, 16) === COMPANY_ID) candidates.push([0xff, 0xff, ...value.bytes]);
  }
  for (const bytes of candidates) {
    if (bytes.length >= 8 && bytes[0] === 0xff && bytes[1] === 0xff) return bytes.slice(2, 8).map(hex).join(':');
  }
  return null;
}

function toScanned(peripheral: Peripheral): ScannedIcm {
  return {
    id: peripheral.id,
    name: peripheral.advertising?.localName ?? peripheral.name ?? 'Unnamed trailer',
    serial: serialFromAdvertising(peripheral),
    rssi: peripheral.rssi ?? null,
  };
}

// iOS connection attempts never time out on their own.
async function connectWithTimeout(manager: BleManager, id: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out connecting to the trailer. Try again.')), CONNECT_TIMEOUT_MS);
  });
  try {
    await Promise.race([manager.connect(id), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Android: bonds explicitly. iOS bonds on its own when the encrypted characteristics are first used. */
async function bondIfNeeded(manager: BleManager, id: string) {
  if (Platform.OS !== 'android') return;
  const bonded = await manager.getBondedPeripherals();
  if (bonded.some((peripheral) => peripheral.id === id)) return;
  try {
    await manager.createBond(id);
  } catch {
    throw new Error(BONDING_REFUSED);
  }
}

async function requestMtu(manager: BleManager, id: string) {
  if (Platform.OS !== 'android') return IOS_ASSUMED_MTU;
  const mtu = await manager.requestMTU(id, REQUESTED_MTU).catch(() => 23);
  if (mtu < MIN_TEXT_MTU) throw new Error("This phone couldn't set up a fast enough link to the trailer. Try again.");
  return mtu;
}

async function openTransport(ble: BleLibrary, id: string): Promise<Transport> {
  const { default: manager, BleState: states } = ble;
  const messageListeners = new Set<(text: string) => void>();
  const dataListeners = new Set<(packet: Uint8Array) => void>();
  const lostListeners = new Set<() => void>();

  await connectWithTimeout(manager, id);
  const subscriptions: { remove(): void }[] = [];
  const cleanup = () => subscriptions.splice(0).forEach((s) => s.remove());

  try {
    const mtu = await requestMtu(manager, id);
    await bondIfNeeded(manager, id);
    await manager.retrieveServices(id, [SERVICE_UUID]);

    subscriptions.push(
      manager.onDidUpdateValueForCharacteristic(({ peripheral, characteristic, value }) => {
        if (peripheral !== id) return;
        if (sameUuid(characteristic, EVENTS_UUID)) {
          const text = String.fromCharCode(...value);
          messageListeners.forEach((listener) => listener(text));
        } else if (sameUuid(characteristic, DATA_UUID)) {
          const packet = Uint8Array.from(value);
          dataListeners.forEach((listener) => listener(packet));
        }
      }),
    );

    try {
      // Subscribing needs an encrypted link: on iOS this is what shows the system pair prompt.
      await manager.startNotification(id, SERVICE_UUID, EVENTS_UUID);
      await manager.startNotification(id, SERVICE_UUID, DATA_UUID);
    } catch {
      throw new Error(BONDING_REFUSED);
    }

    authStorage?.setItem(USED_KEY, 'true');

    let open = true;
    const lost = () => {
      if (!open) return;
      open = false;
      cleanup();
      lostListeners.forEach((listener) => listener());
    };
    subscriptions.push(
      manager.onDisconnectPeripheral(({ peripheral }) => {
        if (peripheral === id) lost();
      }),
      manager.onDidUpdateState(({ state }) => {
        if (state !== states.On) lost();
      }),
    );

    const listen = <T,>(set: Set<T>, listener: T) => {
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    };

    return {
      mtu,
      writeCommand: (text) =>
        manager.write(id, SERVICE_UUID, COMMAND_UUID, Array.from(text, (c) => c.charCodeAt(0)), MAX_MESSAGE_BYTES),
      onMessage: (listener) => listen(messageListeners, listener),
      writeData: (packet) => manager.writeWithoutResponse(id, SERVICE_UUID, DATA_UUID, Array.from(packet), packet.length),
      onData: (listener) => listen(dataListeners, listener),
      onLost: (listener) => listen(lostListeners, listener),
      disconnect: () => {
        open = false;
        cleanup();
        manager.disconnect(id).catch((e) => console.warn('Bluetooth disconnect failed:', e));
      },
    };
  } catch (e) {
    cleanup();
    manager.disconnect(id).catch(() => {});
    throw e;
  }
}

export const bleConnector: Connector = {
  async scan(onFound, onFinished) {
    const ble = loadBle();
    const { default: manager, BleScanMode } = ble;

    await requestAndroidPermissions();
    await ensureBluetoothOn(ble);

    // A connected ICM stops advertising, so one this phone is already connected to (e.g. after a JS
    // reload) only shows up here. Its serial is confirmed by VERSION after connecting.
    const connected = await manager.getConnectedPeripherals([SERVICE_UUID]);
    connected.forEach((peripheral) => onFound(toScanned(peripheral)));

    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      subscription.remove();
      manager.stopScan().catch(() => {});
      onFinished();
    };
    const timer = setTimeout(stop, SCAN_SECONDS * 1000);
    const subscription = manager.onDiscoverPeripheral((peripheral) => onFound(toScanned(peripheral)));

    try {
      await manager.scan({ serviceUUIDs: [SERVICE_UUID], seconds: SCAN_SECONDS, scanMode: BleScanMode.LowLatency });
    } catch (e) {
      stop();
      throw e;
    }
    return stop;
  },

  async connect(icm) {
    const ble = loadBle();
    await requestAndroidPermissions();
    await ensureBluetoothOn(ble);
    return openTransport(ble, icm.id);
  },

  async restore() {
    // Only on iPhone, and only once this phone has used Bluetooth: starting the manager earlier would
    // show the Bluetooth permission prompt at app start.
    if (Platform.OS !== 'ios' || authStorage?.getItem(USED_KEY) !== 'true') return null;
    let ble: BleLibrary;
    try {
      ble = loadBle();
    } catch {
      return null;
    }
    const { default: manager } = ble;
    return new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (id: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        subscription.remove();
        resolve(id);
      };
      // Subscribed before starting: iOS reports the restored link while the manager is created.
      const subscription = manager.onCentralManagerWillRestoreState(({ peripherals }) =>
        finish(peripherals[0]?.id ?? null),
      );
      const timer = setTimeout(() => finish(null), RESTORE_WAIT_MS);
      manager.start(startOptions()).catch(() => finish(null));
    });
  },
};
