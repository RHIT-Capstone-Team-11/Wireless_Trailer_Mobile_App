// In-memory simulated ICMs that follow docs/app_protocol.md, for building and testing without hardware
// (HANDOFF section 9.1). Turned on from App settings in development builds.
//
// Firmware updates are simulated too, including a lamp that fails once and resuming a transfer.

import {
  BLINK_TIMEOUT_S,
  BONDING_WINDOW_S,
  MAX_LAMPS,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  SIGNALS,
  type AlertLevel,
  type Output,
  type Signal,
  type Sound,
} from '../constants';
import { buildDataPacket, crc32, maxDataPayload, parseDataPacket, sha256Hex, STREAM_FIRMWARE, STREAM_LOG } from '../data';
import { alertKeyText, formatSignals, sameAlert, validateLabel, validateName, validateSignals } from '../messages';
import type { Alert, AlertKey, Mac } from '../messages';
import { RECORD_BYTES } from '../records';
import type { Connector, ScannedIcm, Transport } from '../transport';

export const MOCK_BONDING_REFUSED =
  "The ICM isn't accepting new phones. Press its button and try again within 30 seconds.";

/** Tunable behavior, so testing doesn't have to wait for the real timeouts. */
export type MockOptions = {
  replyDelayMs: number;
  /** Blink length before FAIL NOT_SELECTED (real: 60 s). */
  blinkTimeoutMs: number;
  /** REMOVE answers NOT_REACHED. */
  removeNotReached: boolean;
  /** Drop one Data packet in the next log download. */
  dropLogPacket: boolean;
  /** How long a LAMP_SILENT alert stays INFO before becoming WARNING. */
  silentStage2Ms: number;
  /** Pairing inactivity timeout (real: 10 min). */
  pairingTimeoutMs: number;
  /** The first lamp fails its next firmware install once (UPDATE RETRY then succeeds). */
  failLampUpdateOnce: boolean;
  /** Drop one firmware Data packet, so the app has to resend from bytes_have. */
  dropFirmwarePacket: boolean;
  /** Largest firmware file the ICM accepts. */
  maxFirmwareBytes: number;
};

export const mockOptions: MockOptions = {
  replyDelayMs: 60,
  blinkTimeoutMs: BLINK_TIMEOUT_S * 1000,
  removeNotReached: false,
  dropLogPacket: false,
  silentStage2Ms: 8_000,
  pairingTimeoutMs: 10 * 60_000,
  failLampUpdateOnce: true,
  dropFirmwarePacket: false,
  maxFirmwareBytes: 4 * 1024 * 1024,
};

type Lamp = {
  mac: Mac;
  label: string;
  signals: Signal[];
  online: boolean;
  rssi: number;
  feedA: boolean;
  feedB: boolean;
  faults: Output[];
  capMv: number;
  firmware: string;
  lastHeard: number;
  /** Log records stored on the lamp: numbers firstRecord..lastRecord. */
  firstRecord: number;
  lastRecord: number;
};

type ActiveAlert = Alert & { startedAt: number };

type FirmwareTransfer = {
  target: 'ICM' | 'OTM';
  size: number;
  sha256: string;
  version: string;
  bytes: Uint8Array;
  have: number;
  verified: boolean;
};

const FIRMWARE = '2026.12.01';
const randomInt = (min: number, max: number) => Math.floor(min + Math.random() * (max - min + 1));
const randomMac = (prefix: string) =>
  `${prefix}:${Array.from({ length: 3 }, () => randomInt(0, 255).toString(16).toUpperCase().padStart(2, '0')).join(':')}`;

export function newLamp(mac: Mac, label: string, signals: Signal[]): Lamp {
  return {
    mac,
    label,
    signals,
    online: true,
    rssi: randomInt(-75, -50),
    feedA: true,
    feedB: true,
    faults: [],
    capMv: randomInt(4700, 5100),
    firmware: FIRMWARE,
    lastHeard: Date.now(),
    firstRecord: 1,
    lastRecord: randomInt(60, 400),
  };
}

export class MockIcm {
  name: string;
  /** Simulated protocol version, to test mismatches in both directions. */
  protocol = PROTOCOL_VERSION;
  rssi: number;
  bonded: boolean;
  bondingWindowUntil = 0;
  firmware = FIRMWARE;
  /** Set from UPDATE START until the update ends: most commands get ERR NOT_NOW meanwhile. */
  private transfer: FirmwareTransfer | null = null;
  private updating = false;
  private failedLamps = new Set<Mac>();
  lamps: Lamp[] = [];
  readonly trip = randomInt(20, 60);
  private readonly bootedAt = Date.now() - randomInt(60, 3600) * 1000;

  private transport: MockTransport | null = null;
  private pairing = false;
  private found = new Map<Mac, number>(); // unpaired lamps seen while pairing → RSSI
  private blinking: Mac | null = null;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private blinkTimer: ReturnType<typeof setTimeout> | null = null;
  private pairingTimer: ReturnType<typeof setTimeout> | null = null;
  private streamTimer: ReturnType<typeof setInterval> | null = null;
  private logCancelled = false;
  alerts: ActiveAlert[] = [];
  /** Changes the debug screen subscribes to. */
  private changeListeners = new Set<() => void>();

  constructor(
    readonly serial: Mac,
    name: string,
    options: { bonded: boolean; lamps?: Lamp[]; rssi?: number },
  ) {
    this.name = name;
    this.bonded = options.bonded;
    this.lamps = options.lamps ?? [];
    this.rssi = options.rssi ?? -60;
  }

  get connected() {
    return this.transport !== null;
  }

  get isPairing() {
    return this.pairing;
  }

  get blinkingLamp() {
    return this.blinking;
  }

  get bondingWindowOpen() {
    return Date.now() < this.bondingWindowUntil;
  }

  /** Steps the simulated protocol version: app version − 1, same, + 1, then back. */
  cycleProtocol() {
    this.protocol = this.protocol > PROTOCOL_VERSION ? PROTOCOL_VERSION - 1 : this.protocol + 1;
    this.changed();
  }

  onChange(listener: () => void) {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  }

  private changed() {
    this.changeListeners.forEach((listener) => listener());
  }

  // ---- Physical actions (debug screen) ----

  /** SW3: silences every sounding alert, otherwise opens the bonding window. */
  pressButton() {
    const sounding = this.alerts.filter((a) => a.sound === 'ON');
    if (sounding.length > 0) {
      sounding.forEach((alert) => {
        alert.sound = 'SILENCED';
        this.emit(`SILENCED ${alertKeyText(alert)}`);
      });
    } else {
      this.bondingWindowUntil = Date.now() + BONDING_WINDOW_S * 1000;
    }
    this.changed();
  }

  /** Forgets every bonded phone, so the next connect needs the button again. */
  forgetPhones() {
    this.bonded = false;
    this.changed();
  }

  /** Drops the Bluetooth link as if the phone went out of range. */
  dropConnection() {
    this.transport?.lose();
  }

  // ---- Alert scenarios (HANDOFF 9.1) ----

  private soundFor(level: AlertLevel): Sound {
    return level === 'INFO' ? 'NONE' : 'ON';
  }

  raise(level: AlertLevel, key: AlertKey) {
    const existing = this.alerts.find((a) => sameAlert(a, key));
    const alert: ActiveAlert = {
      ...key,
      level,
      sound: this.soundFor(level),
      startedAt: existing?.startedAt ?? Date.now(),
      ageS: 0,
    };
    this.alerts = [...this.alerts.filter((a) => !sameAlert(a, key)), alert];
    this.emit(this.alertLine(alert));
    this.changed();
  }

  clear(key: AlertKey) {
    if (!this.alerts.some((a) => sameAlert(a, key))) return;
    this.alerts = this.alerts.filter((a) => !sameAlert(a, key));
    this.emit(`CLEAR ${alertKeyText(key)}`);
    this.changed();
  }

  private lampForScenario() {
    return this.lamps[0] ?? null;
  }

  private updateLamp(lamp: Lamp, change: Partial<Lamp>) {
    Object.assign(lamp, change);
    if (lamp.online) lamp.lastHeard = Date.now();
    this.emit(this.statusLine(lamp));
    this.changed();
  }

  scenario(name: MockScenario) {
    const lamp = this.lampForScenario();
    const needLamp = () => {
      if (!lamp) throw new Error('Set up a lamp on this trailer first.');
      return lamp;
    };
    switch (name) {
      case 'lampFault': {
        const l = needLamp();
        this.updateLamp(l, { faults: ['STOP_TURN'] });
        this.raise('WARNING', { type: 'LAMP_FAULT', mac: l.mac, detail: 'STOP_TURN' });
        break;
      }
      case 'feedLost': {
        const l = needLamp();
        this.updateLamp(l, { feedB: false });
        this.raise('WARNING', { type: 'FEED_LOST', mac: l.mac, detail: 'B' });
        break;
      }
      case 'lampSilent': {
        const l = needLamp();
        this.updateLamp(l, { online: false });
        const key = { type: 'LAMP_SILENT', mac: l.mac, detail: null };
        this.raise('INFO', key);
        this.later(() => {
          if (this.alerts.some((a) => sameAlert(a, key))) this.raise('WARNING', key);
        }, mockOptions.silentStage2Ms);
        break;
      }
      case 'lampsMissing':
        this.raise('WARNING', {
          type: 'LAMPS_MISSING',
          mac: null,
          detail: `${Math.max(0, this.lamps.length - 1)}/${this.lamps.length}`,
        });
        break;
      case 'unplugged':
        this.lamps.forEach((l) => this.updateLamp(l, { online: false }));
        this.raise('URGENT', { type: 'UNPLUGGED', mac: null, detail: null });
        break;
      case 'lampPowerLost': {
        const l = needLamp();
        this.updateLamp(l, { online: false, feedA: false, feedB: false });
        this.raise('URGENT', { type: 'LAMP_POWER_LOST', mac: l.mac, detail: null });
        break;
      }
      case 'linkLost':
        this.lamps.forEach((l) => this.updateLamp(l, { online: false }));
        this.raise('URGENT', { type: 'LINK_LOST', mac: null, detail: null });
        break;
      case 'versionMismatch':
        this.raise('CRITICAL', { type: 'VERSION_MISMATCH', mac: needLamp().mac, detail: null });
        break;
      case 'clearAll':
        [...this.alerts].forEach((a) => this.clear(a));
        this.lamps.forEach((l) =>
          this.updateLamp(l, { online: true, feedA: true, feedB: true, faults: [] }),
        );
        break;
    }
  }

  // ---- Connection ----

  connect(): MockTransport {
    if (this.transport) throw new Error('This trailer is connected to another phone.');
    if (!this.bonded) {
      if (Date.now() > this.bondingWindowUntil) throw new Error(MOCK_BONDING_REFUSED);
      this.bonded = true; // the simulated system prompt is always accepted
    }
    this.transport = new MockTransport(this);
    this.changed();
    return this.transport;
  }

  /** Called by the transport when the link closes for any reason. */
  detach() {
    this.transport = null;
    // Pairing, blinks and the status stream end on disconnect (protocol sections 6, 8).
    this.endPairing();
    this.stopBlink();
    this.stopStream();
    this.logCancelled = true;
    // A transfer in progress can resume (bytes_have); an install that was under way is treated as over.
    if (this.transfer?.verified) {
      this.transfer = null;
      this.updating = false;
    }
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.changed();
  }

  private later(fn: () => void, ms: number) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
    return timer;
  }

  private emit(text: string) {
    this.transport?.deliver(text);
  }

  private reply(text: string) {
    this.later(() => this.emit(text), mockOptions.replyDelayMs);
  }

  // ---- Lines ----

  private alertLine(alert: ActiveAlert) {
    const ageS = Math.floor((Date.now() - alert.startedAt) / 1000);
    return `ALERT ${alert.level} ${alertKeyText(alert)} ${ageS} ${alert.sound}`;
  }

  private statusLine(lamp: Lamp) {
    const feeds = `${lamp.feedA ? 'A' : ''}${lamp.feedB ? 'B' : ''}` || '-';
    const faults = lamp.faults.length ? lamp.faults.join(',') : '-';
    const ageS = lamp.online ? 0 : Math.floor((Date.now() - lamp.lastHeard) / 1000);
    return `STATUS ${lamp.mac} ${lamp.online ? 'ONLINE' : 'OFFLINE'} ${lamp.rssi} ${feeds} ${faults} ${lamp.capMv} ${lamp.firmware} ${ageS}`;
  }

  private pairedLine(lamp: Lamp) {
    return `PAIRED ${lamp.mac} ${formatSignals(lamp.signals)} ${lamp.online ? 'ONLINE' : 'OFFLINE'} ${lamp.label}`;
  }

  // ---- Pairing helpers ----

  private touchPairing() {
    if (this.pairingTimer) clearTimeout(this.pairingTimer);
    this.pairingTimer = this.later(() => {
      this.endPairing();
      this.emit('PAIR ENDED TIMEOUT');
    }, mockOptions.pairingTimeoutMs);
  }

  private endPairing() {
    if (this.pairingTimer) clearTimeout(this.pairingTimer);
    this.pairingTimer = null;
    if (this.pairing && this.blinking && this.found.has(this.blinking)) this.stopBlink();
    this.pairing = false;
    this.found.clear();
    this.changed();
  }

  private startPairingDiscovery() {
    const count = randomInt(3, 6);
    for (let i = 0; i < count; i++) {
      this.later(() => {
        if (!this.pairing) return;
        const mac = randomMac('11:22:33');
        const rssi = i === count - 1 ? randomInt(-92, -84) : randomInt(-70, -42);
        this.found.set(mac, rssi);
        this.emit(`FOUND ${mac} ${rssi}`);
        this.changed();
        // The weakest one is a lamp on a neighbouring trailer that drifts out of range.
        if (i === count - 1) {
          this.later(() => {
            if (!this.pairing || !this.found.has(mac) || this.blinking === mac) return;
            this.found.delete(mac);
            this.emit(`LOST ${mac}`);
            this.changed();
          }, 8_000);
        }
      }, 400 + i * randomInt(300, 900));
    }
  }

  private startBlink(mac: Mac) {
    this.stopBlink();
    this.blinking = mac;
    const inPairing = this.found.has(mac);
    this.blinkTimer = this.later(() => {
      this.blinking = null;
      this.blinkTimer = null;
      // Only a found (unpaired) lamp reports NOT_SELECTED; a set-up lamp just stops (section 6).
      if (inPairing && this.pairing) this.emit(`FAIL ${mac} NOT_SELECTED`);
      this.changed();
    }, mockOptions.blinkTimeoutMs);
    this.changed();
  }

  private stopBlink() {
    if (this.blinkTimer) clearTimeout(this.blinkTimer);
    this.blinkTimer = null;
    this.blinking = null;
  }

  private stopStream() {
    if (this.streamTimer) clearInterval(this.streamTimer);
    this.streamTimer = null;
  }

  // ---- Commands ----

  handle(text: string) {
    const words = text.split(' ');
    const [k, a, b] = words;
    const err = (command: string, reason: string) => this.reply(`ERR ${command} ${reason}`);
    const macOk = (word: string | undefined): word is string =>
      !!word && /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(word);

    if (text.length > MAX_MESSAGE_BYTES) return err(k, 'TOO_LONG');
    if (!/^[\x20-\x7e]*$/.test(text)) return err(k, 'BAD_FORMAT');

    // During an update only these are allowed (section 11.2).
    if (this.updating && !['VERSION', 'ALERTS', 'SILENCE', 'STATUS', 'UPDATE'].includes(k)) {
      return err(k, 'NOT_NOW');
    }

    switch (k) {
      case 'VERSION':
        return this.reply(`VERSION ${this.firmware} ${this.protocol} ${this.serial}`);
      case 'TIME': {
        if (words.length !== 2 || !/^\d+$/.test(a ?? '')) return err('TIME', 'BAD_FORMAT');
        const uptime = Math.floor((Date.now() - this.bootedAt) / 1000);
        return this.reply(`OK TIME ${this.trip} ${uptime}`);
      }
      case 'NAME': {
        const name = words.slice(1).join(' ');
        if (validateName(name)) return err('NAME', 'BAD_FORMAT');
        this.name = name; // advertised after disconnect; the mock just keeps it
        this.changed();
        return this.reply('OK NAME');
      }
      case 'LIST':
        this.reply(`LIST ${this.lamps.length}`);
        return this.lamps.forEach((lamp) => this.reply(this.pairedLine(lamp)));
      case 'REMOVE':
        if (a === 'ALL') {
          [...this.lamps].forEach((lamp) => this.removeLamp(lamp.mac));
          return this.reply('OK ALL');
        }
        if (!macOk(a)) return err('REMOVE', 'BAD_FORMAT');
        if (!this.lamps.some((l) => l.mac === a)) return this.reply(`FAIL ${a} UNKNOWN_MAC`);
        return this.removeLamp(a);
      case 'LABEL':
        return this.label(words);
      case 'FLASH':
        if (a === 'STOP' && words.length === 2) {
          this.stopBlink();
          this.changed();
          return this.reply('OK FLASH STOP');
        }
        if (!macOk(a) || words.length !== 2) return err('FLASH', 'BAD_FORMAT');
        if (!this.lamps.some((l) => l.mac === a) && !(this.pairing && this.found.has(a))) {
          return this.reply(`FAIL ${a} UNKNOWN_MAC`);
        }
        if (this.lamps.find((l) => l.mac === a)?.online === false) return this.reply(`FAIL ${a} NOT_REACHED`);
        if (this.pairing) this.touchPairing();
        this.startBlink(a);
        return this.reply(`OK FLASH ${a}`);
      case 'PAIR':
        if (a === 'START' && words.length === 2) {
          if (this.pairing) return err('PAIR', 'NOT_NOW');
          this.pairing = true;
          this.touchPairing();
          this.startPairingDiscovery();
          this.changed();
          return this.reply('OK PAIR');
        }
        if (a === 'CANCEL' && words.length === 2) {
          if (!this.pairing) return err('PAIR', 'NOT_NOW');
          this.endPairing();
          return this.reply('OK CANCEL');
        }
        return err('PAIR', 'BAD_FORMAT');
      case 'DONE':
        if (!this.pairing) return err('DONE', 'NOT_NOW');
        this.endPairing();
        return this.reply('OK DONE');
      case 'ALERTS':
        this.reply(`ALERTS ${this.alerts.length}`);
        return this.alerts.forEach((alert) => this.reply(this.alertLine(alert)));
      case 'SILENCE': {
        if (words.length !== 4) return err('SILENCE', 'BAD_FORMAT');
        const key: AlertKey = { type: a, mac: b === '-' ? null : b, detail: words[3] === '-' ? null : words[3] };
        const alert = this.alerts.find((x) => sameAlert(x, key));
        if (!alert) return err('SILENCE', 'NOT_FOUND');
        this.reply('OK SILENCE');
        if (alert.sound === 'ON') {
          alert.sound = 'SILENCED';
          this.later(() => this.emit(`SILENCED ${alertKeyText(alert)}`), mockOptions.replyDelayMs * 2);
          this.changed();
        }
        return;
      }
      case 'STATUS':
        if (words.length === 1) {
          this.reply(`STATUS ${this.lamps.length}`);
          return this.lamps.forEach((lamp) => this.reply(this.statusLine(lamp)));
        }
        if (a === 'ON' && words.length === 2) {
          this.stopStream();
          this.streamTimer = setInterval(() => {
            this.lamps.forEach((lamp) => {
              if (lamp.online) {
                lamp.rssi = Math.max(-95, Math.min(-35, lamp.rssi + randomInt(-2, 2)));
                lamp.capMv = Math.max(3500, Math.min(5400, lamp.capMv + randomInt(-15, 15)));
                lamp.lastHeard = Date.now();
              }
              this.emit(this.statusLine(lamp));
            });
          }, 1000);
          return this.reply('OK STATUS');
        }
        if (a === 'OFF' && words.length === 2) {
          this.stopStream();
          return this.reply('OK STATUS');
        }
        return err('STATUS', 'BAD_FORMAT');
      case 'LOG':
        if (a === 'CANCEL' && words.length === 2) {
          this.logCancelled = true;
          return this.reply('OK CANCEL');
        }
        return this.sendLog(words);
      case 'UPDATE':
        return this.update(words);
      default:
        return err(k || '-', 'UNKNOWN');
    }
  }

  // ---- Firmware update (section 11) ----

  receiveData(raw: Uint8Array) {
    const packet = parseDataPacket(raw);
    const transfer = this.transfer;
    if (!packet || packet.stream !== STREAM_FIRMWARE || !transfer) return;
    if (mockOptions.dropFirmwarePacket && packet.offset > 0) {
      mockOptions.dropFirmwarePacket = false;
      return;
    }
    // Only bytes in order count (bytes_have).
    if (packet.offset !== transfer.have) return;
    const end = Math.min(transfer.size, packet.offset + packet.payload.length);
    transfer.bytes.set(packet.payload.subarray(0, end - packet.offset), packet.offset);
    transfer.have = end;
  }

  private update(words: string[]) {
    const [, a, target, sizeWord, sha, version] = words;
    const notNow = () => this.reply(`ERR UPDATE NOT_NOW`);
    switch (a) {
      case 'START': {
        if (words.length !== 6 || (target !== 'ICM' && target !== 'OTM') || !/^\d+$/.test(sizeWord ?? '')) {
          return this.reply('ERR UPDATE BAD_FORMAT');
        }
        if (this.pairing) return notNow();
        const size = Number(sizeWord);
        if (size > mockOptions.maxFirmwareBytes) return this.reply('FAIL - TOO_BIG');
        const same = this.transfer && this.transfer.target === target && this.transfer.sha256 === sha;
        if (!same) {
          this.transfer = { target, size, sha256: sha, version, bytes: new Uint8Array(size), have: 0, verified: false };
        }
        this.updating = true;
        this.changed();
        return this.reply(`OK UPDATE ${this.transfer!.have}`);
      }
      case 'STATUS':
        if (!this.transfer) return notNow();
        return this.reply(`OK UPDATE ${this.transfer.have}`);
      case 'FINISH': {
        const transfer = this.transfer;
        if (!transfer) return notNow();
        if (transfer.have !== transfer.size || sha256Hex(transfer.bytes) !== transfer.sha256) {
          this.transfer = null;
          this.updating = false;
          return this.reply('FAIL - BAD_CHECKSUM');
        }
        transfer.verified = true;
        return this.reply('OK VERIFIED');
      }
      case 'INSTALL': {
        const transfer = this.transfer;
        if (!transfer?.verified) return notNow();
        this.reply('OK INSTALL');
        if (transfer.target === 'ICM') {
          this.later(() => {
            this.emit('UPDATE REBOOTING');
            this.firmware = transfer.version;
            this.transfer = null;
            this.updating = false;
            this.later(() => this.dropConnection(), mockOptions.replyDelayMs * 3);
          }, mockOptions.replyDelayMs * 10);
          return;
        }
        this.failedLamps.clear();
        return this.installOnLamps(this.lamps.map((l) => l.mac), transfer);
      }
      case 'RETRY': {
        const transfer = this.transfer;
        if (!transfer?.verified || transfer.target !== 'OTM' || this.failedLamps.size === 0) return notNow();
        this.reply('OK INSTALL');
        const retry = [...this.failedLamps];
        this.failedLamps.clear();
        return this.installOnLamps(retry, transfer);
      }
      case 'CANCEL':
        if (!this.transfer) return notNow();
        this.transfer = null;
        this.updating = false;
        this.changed();
        return this.reply('OK CANCEL');
      default:
        return this.reply('ERR UPDATE BAD_FORMAT');
    }
  }

  /** Installs on each lamp in turn: PROGRESS, then DONE, then one SUMMARY for the batch. */
  private installOnLamps(macs: Mac[], transfer: FirmwareTransfer) {
    let delay = mockOptions.replyDelayMs * 2;
    let ok = 0;
    for (const mac of macs) {
      for (const percent of [25, 50, 75, 100]) {
        this.later(() => this.emit(`UPDATE PROGRESS ${mac} ${percent}`), (delay += mockOptions.replyDelayMs * 3));
      }
      const fails = mockOptions.failLampUpdateOnce && mac === this.lamps[0]?.mac;
      this.later(() => {
        if (fails) {
          mockOptions.failLampUpdateOnce = false;
          this.failedLamps.add(mac);
          this.emit(`UPDATE DONE ${mac} FAIL NOT_REACHED`);
        } else {
          ok++;
          const lamp = this.lamps.find((l) => l.mac === mac);
          if (lamp) lamp.firmware = transfer.version;
          this.emit(`UPDATE DONE ${mac} OK`);
        }
      }, (delay += mockOptions.replyDelayMs * 3));
    }
    this.later(() => {
      this.emit(`UPDATE SUMMARY ${ok} ${this.failedLamps.size}`);
      // The OTM part is over once every lamp has it; a failure keeps the update open for RETRY.
      if (this.failedLamps.size === 0) {
        this.transfer = null;
        this.updating = false;
      }
      this.changed();
    }, (delay += mockOptions.replyDelayMs * 3));
  }

  private removeLamp(mac: Mac) {
    this.lamps = this.lamps.filter((l) => l.mac !== mac);
    this.alerts.filter((a) => a.mac === mac).forEach((a) => this.clear(a));
    if (this.blinking === mac) this.stopBlink();
    this.reply(mockOptions.removeNotReached ? `OK ${mac} NOT_REACHED` : `OK ${mac}`);
    this.changed();
  }

  private label(words: string[]) {
    const [, mac, signalsWord] = words;
    const label = words.slice(3).join(' ');
    if (!mac || !signalsWord || words.length < 4) return this.reply('ERR LABEL BAD_FORMAT');

    const signals = signalsWord === '-' ? [] : signalsWord.split(',');
    const known = signals.every((s) => (SIGNALS as readonly string[]).includes(s));
    if (!known || validateSignals(signals as Signal[])) return this.reply(`FAIL ${mac} BAD_SIGNALS`);
    if (validateLabel(label)) return this.reply(`FAIL ${mac} BAD_LABEL`);

    const existing = this.lamps.find((l) => l.mac === mac);
    if (existing) {
      // Editing a set-up lamp (item 4), in or out of pairing.
      existing.label = label;
      existing.signals = signals as Signal[];
      if (this.blinking === mac) this.stopBlink();
      this.later(() => this.emit(`OK ${mac}`), mockOptions.replyDelayMs * 4);
      this.changed();
      return;
    }
    if (!this.pairing || !this.found.has(mac)) return this.reply(`FAIL ${mac} UNKNOWN_MAC`);
    if (this.lamps.length >= MAX_LAMPS) return this.reply(`FAIL ${mac} FULL`);

    this.touchPairing();
    // The lamp is saved at this OK, and its blink stops (section 6, Pairing).
    this.later(() => {
      if (!this.found.has(mac)) return this.emit(`FAIL ${mac} NOT_REACHED`);
      this.found.delete(mac);
      if (this.blinking === mac) this.stopBlink();
      this.lamps.push(newLamp(mac, label, signals as Signal[]));
      this.emit(`OK ${mac}`);
      this.changed();
    }, mockOptions.replyDelayMs * 6);
  }

  private sendLog(words: string[]) {
    const [, mac, from, fromWord] = words;
    if (words.length !== 4 || from !== 'FROM' || !/^\d+$/.test(fromWord ?? '')) {
      return this.reply('ERR LOG BAD_FORMAT');
    }
    const lamp = this.lamps.find((l) => l.mac === mac);
    if (!lamp) return this.reply(`FAIL ${mac} UNKNOWN_MAC`);
    if (!lamp.online) return this.reply(`FAIL ${mac} NOT_REACHED`);

    // The lamp keeps logging while time passes.
    lamp.lastRecord += randomInt(1, 6);
    const first = Math.max(Number(fromWord), lamp.firstRecord);
    const count = Math.max(0, lamp.lastRecord - first + 1);
    const records = new Uint8Array(count * RECORD_BYTES);
    const view = new DataView(records.buffer);
    for (let i = 0; i < count; i++) {
      const o = i * RECORD_BYTES;
      const n = first + i;
      const isEvent = n % 7 === 0;
      records[o] = isEvent ? 0x01 : 0x02;
      view.setUint32(o + 1, n, true);
      view.setUint16(o + 5, this.trip, true);
      view.setUint32(o + 7, n * 10, true);
      if (isEvent) {
        records[o + 11] = ((n / 7) % 9) + 1; // cycle through event codes 1–9
        records[o + 12] = n % 2;
      } else {
        records[o + 11] = (lamp.feedA ? 1 : 0) | (lamp.feedB ? 2 : 0) | (lamp.faults.includes('STOP_TURN') ? 8 : 0);
        view.setUint16(o + 12, lamp.capMv, true);
        view.setInt8(o + 14, Math.max(-128, lamp.rssi));
      }
    }

    this.logCancelled = false;
    this.reply(`LOG ${mac} ${count} ${records.length} ${first}`);
    const transport = this.transport;
    if (!transport) return;
    const size = maxDataPayload(transport.mtu);
    // Dropping the second packet leaves a gap the app has to resume from.
    const dropIndex = mockOptions.dropLogPacket ? 1 : -1;
    mockOptions.dropLogPacket = false;
    let delay = mockOptions.replyDelayMs * 2;
    for (let offset = 0, index = 0; offset < records.length; offset += size, index++) {
      const packet = buildDataPacket(STREAM_LOG, offset, records.subarray(offset, offset + size));
      const skip = index === dropIndex;
      this.later(() => {
        if (!this.logCancelled && !skip) transport.deliverData(packet);
      }, (delay += 8));
    }
    this.later(() => {
      if (this.logCancelled) return;
      const last = first + count - 1;
      const crc = crc32(records).toString(16).toUpperCase().padStart(8, '0');
      this.emit(`LOG END ${mac} ${last} ${crc}`);
    }, delay + 20);
  }
}

export type MockScenario =
  | 'lampFault'
  | 'feedLost'
  | 'lampSilent'
  | 'lampsMissing'
  | 'unplugged'
  | 'lampPowerLost'
  | 'linkLost'
  | 'versionMismatch'
  | 'clearAll';

export const MOCK_SCENARIOS: { id: MockScenario; label: string }[] = [
  { id: 'lampFault', label: 'Lamp fault (stop/turn)' },
  { id: 'feedLost', label: '12 V feed B lost' },
  { id: 'lampSilent', label: 'Lamp silent (INFO → WARNING)' },
  { id: 'lampsMissing', label: 'Lamps missing' },
  { id: 'unplugged', label: 'Trailer unplugged' },
  { id: 'lampPowerLost', label: 'One lamp lost power' },
  { id: 'linkLost', label: 'Link lost' },
  { id: 'versionMismatch', label: 'Lamp version mismatch' },
  { id: 'clearAll', label: 'Clear all alerts' },
];

class MockTransport implements Transport {
  readonly mtu = 247;
  private messageListeners = new Set<(text: string) => void>();
  private dataListeners = new Set<(packet: Uint8Array) => void>();
  private lostListeners = new Set<() => void>();
  private open = true;

  constructor(private readonly icm: MockIcm) {}

  deliver(text: string) {
    if (this.open) this.messageListeners.forEach((listener) => listener(text));
  }

  deliverData(packet: Uint8Array) {
    if (this.open) this.dataListeners.forEach((listener) => listener(packet));
  }

  lose() {
    if (!this.open) return;
    this.open = false;
    this.icm.detach();
    this.lostListeners.forEach((listener) => listener());
  }

  writeCommand(text: string) {
    if (!this.open) return Promise.reject(new Error('Not connected.'));
    this.icm.handle(text);
    return Promise.resolve();
  }

  writeData(packet: Uint8Array) {
    if (!this.open) return Promise.reject(new Error('Not connected.'));
    this.icm.receiveData(packet);
    return Promise.resolve();
  }

  private listen<T>(set: Set<T>, listener: T) {
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  onMessage(listener: (text: string) => void) {
    return this.listen(this.messageListeners, listener);
  }

  onData(listener: (packet: Uint8Array) => void) {
    return this.listen(this.dataListeners, listener);
  }

  onLost(listener: () => void) {
    return this.listen(this.lostListeners, listener);
  }

  disconnect() {
    if (!this.open) return;
    this.open = false;
    this.icm.detach();
  }
}

// ---- The simulated fleet ----

/** Two trailers: a new, unbonded ICM with no lamps, and a set-up one with four lamps. */
export const mockIcms: MockIcm[] = [
  new MockIcm('AA:BB:CC:DD:1A:2B', 'New Trailer 1A2B', { bonded: false, rssi: -55 }),
  new MockIcm('AA:BB:CC:DD:3C:4D', 'Trailer 3', {
    bonded: true,
    rssi: -68,
    lamps: [
      newLamp('11:22:33:44:55:01', 'left tail light', ['RUN', 'LEFT']),
      newLamp('11:22:33:44:55:02', 'right tail light', ['RUN', 'RIGHT']),
      newLamp('11:22:33:44:55:03', 'front left marker', ['RUN']),
      newLamp('11:22:33:44:55:04', 'front right marker', ['RUN']),
    ],
  }),
];

// Demo: Trailer 3 starts with its first lamp (left tail light) disconnected, to show the red lamp groups.
// "Clear all alerts" on the ICM debug screen reconnects it; delete this line to start with every lamp OK.
mockIcms[1].scenario('lampPowerLost');

export const mockConnector: Connector = {
  async scan(onFound, onFinished) {
    const timers = mockIcms
      .filter((icm) => !icm.connected) // a connected ICM stops advertising
      .map((icm, i) =>
        setTimeout(
          () => onFound({ id: `mock-${icm.serial}`, name: icm.name, serial: icm.serial, rssi: icm.rssi + randomInt(-3, 3) }),
          300 + i * 400,
        ),
      );
    const done = setTimeout(onFinished, 2000);
    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(done);
      onFinished();
    };
  },

  async connect(scanned: ScannedIcm) {
    const icm = mockIcms.find((m) => `mock-${m.serial}` === scanned.id);
    if (!icm) throw new Error("Couldn't find that trailer. Scan again.");
    await new Promise((resolve) => setTimeout(resolve, 300));
    return icm.connect();
  },
};
