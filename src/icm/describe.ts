// Plain-language wording for alerts (docs/app_protocol.md section 8.2), shared by the Home alert cards
// and the notification history so both say the same thing.
import type { Output } from './constants';
import type { AlertKey, PairedLamp } from './messages';

export const OUTPUT_NAMES: Record<Output, string> = { RUN: 'running', STOP_TURN: 'stop/turn', BACKUP: 'backup' };

/** Plain text for an alert, e.g. "stop/turn lamp fault". */
export function alertText({ type: alertType, detail }: AlertKey) {
  switch (alertType) {
    case 'VERSION_MISMATCH':
      return 'firmware doesn’t match the in-cab module. Update needed';
    case 'UNPLUGGED':
      return 'Trailer unplugged: the lamps lost truck power';
    case 'LAMP_POWER_LOST':
      return 'lost power. Check its wiring';
    case 'LINK_LOST':
      return 'No lamps are responding';
    case 'FEED_LOST':
      return `12 V feed ${detail ?? ''} missing`.trim();
    case 'LAMP_FAULT':
      return `${OUTPUT_NAMES[detail as Output] ?? (detail ?? '').toLowerCase()} lamp fault`.trim();
    case 'LAMP_SILENT':
      return 'not reporting';
    case 'LAMPS_MISSING':
      return detail ? `Only ${detail.replace('/', ' of ')} lamps checked in` : 'Some lamps haven’t checked in';
    default:
      return alertType.replaceAll('_', ' ').toLowerCase();
  }
}

export function lampName(lamps: PairedLamp[], mac: string) {
  return lamps.find((l) => l.mac === mac)?.label ?? `Lamp ${mac.slice(-5)}`;
}

export function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The full line for an alert, with the lamp's label when it's about one lamp. */
export function alertTitle(alert: AlertKey, lamps: PairedLamp[]) {
  const text = alertText(alert);
  return alert.mac ? `${lampName(lamps, alert.mac)}: ${text}` : capitalize(text);
}

/**
 * NOT_NOW on a lamp command (LABEL, FLASH, REMOVE, pairing): the ICM refuses them while a firmware
 * update is open (protocol 11.2).
 */
export const UPDATE_IN_PROGRESS_TEXT =
  "A firmware update on this trailer isn't finished, so lamp changes are on hold. Finish or cancel it on Update firmware, then try again.";
