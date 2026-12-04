import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';

import { connectToTrailer, NO_DATA_MESSAGE, type TrailerConnection } from './manager';
import { applyEvent, commands, initialTrailerState, parseEvent, type IcmEvent, type TrailerState } from './protocol';

export type BluetoothStatus = 'disconnected' | 'connecting' | 'connected';

type BluetoothContextValue = {
  status: BluetoothStatus;
  /** Why the last attempt failed or the link dropped, or null. */
  error: string | null;
  /** The connected trailer's Bluetooth ID, or null. */
  connectedDeviceId: string | null;
  /** What the in-cab module has reported on this connection. Empty while disconnected. */
  trailer: TrailerState;
  /** Set while connected to a module whose firmware has no data service. */
  dataNotice: string | null;
  /** Connects to this paired trailer, or to the first trailer found if no ID is given. */
  connect: (deviceId?: string) => Promise<void>;
  disconnect: () => void;
  /** Asks the module for its list of paired lamps again. */
  refresh: () => void;
  /** Silences the in-cab module's alarm. Rejects if the command couldn't be sent. */
  silence: () => Promise<void>;
};

const BluetoothContext = createContext<BluetoothContextValue | null>(null);

export function useBluetooth() {
  const value = use(BluetoothContext);
  if (!value) throw new Error('useBluetooth must be used inside <BluetoothProvider />');
  return value;
}

type TrailerAction = { type: 'event'; event: IcmEvent } | { type: 'reset' };

function trailerReducer(state: TrailerState, action: TrailerAction) {
  return action.type === 'reset' ? initialTrailerState : applyEvent(state, action.event);
}

export function BluetoothProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<BluetoothStatus>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [connectedDeviceId, setConnectedDeviceId] = useState<string | null>(null);
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [trailer, dispatch] = useReducer(trailerReducer, initialTrailerState);
  const connectionRef = useRef<TrailerConnection | null>(null);
  const isMounted = useRef(true);

  // This provider unmounts on sign-out, which should also drop the link.
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      connectionRef.current?.disconnect();
      connectionRef.current = null;
    };
  }, []);

  // One write at a time: Android rejects a write that starts while another is still in flight.
  const sendQueue = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback((command: string) => {
    const sent = sendQueue.current.then(() => {
      if (!connectionRef.current) throw new Error('Connect to the trailer first.');
      return connectionRef.current.send(command);
    });
    sendQueue.current = sent.catch(() => {});
    return sent;
  }, []);
  const sendQuietly = useCallback(
    (command: string) => {
      send(command).catch((e) => console.warn(`Couldn't send ${command}:`, e));
    },
    [send],
  );

  const connect = useCallback(
    async (deviceId?: string) => {
      setStatus('connecting');
      setError(null);
      setDataNotice(null);
      dispatch({ type: 'reset' });
      try {
        const connection = await connectToTrailer(
          {
            onLine: (line) => {
              const event = parseEvent(line);
              if (event) dispatch({ type: 'event', event });
              else console.warn('Ignored line from the trailer:', line);
            },
            onLost: () => {
              connectionRef.current = null;
              setConnectedDeviceId(null);
              setStatus('disconnected');
              setError('Connection to the trailer was lost.');
              dispatch({ type: 'reset' });
            },
          },
          deviceId,
        );
        if (!isMounted.current) {
          connection.disconnect();
          return;
        }
        connectionRef.current = connection;
        setConnectedDeviceId(connection.deviceId);
        setStatus('connected');
        if (connection.hasData) {
          sendQuietly(commands.time());
          sendQuietly(commands.list());
        } else {
          setDataNotice(NO_DATA_MESSAGE);
        }
      } catch (e) {
        console.warn('Bluetooth connect failed:', e);
        setStatus('disconnected');
        // The library rejects with raw strings and objects, which aren't fit to show.
        setError(e instanceof Error ? e.message : "Couldn't connect to the trailer. Try again.");
      }
    },
    [sendQuietly],
  );

  const disconnect = useCallback(() => {
    connectionRef.current?.disconnect();
    connectionRef.current = null;
    setConnectedDeviceId(null);
    setStatus('disconnected');
    setError(null);
    setDataNotice(null);
    dispatch({ type: 'reset' });
  }, []);

  const refresh = useCallback(() => sendQuietly(commands.list()), [sendQuietly]);
  const silence = useCallback(() => send(commands.silence()), [send]);

  const value = useMemo<BluetoothContextValue>(
    () => ({ status, error, connectedDeviceId, trailer, dataNotice, connect, disconnect, refresh, silence }),
    [status, error, connectedDeviceId, trailer, dataNotice, connect, disconnect, refresh, silence],
  );

  return <BluetoothContext value={value}>{children}</BluetoothContext>;
}
