/*
 * The dust of a star: a drop into the library, and a star that is pressed. It leaves in the
 * shape of a star (or of a dot), flows along one bent line and forms the star it is for. The
 * maths, with no DOM; `components/gen/drawStarDust.ts` draws it. Sizes are in CSS px. Times
 * are in steps of the animation, which runs `FASTER` than the clock: `clockMs` has them in ms.
 */

/** The times were set by eye first, then all made a third shorter together. */
export const FASTER = 1.5;
export const clockMs = (steps: number): number => steps / FASTER;

export interface Point {
  x: number;
  y: number;
}
export interface Box extends Point {
  w: number;
  h: number;
}

export interface Grain {
  from: Point;
  to: Point;
  /** When it leaves, and how long it is on its way. */
  at: number;
  life: number;
  /** Its radius. */
  r: number;
  /** How far beside the stream it goes, and where it is in its sway. */
  side: number;
  sway: number;
  /** Part of what is formed; the rest goes into the picture. */
  stays: boolean;
}

/** From its first point to its last, bent by the two between. */
export type Bend = readonly [Point, Point, Point, Point];

export interface Dust {
  grains: Grain[];
  bend: Bend;
  /** The first of it is there, and all of it is. */
  comes: number;
  whole: number;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
export const middleOf = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const within = (b: Box, p: Point): boolean => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

/** Whether a spot of a box from 0 to 1 is in a shape. */
export type Shape = (x: number, y: number) => boolean;

/** The app's star, as the points of its outline in the icon's box of 24. */
const STAR_POINTS: [number, number][] = [
  [12, 17.75], [5.828, 20.995], [7.007, 14.122], [2.007, 9.255], [8.907, 8.255],
  [11.993, 2.002], [15.079, 8.255], [21.979, 9.255], [16.979, 14.122], [18.158, 20.995],
];
export const STAR: Shape = (x, y) => {
  let inside = false;
  for (let i = 0, j = STAR_POINTS.length - 1; i < STAR_POINTS.length; j = i++) {
    const [[ax, ay], [bx, by]] = [STAR_POINTS[i], STAR_POINTS[j]];
    if (ay > y * 24 !== by > y * 24 && x * 24 < ((bx - ax) * (y * 24 - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};
/** What leaves a folder's row, which has no star to take the shape of. */
export const DOT: Shape = (x, y) => Math.hypot(x - 0.5, y - 0.5) <= 1 / 3;

/** The same scatter every time. */
function scatter(): () => number {
  let n = 0;
  return () => {
    const v = Math.sin(++n * 12.9898) * 43758.5453;
    return v - Math.floor(v);
  };
}

const FINE = 48;
/** About `n` spots spread evenly over a shape, in no order: where in its box, from -0.5 to 0.5. */
function spots(has: Shape, n: number, chance: () => number): Point[] {
  let filled = 0;
  for (let i = 0; i < FINE * FINE; i += 1) if (has(((i % FINE) + 0.5) / FINE, (Math.floor(i / FINE) + 0.5) / FINE)) filled += 1;
  const step = Math.sqrt(filled / (FINE * FINE) / n);
  const all: (Point & { order: number })[] = [];
  for (let y = step / 2; y < 1; y += step) for (let x = step / 2; x < 1; x += step) if (has(x, y)) all.push({ x: x - 0.5, y: y - 0.5, order: chance() });
  return all.sort((a, b) => a.order - b.order);
}
const spot = (p: Point, q: Point, size: number): Point => ({ x: p.x + q.x * size, y: p.y + q.y * size });

/** How long a grain is on its way. */
const lifeOf = (a: Point, b: Point) => Math.round(clamp(400 + Math.hypot(a.x - b.x, a.y - b.y) * 0.36, 440, 640));

/** The star in a tile's corner. It takes the dust this much larger, or there would be nothing of it to see. */
export const CORNER = 12;
export const SWELL = 1.7;

/**
 * What was let go at `from`, a star or a dot of that `size`, into `picture`. With a `corner`
 * it forms the star there, and the rest of it brings the picture up; without, all of it does.
 */
export function dropDust(from: Point & { size: number }, picture: Box, corner: Point | null): Dust {
  const to = corner ?? middleOf(picture);
  const life = lifeOf(from, to);
  const chance = scatter();
  const star = corner ? spots(STAR, 112, chance) : [];
  const grains = spots(corner ? STAR : DOT, corner ? 250 : 170, chance).map((q, i): Grain => {
    const mine = star[i];
    // Into the picture from the left on, as the stream comes in.
    const across = chance();
    return {
      from: spot(from, q, from.size),
      to: mine ? spot(to, mine, CORNER * SWELL) : { x: picture.x + picture.w * across, y: picture.y + picture.h * chance() },
      at: mine ? 60 + chance() * 190 : across * 120 + chance() * 80,
      life: life * (0.94 + chance() * 0.12),
      r: 0.6 + chance() * 0.3,
      side: (chance() - 0.5) * 38,
      sway: chance() * 6.3,
      stays: !!mine,
    };
  });
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  return {
    grains,
    bend: [from, { x: from.x + dx * 0.1, y: from.y + dy * 0.36 }, { x: to.x - dx * 0.58, y: to.y - dy * 0.24 }, to],
    comes: Math.round(life * 0.88),
    whole: Math.round(250 + life * 1.06),
  };
}

/** From a star just pressed to where the starred ones are: up, and down onto a star of that `size`. */
export function pressDust(from: Point, to: Point & { size: number }, grainsWanted: number): Dust {
  const life = lifeOf(from, to);
  const chance = scatter();
  const star = spots(STAR, grainsWanted, chance);
  const leave = spots(STAR, star.length + 12, chance);
  const grains = star.map((q, i): Grain => ({
    from: spot(from, leave[i % leave.length], 13),
    to: spot(to, q, to.size),
    at: 40 + chance() * 180,
    life: life * (0.94 + chance() * 0.12),
    r: 0.55 + chance() * 0.3,
    side: (chance() - 0.5) * 30,
    sway: chance() * 6.3,
    stays: true,
  }));
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const rise = clamp(Math.hypot(dx, dy) * 0.26, 40, 150);
  return {
    grains,
    bend: [from, { x: from.x + dx * 0.22, y: from.y + dy * 0.1 - rise }, { x: to.x - dx * 0.26, y: to.y - dy * 0.16 - rise * 0.7 }, to],
    comes: Math.round(life * 0.88),
    whole: Math.round(220 + life * 1.06),
  };
}

/** Where a grain is, `p` of its way along: wide in the middle of the stream and narrow at its ends. */
export function grainOn([a, p1, p2, b]: Bend, g: Grain, p: number): Point {
  // Slow to leave, slow to settle.
  const e = p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2;
  const [k0, k1, k2, k3] = [(1 - e) ** 3, 3 * e * (1 - e) ** 2, 3 * e * e * (1 - e), e ** 3];
  const [d0, d1, d2] = [(1 - e) ** 2, 2 * e * (1 - e), e * e];
  const dx = d0 * (p1.x - a.x) + d1 * (p2.x - p1.x) + d2 * (b.x - p2.x);
  const dy = d0 * (p1.y - a.y) + d1 * (p2.y - p1.y) + d2 * (b.y - p2.y);
  const long = Math.hypot(dx, dy) || 1;
  const beside = Math.sin(Math.PI * e) * (g.side + 3 * Math.sin(e * 7 + g.sway));
  const near = e * e * (3 - 2 * e);
  return {
    x: k0 * a.x + k1 * p1.x + k2 * p2.x + k3 * b.x + mix(g.from.x - a.x, g.to.x - b.x, near) - (dy / long) * beside,
    y: k0 * a.y + k1 * p1.y + k2 * p2.y + k3 * b.y + mix(g.from.y - a.y, g.to.y - b.y, near) + (dx / long) * beside,
  };
}

/** One that went into the picture is gone this long after it got there. */
const SINK = 170;
/** As far back as its streak goes: dust that flows, rather than dots that jump. */
const STREAK = 13;
export interface GrainNow {
  now: Point;
  /** Where its streak starts: `now` while it stands still. */
  before: Point;
  opacity: number;
  /** How much of its way is behind it. */
  p: number;
}
/** A grain at a moment; null once it is gone. */
export function grainAt(bend: Bend, g: Grain, t: number): GrainNow | null {
  const p = (t - g.at) / g.life;
  const opacity = p < 1 || g.stays ? 1 : 1 - (t - g.at - g.life) / SINK;
  if (opacity <= 0) return null;
  const now = grainOn(bend, g, clamp(p, 0, 1));
  return { now, before: p > 0 && p < 1 ? grainOn(bend, g, clamp((t - STREAK - g.at) / g.life, 0, 1)) : now, opacity, p };
}
