import { parseIncoming } from '@/icm/messages';
import { applyPairingEvent, lampBlinking, lampNotice, lampSaved, startPairing, toggleSignal, type PairingState } from '@/icm/pairing';

const A = '11:22:33:44:55:01';
const B = '11:22:33:44:55:02';
const apply = (state: PairingState, ...lines: string[]) =>
  lines.reduce((s, line) => applyPairingEvent(s, parseIncoming(line)!), state);

describe('lamp pairing', () => {
  it('lists found lamps strongest first and drops lost ones', () => {
    let s = apply(startPairing, `FOUND ${A} -70`, `FOUND ${B} -48`);
    expect(s.found.map((l) => l.mac)).toEqual([B, A]);
    s = apply(s, `FOUND ${A} -40`);
    expect(s.found.map((l) => l.mac)).toEqual([A, B]);
    s = apply(lampBlinking(s, A), `LOST ${A}`);
    expect(s.found.map((l) => l.mac)).toEqual([B]);
    expect(s.blinking).toBeNull();
  });

  it('stops the blink and explains on NOT_SELECTED', () => {
    const s = apply(lampBlinking(apply(startPairing, `FOUND ${A} -50`), A), `FAIL ${A} NOT_SELECTED`);
    expect(s.blinking).toBeNull();
    expect(s.notice).toEqual({ mac: A, text: 'Lamp not selected. Tap it to try again.' });
  });

  it('moves a saved lamp out of found and ignores it if found again', () => {
    let s = lampSaved(lampBlinking(apply(startPairing, `FOUND ${A} -50`), A), { mac: A, label: 'left tail', signals: ['RUN', 'LEFT'] });
    expect(s.found).toEqual([]);
    expect(s.saved.map((l) => l.label)).toEqual(['left tail']);
    s = apply(s, `FOUND ${A} -50`);
    expect(s.found).toEqual([]);
  });

  it('drops a lamp the ICM no longer knows', () => {
    const s = lampNotice(apply(startPairing, `FOUND ${A} -50`), A, 'gone', true);
    expect(s.found).toEqual([]);
  });

  it('records PAIR ENDED', () => {
    expect(apply(startPairing, 'PAIR ENDED TIMEOUT').ended).toBe('TIMEOUT');
  });

  it('never combines left and right, and keeps protocol order', () => {
    expect(toggleSignal(['RUN', 'LEFT'], 'RIGHT')).toEqual(['RUN', 'RIGHT']);
    expect(toggleSignal(['LEFT'], 'RUN')).toEqual(['RUN', 'LEFT']);
    expect(toggleSignal(['RUN'], 'RUN')).toEqual([]);
  });
});
