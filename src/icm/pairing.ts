// What the Set up lamps screen knows during pairing (docs/app_protocol.md section 6, HANDOFF 9.5).
// Pure, so it can be unit tested.
import type { Signal } from './constants';
import type { Incoming, Mac } from './messages';

export type FoundLamp = { mac: Mac; rssi: number };
export type SavedLamp = { mac: Mac; label: string; signals: Signal[] };

export type PairingState = {
  /** Unpaired lamps the ICM can hear, strongest first. */
  found: FoundLamp[];
  /** The lamp asked to blink, until it's saved, times out, or another one is picked. */
  blinking: Mac | null;
  /** Lamps saved in this session, in the order they were saved. */
  saved: SavedLamp[];
  /** A message about one lamp (e.g. it stopped blinking), shown on its row. */
  notice: { mac: Mac; text: string } | null;
  /** Set when the ICM ended pairing on its own, e.g. "TIMEOUT". */
  ended: string | null;
};

export const startPairing: PairingState = { found: [], blinking: null, saved: [], notice: null, ended: null };

const byStrength = (lamps: FoundLamp[]) => [...lamps].sort((a, b) => b.rssi - a.rssi);

/** Applies a FOUND, LOST, FAIL … NOT_SELECTED or PAIR ENDED event. Other lines change nothing. */
export function applyPairingEvent(state: PairingState, message: Incoming): PairingState {
  switch (message.kind) {
    case 'found':
      if (state.saved.some((l) => l.mac === message.mac)) return state;
      return {
        ...state,
        found: byStrength([...state.found.filter((l) => l.mac !== message.mac), { mac: message.mac, rssi: message.rssi }]),
      };
    case 'lost':
      return {
        ...state,
        found: state.found.filter((l) => l.mac !== message.mac),
        blinking: state.blinking === message.mac ? null : state.blinking,
        notice: state.notice?.mac === message.mac ? null : state.notice,
      };
    case 'fail':
      if (message.reason !== 'NOT_SELECTED' || !message.mac) return state;
      return {
        ...state,
        blinking: state.blinking === message.mac ? null : state.blinking,
        notice: { mac: message.mac, text: 'Lamp not selected. Tap it to try again.' },
      };
    case 'pairEnded':
      return { ...state, blinking: null, ended: message.reason };
    default:
      return state;
  }
}

export function lampBlinking(state: PairingState, mac: Mac): PairingState {
  return { ...state, blinking: mac, notice: null };
}

export function lampNotice(state: PairingState, mac: Mac, text: string, drop = false): PairingState {
  return {
    ...state,
    blinking: state.blinking === mac ? null : state.blinking,
    found: drop ? state.found.filter((l) => l.mac !== mac) : state.found,
    notice: drop ? null : { mac, text },
  };
}

/** After `OK <MAC>` to LABEL: the lamp moves from found to saved. */
export function lampSaved(state: PairingState, lamp: SavedLamp): PairingState {
  return {
    ...state,
    found: state.found.filter((l) => l.mac !== lamp.mac),
    blinking: null,
    notice: null,
    saved: [...state.saved, lamp],
  };
}

/** LEFT and RIGHT can't be combined, so picking one drops the other (D10). */
export function toggleSignal(signals: Signal[], signal: Signal): Signal[] {
  if (signals.includes(signal)) return signals.filter((s) => s !== signal);
  const opposite: Signal | null = signal === 'LEFT' ? 'RIGHT' : signal === 'RIGHT' ? 'LEFT' : null;
  return [...signals.filter((s) => s !== opposite), signal].sort(
    (a, b) => ORDER.indexOf(a) - ORDER.indexOf(b),
  );
}

const ORDER: Signal[] = ['RUN', 'LEFT', 'RIGHT', 'BACKUP'];
