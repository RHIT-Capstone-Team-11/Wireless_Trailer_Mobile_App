import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';

import { connectToTrailer } from './manager';

export type BluetoothStatus = 'disconnected' | 'connecting' | 'connected';

type BluetoothContextValue = {
  status: BluetoothStatus;
  /** Why the last attempt failed or the link dropped, or null. */
  error: string | null;
  /** The connected trailer's Bluetooth ID, or null. */
  connectedDeviceId: string | null;
  /** Connects to this paired trailer, or to the first trailer found if no ID is given. */
  connect: (deviceId?: string) => Promise<void>;
  disconnect: () => void;
};

const BluetoothContext = createContext<BluetoothContextValue | null>(null);

export function useBluetooth() {
  const value = use(BluetoothContext);
  if (!value) throw new Error('useBluetooth must be used inside <BluetoothProvider />');
  return value;
}

export function BluetoothProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<BluetoothStatus>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [connectedDeviceId, setConnectedDeviceId] = useState<string | null>(null);
  const disconnectRef = useRef<(() => void) | null>(null);
  const isMounted = useRef(true);

  // This provider unmounts on sign-out, which should also drop the link.
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      disconnectRef.current?.();
      disconnectRef.current = null;
    };
  }, []);

  const connect = useCallback(async (deviceId?: string) => {
    setStatus('connecting');
    setError(null);
    try {
      const connection = await connectToTrailer(() => {
        disconnectRef.current = null;
        setConnectedDeviceId(null);
        setStatus('disconnected');
        setError('Connection to the trailer was lost.');
      }, deviceId);
      if (!isMounted.current) {
        connection.disconnect();
        return;
      }
      disconnectRef.current = connection.disconnect;
      setConnectedDeviceId(connection.deviceId);
      setStatus('connected');
    } catch (e) {
      console.warn('Bluetooth connect failed:', e);
      setStatus('disconnected');
      // The library rejects with raw strings and objects, which aren't fit to show.
      setError(e instanceof Error ? e.message : "Couldn't connect to the trailer. Try again.");
    }
  }, []);

  const disconnect = useCallback(() => {
    disconnectRef.current?.();
    disconnectRef.current = null;
    setConnectedDeviceId(null);
    setStatus('disconnected');
    setError(null);
  }, []);

  const value = useMemo<BluetoothContextValue>(
    () => ({ status, error, connectedDeviceId, connect, disconnect }),
    [status, error, connectedDeviceId, connect, disconnect],
  );

  return <BluetoothContext value={value}>{children}</BluetoothContext>;
}
