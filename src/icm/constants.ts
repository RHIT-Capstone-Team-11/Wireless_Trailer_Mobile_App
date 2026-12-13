// Values from docs/app_protocol.md (protocol version 1). The firmware repo's copy is the source of truth:
// change these only when that file changes. Section numbers below refer to it.

// ---- Bluetooth (sections 2, 3) ----

export const SERVICE_UUID = '09de76ee-0e18-442b-93e7-fc6c8b2bfe32';
/** App → ICM text commands. Write with response. */
export const COMMAND_UUID = '08afcd29-0a88-4728-9cd8-3b769b1642f9';
/** ICM → app text replies and events. Notify. */
export const EVENTS_UUID = '0867a3a6-bec8-4935-8607-ccb576f796c5';
/** Binary transfers: firmware (app → ICM, write without response), logs (ICM → app, notify). */
export const DATA_UUID = 'daec31be-fb00-49fc-8cf8-7cf73a21bd12';

/** Manufacturer data company ID in the advertisement, followed by the 6-byte serial. */
export const COMPANY_ID = 0xffff;
export const PROTOCOL_VERSION = 1;

/** The ICM accepts up to 517; Android has to ask, iOS negotiates on its own. */
export const REQUESTED_MTU = 517;
/** Text messages need at least this MTU (128 + 3). */
export const MIN_TEXT_MTU = 131;

// ---- Limits (section 12) ----

export const MAX_MESSAGE_BYTES = 128;
export const MAX_LAMPS = 16;
export const LABEL_MAX = 48;
export const NAME_MAX = 24;
export const BONDING_WINDOW_S = 30;
/** Identify blink length, in and out of pairing. Set on the ICM; the app only shows it. */
export const BLINK_TIMEOUT_S = 60;

// ---- App-side timing (section 5.2). The ICM's own timers may be tuned in testing; these are ours. ----

export const SCAN_SECONDS = 10;
export const CONNECT_TIMEOUT_MS = 15_000;
export const REPLY_TIMEOUT_MS = 5_000;
export const LABEL_TIMEOUT_MS = 15_000;
/** For REMOVE, and per lamp for REMOVE ALL. */
export const REMOVE_TIMEOUT_MS = 10_000;

// ---- Vocabulary (sections 5.4, 8, 9) ----

export const SIGNALS = ['RUN', 'LEFT', 'RIGHT', 'BACKUP'] as const;
export type Signal = (typeof SIGNALS)[number];
/** Signals the ICM accepts today. BACKUP is shown greyed out ("Not implemented yet"). */
export const ENABLED_SIGNALS: readonly Signal[] = ['RUN', 'LEFT', 'RIGHT'];

export const OUTPUTS = ['RUN', 'STOP_TURN', 'BACKUP'] as const;
export type Output = (typeof OUTPUTS)[number];

export const ALERT_LEVELS = ['CRITICAL', 'URGENT', 'WARNING', 'INFO'] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];

export const ALERT_TYPES = [
  'VERSION_MISMATCH',
  'UNPLUGGED',
  'LAMP_POWER_LOST',
  'LINK_LOST',
  'FEED_LOST',
  'LAMP_FAULT',
  'LAMP_SILENT',
  'LAMPS_MISSING',
] as const;
/** Known types are listed above; unknown ones are kept as text so a newer ICM doesn't break the app. */
export type AlertType = (typeof ALERT_TYPES)[number] | (string & {});

export const SOUNDS = ['ON', 'SILENCED', 'NONE'] as const;
export type Sound = (typeof SOUNDS)[number];

export type FailReason =
  | 'NOT_SELECTED'
  | 'NOT_REACHED'
  | 'FULL'
  | 'UNKNOWN_MAC'
  | 'BAD_SIGNALS'
  | 'BAD_LABEL'
  | 'TOO_BIG'
  | 'BAD_CHECKSUM'
  | (string & {});

export type ErrReason = 'UNKNOWN' | 'BAD_FORMAT' | 'TOO_LONG' | 'NOT_NOW' | 'NOT_FOUND' | (string & {});

/** Suggested app text for FAIL reasons (section 9). */
export const FAIL_TEXT: Record<string, string> = {
  NOT_SELECTED: 'Lamp not selected. Tap it to try again.',
  NOT_REACHED: "Couldn't reach this lamp. Check its power and try again.",
  FULL: `This trailer already has ${MAX_LAMPS} lamps.`,
  UNKNOWN_MAC: 'This lamp is no longer nearby.',
  BAD_SIGNALS: 'Choose Running, Left or Right. Left and right can’t be combined.',
  BAD_LABEL: 'Use letters, numbers, spaces and - \' / & only.',
  TOO_BIG: 'This firmware file is too large.',
  BAD_CHECKSUM: 'The download was damaged. Try again.',
};

// ---- Logs and firmware updates (sections 10 and 11) ----

/** A log download that gets no Data packet or LOG END for this long is treated as cut short and resumed. */
export const LOG_IDLE_TIMEOUT_MS = 10_000;
/** Downloads (first try plus resumes) before giving up. */
export const LOG_MAX_ATTEMPTS = 5;
/** The app asks UPDATE STATUS every 32 KB and resends from `bytes_have` if the ICM is behind. */
export const UPDATE_STATUS_EVERY_BYTES = 32 * 1024;
/** Waiting for UPDATE events (per-lamp install) before giving up. */
export const UPDATE_EVENT_TIMEOUT_MS = 5 * 60_000;
/** Firmware versions are dates: YYYY.MM.DD, with an optional .N for a second build that day (section 5.5). */
export const FIRMWARE_VERSION_PATTERN = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;
