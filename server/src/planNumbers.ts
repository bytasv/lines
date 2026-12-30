/**
 * A plan's numbers: which scale it is drawn in, by the lengths printed on it, and the simplest
 * places for its edges that explain them.
 *
 * What a printer left on the sheet is off by up to a dot, so an edge measured at 150.4 may be at
 * 150 or at 150.5. The printed lengths decide: of the numbers near an edge the one is taken that
 * explains the most of them, a whole one before a half, all parallel lengths together.
 */
import { boxOf, centreOf, thoseNear, type Box, type Point, type RawPlan } from './planShapes.ts';

const INCH = 2.54;

/** A printed length between two places along x (0) or y (1), in units, and what it says in cm. `row`: where it is across that. */
export interface Printed {
  axis: 0 | 1;
  a: number;
  b: number;
  row: number;
  value: number;
  /** What its last digit stands for, cm: it was rounded to that. */
  grain?: number;
  inch?: boolean;
}

const grainOf = ({ value, grain }: Pick<Printed, 'value' | 'grain'>): number => grain ?? (Number.isInteger(value) ? 1 : 0.1);
/** How far a length is from what it says, beyond what was rounded away. */
const beyond = (p: Pick<Printed, 'value' | 'grain'>, length: number): number => Math.max(0, Math.abs(length - p.value) - grainOf(p) / 2);
/** Nobody builds to less, cm: two numbers this near do not contradict each other. */
const FAIR = 0.3;
/** Whether it may say what is drawn, `cm` being a unit: to a centimetre, or to an inch in inches, or a few in a very long one. */
const agrees = (p: Printed, cm: number): boolean => Math.abs((p.b - p.a) * cm - p.value) <= Math.max(1, grainOf(p) / 2 + FAIR, p.value * 0.004);
/** How well a scale is known from numbers that were rounded. */
const SLACK = 0.0015;
/** How exactly a drawing is drawn, cm: what most of its lengths are off by, and no more than a `dot`. */
const exactness = (lengths: readonly { value: number; is: number }[], dot: number): number =>
  Math.min(dot, Math.max(0.05, (lengths.map(({ value, is }) => Math.abs(is - value)).sort((p, q) => p - q)[Math.floor(lengths.length * 0.8)] ?? dot) * 1.5));

/**
 * The lengths that say what is drawn, and the ones that say something else. A plotter puts everything a dot off, a CAD
 * program nothing: how near a number has to be is measured by the others. A sheet may be a little smaller than it was meant.
 */
export function judged(all: readonly Printed[], cm: number, dot: number): { right: Printed[]; wrong: Printed[] } {
  const near = all.filter((p) => agrees(p, cm));
  const give = Math.max(FAIR, 3 * exactness(near.map(({ a, b, value }) => ({ value, is: (b - a) * cm })), dot));
  const right = near.filter((p) => beyond(p, (p.b - p.a) * cm) <= give + p.value * SLACK);
  return { right, wrong: all.filter((p) => !right.includes(p)) };
}

/** What a dimension says. `whole`: a bare whole number, centimetres or millimetres. `grain`: what its last digit stands for, cm. */
export function readLength(text: string): { cm: number; whole: boolean; grain: number; inch?: true } | null {
  const t = text.trim().replace(/\s*(?:cm|mm|m)$/i, (unit) => ` ${unit.trim().toLowerCase()}`);
  const feet = /^(\d{1,3})\s*['’′]\s*-?\s*(?:(\d{1,2})(?:\s+(\d{1,2})\/(\d{1,2}))?\s*(?:"|”|″|''))?$/.exec(t);
  if (feet) return { cm: Number(feet[1]) * 12 * INCH + (Number(feet[2] ?? 0) + (feet[3] ? Number(feet[3]) / Number(feet[4]) : 0)) * INCH, whole: false, grain: INCH / Number(feet[4] ?? 1), inch: true };
  const metric = /^(\d{1,3}(?:[ ’']\d{3})+|\d{1,6})(?:[.,](\d{1,3}))?(?: (cm|mm|m))?$/.exec(t);
  if (!metric) return null;
  const value = Number(`${metric[1].replace(/\D/g, '')}.${metric[2] ?? 0}`);
  if (!value) return null;
  const unit = metric[3] ? { cm: 1, mm: 0.1, m: 100 }[metric[3] as 'cm' | 'mm' | 'm'] : metric[2] ? 100 : 1;
  return { cm: value * unit, whole: !metric[3] && !metric[2], grain: Math.min(1, unit / 10 ** (metric[2]?.length ?? 0)) };
}

/** Short slanted strokes: one across a dimension's end, or two that make its arrow. Paper units (1/72 inch). */
const isSlanted = (a: Point, b: Point): boolean => {
  const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
  const long = Math.hypot(dx, dy);
  return long > 2 && long < 14.5 && dx > 0.6 && dy > 0.6;
};

/** Where dimensions end: a place along their own line, and how far across the sheet that line is. */
interface End {
  at: number;
  row: number;
}

/** The ends of everything that is dimensioned along x and along y. */
function dimensionEnds({ lines, fills }: Pick<RawPlan, 'lines' | 'fills'>): [End[], End[]] {
  const straight = ([0, 1] as const).map((axis) =>
    lines
      .filter(({ a, b }) => Math.abs(a[1 - axis] - b[1 - axis]) < 0.1 && Math.abs(a[axis] - b[axis]) > 3)
      .map(({ a, b }) => ({ row: a[1 - axis], from: Math.min(a[axis], b[axis]), to: Math.max(a[axis], b[axis]) }))
      .sort((p, q) => p.row - q.row),
  );
  /** Whether a line of this axis runs through `p`. */
  const runs = (axis: 0 | 1, p: Point) => {
    const rows = straight[axis];
    let [lo, hi] = [0, rows.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].row < p[1 - axis] - 0.4) lo = mid + 1;
      else hi = mid;
    }
    for (; lo < rows.length && rows[lo].row <= p[1 - axis] + 0.4; lo++) if (rows[lo].from <= p[axis] + 0.8 && rows[lo].to >= p[axis] - 0.8) return true;
    return false;
  };
  const ends: [End[], End[]] = [[], []];
  const take = (axis: 0 | 1, points: Point[]) => {
    const on = points.find((p) => runs(axis, p));
    if (on) ends[axis].push({ at: on[axis], row: on[1 - axis] });
  };
  for (const { a, b } of lines) {
    if (!isSlanted(a, b)) continue;
    // Across the line it is the stroke's middle that is on it, of an arrow the tip.
    const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    take(0, [middle, a, b]);
    take(1, [middle, a, b]);
  }
  for (const { points } of fills) {
    const size = Math.max(...points.map((p) => Math.hypot(p[0] - points[0][0], p[1] - points[0][1])));
    if (points.length > 5 || size > 14.5 || size < 1) continue;
    take(0, points);
    take(1, points);
  }
  // Neither strokes nor arrows: it ends where a short line crosses it.
  ([0, 1] as const).forEach((axis) => {
    if (ends[axis].length >= 4) return;
    for (const { row, from, to } of straight[1 - axis]) {
      for (const line of straight[axis]) if (line.row >= from - 0.4 && line.row <= to + 0.4 && line.from <= row + 0.4 && line.to >= row - 0.4) ends[axis].push({ at: row, row: line.row });
    }
  });
  return ends;
}

/** A number with a dimension's end on both sides of it. `along`: where it stands, `ends`: all there are on its line. */
export interface Length extends Omit<Printed, 'value'> {
  cm: number;
  whole: boolean;
  grain: number;
  along: number;
  ends: number[];
}

/** Every number printed along x or y with a dimension's end on both sides of it, and how far apart those are. */
export function printedLengths(raw: Pick<RawPlan, 'texts' | 'lines' | 'fills'>): Length[] {
  const ends = dimensionEnds(raw);
  const out: Length[] = [];
  for (const { text, at, dir, length, size } of raw.texts) {
    const read = readLength(text);
    const axis = Math.abs(dir[0]) > 0.99 ? 0 : Math.abs(dir[1]) > 0.99 ? 1 : null;
    if (!read || axis === null || read.cm < 5) continue;
    /** The text's middle along the axis, its baseline across it, and which way is down from there. */
    const along = at[axis] + (Math.sign(dir[axis]) * length) / 2;
    const base = at[1 - axis];
    const down = axis === 0 ? Math.sign(dir[0]) : -Math.sign(dir[1]);
    const near = ends[axis].map(({ at: place, row }) => ({ place, off: (row - base) * down })).filter(({ off }) => off > -Math.max(1, size * 1.4) && off < Math.max(8, size * 1.2));
    // The line nearest the number that has an end on both sides of it.
    const rows = grouped(near.map(({ off }) => off), 0.5).sort((p, q) => Math.abs(p) - Math.abs(q));
    for (const row of rows) {
      const places = near.filter(({ off }) => Math.abs(off - row) < 0.6).map((n) => n.place);
      const lo = Math.max(...places.filter((p) => p <= along));
      const hi = Math.min(...places.filter((p) => p > along));
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 1) continue;
      out.push({ axis, a: lo, b: hi, row: base + row * down, ...read, along, ends: places });
      break;
    }
  }
  // Inches are written with the fractions there are: next to 3 5/8", a whole one is exactly that.
  const finest = Math.min(...out.flatMap((l) => (l.inch ? [l.grain] : [])));
  return out.map((l) => (l.inch ? { ...l, grain: finest } : l));
}

/**
 * The lines of a sheet that measure and build nothing: the ones numbers stand on, and those that lead from their ends to
 * what is measured. By their place in `lines`, with the width of the pen numbers are drawn with.
 *
 * A line that leads somewhere ends a little past the number's line, in the open. The face of a wall may end there too,
 * but in a corner, where other lines go on.
 */
export function measuringLines(lines: RawPlan['lines'], lengths: readonly Pick<Printed, 'axis' | 'a' | 'b' | 'row'>[]): { own: Set<number>; pen: number } {
  const own = new Set<number>();
  const pens = new Map<number, number>();
  /** Up to 4 mm of paper. */
  const past = 11.5;
  /** The lines along x and along y, by where they are across that. */
  const straight = [0, 1].map((axis) => lines.flatMap(({ a, b }, i) => (Math.abs(a[1 - axis] - b[1 - axis]) < 1.2 ? [{ o: a[1 - axis], i }] : [])).sort((p, q) => p.o - q.o));
  for (const { axis, a, b, row } of lengths) {
    for (const { i } of thoseNear(straight[axis], row, 0.6)) {
      const l = lines[i];
      const long = Math.min(b, Math.max(l.a[axis], l.b[axis])) - Math.max(a, Math.min(l.a[axis], l.b[axis]));
      // In one piece, or broken off on both sides of the number.
      if (Math.abs(l.b[1 - axis] - row) > 0.6 || long < Math.min(3, (b - a) / 3)) continue;
      own.add(i);
      pens.set(l.width ?? 0, (pens.get(l.width ?? 0) ?? 0) + long);
    }
  }
  const spot = ([x, y]: Point) => `${Math.round(x)},${Math.round(y)}`;
  const ends = new Map<string, number>();
  lines.forEach(({ a, b }, i) => {
    if (own.has(i) || isSlanted(a, b)) return;
    for (const p of [a, b]) ends.set(spot(p), (ends.get(spot(p)) ?? 0) + 1);
  });
  const isOpen = ([x, y]: Point) => {
    let count = 0;
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) count += ends.get(spot([x + dx, y + dy])) ?? 0;
    return count <= 1;
  };
  for (const { axis, a, b, row } of lengths) {
    for (const { i } of [a, b].flatMap((end) => thoseNear(straight[1 - axis], end, 0.8))) {
      const l = lines[i];
      if (own.has(i) || Math.abs(l.a[axis] - l.b[axis]) > 0.3) continue;
      const [from, to] = [l.a[1 - axis], l.b[1 - axis]].sort((p, q) => p - q);
      if (from < row + 0.8 && to > row - 0.8 && [l.a, l.b].some((p) => Math.abs(p[1 - axis] - row) <= past && isOpen(p))) own.add(i);
    }
  }
  return { own, pen: [...pens].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0 };
}

/**
 * How wide the doors of a drawing are, in its unit, from the narrowest: a quarter circle with a leaf from its middle to
 * one end of it. That is 60 to 120 cm, whatever a file or a sheet says of its numbers. Without a leaf it is a rounded corner.
 */
export function doorWidths({ curves, lines }: Pick<RawPlan, 'curves' | 'lines'>): number[] {
  const quarter = (points: readonly Point[]): number[] => {
    const [a, mid, b] = [points[0], points[points.length >> 1], points.at(-1)!];
    const hinge = centreOf(a, mid, b);
    const r = Math.hypot(a[0] - hinge[0], a[1] - hinge[1]);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]) / r;
    if (!(chord > 1.2 && chord < 1.55) || !points.every((p) => Math.abs(Math.hypot(p[0] - hinge[0], p[1] - hinge[1]) / r - 1) < 0.03)) return [];
    const at = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < r * 0.15;
    return lines.some((l) => (at(l.a, hinge) && (at(l.b, a) || at(l.b, b))) || (at(l.b, hinge) && (at(l.a, a) || at(l.a, b)))) ? [r] : [];
  };
  return curves
    .filter(({ points }) => points.length >= 8 && points.length <= 45)
    .slice(0, 500)
    // A leaf drawn in one go with its arc comes before it, or after.
    .flatMap(({ points }) => [points, points.slice(1), points.slice(0, -1)].map(quarter).find((r) => r.length) ?? [])
    .sort((p, q) => p - q);
}
/** Of the widths a door may have, cm. */
export const isDoorWide = (cm: number): boolean => cm >= 55 && cm <= 130;

export interface Scale {
  /** Real centimetres in one unit. */
  cm: number;
  /** The 1:N it is, for a sheet. */
  ratio?: number;
  how: string;
  /** Printed lengths that agree with it, and how many were read. */
  agree?: [number, number];
  /** What it might be as well, where nothing on the sheet settles it. */
  or?: string;
}

const PAPER_CM = 2.54 / 72;
/** How far off a printer puts things, in a sheet's points: a dot of 600 to the inch. */
export const DOT = 0.12;
const USUAL = [10, 20, 25, 30, 40, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 1500, 2000, 2500, 5000];
/** An eighth of an inch to the foot, a quarter, and so on; or a foot to 10 feet and more. */
const USUAL_INCH = [12, 16, 24, 32, 48, 64, 96, 128, 192, 120, 240, 360, 480, 600, 1200];

/** `1:100`, `100` or a scale written on the sheet; null when it says none. */
export const readRatio = (text: string): number | null => {
  const found = /(?:^|[^\d.,:])1\s*:\s*(\d{1,5})(?![\d.,:])/.exec(` ${text}`);
  const ratio = found ? Number(found[1]) : /^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : 0;
  return ratio >= 1 && ratio <= 10_000 ? ratio : null;
};

/**
 * A sheet's scale from the lengths printed on it, of which several have to agree. `asked` wins over
 * what is written on the sheet, which is only believed when nothing printed says otherwise. `astray`:
 * the lengths that do not agree with what is drawn there.
 */
export function sheetScale(lengths: readonly Length[], raw: Pick<RawPlan, 'texts' | 'curves' | 'lines'>, asked?: string): { scale: Scale | null; printed: Printed[]; astray: Printed[]; written?: number } {
  /** Every scale there is on it: a detail may have one of its own. */
  const onIt = raw.texts.flatMap(({ text }) => (/1\s*:\s*\d/.test(text) ? (readRatio(text) ?? []) : []));
  const given = asked ? readRatio(asked) : null;

  /** What a length says in cm at a scale where whole numbers are cm (1) or mm (0.1). */
  const vote = (whole: number) => {
    const ratios = lengths.map(({ a, b, cm, whole: bare }) => (cm * (bare ? whole : 1)) / (b - a));
    let best: { ratio: number; count: number } = { ratio: 0, count: 0 };
    for (const r of ratios) {
      const count = ratios.filter((q) => Math.abs(q / r - 1) < 0.012).length;
      if (count > best.count) best = { ratio: r, count };
    }
    if (!best.count) return null;
    // Long ones say it best: a dot more or less is nothing to them.
    let [up, down] = [0, 0];
    lengths.forEach(({ a, b, cm, whole: bare }, i) => {
      if (Math.abs(ratios[i] / best.ratio - 1) >= 0.012) return;
      up += cm * (bare ? whole : 1) * (b - a);
      down += (b - a) ** 2;
    });
    return { cm: up / down, count: best.count };
  };
  const at = (cm: number, whole: number) => {
    const all = lengths.map(({ axis, a, b, row, cm: said, whole: bare, grain, inch, along, ends }): Printed => {
      const p = { axis, a, b, row, value: said * (bare ? whole : 1), grain: grain * (bare ? whole : 1), ...(inch ? { inch } : {}) };
      if (agrees(p, cm)) return p;
      // Another line's end may lie in between: of all on this one, those that are as far apart as it says.
      const pairs = ends.filter((e) => e <= along).flatMap((from) => ends.filter((e) => e > along).map((to) => ({ ...p, a: from, b: to })));
      return pairs.find((q) => agrees(q, cm)) ?? p;
    });
    const { right: printed, wrong } = judged(all, cm, DOT * cm);
    // A number that is far off, or has the right one beside it, belongs to something else.
    const astray = wrong.filter((p) => {
      const off = p.value / ((p.b - p.a) * cm);
      return off > 0.67 && off < 1.5 && !printed.some((q) => q.axis === p.axis && Math.abs(q.a - p.a) * cm < 1 && Math.abs(q.b - p.b) * cm < 1);
    });
    return { printed, astray };
  };

  /** The lengths at a scale that is known: as centimetres or as millimetres, whichever more of them agree with it as. */
  const known = (cm: number) => {
    const [whole, tenth] = [at(cm, 1), at(cm, 0.1)];
    return tenth.printed.length > whole.printed.length ? tenth : whole;
  };

  if (given) {
    const found = known(given * PAPER_CM);
    return { scale: { cm: given * PAPER_CM, ratio: given, how: `1:${given}, as you gave it`, agree: [found.printed.length, lengths.length] }, ...found, written: onIt[0] };
  }

  // Bare numbers are centimetres or millimetres, and a plan ten times too large looks like any other. What settles it, in
  // this order: lengths with a unit or a decimal point, of which more agree with the right one; the width of its doors;
  // the scale that is written on it. Without any of that a plan's usual scale does.
  const [first, second] = [vote(1), vote(0.1)];
  const isWritten = (cm: number) => onIt.some((ratio) => Math.abs(cm / PAPER_CM / ratio - 1) < 0.012);
  let whole = 1;
  let isSettled = true;
  if (first && second) {
    const doors = doorWidths(raw);
    const door = doors[doors.length >> 1] ?? 0;
    const [asCm, asMm] = [
      [first.count > second.count + 1, second.count > first.count + 1],
      [isDoorWide(door * first.cm), isDoorWide(door * second.cm)],
      [isWritten(first.cm), isWritten(second.cm)],
    ].find(([p, q]) => p !== q) ?? [false, false];
    isSettled = asCm || asMm;
    if (asMm || (!asCm && first.cm / PAPER_CM > 420)) whole = 0.1;
  }
  const found = whole === 1 ? first : second;
  const written = onIt.find((ratio) => found && Math.abs(found.cm / PAPER_CM / ratio - 1) < 0.012) ?? onIt[0];
  if (found && found.count >= 4 && found.count >= lengths.length * 0.25) {
    const measured = found.cm / PAPER_CM;
    const usual = (lengths.filter((l) => l.inch).length > lengths.length / 2 ? USUAL_INCH : USUAL).find((n) => Math.abs(measured / n - 1) < 0.004);
    // Printed at 99 % of its size, a sheet is that much off everywhere. Less than what is rounded away says nothing.
    const isExact = usual !== undefined && Math.abs(measured / usual - 1) < SLACK;
    const cm = isExact ? usual * PAPER_CM : found.cm;
    const { printed, astray } = at(cm, whole);
    return {
      scale: {
        cm,
        ...(usual ? { ratio: usual } : {}),
        how: `${usual ? `1:${usual}${isExact ? '' : `, printed at ${((100 * usual) / measured).toFixed(1)} % of its size`}` : `1:${measured.toFixed(1)}, so not printed at its own size`}, from the lengths printed on it`,
        agree: [printed.length, lengths.length],
        // A plan of 1:10 or less is rare enough to be left unsaid.
        ...(!isSettled && whole === 1 && measured > 125 ? { or: `1:${Math.round(measured / 10)}` } : {}),
      },
      printed,
      astray,
      written,
    };
  }
  if (written) return { scale: { cm: written * PAPER_CM, ratio: written, how: `1:${written}, as written on the sheet; no printed lengths confirm it` }, ...known(written * PAPER_CM), written };
  return { scale: null, printed: [], astray: [], written };
}

/**
 * Where other drawings are on a sheet that is read at one scale, with a scale of their own: lengths that do not fit it but
 * fit each other, in a place where hardly any does. In the sheet's points.
 */
export function otherDrawings(lengths: readonly Length[], scale: number): { box: Box; ratio: number }[] {
  const fits = (l: Length, cm: number, whole: number) => Math.abs((l.b - l.a) * cm - l.cm * (l.whole ? whole : 1)) <= Math.max(1, l.cm * 0.012);
  const [asCm, asMm] = [1, 0.1].map((whole) => lengths.filter((l) => fits(l, scale, whole)));
  const [whole, right] = asMm.length > asCm.length ? [0.1, asMm] : [1, asCm];
  const ends = ({ axis, a, b, row }: Length): Point[] => (axis === 0 ? [[a, row], [b, row]] : [[row, a], [row, b]]);
  const found: { box: Box; ratio: number }[] = [];
  for (let left = lengths.filter((l) => !right.includes(l)); ; ) {
    const best = [...USUAL, ...USUAL_INCH].map((ratio) => ({ ratio, own: left.filter((l) => fits(l, ratio * PAPER_CM, whole)) })).reduce((p, q) => (q.own.length > p.own.length ? q : p));
    if (best.own.length < 4) return found;
    left = left.filter((l) => !best.own.includes(l));
    const box = boxOf(best.own.flatMap(ends));
    if (right.filter((l) => ends(l).every(([x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])).length <= best.own.length / 4) found.push({ box, ratio: best.ratio });
  }
}

// ── Sensible numbers ─────────────────────────────────────────────────────────────────────────────

/** One place for every group of places nearer to each other than `give`. */
export function grouped(values: readonly number[], give: number): number[] {
  const groups: number[][] = [];
  for (const v of [...values].sort((p, q) => p - q)) {
    const last = groups.at(-1);
    if (last && v - last.at(-1)! < give) last.push(v);
    else groups.push([v]);
  }
  return groups.map((g) => g.reduce((sum, v) => sum + v, 0) / g.length);
}

export interface Solved {
  /** Where an edge measured at `v` is; `v` itself, tidied, where nothing was solved. */
  place: (axis: 0 | 1, v: number) => number;
  /** Printed lengths between two edges, how many the places explain, and the ones that contradict them. */
  between: number;
  explained: number;
  off: { axis: 0 | 1; printed: number; is: number }[];
  /** The furthest an edge went from where it was drawn, cm. */
  moved: number;
}

/**
 * The simplest places of `edges` (cm, along x and along y) that explain `printed`. `dot`: how far
 * off the drawing may be, cm; for CAD, which is exact, next to nothing.
 *
 * Simple is a whole number, or a half; of inches where the lengths are in inches. But a length is what it says: where a
 * wall was measured to the millimetre, or stands on an eighth of an inch, its edge is the other one and that length.
 */
export function solveEdges(edges: [number[], number[]], printed: readonly Printed[], dot: number): Solved {
  const nearest = (axis: 0 | 1, v: number, within: number) => {
    let best = -1;
    edges[axis].forEach((e, i) => {
      if (Math.abs(e - v) < within && (best < 0 || Math.abs(e - v) < Math.abs(edges[axis][best] - v))) best = i;
    });
    return best;
  };
  const ties = printed
    .map((p) => ({ ...p, grain: grainOf(p), i: nearest(p.axis, p.a, Math.max(1.2, dot * 3)), j: nearest(p.axis, p.b, Math.max(1.2, dot * 3)) }))
    .filter((p) => p.i >= 0 && p.j >= 0 && p.i !== p.j);
  type Tie = (typeof ties)[number];
  // Written to the whole number a half goes up; written finer, either of its neighbours may be meant.
  const says = ({ value, grain }: Tie, length: number) => (grain === 1 ? Math.floor(length + 0.5 + 1e-9) === value : Math.abs(length - value) <= grain / 2 + 0.001);
  const noise = exactness(ties.map((t) => ({ value: t.value, is: edges[t.axis][t.j] - edges[t.axis][t.i] })), dot);
  const inch = ties.filter((t) => t.inch).length > ties.length / 2;
  /** What is simple, the simplest first. */
  const steps = inch ? [INCH, INCH / 2, INCH / 4, INCH / 8] : [1, 0.5, ...(dot < 0.1 ? [0.1] : [])];

  const places = edges.map((drawn, axis) => {
    const own = ties.filter((t) => t.axis === axis);
    const at = drawn.map((_, k) => own.filter((t) => t.i === k || t.j === k));
    /** As far as an edge may be moved: what its lengths leave open, and what a printer does. */
    const reach = at.map((some) => Math.max(noise * 1.8, some.length ? Math.max(...some.map((t) => Math.min(1, t.grain))) / 2 : 0.5));
    const simple = drawn.map((v, k) => [...new Set(steps.flatMap((step) => [-2, -1, 0, 1, 2].map((n) => (Math.round(v / step) + n) * step)))].filter((t) => Math.abs(t - v) <= reach[k]));
    /** Where it is drawn, to the millimetre. */
    const exact = drawn.map((v) => Math.round(v * 10) / 10);
    const tries = simple.map((some, k) => [...some, exact[k]]);
    /** What the lengths at an edge make of it, the others being where they are. */
    const asked = (place: readonly number[], k: number) =>
      at[k]
        .flatMap((t) => {
          const by = t.i === k ? place[t.j] - t.value : place[t.i] + t.value;
          return t.grain === 1 ? [by] : [by, by - t.grain / 2, by + t.grain / 2];
        })
        .filter((v) => Math.abs(v - drawn[k]) <= reach[k]);
    const miss = (t: Tie, length: number) => (says(t, length) ? 0 : 10 + Math.abs(length - t.value));
    /** What an edge at `v` costs by itself: a crooked number, and being further off than a printer's dot. */
    const alone = (k: number, v: number) => {
      const simple = steps.findIndex((step) => Math.abs(v / step - Math.round(v / step)) < 0.01);
      return (simple < 0 ? 1.2 : Math.min(1.2, simple * (inch ? 0.3 : 0.6))) + Math.max(0, Math.abs(v - drawn[k]) - noise / 2) * 6;
    };
    const cost = (place: readonly number[], k: number, v: number) => at[k].reduce((sum, t) => sum + miss(t, (t.j === k ? v : place[t.j]) - (t.i === k ? v : place[t.i])), 0) + alone(k, v);
    const total = (place: readonly number[]) => own.reduce((sum, t) => sum + miss(t, place[t.j] - place[t.i]), 0) + place.reduce((sum, v, k) => sum + alone(k, v), 0);
    /** One edge after the other to where it costs least, `held` ones left where they are. */
    const settle = (from: readonly number[], held: readonly number[] = []) => {
      const place = [...from];
      for (let round = 0; round < 30; round++) {
        let moved = false;
        for (let k = 0; k < place.length; k++) {
          if (held.includes(k)) continue;
          const costs = [place[k], ...tries[k], ...asked(place, k)].map((v) => ({ v, cost: cost(place, k, v) }));
          const best = costs.reduce((p, q) => (q.cost < p.cost - 1e-9 ? q : p));
          if (best.v !== place[k]) {
            place[k] = best.v;
            moved = true;
          }
        }
        if (!moved) break;
      }
      return place;
    };
    // From the simple places, and from the drawn ones: whichever ends up explaining more.
    const nearby = simple.map((some, k) => some.reduce((p, q) => (Math.abs(q - drawn[k]) < Math.abs(p - drawn[k]) - 1e-9 ? q : p), some[0] ?? exact[k]));
    let [best, other] = [settle(nearby), settle(exact)];
    if (total(other) < total(best) - 1e-9) best = other;
    let least = total(best);
    // An edge that suits its neighbours may keep a whole row from adding up: what is left over is tried
    // with both its ends put right, and everything else following them.
    for (const t of own) {
      if (says(t, best[t.j] - best[t.i])) continue;
      for (const a of new Set([...tries[t.i], ...asked(best, t.i)])) {
        const from = best.map((v, k) => (k === t.i ? a : v));
        for (const b of new Set([...tries[t.j], ...asked(from, t.j)])) {
          if (!says(t, b - a)) continue;
          const place = settle(settle(from.map((v, k) => (k === t.j ? b : v)), [t.i, t.j]));
          const sum = total(place);
          if (sum < least - 1e-9) [best, least] = [place, sum];
        }
      }
    }
    return best;
  });

  const lengthOf = (t: Tie) => places[t.axis][t.j] - places[t.axis][t.i];
  const open = ties.filter((t) => !says(t, lengthOf(t)));
  return {
    place: (axis, v) => {
      const i = nearest(axis, v, Math.max(1.2, dot * 3));
      return i < 0 ? Math.round(v * 2) / 2 : places[axis][i];
    },
    between: ties.length,
    explained: ties.length - open.length,
    off: open.filter((t) => beyond(t, lengthOf(t)) > FAIR).map((t) => ({ axis: t.axis, printed: t.value, is: Math.round(lengthOf(t) * 10) / 10 })),
    moved: Math.max(0, ...places.flatMap((list, axis) => list.map((v, i) => Math.abs(v - edges[axis][i])))),
  };
}
