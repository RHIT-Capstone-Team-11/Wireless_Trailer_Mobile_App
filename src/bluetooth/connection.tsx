// The app's one connection to an ICM, shared by every signed-in screen.
// Runs the connection sequence (docs/app_protocol.md section 7) and keeps the trailer state current.
//
// NAME is sent from Home, which knows the saved trailer name. Not yet: uploading the lamp snapshot and
// alert history, and connecting by serial; those need the cloud trailer tables (HANDOFF M3).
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

import { useSession } from '@/auth/session';
import { IcmClient } from '@/icm/client';
import { getConnector } from '@/icm/connector';
import { PROTOCOL_VERSION, SCAN_SECONDS } from '@/icm/constants';
import type { AlertKey, Incoming } from '@/icm/messages';
import { saveTripTime } from '@/logs/store';
import { applyIcmEvent, emptyTrailer, type TrailerState } from '@/icm/trailerState';
import type { ScannedIcm } from '@/icm/transport';
import {
  alertChangeNotification,
  alertNotification,
  recordNotification,
  type NewNotification,
} from '@/notifications/history';
import { shouldNotify } from '@/notifications/policy';
import { startTrailerService, stopTrailerService } from '../../modules/trailer-service/src';
import {
  presentAlertNotification,
  presentConnectionNotification,
  requestNotificationPermission,
} from '@/notifications/system';

export type BluetoothStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  /** The ICM speaks an older protocol: only VERSION and the update flow are allowed. */
  | 'icm-outdated';

export type ConnectedIcm = { id: string; name: string; serial: string; firmware: string; protocol: number };

type BluetoothContextValue = {
  status: BluetoothStatus;
  /** Why the last attempt failed or the link dropped, or null. */
  error: string | null;
  icm: ConnectedIcm | null;
  trailer: TrailerState;
  /** For screens that send their own commands (debug, lamp setup). Null unless connected. */
  client: IcmClient | null;
  /** Connects to the ICM with this phone Bluetooth ID, or to the first one found if none is given. */
  connect: (deviceId?: string) => Promise<void>;
  disconnect: () => void;
  /** Reads the lamps, alerts and status again. */
  refresh: () => Promise<void>;
  /** Silences one alert (D16). Rejects with an IcmError if the ICM refuses. */
  silence: (alert: AlertKey) => Promise<void>;
};

const BluetoothContext = createContext<BluetoothContextValue | null>(null);

export function useBluetooth() {
  const value = use(BluetoothContext);
  if (!value) throw new Error('useBluetooth must be used inside <BluetoothProvider />');
  return value;
}

/** Scans until the wanted ICM (or any, with no ID) shows up. */
function findIcm(deviceId?: string) {
  return new Promise<ScannedIcm>((resolve, reject) => {
    let settled = false;
    let stop: (() => void) | null = null;
    getConnector()
      .scan(
        (icm) => {
          if (settled || (deviceId && icm.id !== deviceId)) return;
          settled = true;
          stop?.();
          resolve(icm);
        },
        () => {
          if (settled) return;
          settled = true;
          reject(new Error("Couldn't find the trailer. Make sure the in-cab module is plugged in and nearby."));
        },
      )
      .then((stopScan) => {
        stop = stopScan;
        if (settled) stopScan();
      }, reject);
    // Belt and braces: scans end on their own after SCAN_SECONDS.
    setTimeout(() => stop?.(), (SCAN_SECONDS + 1) * 1000);
  });
}

function messageFrom(e: unknown) {
  return e instanceof Error ? e.message : "Couldn't connect to the trailer. Try again.";
}

export function BluetoothProvider({ children }: PropsWithChildren) {
  const { user } = useSession();
  const account = user?.email ?? null;
  // A ref, so changing the setting reaches the event handler of a connection that's already open.
  const warningAlertsRef = useRef(true);
  useEffect(() => {
    warningAlertsRef.current = user?.warningAlerts ?? true;
  }, [user?.warningAlerts]);
  const [status, setStatus] = useState<BluetoothStatus>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [icm, setIcm] = useState<ConnectedIcm | null>(null);
  const [trailer, setTrailer] = useState<TrailerState>(emptyTrailer);
  const [client, setClient] = useState<IcmClient | null>(null);
  const clientRef = useRef<IcmClient | null>(null);
  // Latest trailer state, for wording events (lamp labels, alert levels) outside of render.
  const trailerRef = useRef<TrailerState>(emptyTrailer);
  useEffect(() => {
    trailerRef.current = trailer;
  }, [trailer]);

  const note = useCallback(
    (notification: NewNotification) => {
      if (!account) return;
      const added = recordNotification(account, notification);
      // Only new alerts reach the phone's notifications; the history skips ones already open.
      if (added && notification.kind === 'alert' && notification.level && shouldNotify(notification.level, warningAlertsRef.current)) {
        void presentAlertNotification(
          notification.level,
          notification.trailer,
          notification.title,
          notification.alert?.mac ?? null,
        );
      }
      // Not 'disconnected': that one is the driver's own choice, so they already know.
      if ((notification.kind === 'connected' || notification.kind === 'connection-lost') && notification.trailer) {
        void presentConnectionNotification(
          notification.kind,
          notification.trailer,
          notification.title,
          notification.body ?? null,
        );
      }
    },
    [account],
  );

  /** Adds history entries for events that change what the driver should know. */
  const noteEvent = useCallback(
    (trailerName: string, message: Incoming) => {
      const { alerts, lamps } = trailerRef.current;
      if (message.kind === 'alert') note(alertNotification(trailerName, message.alert, lamps));
      else if (message.kind === 'clear') note(alertChangeNotification('cleared', trailerName, message.key, alerts, lamps));
      else if (message.kind === 'silenced') note(alertChangeNotification('silenced', trailerName, message.key, alerts, lamps));
    },
    [note],
  );

  const teardown = useCallback(() => {
    const current = clientRef.current;
    clientRef.current = null;
    if (current) {
      current.close();
      current.transport.disconnect();
    }
    setClient(null);
    setIcm(null);
    setTrailer(emptyTrailer);
    stopTrailerService();
  }, []);

  const loadTrailer = useCallback(async (c: IcmClient) => {
    const lamps = await c.list();
    const alerts = await c.alerts();
    const statuses = await c.status();
    if (clientRef.current !== c) return null;
    const loaded: TrailerState = { lamps, alerts, status: Object.fromEntries(statuses.map((s) => [s.mac, s])) };
    setTrailer(loaded);
    return loaded;
  }, []);

  const connect = useCallback(
    async (deviceId?: string) => {
      teardown();
      setStatus('connecting');
      setError(null);
      // Asked when the driver first connects, so the connected notification and alerts can reach the
      // phone. Awaited so the first connect's notification isn't dropped while the prompt is open.
      // The system asks only once; later calls return straight away.
      await requestNotificationPermission();
      try {
        const scanned = await findIcm(deviceId);
        const transport = await getConnector().connect(scanned);
        const c = new IcmClient(transport);
        clientRef.current = c;

        c.onEvent((message: Incoming) => {
          noteEvent(scanned.name, message);
          setTrailer((state) => applyIcmEvent(state, message));
        });
        transport.onLost(() => {
          if (clientRef.current !== c) return;
          clientRef.current = null;
          c.close();
          setClient(null);
          setIcm(null);
          setTrailer(emptyTrailer);
          setStatus('disconnected');
          setError('Connection to the trailer was lost.');
          stopTrailerService();
          note({
            kind: 'connection-lost',
            trailer: scanned.name,
            title: `Lost connection to ${scanned.name}`,
            body: "Trailer alerts won't reach this phone until it reconnects. Open Wire[Less] to reconnect.",
          });
        });

        const version = await c.version();
        setIcm({ id: scanned.id, name: scanned.name, ...version });
        setClient(c);

        if (version.protocol > PROTOCOL_VERSION) {
          teardown();
          setStatus('disconnected');
          setError('Update the Wire[Less] app to use this trailer.');
          return;
        }
        if (version.protocol < PROTOCOL_VERSION) {
          setStatus('icm-outdated');
          setError('This ICM needs a firmware update.');
          note({ kind: 'icm-outdated', trailer: scanned.name, title: `${scanned.name} needs a firmware update` });
          return;
        }

        const clock = await c.time();
        // Lets log records (trip + seconds since power-on) be shown in real time later (protocol 10.4).
        saveTripTime(version.serial, clock.trip, clock.uptimeS, new Date());
        const loaded = await loadTrailer(c);
        if (clientRef.current === c && loaded) {
          setStatus('connected');
          // Android: the permanent "Connected to <trailer>" notification keeps alerts coming in the
          // background (D31). iPhone uses background Bluetooth mode; web does nothing.
          startTrailerService(scanned.name);
          const active = loaded.alerts.length;
          note({
            kind: 'connected',
            trailer: scanned.name,
            title: `Connected to ${scanned.name}`,
            body: `${loaded.lamps.length} ${loaded.lamps.length === 1 ? 'lamp' : 'lamps'}, ${active === 0 ? 'no active alerts' : `${active} active ${active === 1 ? 'alert' : 'alerts'}`}`,
          });
          // Alerts already active when connecting; ones already in the history aren't repeated.
          for (const alert of loaded.alerts) note(alertNotification(scanned.name, alert, loaded.lamps));
        }
      } catch (e) {
        console.warn('ICM connect failed:', e);
        teardown();
        setStatus('disconnected');
        setError(messageFrom(e));
        note({ kind: 'connect-failed', trailer: null, title: "Couldn't connect to the trailer", body: messageFrom(e) });
      }
    },
    [teardown, loadTrailer, note, noteEvent],
  );

  const disconnect = useCallback(() => {
    const name = clientRef.current ? (icm?.name ?? null) : null;
    teardown();
    if (name) note({ kind: 'disconnected', trailer: name, title: `Disconnected from ${name}` });
    setStatus('disconnected');
    setError(null);
  }, [teardown, note, icm]);

  // The root layout remounts this provider when the account changes, so unmounting drops the link.
  useEffect(() => teardown, [teardown]);

  // iPhone: if iOS relaunched the app in the background with a trailer still connected (state
  // restoration), pick the link back up. Reconnecting re-reads ALERTS, so an alert that arrived while
  // the app was relaunching still notifies.
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    getConnector()
      .restore?.()
      .then((id) => {
        if (!cancelled && id && !clientRef.current) void connect(id);
      })
      .catch((e) => console.warn('Bluetooth restore failed:', e));
    return () => {
      cancelled = true;
    };
    // Once per signed-in provider; connect changes identity often and mustn't re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);

  const refresh = useCallback(async () => {
    if (clientRef.current) await loadTrailer(clientRef.current);
  }, [loadTrailer]);

  const silence = useCallback(async (alert: AlertKey) => {
    if (!clientRef.current) throw new Error('Connect to the trailer first.');
    await clientRef.current.silence(alert);
  }, []);

  const value = useMemo<BluetoothContextValue>(
    () => ({ status, error, icm, trailer, client, connect, disconnect, refresh, silence }),
    [status, error, icm, trailer, client, connect, disconnect, refresh, silence],
  );

  return <BluetoothContext value={value}>{children}</BluetoothContext>;
}
