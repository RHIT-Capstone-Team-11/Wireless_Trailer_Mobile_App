// What the app knows about the connected trailer, built from the connection sequence and then kept
// current by events (docs/app_protocol.md sections 7 and 8). Pure, so it can be unit tested.

import { ALERT_LEVELS } from './constants';
import { sameAlert, type Alert, type Incoming, type LampStatus, type Mac, type PairedLamp } from './messages';

export type TrailerState = {
  lamps: PairedLamp[];
  status: Record<Mac, LampStatus>;
  alerts: Alert[];
};

export const emptyTrailer: TrailerState = { lamps: [], status: {}, alerts: [] };

/** Applies one event. Lines that don't change trailer state (pairing, logs, updates) are ignored here. */
export function applyIcmEvent(state: TrailerState, message: Incoming): TrailerState {
  switch (message.kind) {
    case 'alert':
      return { ...state, alerts: [...state.alerts.filter((a) => !sameAlert(a, message.alert)), message.alert] };
    case 'clear':
      return { ...state, alerts: state.alerts.filter((a) => !sameAlert(a, message.key)) };
    case 'silenced':
      return {
        ...state,
        alerts: state.alerts.map((a) => (sameAlert(a, message.key) ? { ...a, sound: 'SILENCED' as const } : a)),
      };
    case 'status': {
      const { status } = message;
      return {
        ...state,
        status: { ...state.status, [status.mac]: status },
        lamps: state.lamps.map((lamp) => (lamp.mac === status.mac ? { ...lamp, online: status.online } : lamp)),
      };
    }
    default:
      return state;
  }
}

/** Most severe first; within a level, newest first. */
export function sortAlerts(alerts: Alert[]) {
  return [...alerts].sort((a, b) => ALERT_LEVELS.indexOf(a.level) - ALERT_LEVELS.indexOf(b.level) || a.ageS - b.ageS);
}

export type LampGroup = { id: 'RUN' | 'LEFT' | 'RIGHT' | 'OTHER'; title: string; lamps: PairedLamp[] };

/**
 * Lamps by what they do. A lamp with two jobs (e.g. running + left) is in both groups, because losing
 * it loses both. Groups with no lamps are left out.
 */
export function groupLamps(lamps: PairedLamp[]): LampGroup[] {
  const groups: LampGroup[] = [
    { id: 'RUN', title: 'Running', lamps: lamps.filter((l) => l.signals.includes('RUN')) },
    { id: 'LEFT', title: 'Left', lamps: lamps.filter((l) => l.signals.includes('LEFT')) },
    { id: 'RIGHT', title: 'Right', lamps: lamps.filter((l) => l.signals.includes('RIGHT')) },
    {
      id: 'OTHER',
      title: 'Other',
      lamps: lamps.filter((l) => !l.signals.some((s) => s === 'RUN' || s === 'LEFT' || s === 'RIGHT')),
    },
  ];
  return groups.filter((g) => g.lamps.length > 0);
}

/** The in-cab module isn't hearing from this lamp. */
export function lampDisconnected(lamp: PairedLamp, status: LampStatus | undefined) {
  return !lamp.online || status?.online === false;
}

/**
 * Lamps with a problem that no active alert already reports, so each fault is shown once. A
 * trailer-wide UNPLUGGED or LINK_LOST explains every disconnected lamp.
 */
export function lampsWithoutAlert({ lamps, status, alerts }: TrailerState) {
  const wholeTrailerDown = alerts.some((a) => a.type === 'UNPLUGGED' || a.type === 'LINK_LOST');
  return lamps.filter(
    (lamp) =>
      lampNeedsAttention(lamp, status[lamp.mac]) &&
      !alerts.some((a) => a.mac === lamp.mac) &&
      !(wholeTrailerDown && lampDisconnected(lamp, status[lamp.mac])),
  );
}

/** A lamp needs attention when it's offline, has a fault, or is missing a 12 V feed. */
export function lampNeedsAttention(lamp: PairedLamp, status: LampStatus | undefined) {
  if (!lamp.online) return true;
  if (!status) return false;
  return !status.online || status.faults.length > 0 || !status.feedA || !status.feedB;
}
