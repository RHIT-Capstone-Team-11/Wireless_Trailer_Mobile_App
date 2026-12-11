import { parseIncoming } from '@/icm/messages';
import { applyIcmEvent, emptyTrailer, groupLamps, lampDisconnected, lampNeedsAttention, lampsWithoutAlert, sortAlerts, type TrailerState } from '@/icm/trailerState';

const LAMP = '11:22:33:44:55:01';
const apply = (state: TrailerState, ...lines: string[]) =>
  lines.reduce((s, line) => applyIcmEvent(s, parseIncoming(line)!), state);

describe('trailer state', () => {
  const start: TrailerState = {
    ...emptyTrailer,
    lamps: [{ mac: LAMP, signals: ['RUN', 'LEFT'], online: true, label: 'left tail light' }],
  };

  it('replaces an alert with the same type + MAC + detail, then silences and clears it', () => {
    let s = apply(
      start,
      `ALERT INFO LAMP_SILENT ${LAMP} - 3 NONE`,
      `ALERT WARNING LAMP_SILENT ${LAMP} - 9 ON`,
      'ALERT URGENT UNPLUGGED - - 0 ON',
    );
    expect(s.alerts.map((a) => `${a.level} ${a.type}`)).toEqual(['WARNING LAMP_SILENT', 'URGENT UNPLUGGED']);

    s = apply(s, `SILENCED LAMP_SILENT ${LAMP} -`);
    expect(s.alerts.find((a) => a.type === 'LAMP_SILENT')?.sound).toBe('SILENCED');

    s = apply(s, 'CLEAR UNPLUGGED - -', `CLEAR LAMP_SILENT ${LAMP} -`);
    expect(s.alerts).toEqual([]);
  });

  it('tracks lamp status and online state', () => {
    const s = apply(start, `STATUS ${LAMP} OFFLINE -81 A STOP_TURN 4210 2026.12.01 37`);
    expect(s.status[LAMP]).toMatchObject({ online: false, feedB: false, faults: ['STOP_TURN'] });
    expect(s.lamps[0].online).toBe(false);
    expect(lampNeedsAttention(s.lamps[0], s.status[LAMP])).toBe(true);

    const healthy = apply(s, `STATUS ${LAMP} ONLINE -60 AB - 4900 2026.12.01 0`);
    expect(lampNeedsAttention(healthy.lamps[0], healthy.status[LAMP])).toBe(false);
  });

  it('groups lamps by job, listing a two-job lamp in both and losing none', () => {
    const lamp = (label: string, signals: TrailerState['lamps'][number]['signals']) => ({ mac: label, label, signals, online: true });
    const groups = groupLamps([lamp('left tail', ['RUN', 'LEFT']), lamp('marker', ['RUN']), lamp('reverse', ['BACKUP'])]);
    expect(groups.map((g) => [g.title, g.lamps.map((l) => l.label)])).toEqual([
      ['Running', ['left tail', 'marker']],
      ['Left', ['left tail']],
      ['Other', ['reverse']],
    ]);
  });

  it('counts a lamp as disconnected only when offline, not when faulty', () => {
    const faulty = apply(start, `STATUS ${LAMP} ONLINE -60 A STOP_TURN 4900 2026.12.01 0`);
    expect(lampDisconnected(faulty.lamps[0], faulty.status[LAMP])).toBe(false);
    const offline = apply(start, `STATUS ${LAMP} OFFLINE -81 AB - 4210 2026.12.01 37`);
    expect(lampDisconnected(offline.lamps[0], offline.status[LAMP])).toBe(true);
  });

  it('lists a faulty lamp only when no alert already reports it', () => {
    const off = apply(start, `STATUS ${LAMP} OFFLINE -81 AB - 4210 2026.12.01 37`);
    expect(lampsWithoutAlert(start)).toEqual([]);
    expect(lampsWithoutAlert(off)).toHaveLength(1);
    expect(lampsWithoutAlert(apply(off, `ALERT WARNING LAMP_SILENT ${LAMP} - 9 ON`))).toEqual([]);
    expect(lampsWithoutAlert(apply(off, 'ALERT URGENT LINK_LOST - - 0 ON'))).toEqual([]);
    expect(lampsWithoutAlert(apply(off, 'ALERT WARNING LAMPS_MISSING - 0/1 0 ON'))).toHaveLength(1);
  });

  it('sorts alerts most severe first', () => {
    const s = apply(
      start,
      `ALERT INFO LAMP_SILENT ${LAMP} - 3 NONE`,
      `ALERT WARNING LAMP_FAULT ${LAMP} RUN 1 ON`,
      `ALERT CRITICAL VERSION_MISMATCH ${LAMP} - 5 ON`,
      'ALERT URGENT LINK_LOST - - 2 ON',
    );
    expect(sortAlerts(s.alerts).map((a) => a.level)).toEqual(['CRITICAL', 'URGENT', 'WARNING', 'INFO']);
  });
});
