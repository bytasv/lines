/*
 * The amount turning to dust when a Gen AI press costs money: the maths, with no DOM.
 * `components/gen/spend.ts` draws it. Times are in ms from the press, sizes in CSS px.
 */

/** The amount's own line. */
export const AMOUNT_HEIGHT = 18;
/** The amount goes up all this time, and its dust with it. */
export const RISE_MS = 900;
/** The amount comes on, and starts to crumble. */
export const APPEAR_MS = 60;
export const CRUMBLE_AT = 70;
/** How long the crumbling takes to get from the first digit to the last. */
export const CRUMBLE_MS = 300;
const STRAGGLE_MS = 50;
const LIFE_MIN_MS = 380;
const LIFE_SPREAD_MS = 260;
/** Everything is gone by now. */
export const DUST_MS = CRUMBLE_AT + CRUMBLE_MS + STRAGGLE_MS + LIFE_MIN_MS + LIFE_SPREAD_MS;

const RISE_MAX = 72;
/** At rest the amount stands this far into the button's top edge, and ends this far over the card's. */
const OVERLAP = 2;

export interface Grain {
  x: number;
  y: number;
  /** When it leaves, and how long it lasts. */
  at: number;
  life: number;
  /** How far it drifts by its end. */
  dx: number;
  dy: number;
}

export interface GrainNow {
  x: number;
  y: number;
  /** Of its full size. */
  scale: number;
  opacity: number;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const between = (from: number, to: number, t: number) => from + (to - from) * t;

/** A CSS `cubic-bezier`, as a function. */
function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const on = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (t) => {
    if (t <= 0 || t >= 1) return clamp(t, 0, 1);
    let [low, high] = [0, 1];
    for (let i = 0; i < 20; i += 1) {
      const mid = (low + high) / 2;
      if (on(x1, x2, mid) < t) low = mid;
      else high = mid;
    }
    return on(y1, y2, (low + high) / 2);
  };
}
const easeOut = bezier(0, 0, 0.58, 1);
const easeRise = bezier(0.2, 0.7, 0.3, 1);

/**
 * One grain per CSS pixel the amount has ink on, so the dust starts in the shape of its
 * digits. `ink`: RGBA of the amount, drawn at `density` pixels to the CSS pixel. The scatter
 * is seeded: the same amount always goes the same way.
 */
export function dustFrom(ink: ArrayLike<number>, width: number, height: number, density = 1): Grain[] {
  let n = 0;
  const chance = () => {
    const v = Math.sin(++n * 12.9898) * 43758.5453;
    return v - Math.floor(v);
  };
  const grains: Grain[] = [];
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      if (ink[(y * density * width * density + x * density) * 4 + 3] < 128) continue;
      grains.push({
        x,
        y,
        dx: 3 + chance() * 18,
        dy: -(6 + chance() * 24),
        at: CRUMBLE_AT + (x / width) * CRUMBLE_MS + chance() * STRAGGLE_MS,
        life: LIFE_MIN_MS + chance() * LIFE_SPREAD_MS,
      });
    }
  return grains;
}

/** A grain at a moment, or null while it is still part of its digit and once it is gone. */
export function grainAt(grain: Grain, ms: number): GrainNow | null {
  const t = (ms - grain.at) / grain.life;
  if (t < 0 || t >= 1) return null;
  const eased = easeOut(t);
  // Slow to leave its digit, then off.
  const near = eased < 0.4;
  const part = near ? eased / 0.4 : (eased - 0.4) / 0.6;
  return {
    x: grain.x + grain.dx * (near ? between(0, 0.35, part) : between(0.35, 1, part)),
    y: grain.y + grain.dy * (near ? between(0, 0.3, part) : between(0.3, 1, part)),
    scale: near ? 1 : between(1, 0.4, part),
    opacity: near ? between(1, 0.8, part) : between(0.8, 0, part),
  };
}

/** How far the amount goes up: from just over the button to over `edge`, the top of its card, if that is near. */
export const riseOf = (button: { top: number }, edge: number): number => clamp(button.top - edge + 2 * OVERLAP, 0, RISE_MAX);

/** Where the amount's line is at a moment, down from where the press left it: 0, then up. */
export const liftAt = (rise: number, ms: number): number => -rise * easeRise(ms / RISE_MS);
/** Where that line starts, over the button. */
export const startTop = (button: { top: number }): number => button.top - AMOUNT_HEIGHT + OVERLAP;
/** How much of the amount has crumbled, from the left: 0 to 1. */
export const crumbledAt = (ms: number): number => clamp((ms - CRUMBLE_AT) / CRUMBLE_MS, 0, 1);
