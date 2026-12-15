import { clampPosition, describePosition, sideMismatch, suggestFor, zoneOf } from '@/lamps/layout';

describe('zoneOf', () => {
  it('puts the ends before the sides', () => {
    expect(zoneOf({ x: 0.05, y: 0.97 })).toBe('rear');
    expect(zoneOf({ x: 0.95, y: 0.02 })).toBe('front');
    expect(zoneOf({ x: 0.05, y: 0.5 })).toBe('left');
    expect(zoneOf({ x: 0.95, y: 0.5 })).toBe('right');
    expect(zoneOf({ x: 0.5, y: 0.5 })).toBe('middle');
  });
});

describe('suggestFor', () => {
  it('suggests stop/turn signals for the rear corners', () => {
    expect(suggestFor({ x: 0.1, y: 0.98 })).toEqual({ label: 'Rear left', signals: ['RUN', 'LEFT'] });
    expect(suggestFor({ x: 0.9, y: 0.98 })).toEqual({ label: 'Rear right', signals: ['RUN', 'RIGHT'] });
    expect(suggestFor({ x: 0.5, y: 0.98 })).toEqual({ label: 'Rear center', signals: ['RUN'] });
  });

  it('suggests running markers along the sides and front', () => {
    expect(suggestFor({ x: 0, y: 0.2 })).toEqual({ label: 'Left side front', signals: ['RUN'] });
    expect(suggestFor({ x: 1, y: 0.5 })).toEqual({ label: 'Right side middle', signals: ['RUN'] });
    expect(suggestFor({ x: 0.9, y: 0.01 })).toEqual({ label: 'Front right', signals: ['RUN'] });
  });

  it('never suggests a label the ICM would refuse', () => {
    for (let x = 0; x <= 1; x += 0.1) {
      for (let y = 0; y <= 1; y += 0.1) {
        expect(suggestFor({ x, y }).label).toMatch(/^[A-Za-z ]{1,48}$/);
      }
    }
  });
});

describe('sideMismatch', () => {
  it('warns when a turn signal is on the other side', () => {
    expect(sideMismatch({ x: 0.9, y: 0.98 }, ['RUN', 'LEFT'])).toMatch(/left turn signal.*right side/);
    expect(sideMismatch({ x: 0.1, y: 0.98 }, ['RIGHT'])).toMatch(/right turn signal.*left side/);
  });

  it('is quiet when it matches, in the middle, or not placed', () => {
    expect(sideMismatch({ x: 0.1, y: 0.98 }, ['RUN', 'LEFT'])).toBeNull();
    expect(sideMismatch({ x: 0.5, y: 0.98 }, ['LEFT'])).toBeNull();
    expect(sideMismatch(undefined, ['LEFT'])).toBeNull();
  });
});

describe('helpers', () => {
  it('clamps positions onto the trailer', () => {
    expect(clampPosition({ x: -0.2, y: 1.4 })).toEqual({ x: 0, y: 1 });
  });

  it('describes positions for screen readers', () => {
    expect(describePosition({ x: 0.1, y: 0.95 })).toBe('rear left');
    expect(describePosition(undefined)).toBe('not placed on the diagram');
  });
});
