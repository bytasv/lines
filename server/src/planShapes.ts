/**
 * What a plan's file draws, as `planWorker.mjs` reads it, and the plane geometry that making
 * sense of it takes. Points are `[x, y]`, x to the right and y down, as on the sheet.
 */
export type Point = [number, number];
/** Left, top, right, bottom. */
export type Box = [number, number, number, number];

interface Tag {
  /** `#rrggbb`, or `pattern` for hatching with no one colour. */
  color: string;
  /** CAD only. */
  layer?: string;
  /** CAD only: the block it is part of, as an index into `blocks`. */
  block?: number;
}

export interface RawPlan {
  format: 'pdf' | 'dxf' | 'dwg';
  /** Centimetres in one unit: of paper for a PDF, of the real thing for CAD. Null: the file does not say. */
  unitCm: number | null;
  page?: number;
  pages?: number;
  /** The sheet, a PDF's. */
  size?: [number, number];
  /**
   * Filled shapes. `clip`: only what lies in one of these boxes shows. `of`: the first part of the same shape; what is
   * inside another part is a hole in it, but where they are `wound`, only if it runs the other way round.
   */
  fills: ({ points: Point[]; clip?: Box[]; of?: number; wound?: boolean } & Tag)[];
  lines: ({ a: Point; b: Point; width?: number } & Tag)[];
  /** Points along anything that bends. Its lines are in `lines` too, but for CAD arcs. */
  curves: ({ points: Point[] } & Partial<Tag>)[];
  circles: ({ at: Point; r: number } & Tag)[];
  /** Closed outlines with nothing in them. */
  rings: ({ points: Point[]; clip?: Box[] } & Tag)[];
  /** `at`: where the text starts, on its baseline. `dir`: which way it runs. */
  texts: { text: string; at: Point; dir: Point; length: number; size: number; layer?: string }[];
  /** CAD dimensions. `drawn`: how long it is along `dir`, in units. `text`: what is written instead. */
  dims: { a: Point; b: Point; dir: Point; drawn: number; text?: string; layer?: string }[];
  /** CAD blocks: a bath, a door, a tree. `corners`: the box it fills, turned as it is. */
  blocks: { name: string; layer: string; color: string; at: Point; corners: Point[] }[];
  /** What somebody drew over a PDF afterwards. */
  marks: { kind: string; text: string; box: Box; fill?: string; stroke?: string; points?: Point[] }[];
  /** Where pictures are, on a PDF's sheet. */
  images: Box[];
  /** CAD layers with something on them, and how much. */
  layers: Record<string, number>;
  /** CAD layers that are switched off, and how much is on them. */
  hidden: Record<string, number>;
  /** Objects of other programs that cannot be read, by layer. */
  unread?: Record<string, number>;
  /** What there was more of than is worth reading: blocks and layers by name, nothing for the lines of a PDF. */
  cut: string[];
}

export const boxOf = (points: readonly Point[]): Box => {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
  }
  return box;
};

export const middle = ([x0, y0, x1, y1]: Box): Point => [(x0 + x1) / 2, (y0 + y1) / 2];

/** The middle of the circle three points are on; no numbers for three on a line. */
export const centreOf = (a: Point, b: Point, c: Point): Point => {
  const [bx, by, cx, cy] = [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]];
  const d = 2 * (bx * cy - by * cx);
  const [p, q] = [bx * bx + by * by, cx * cx + cy * cy];
  return [a[0] + (cy * p - by * q) / d, a[1] + (bx * q - cx * p) / d];
};

/** Of things in the order of their places (`o`), those no further than `give` from one. */
export function thoseNear<T extends { o: number }>(sorted: readonly T[], place: number, give: number): T[] {
  let [first, end] = [0, sorted.length];
  while (first < end) {
    const mid = (first + end) >> 1;
    if (sorted[mid].o < place - give) first = mid + 1;
    else end = mid;
  }
  while (end < sorted.length && sorted[end].o <= place + give) end++;
  return sorted.slice(first, end);
}

/** Finds, among very many things, those that begin near a place: by the cells of a grid they begin in. */
export function byPlace<T>(things: readonly T[], start: (thing: T) => Point): (mid: Point, reach: number) => T[] {
  const cell = 500;
  const at = (x: number, y: number) => Math.floor(x) * 1e7 + Math.floor(y);
  const cells = new Map<number, T[]>();
  for (const thing of things) {
    const [x, y] = start(thing);
    const own = cells.get(at(x / cell, y / cell));
    if (own) own.push(thing);
    else cells.set(at(x / cell, y / cell), [thing]);
  }
  return ([x, y], reach) => {
    const found: T[] = [];
    for (let i = Math.floor((x - reach) / cell); i <= (x + reach) / cell; i++) for (let j = Math.floor((y - reach) / cell); j <= (y + reach) / cell; j++) for (const thing of cells.get(at(i, j)) ?? []) found.push(thing);
    return found;
  };
}

/** What both boxes cover, or null where they do not meet. */
export const both = (a: Box, b: Box): Box | null => {
  const box: Box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return box[2] > box[0] && box[3] > box[1] ? box : null;
};

/** Twice over what is left of an outline, negative when it runs the other way round. */
export const signedArea = (points: readonly Point[]): number => {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [a, b] = [points[i], points[(i + 1) % points.length]];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
};

export const areaOf = (points: readonly Point[]): number => Math.abs(signedArea(points));

export const inside = ([x, y]: Point, points: readonly Point[]): boolean => {
  let is = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = [points[i], points[j]];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) is = !is;
  }
  return is;
};

/**
 * The parts of a filled shape as shapes of their own, each with the holes in it, the outermost first. One path may paint
 * every wall of a sheet: what lies apart in it has nothing to do with each other. `wound`: see `RawPlan`.
 */
export function apart(parts: readonly Point[][], wound = false): Point[][][] {
  if (parts.length < 2) return [[...parts]];
  const shapes: { box: Box; parts: Point[][] }[] = [];
  for (const { points, box } of parts.map((points) => ({ points, box: boxOf(points) })).sort((p, q) => areaOf(q.points) - areaOf(p.points))) {
    const around = shapes.find((s) => box[0] >= s.box[0] && box[1] >= s.box[1] && box[2] <= s.box[2] && box[3] <= s.box[3] && inside(innerPoint(points), s.parts[0]));
    if (around && !(wound && signedArea(points) * signedArea(around.parts[0]) > 0)) around.parts.push(points);
    else shapes.push({ box, parts: [points] });
  }
  return shapes.map((s) => s.parts);
}

/** What shows of an outline through the windows it is drawn in: all of it, cut off at their edge, or nothing. */
export function shown(points: readonly Point[], windows?: readonly Box[]): Point[] {
  const own = boxOf(points);
  const open = windows?.filter((w) => both(w, own));
  if (!open) return [...points];
  if (!open.length) return [];
  const [x0, y0, x1, y1] = boxOf(open.flatMap(([a, b, c, d]): Point[] => [[a, b], [c, d]]));
  let left = [...points];
  for (const [axis, at, side] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]] as const) {
    left = left.flatMap((p, i): Point[] => {
      const q = left[(i + 1) % left.length];
      const [from, to] = [(p[axis] - at) * side, (q[axis] - at) * side];
      const edge = (): Point => [p[0] + ((q[0] - p[0]) * from) / (from - to), p[1] + ((q[1] - p[1]) * from) / (from - to)];
      return [...(from >= 0 ? [p] : []), ...(from >= 0 !== to >= 0 && from !== to ? [edge()] : [])];
    });
  }
  return left;
}

/** Whether an outline is a box standing straight, give or take. */
export const isBox = (points: readonly Point[], give: number): boolean => {
  const [x0, y0, x1, y1] = boxOf(points);
  return (
    points.every(([x, y]) => Math.min(Math.abs(x - x0), Math.abs(x - x1)) <= give && Math.min(Math.abs(y - y0), Math.abs(y - y1)) <= give) &&
    Math.abs(areaOf(points) - (x1 - x0) * (y1 - y0)) <= give * (x1 - x0 + y1 - y0)
  );
};

/** Outlines without the points that lie on a straight line between their neighbours. */
export const cornersOnly = (points: readonly Point[], give = 0.05): Point[] => {
  const out = points.filter((p, i) => Math.hypot(p[0] - points[(i + 1) % points.length][0], p[1] - points[(i + 1) % points.length][1]) > give / 10);
  for (let i = 0; out.length > 3 && i < out.length; ) {
    const [a, b, c] = [out[(i + out.length - 1) % out.length], out[i], out[(i + 1) % out.length]];
    const long = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const off = long ? Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / long : 0;
    if (off <= give) out.splice(i, 1);
    else i++;
  }
  return out;
};

/** The most corners an outline or a line has in a drawing (Kubi's own limit). */
const CORNERS_MAX = 200;

/**
 * An outline, or a line that is not closed, with the corners that matter: none of the others is further from it than
 * `give`. Where a drawing takes no more, a little further, until they fit; `off` is how far that was.
 */
export function simplified(points: readonly Point[], closed = true, give = 0.5): { points: Point[]; off: number } {
  const next = (list: readonly Point[], i: number) => list[(i + 1) % list.length];
  const all = points.filter((p, i) => (!closed && i === points.length - 1) || Math.hypot(p[0] - next(points, i)[0], p[1] - next(points, i)[1]) > give / 10);
  if (all.length < 4) return { points: all, off: 0 };
  /** How far a point is from the line between two others. */
  const apart = (p: Point, a: Point, b: Point) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = dx * dx + dy * dy;
    const t = long ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / long)) : 0;
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  };
  // Around, it is two lines: there to the corner furthest from the first one, and back.
  const line = closed ? [...all, all[0]] : all;
  const turn = closed ? all.reduce((best, p, i) => (Math.hypot(p[0] - all[0][0], p[1] - all[0][1]) > Math.hypot(all[best][0] - all[0][0], all[best][1] - all[0][1]) ? i : best), 0) : line.length - 1;
  for (let off = give; ; off *= 1.4) {
    const kept = new Set([0, turn, line.length - 1]);
    const parts: [number, number][] = [[0, turn], [turn, line.length - 1]];
    for (let part = parts.pop(); part; part = parts.pop()) {
      const [from, to] = part;
      let [most, at] = [off, -1];
      for (let i = from + 1; i < to; i++) {
        const far = apart(line[i], line[from], line[to]);
        if (far > most) [most, at] = [far, i];
      }
      if (at < 0) continue;
      kept.add(at);
      parts.push([from, at], [at, to]);
    }
    let left = [...kept].sort((p, q) => p - q).map((i) => line[i]);
    if (closed) {
      left = left.slice(0, -1);
      // It need not have a corner where somebody began to draw it.
      for (const p of [line[0], line[turn]]) {
        const i = left.indexOf(p);
        if (left.length > 3 && apart(p, left[(i + left.length - 1) % left.length], next(left, i)) <= off) left.splice(i, 1);
      }
    }
    if (left.length <= CORNERS_MAX) return { points: left, off };
  }
}

/**
 * The rooms a set of outlines leaves between them: every closed space that is in none of them, as
 * its outer ring and the area of what stands free inside of it.
 *
 * The outlines' edges are cut where they meet and followed around, always taking the next turn, so it
 * works at any angle. Points nearer than `give` are one.
 */
export function spacesBetween(outlines: readonly Point[][], give = 0.2): { ring: Point[]; area: number }[] {
  const key = (p: Point) => `${Math.round(p[0] / give)},${Math.round(p[1] / give)}`;
  const nodes = new Map<string, { at: Point; to: Set<string> }>();
  const node = (p: Point) => {
    // A point just over the edge of a rounding step is the same one as its neighbour.
    const [kx, ky] = [Math.round(p[0] / give), Math.round(p[1] / give)];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const near = nodes.get(`${kx + dx},${ky + dy}`);
        if (near && Math.hypot(near.at[0] - p[0], near.at[1] - p[1]) <= give) return key(near.at);
      }
    }
    nodes.set(key(p), { at: p, to: new Set() });
    return key(p);
  };
  const edges = outlines.flatMap((points) => points.map((a, i): [Point, Point] => [a, points[(i + 1) % points.length]]));
  const spans = edges.map(([a, b]) => boxOf([a, b]));
  edges.forEach(([a, b], i) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy);
    if (long <= give) return;
    /** How far along this edge the others meet it. */
    const at = new Set([0, 1]);
    edges.forEach(([c, d], j) => {
      if (i === j || spans[j][0] > spans[i][2] + give || spans[j][2] < spans[i][0] - give || spans[j][1] > spans[i][3] + give || spans[j][3] < spans[i][1] - give) return;
      const [ex, ey] = [d[0] - c[0], d[1] - c[1]];
      const cross = dx * ey - dy * ex;
      if (Math.abs(cross) > 1e-9 * long * Math.hypot(ex, ey)) {
        const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / cross;
        const u = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / cross;
        const slack = give / Math.max(Math.hypot(ex, ey), give);
        if (t > 0 && t < 1 && u >= -slack && u <= 1 + slack) at.add(t);
      }
      for (const p of [c, d]) {
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (long * long);
        const off = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / long;
        if (t > 0 && t < 1 && off <= give) at.add(t);
      }
    });
    const stops = [...at].sort((p, q) => p - q).map((t) => node([a[0] + dx * t, a[1] + dy * t]));
    for (let k = 1; k < stops.length; k++) {
      if (stops[k] === stops[k - 1]) continue;
      nodes.get(stops[k - 1])!.to.add(stops[k]);
      nodes.get(stops[k])!.to.add(stops[k - 1]);
    }
  });

  /** Every way out of a point, in the order they lie around it. */
  const around = new Map<string, string[]>();
  for (const [k, { at, to }] of nodes) {
    const angle = (other: string) => Math.atan2(nodes.get(other)!.at[1] - at[1], nodes.get(other)!.at[0] - at[0]);
    around.set(k, [...to].sort((p, q) => angle(p) - angle(q)));
  }
  const used = new Set<string>();
  const rings: { points: Point[]; area: number }[] = [];
  for (const [from, outs] of around) {
    for (const first of outs) {
      const ring: string[] = [];
      let [a, b] = [from, first];
      while (!used.has(`${a}>${b}`)) {
        used.add(`${a}>${b}`);
        ring.push(a);
        const ways = around.get(b)!;
        // The next one round from the way we came: the space stays on the same side all the way.
        [a, b] = [b, ways[(ways.indexOf(a) + ways.length - 1) % ways.length]];
      }
      if (ring.length > 2) {
        const points = ring.map((k) => nodes.get(k)!.at);
        rings.push({ points, area: signedArea(points) });
      }
    }
  }
  const solid = (p: Point) => outlines.some((o) => inside(p, o));
  // Around a space one way, around the outside of what stands free the other.
  const spaces = rings.filter((r) => r.area > 0).filter((r) => !solid(innerPoint(r.points)));
  const free = rings.filter((r) => r.area < 0);
  return spaces.map(({ points, area }) => {
    const box = boxOf(points);
    const islands = free.filter((f) => {
      const own = boxOf(f.points);
      if (own[0] < box[0] || own[1] < box[1] || own[2] > box[2] || own[3] > box[3] || -f.area >= area) return false;
      // The outside of the group the space itself is in goes around it, not inside it.
      return inside(innerPoint(f.points), points) && f.points.every((p) => !points.includes(p));
    });
    return { ring: cornersOnly(points, give), area: area + islands.reduce((sum, f) => sum + f.area, 0) };
  });
}

/** A point well inside an outline: the middle of its longest stretch along a line through it. */
export function innerPoint(points: readonly Point[]): Point {
  const [, top, , bottom] = boxOf(points);
  let best: { at: Point; long: number } | null = null;
  for (const share of [0.5, 0.31, 0.69, 0.12, 0.88]) {
    const y = top + (bottom - top) * share;
    const cuts: number[] = [];
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      if (a[1] > y !== b[1] > y) cuts.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
    });
    cuts.sort((p, q) => p - q);
    for (let i = 1; i < cuts.length; i += 2) {
      const long = cuts[i] - cuts[i - 1];
      if (!best || long > best.long) best = { at: [(cuts[i] + cuts[i - 1]) / 2, y], long };
    }
  }
  return best?.at ?? points[0] ?? [0, 0];
}
