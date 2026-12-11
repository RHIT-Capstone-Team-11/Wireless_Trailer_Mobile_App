// Every command and incoming message in docs/app_protocol.md sections 6–9 and the section 13 examples.
import {
  filterTextInput,
  formatCommand,
  formatSignals,
  isEvent,
  isSendable,
  parseIncoming,
  validateLabel,
  validateName,
  validateSignals,
  type Command,
} from '@/icm/messages';

const MAC = 'AA:BB:CC:DD:EE:FF';
const LAMP = '11:22:33:44:55:01';

describe('formatCommand', () => {
  const cases: [Command, string][] = [
    [{ type: 'VERSION' }, 'VERSION'],
    [{ type: 'TIME', utcSeconds: 1796140800.9 }, 'TIME 1796140800'],
    [{ type: 'NAME', name: 'Trailer 3' }, 'NAME Trailer 3'],
    [{ type: 'LIST' }, 'LIST'],
    [{ type: 'REMOVE', mac: LAMP }, `REMOVE ${LAMP}`],
    [{ type: 'REMOVE ALL' }, 'REMOVE ALL'],
    [
      { type: 'LABEL', mac: LAMP, signals: ['LEFT', 'RUN'], label: 'left tail light' },
      `LABEL ${LAMP} RUN,LEFT left tail light`,
    ],
    [{ type: 'FLASH', mac: LAMP }, `FLASH ${LAMP}`],
    [{ type: 'FLASH STOP' }, 'FLASH STOP'],
    [{ type: 'PAIR START' }, 'PAIR START'],
    [{ type: 'DONE' }, 'DONE'],
    [{ type: 'PAIR CANCEL' }, 'PAIR CANCEL'],
    [{ type: 'ALERTS' }, 'ALERTS'],
    [
      { type: 'SILENCE', alert: { type: 'LAMP_FAULT', mac: LAMP, detail: 'STOP_TURN' } },
      `SILENCE LAMP_FAULT ${LAMP} STOP_TURN`,
    ],
    [{ type: 'SILENCE', alert: { type: 'UNPLUGGED', mac: null, detail: null } }, 'SILENCE UNPLUGGED - -'],
    [{ type: 'STATUS' }, 'STATUS'],
    [{ type: 'STATUS ON' }, 'STATUS ON'],
    [{ type: 'STATUS OFF' }, 'STATUS OFF'],
    [{ type: 'LOG', mac: LAMP, from: 5021 }, `LOG ${LAMP} FROM 5021`],
    [{ type: 'LOG CANCEL' }, 'LOG CANCEL'],
    [
      { type: 'UPDATE START', target: 'OTM', size: 1048576, sha256: 'ab'.repeat(32), version: '2026.12.01' },
      `UPDATE START OTM 1048576 ${'ab'.repeat(32)} 2026.12.01`,
    ],
    [{ type: 'UPDATE STATUS' }, 'UPDATE STATUS'],
    [{ type: 'UPDATE FINISH' }, 'UPDATE FINISH'],
    [{ type: 'UPDATE INSTALL' }, 'UPDATE INSTALL'],
    [{ type: 'UPDATE RETRY' }, 'UPDATE RETRY'],
    [{ type: 'UPDATE CANCEL' }, 'UPDATE CANCEL'],
  ];
  it.each(cases)('%j → %s', (command, text) => {
    expect(formatCommand(command)).toBe(text);
    expect(isSendable(text)).toBe(true);
  });

  it('orders signals as the protocol does and uses - for none', () => {
    expect(formatSignals(['RIGHT', 'RUN'])).toBe('RUN,RIGHT');
    expect(formatSignals([])).toBe('-');
  });

  it('rejects messages over 128 bytes or non-ASCII', () => {
    expect(isSendable('x'.repeat(128))).toBe(true);
    expect(isSendable('x'.repeat(129))).toBe(false);
    expect(isSendable('NAME Café')).toBe(false);
  });
});

describe('parseIncoming: replies', () => {
  it.each([
    ['VERSION 2026.12.01 1 AA:BB:CC:DD:1A:2B', { kind: 'version', firmware: '2026.12.01', protocol: 1, serial: 'AA:BB:CC:DD:1A:2B' }],
    ['VERSION 2026.12.01.2 2 AA:BB:CC:DD:1A:2B', { kind: 'version', firmware: '2026.12.01.2', protocol: 2, serial: 'AA:BB:CC:DD:1A:2B' }],
    ['OK TIME 41 95', { kind: 'okTime', trip: 41, uptimeS: 95 }],
    ['OK NAME', { kind: 'ok', what: 'NAME' }],
    ['OK PAIR', { kind: 'ok', what: 'PAIR' }],
    ['OK DONE', { kind: 'ok', what: 'DONE' }],
    ['OK CANCEL', { kind: 'ok', what: 'CANCEL' }],
    ['OK SILENCE', { kind: 'ok', what: 'SILENCE' }],
    ['OK STATUS', { kind: 'ok', what: 'STATUS' }],
    ['OK ALL', { kind: 'ok', what: 'ALL' }],
    ['OK VERIFIED', { kind: 'ok', what: 'VERIFIED' }],
    ['OK INSTALL', { kind: 'ok', what: 'INSTALL' }],
    ['OK FLASH STOP', { kind: 'ok', what: 'FLASH STOP' }],
    [`OK FLASH ${LAMP}`, { kind: 'okFlash', mac: LAMP }],
    [`OK ${LAMP}`, { kind: 'okLamp', mac: LAMP, notReached: false }],
    [`OK ${LAMP} NOT_REACHED`, { kind: 'okLamp', mac: LAMP, notReached: true }],
    ['OK UPDATE 32768', { kind: 'okUpdate', bytesHave: 32768 }],
    ['LIST 0', { kind: 'listHeader', count: 0 }],
    ['LIST 2', { kind: 'listHeader', count: 2 }],
    [
      `PAIRED ${LAMP} RUN,LEFT ONLINE left tail light`,
      { kind: 'paired', lamp: { mac: LAMP, signals: ['RUN', 'LEFT'], online: true, label: 'left tail light' } },
    ],
    [
      `PAIRED ${LAMP} RUN OFFLINE Bob's lamp / rear & top`,
      { kind: 'paired', lamp: { mac: LAMP, signals: ['RUN'], online: false, label: "Bob's lamp / rear & top" } },
    ],
    ['ALERTS 1', { kind: 'alertsHeader', count: 1 }],
    ['STATUS 3', { kind: 'statusHeader', count: 3 }],
    [`LOG ${LAMP} 812 12992 5021`, { kind: 'logHeader', mac: LAMP, count: 812, bytes: 12992, firstRecord: 5021 }],
  ])('%s', (line, expected) => {
    expect(parseIncoming(line)).toEqual(expected);
  });

  it.each(['NOT_SELECTED', 'NOT_REACHED', 'FULL', 'UNKNOWN_MAC', 'BAD_SIGNALS', 'BAD_LABEL'])('FAIL <MAC> %s', (reason) => {
    expect(parseIncoming(`FAIL ${LAMP} ${reason}`)).toEqual({ kind: 'fail', mac: LAMP, reason });
  });

  it.each(['TOO_BIG', 'BAD_CHECKSUM'])('FAIL - %s', (reason) => {
    expect(parseIncoming(`FAIL - ${reason}`)).toEqual({ kind: 'fail', mac: null, reason });
  });

  it.each([
    ['ERR NAME BAD_FORMAT', 'NAME', 'BAD_FORMAT'],
    ['ERR PAIR NOT_NOW', 'PAIR', 'NOT_NOW'],
    ['ERR SILENCE NOT_FOUND', 'SILENCE', 'NOT_FOUND'],
    ['ERR FOO UNKNOWN', 'FOO', 'UNKNOWN'],
    ['ERR LABEL TOO_LONG', 'LABEL', 'TOO_LONG'],
    ['ERR UPDATE NOT_NOW', 'UPDATE', 'NOT_NOW'],
  ])('%s', (line, command, reason) => {
    expect(parseIncoming(line)).toEqual({ kind: 'err', command, reason });
  });
});

describe('parseIncoming: events', () => {
  it.each([
    [`FOUND ${LAMP} -48`, { kind: 'found', mac: LAMP, rssi: -48 }],
    [`LOST ${LAMP}`, { kind: 'lost', mac: LAMP }],
    ['PAIR ENDED TIMEOUT', { kind: 'pairEnded', reason: 'TIMEOUT' }],
    [
      `CLEAR LAMP_FAULT ${LAMP} STOP_TURN`,
      { kind: 'clear', key: { type: 'LAMP_FAULT', mac: LAMP, detail: 'STOP_TURN' } },
    ],
    ['CLEAR UNPLUGGED - -', { kind: 'clear', key: { type: 'UNPLUGGED', mac: null, detail: null } }],
    [
      `SILENCED LAMP_FAULT ${LAMP} STOP_TURN`,
      { kind: 'silenced', key: { type: 'LAMP_FAULT', mac: LAMP, detail: 'STOP_TURN' } },
    ],
    [`LOG END ${LAMP} 5832 9A3F12C4`, { kind: 'logEnd', mac: LAMP, lastRecord: 5832, crc32: 0x9a3f12c4 }],
    [`UPDATE PROGRESS ${LAMP} 45`, { kind: 'updateProgress', mac: LAMP, percent: 45 }],
    [`UPDATE DONE ${LAMP} OK`, { kind: 'updateDone', mac: LAMP, ok: true, reason: null }],
    [`UPDATE DONE ${LAMP} FAIL NOT_REACHED`, { kind: 'updateDone', mac: LAMP, ok: false, reason: 'NOT_REACHED' }],
    ['UPDATE SUMMARY 5 1', { kind: 'updateSummary', ok: 5, failed: 1 }],
    ['UPDATE REBOOTING', { kind: 'updateRebooting' }],
  ])('%s', (line, expected) => {
    const message = parseIncoming(line);
    expect(message).toEqual(expected);
    expect(isEvent(message!)).toBe(true);
  });

  it('FAIL NOT_SELECTED is an event; other FAILs are replies', () => {
    expect(isEvent(parseIncoming(`FAIL ${LAMP} NOT_SELECTED`)!)).toBe(true);
    expect(isEvent(parseIncoming(`FAIL ${LAMP} NOT_REACHED`)!)).toBe(false);
  });

  it.each([
    [
      `ALERT WARNING LAMP_FAULT ${MAC} STOP_TURN 42 ON`,
      { type: 'LAMP_FAULT', mac: MAC, detail: 'STOP_TURN', level: 'WARNING', ageS: 42, sound: 'ON' },
    ],
    [
      'ALERT WARNING LAMPS_MISSING - 6/8 12 ON',
      { type: 'LAMPS_MISSING', mac: null, detail: '6/8', level: 'WARNING', ageS: 12, sound: 'ON' },
    ],
    [
      `ALERT INFO LAMP_SILENT ${LAMP} - 3 NONE`,
      { type: 'LAMP_SILENT', mac: LAMP, detail: null, level: 'INFO', ageS: 3, sound: 'NONE' },
    ],
    [
      'ALERT URGENT UNPLUGGED - - 0 SILENCED',
      { type: 'UNPLUGGED', mac: null, detail: null, level: 'URGENT', ageS: 0, sound: 'SILENCED' },
    ],
    [
      `ALERT CRITICAL VERSION_MISMATCH ${LAMP} - 5 ON`,
      { type: 'VERSION_MISMATCH', mac: LAMP, detail: null, level: 'CRITICAL', ageS: 5, sound: 'ON' },
    ],
    [
      `ALERT URGENT LAMP_POWER_LOST ${LAMP} - 1 ON`,
      { type: 'LAMP_POWER_LOST', mac: LAMP, detail: null, level: 'URGENT', ageS: 1, sound: 'ON' },
    ],
    [
      `ALERT WARNING FEED_LOST ${LAMP} A 9 ON`,
      { type: 'FEED_LOST', mac: LAMP, detail: 'A', level: 'WARNING', ageS: 9, sound: 'ON' },
    ],
  ])('%s', (line, alert) => {
    expect(parseIncoming(line)).toEqual({ kind: 'alert', alert });
  });

  it.each([
    [
      'STATUS AA:BB:CC:DD:EE:FF ONLINE -62 AB - 4870 2026.12.01 0',
      { mac: MAC, online: true, rssi: -62, feedA: true, feedB: true, faults: [], capMv: 4870, firmware: '2026.12.01', ageS: 0 },
    ],
    [
      'STATUS 11:22:33:44:55:66 OFFLINE -81 A STOP_TURN 4210 2026.12.01 37',
      {
        mac: '11:22:33:44:55:66',
        online: false,
        rssi: -81,
        feedA: true,
        feedB: false,
        faults: ['STOP_TURN'],
        capMv: 4210,
        firmware: '2026.12.01',
        ageS: 37,
      },
    ],
    [
      `STATUS ${LAMP} OFFLINE - - RUN,BACKUP 0 - 600`,
      { mac: LAMP, online: false, rssi: null, feedA: false, feedB: false, faults: ['RUN', 'BACKUP'], capMv: 0, firmware: null, ageS: 600 },
    ],
  ])('%s', (line, status) => {
    expect(parseIncoming(line)).toEqual({ kind: 'status', status });
  });
});

describe('parseIncoming: malformed lines are rejected', () => {
  it.each([
    '',
    'HELLO',
    'VERSION 2026.12.01 one AA:BB:CC:DD:1A:2B',
    'VERSION 2026.12.01 1 aa:bb:cc:dd:1a:2b',
    'OK TIME 41',
    `PAIRED ${LAMP} RUN online left`,
    `PAIRED ${LAMP} RUN,FOG ONLINE left`,
    `PAIRED ${LAMP} RUN ONLINE`,
    'ALERT LOUD LAMP_FAULT - - 1 ON',
    'ALERT WARNING LAMP_FAULT - - 1 MAYBE',
    `STATUS ${LAMP} ONLINE -62 AB - 4870 2026.12.01`,
    `STATUS ${LAMP} ONLINE -62 C - 4870 2026.12.01 0`,
    `STATUS ${LAMP} ONLINE -62 AB FOG 4870 2026.12.01 0`,
    `FOUND ${LAMP} strong`,
    `LOG END ${LAMP} 5832 XYZ`,
    'FAIL nope NOT_REACHED',
  ])('%j', (line) => {
    expect(parseIncoming(line)).toBeNull();
  });
});

describe('text fields (section 5.3)', () => {
  it('accepts the allowed characters', () => {
    expect(validateLabel("left tail light - Bob's / A&B")).toBeNull();
    expect(validateName('Trailer 3')).toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['x'.repeat(49), 'too long'],
    ['café', 'not allowed'],
    [' left', 'leading space'],
    ['left ', 'trailing space'],
    ['left  tail', 'double space'],
  ])('rejects %j (%s)', (label) => {
    expect(validateLabel(label)).not.toBeNull();
  });

  it('limits names to 24 characters', () => {
    expect(validateName('x'.repeat(24))).toBeNull();
    expect(validateName('x'.repeat(25))).not.toBeNull();
  });

  it('filters input as typed', () => {
    expect(filterTextInput('  Left  tail* light’s', 48)).toBe("Left tail light's");
    expect(filterTextInput('x'.repeat(60), 48)).toHaveLength(48);
  });
});

describe('signals (section 5.4)', () => {
  it.each([[['RUN']], [['LEFT']], [['RIGHT']], [['RUN', 'LEFT']], [['RUN', 'RIGHT']]] as const)('allows %j', (signals) => {
    expect(validateSignals([...signals])).toBeNull();
  });

  it.each([[[]], [['LEFT', 'RIGHT']], [['BACKUP']], [['RUN', 'BACKUP']]] as const)('rejects %j', (signals) => {
    expect(validateSignals([...signals])).not.toBeNull();
  });
});
