// The top-down trailer diagram's geometry and the suggestions it makes. Pure so it can be unit tested.
//
// Positions are normalised over the trailer body: x 0 = the trailer's left side, 1 = its right side
// (the diagram is drawn with the truck at the top, facing up, so left is screen-left); y 0 = the front
// (by the truck), 1 = the rear.
import type { Signal } from '@/icm/constants';

export type LampPosition = { x: number; y: number };

export type Zone = 'rear' | 'front' | 'left' | 'right' | 'middle';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function clampPosition({ x, y }: LampPosition): LampPosition {
  return { x: clamp01(x), y: clamp01(y) };
}

/** Which part of the trailer a position is on. The rear and front ends win over the sides. */
export function zoneOf({ x, y }: LampPosition): Zone {
  if (y >= 0.9) return 'rear';
  if (y <= 0.08) return 'front';
  if (x <= 0.3) return 'left';
  if (x >= 0.7) return 'right';
  return 'middle';
}

function across(x: number) {
  return x < 0.35 ? 'left' : x > 0.65 ? 'right' : 'center';
}

function along(y: number) {
  return y < 0.33 ? 'front' : y < 0.66 ? 'middle' : 'rear';
}

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A name and signals to start from, from where the lamp was placed, e.g. rear left → "Rear left",
 * Running + Left. The user can change both before saving.
 */
export function suggestFor(position: LampPosition): { label: string; signals: Signal[] } {
  const { x, y } = clampPosition(position);
  switch (zoneOf({ x, y })) {
    case 'rear': {
      const side = across(x);
      if (side === 'left') return { label: 'Rear left', signals: ['RUN', 'LEFT'] };
      if (side === 'right') return { label: 'Rear right', signals: ['RUN', 'RIGHT'] };
      return { label: 'Rear center', signals: ['RUN'] };
    }
    case 'front': {
      const side = across(x);
      return { label: side === 'center' ? 'Front center' : `Front ${side}`, signals: ['RUN'] };
    }
    case 'left':
    case 'right': {
      const side = x < 0.5 ? 'left' : 'right';
      return { label: `${cap(side)} side ${along(y)}`, signals: ['RUN'] };
    }
    default:
      return { label: `Center ${along(y)}`, signals: ['RUN'] };
  }
}

/** A warning when a turn signal doesn't match the side the lamp is placed on, or null. */
export function sideMismatch(position: LampPosition | undefined, signals: Signal[]) {
  if (!position) return null;
  const side = across(position.x);
  if (side === 'right' && signals.includes('LEFT')) {
    return 'This lamp follows the left turn signal but is placed on the right side.';
  }
  if (side === 'left' && signals.includes('RIGHT')) {
    return 'This lamp follows the right turn signal but is placed on the left side.';
  }
  return null;
}

/** Spoken position for screen readers, e.g. "rear left". */
export function describePosition(position: LampPosition | undefined) {
  if (!position) return 'not placed on the diagram';
  const { x, y } = clampPosition(position);
  const side = across(x);
  return `${along(y)} ${side === 'center' ? 'center' : side}`;
}
