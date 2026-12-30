/**
 * Walls, and what is let into them, from the shapes a plan is drawn with: solid ones, or two
 * parallel lines a wall's thickness apart. Lengths are centimetres, on the sheet's own axes.
 */
import { both, boxOf, inside, isBox, thoseNear, type Box, type Point } from './planShapes.ts';

export type Span = [number, number];

/**
 * A straight wall in a frame of its own. `turn`: which way it runs, radians from x towards y;
 * `from` to `to` along that, `lo` to `hi` across it, which is to its right on the sheet.
 */
export interface Wall {
  turn: number;
  from: number;
  to: number;
  lo: number;
  hi: number;
  /** The parts of it that are there. Between them something is let in. */
  solid: Span[];
  /** Openings somebody drew over the plan, with the one that was there before. */
  marked?: { now: Span; was: Span | null }[];
}

/** Thinner is a line, thicker a room. */
export const WALL_MIN = 4;
export const WALL_MAX = 75;
/** The widest thing let into a wall: a garage door for two, a front of glass. */
const OPENING_MAX = 700;
/** The widest window that is not a front of glass, and the widest door between a wall's end and the wall across from it. */
const WINDOW_MAX = 350;
const DOOR_MAX = 300;
/** Narrower than this nobody lets anything in: a slot, or the slats of a screen. */
const OPENING_MIN = 25;
/** The shortest piece of wall there is between two openings, or beside one. */
const PIECE_MIN = 5;
/** How far a sill reaches beyond its window, to the sides and out of the wall. */
const SILL = 15;
const QUARTER = Math.PI / 2;

/** A point of a wall's frame on the sheet, and back. */
export const placeOf = (turn: number, s: number, o: number): Point => [s * Math.cos(turn) - o * Math.sin(turn), s * Math.sin(turn) + o * Math.cos(turn)];
export const alongOf = (turn: number, [x, y]: Point): number => x * Math.cos(turn) + y * Math.sin(turn);
export const acrossOf = (turn: number, [x, y]: Point): number => -x * Math.sin(turn) + y * Math.cos(turn);

export const cornersOf = ({ turn, from, to, lo, hi }: Pick<Wall, 'turn' | 'from' | 'to' | 'lo' | 'hi'>): Point[] => [placeOf(turn, from, lo), placeOf(turn, to, lo), placeOf(turn, to, hi), placeOf(turn, from, hi)];

const boxAround = (w: Parameters<typeof cornersOf>[0]): Box => boxOf(cornersOf(w));
const meet = (a: Box, b: Box, reach: number): boolean => a[0] < b[2] + reach && a[2] > b[0] - reach && a[1] < b[3] + reach && a[3] > b[1] - reach;
/** Finds, among many walls, those that come within `reach` of a box. Where each is, is worked out once. */
const nearOf = (walls: readonly Wall[]) => {
  const boxes = walls.map(boxAround);
  return (box: Box, reach: number): Wall[] => walls.filter((_, i) => meet(boxes[i], box, reach));
};

export const thickness = ({ lo, hi }: Pick<Wall, 'lo' | 'hi'>): number => hi - lo;
/** What is let into a wall, at its ends too: a door may stand right beside the wall across. */
export const gapsOf = ({ from, to, solid }: Pick<Wall, 'from' | 'to' | 'solid'>): Span[] => {
  const stops = [from, ...solid.flat(), to];
  return stops.flatMap((start, i): Span[] => (i % 2 === 0 && stops[i + 1] - start > 1 ? [[start, stops[i + 1]]] : []));
};

/** Spans put together where they touch, or nearly. */
export const merged = (spans: readonly Span[], give = 0.5): Span[] => {
  const out: Span[] = [];
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = out.at(-1);
    if (last && a - last[1] <= give) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
};

const boxWall = ([x0, y0, x1, y1]: Box, solid: Box[], flat = x1 - x0 >= y1 - y0): Wall =>
  flat
    ? { turn: 0, from: x0, to: x1, lo: y0, hi: y1, solid: merged(solid.map((s): Span => [s[0], s[2]])) }
    : { turn: QUARTER, from: y0, to: y1, lo: -x1, hi: -x0, solid: merged(solid.map((s): Span => [s[1], s[3]])) };

export const isWallSized = ([x0, y0, x1, y1]: Box, least = 40): boolean => {
  const [thin, long] = [Math.min(x1 - x0, y1 - y0), Math.max(x1 - x0, y1 - y0)];
  return thin >= WALL_MIN && thin <= WALL_MAX && long >= least;
};

/**
 * Either side of it may be the wall's thickness: the post between two doors, the nib beside a corner, the pier between
 * two windows. Its own shape does not say where the wall goes. What tells is the wall in its line, with the same two
 * faces: it is a piece of that one, however short.
 */
const eitherWay = (w: Wall): boolean => w.to - w.from <= WALL_MAX;
const crosses = (a: Wall, b: Wall): boolean => Math.abs(Math.cos(a.turn - b.turn)) < 0.1;
/** Whether both have the same faces, with no more than `reach` between them. */
export const inLine = (a: Wall, b: Wall, reach = OPENING_MAX): boolean => a !== b && Math.abs(a.turn - b.turn) < 0.004 && Math.abs(a.lo - b.lo) <= 1 && Math.abs(a.hi - b.hi) <= 1 && Math.max(a.from, b.from) - Math.min(a.to, b.to) <= reach;
/** Pieces with the same faces together, each line from its start. */
function inLines(walls: readonly Wall[]): Wall[][] {
  const lines: Wall[][] = [];
  for (const w of [...walls].sort((a, b) => a.from - b.from)) {
    const line = lines.find((l) => inLine(l[0], w, Infinity));
    if (line) line.push(w);
    else lines.push([w]);
  }
  return lines;
}
const covers = (over: Wall, w: Wall): boolean =>
  cornersOf(w).every((p) => {
    const [s, o] = [alongOf(over.turn, p), acrossOf(over.turn, p)];
    return s > over.from - 1 && s < over.to + 1 && o > over.lo - 1 && o < over.hi + 1;
  });

/** One filled shape: its parts, and the windows it is painted through. */
export interface Fill {
  parts: Point[][];
  clip?: Box[];
}

/** What shows of a piece of wall through the windows its shape is painted in. A turned one is there or not. */
const inSight = (w: Wall, clip?: readonly Box[]): Wall[] =>
  clip?.flatMap((c): Wall[] => {
    const seen = both(c, boxOf(cornersOf(w)));
    if (!seen) return [];
    if (w.turn !== 0 && w.turn !== QUARTER) return [w];
    const [from, to]: Span = w.turn === 0 ? [seen[0], seen[2]] : [seen[1], seen[3]];
    return [{ ...w, from, to, solid: [[from, to]] }];
  }) ?? [w];

/** Walls painted as solid shapes. One painted through windows is one wall with openings between them. */
export function wallsFromFills(fills: readonly Fill[]): Wall[] {
  const whole: Wall[] = [];
  const pieces: Wall[] = [];
  /** Boxes that may be read either way, both ways. */
  const short: [Wall, Wall][] = [];
  for (const { parts, clip } of fills) {
    const box = boxOf(parts.flat());
    const solid = clip ? clip.map((c) => both(c, box)).filter((c) => c !== null) : [box];
    if (!solid.length) continue;
    if (parts.length === 1 && isBox(parts[0], 0.6)) {
      if (!isWallSized(box, PIECE_MIN)) continue;
      const flat = box[2] - box[0] >= box[3] - box[1];
      const [wall, other] = [flat, !flat].map((way) => boxWall(box, solid, way)).map((w) => ({ ...w, from: Math.max(w.from, w.solid[0][0]), to: Math.min(w.to, w.solid.at(-1)![1]) }));
      if (eitherWay(wall)) short.push([wall, other]);
      else (wall.solid.length > 1 ? whole : pieces).push(wall);
      continue;
    }
    const edges = parts.flatMap((points) => points.map((a, i) => ({ a, b: points[(i + 1) % points.length] })));
    // Even and odd: a hole in the shape is no wall.
    const isIn = (p: Point) => parts.filter((points) => inside(p, points)).length % 2 === 1;
    pieces.push(...strips(edges, { isIn }).flatMap((w) => inSight(w, clip)));
  }
  // From 40 cm on a box is a wall along its longer side. Any other way to read one, and any shorter one, takes a wall in
  // its line: by itself it is a column, a dash of a thick line, or part of a sign.
  const found = [...whole, ...pieces];
  let left: Wall[] = [];
  for (const [wall, other] of short) {
    (wall.to - wall.from >= 40 ? found : left).push(wall);
    left.push(other);
  }
  for (;;) {
    const next = left.filter((w) => w.to - w.from >= PIECE_MIN && found.some((o) => inLine(o, w)));
    if (!next.length) return withoutFrames(found);
    found.push(...next);
    left = left.filter((w) => !next.includes(w));
  }
}

interface Line {
  a: Point;
  b: Point;
}

/** Lines that run the same way, give or take half a degree, with that way. */
function ways(lines: readonly Line[]): { turn: number; lines: Line[] }[] {
  const turned = lines
    .map((line) => ({ line, long: Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]), turn: (Math.atan2(line.b[1] - line.a[1], line.b[0] - line.a[0]) + 2 * Math.PI) % Math.PI }))
    .filter(({ long }) => long > 0.5)
    .sort((p, q) => q.long - p.long);
  const groups: { turn: number; long: number; lines: Line[] }[] = [];
  for (const { line, long, turn } of turned) {
    const apart = (g: { turn: number }) => Math.min(Math.abs(g.turn - turn), Math.PI - Math.abs(g.turn - turn));
    // A short line says little about its way: it may be off by more.
    const group = groups.find((g) => apart(g) * Math.min(long, 200) < 0.6 && apart(g) < 0.05);
    if (group) {
      group.lines.push(line);
      group.long += long;
    } else groups.push({ turn, long, lines: [line] });
  }
  // Straight is meant to be straight.
  return groups.map(({ turn, lines: own }) => ({ turn: Math.abs(turn) < 0.004 || Math.PI - turn < 0.004 ? 0 : Math.abs(turn - QUARTER) < 0.004 ? QUARTER : turn, lines: own }));
}

/**
 * The strips between parallel lines a wall apart. Across them, at every place along, the lines are
 * taken in order: near ones are the faces (and layers) of one wall, a wide space between two is a room.
 * `isIn` says, where the shape is known, what is solid. `least`: the shortest piece that counts. Where it is known what
 * is wall, that is the sliver between a wall across and a door; anywhere else one is a door's frame. `windows`: they are
 * drawn with the same lines, and nothing else says where they are.
 */
export function strips(lines: readonly Line[], { isIn, least = isIn ? 1 : PIECE_MIN, windows = false }: { isIn?: (p: Point) => boolean; least?: number; windows?: boolean } = {}): Wall[] {
  const directions = ways(lines).map(({ turn, lines: own }): Direction => {
    const places = own.map(({ a, b }) => ({ o: (acrossOf(turn, a) + acrossOf(turn, b)) / 2, s: [alongOf(turn, a), alongOf(turn, b)].sort((p, q) => p - q) as Span })).sort((p, q) => p.o - q.o);
    const rows: { o: number; spans: Span[] }[] = [];
    for (const { o, s } of places) {
      const last = rows.at(-1);
      if (last && o - last.o < 0.4) last.spans.push(s);
      else rows.push({ o, spans: [s] });
    }
    return { turn, rows: rows.map(({ o, spans }) => ({ o, spans: merged(spans, 0.3) })) };
  });
  /** Every stretch along which the same lines run side by side, with where they are across. */
  const walk = (visit: (turn: number, from: number, to: number, across: number[]) => void) => {
    for (const { turn, rows } of directions) {
      // Along all of them at once: between two stops the same rows are there.
      const stops = rows.flatMap(({ spans }, row) => spans.flatMap(([a, b]) => [{ s: a, row, on: true }, { s: b, row, on: false }])).sort((p, q) => p.s - q.s);
      const here = new Set<number>();
      for (let i = 0; i < stops.length; ) {
        const from = stops[i].s;
        for (; i < stops.length && stops[i].s - from < 0.3; i++) stops[i].on ? here.add(stops[i].row) : here.delete(stops[i].row);
        if (i < stops.length && here.size > 1) visit(turn, from, stops[i].s, [...here].sort((p, q) => p - q).map((row) => rows[row].o));
      }
    }
  };
  /** Among lines of everything: how much there is of every thickness, by the centimetre. */
  const amounts: number[] = Array(WALL_MAX + 1).fill(0);
  if (windows) walk((_turn, from, to, across) => to - from > PIECE_MIN && facing(across).forEach(([lo, hi]) => (amounts[Math.round(hi - lo)] += to - from)));
  const usual = amounts.map((_, i) => Math.max(...amounts.slice(Math.max(0, i - 1), i + 2)) / Math.max(...amounts, 1));
  const out: Wall[] = [];
  const found = new Map<string, Wall>();
  /** A wall's lines, stretch by stretch. */
  const between = new Map<Wall, Stretch[]>();
  walk((turn, from, to, across) => {
    for (const [lo, hi] of isIn ? solidBetween(across, (o) => isIn(placeOf(turn, (from + to) / 2, o))) : windows ? facing(across).map((wall) => withoutBeside(wall, across, usual)) : facing(across)) {
      const key = `${turn} ${lo.toFixed(2)} ${hi.toFixed(2)}`;
      let wall = found.get(key);
      if (wall && from - wall.to < 0.5) {
        wall.to = to;
        wall.solid = [[wall.from, to]];
      } else {
        wall = { turn, from, to, lo, hi, solid: [[from, to]] };
        found.set(key, wall);
        out.push(wall);
      }
      if (!windows) continue;
      const own = between.get(wall) ?? [];
      own.push({ span: [from, to], rows: across.filter((o) => o >= lo && o <= hi) });
      between.set(wall, own);
    }
  });
  const pieces = windows ? letLight(longest(out), between, directions) : longest(out);
  // Wider than it is long, it is a piece of a wall that goes on in the same line, or no wall at all:
  // the two sides of a window, or a wall that runs the other way.
  const near = nearOf(pieces);
  return pieces.filter((w) => {
    const long = w.to - w.from;
    if (long >= thickness(w)) return true;
    return long >= least && (long >= thickness(w) * 0.5 || pieces.some((o) => o.to - o.from >= thickness(o) && inLine(o, w, Infinity))) && !betweenPieces(w, near(boxAround(w), 2));
  });
}

/**
 * A wall without what stands along it: a bed or a worktop a hand's breadth away has a front as well, and looks like its
 * other face. The walls of a plan have a few thicknesses. What has none of them (`usual`: how much there is of each, by
 * the centimetre, next to the most there is of one), and has a more usual one with a line less, is that wall.
 */
function withoutBeside([lo, hi]: Span, across: readonly number[], usual: readonly number[]): Span {
  const share = ([p, q]: Span) => (q - p >= WALL_MIN ? usual[Math.round(q - p)] : 0);
  const rows = across.filter((o) => o >= lo && o <= hi);
  if (share([lo, hi]) > 0.15 || rows.length > ROWS_MAX) return [lo, hi];
  return rows.flatMap((p, i) => rows.slice(i + 1).map((q): Span => [p, q])).reduce((best, pair) => (share(pair) > share(best) ? pair : best), [lo, hi]);
}

/** Lines that run the same way, by how far across they are, each row's together. */
interface Direction {
  turn: number;
  rows: { o: number; spans: Span[] }[];
}

interface Stretch {
  span: Span;
  /** The lines there, from face to face. */
  rows: number[];
}

/** A space for a window between two pieces of a wall. */
interface Gap extends Pick<Wall, 'turn' | 'from' | 'to' | 'lo' | 'hi'> {
  /** How long both pieces are together. */
  beside: number;
}
const gapsBetween = (walls: readonly Wall[]): Gap[] =>
  inLines(walls).flatMap((line) =>
    line.slice(1).flatMap((b, i): Gap[] => {
      const { turn, from: start, to: from, lo, hi } = line[i];
      return b.from - from >= OPENING_MIN && b.from - from <= WINDOW_MAX ? [{ turn, from, to: b.from, lo, hi, beside: from - start + b.to - b.from }] : [];
    }),
  );

/**
 * Walls with their windows, which are lines like any others.
 *
 * Where a window's outer ones are on the wall's faces, the wall seems to run right through it. The layers of a wall run
 * along all of it, and through all walls as thick; other lines between its faces, from one line that closes the wall to
 * the next, are glass. Where the frame is narrower than the wall, it looks like a thin wall between two pieces of a thick
 * one, but for the glass in it, or for being thinner than any.
 */
function letLight(walls: readonly Wall[], between: ReadonlyMap<Wall, readonly Stretch[]>, directions: readonly Direction[]): Wall[] {
  const innerRows = (w: Wall, { rows }: Stretch) => rows.filter((o) => o > w.lo + 0.5 && o < w.hi - 0.5);
  // A wall with the same faces before and after was there all along. What makes it thicker in between only stands at it.
  const gaps = gapsBetween(walls);
  for (const w of walls) {
    const gap = gaps.find((g) => Math.abs(g.turn - w.turn) < 0.004 && w.from > g.from - 1 && w.to < g.to + 1 && w.lo < g.lo + 0.5 && w.hi > g.hi - 0.5 && w.to - w.from < g.beside);
    if (gap && between.get(w)!.every(({ rows }) => [gap.lo, gap.hi].every((face) => rows.some((o) => Math.abs(o - face) < 1)))) [w.lo, w.hi] = [gap.lo, gap.hi];
  }

  /** What is between its faces, the same seen from either. */
  const layersOf = (w: Wall, stretch: Stretch) => {
    const rows = innerRows(w, stretch);
    return [rows.map((o) => Math.round(o - w.lo)), rows.map((o) => Math.round(w.hi - o)).reverse()].map((some) => some.join(' ')).sort()[0];
  };
  const usual = new Map<number, Map<string, number>>();
  for (const w of walls) {
    const kind = Math.round(thickness(w));
    const long = usual.get(kind) ?? new Map<string, number>();
    usual.set(kind, long);
    for (const stretch of between.get(w)!) long.set(layersOf(w, stretch), (long.get(layersOf(w, stretch)) ?? 0) + stretch.span[1] - stretch.span[0]);
  }
  const own = new Map([...usual].map(([kind, long]) => [kind, [...long].reduce((p, q) => (q[1] > p[1] ? q : p))[0]]));
  for (const w of walls) {
    const other = between.get(w)!.filter((stretch) => innerRows(w, stretch).length && layersOf(w, stretch) !== own.get(Math.round(thickness(w))));
    const glass = merged(other.map(({ span }) => span)).filter(([a, b]) => b - a >= OPENING_MIN && b - a <= WINDOW_MAX);
    /** Whether a line runs across the wall there, from face to face. */
    const isClosed = (s: number) =>
      directions.some(({ turn, rows }) => {
        if (Math.abs(Math.cos(turn - w.turn)) > 0.01) return false;
        const [p, q] = [w.lo, w.hi].map((o) => placeOf(w.turn, s, o));
        const [from, to] = [alongOf(turn, p), alongOf(turn, q)].sort((a, b) => a - b);
        return thoseNear(rows, acrossOf(turn, p), 1).some(({ spans }) => spans.some(([a, b]) => a < from + 1 && b > to - 1));
      });
    for (const [from, to] of glass) if (isClosed(from) && isClosed(to)) w.solid = w.solid.flatMap(([p, q]): Span[] => ([[p, Math.min(q, from)], [Math.max(p, to), q]] as Span[]).filter(([x, y]) => y - x > 0.5));
  }

  return withoutFrames(walls, (w) => between.get(w)!.every((stretch) => innerRows(w, stretch).length > 0));
}

/**
 * Walls without the frames, sashes and sills of their windows, where those are as closed as a piece of wall is: what is
 * in a space between two pieces of a thicker wall, or in the glass of one, and is thinner than any wall or `hasGlass` in
 * it, was let into that one.
 */
function withoutFrames(walls: readonly Wall[], hasGlass: (w: Wall) => boolean = () => false): Wall[] {
  const open = [...gapsBetween(walls), ...walls.flatMap((w) => gapsOf(w).map(([from, to]) => ({ ...w, from, to })))].map((gap) => ({ gap, box: boxAround(gap) }));
  return walls.filter((w) => {
    if (thickness(w) >= PARTITION_MIN && !hasGlass(w)) return true;
    const [own, box] = [cornersOf(w), boxAround(w)];
    return !open.some(({ gap, box: there }) => {
      if (thickness(gap) < thickness(w) + 0.5 || !meet(there, box, SILL)) return false;
      const [s, o] = [own.map((p) => alongOf(gap.turn, p)), own.map((p) => acrossOf(gap.turn, p))];
      return Math.min(...s) > gap.from - SILL && Math.max(...s) < gap.to + SILL && Math.min(...o) > gap.lo - SILL && Math.max(...o) < gap.hi + SILL;
    });
  });
}

/** More pieces than any building has. The shortest of so many are a hatching, or a tiled floor. */
const PIECES_MAX = 4000;
const longest = (walls: readonly Wall[]): Wall[] => [...walls].sort((p, q) => q.to - q.from - (p.to - p.from)).slice(0, PIECES_MAX);

/** Whether a strip only fills the space between two pieces of a wall across it: the lines that close their ends. `near`: the ones that touch it. */
const betweenPieces = (w: Wall, near: readonly Wall[]): boolean => {
  const own = cornersOf(w);
  let [before, after] = [false, false];
  for (const o of near) {
    if (Math.abs(Math.cos(o.turn - w.turn)) > 0.1) continue;
    const reach = own.map((p) => acrossOf(o.turn, p));
    if (Math.abs(Math.min(...reach) - o.lo) >= 2 || Math.abs(Math.max(...reach) - o.hi) >= 2) continue;
    const span = own.map((p) => alongOf(o.turn, p));
    before ||= o.solid.some(([from]) => Math.abs(Math.max(...span) - from) < 2);
    after ||= o.solid.some(([, to]) => Math.abs(Math.min(...span) - to) < 2);
    if (before && after) return true;
  }
  return false;
};

const solidBetween = (rows: number[], isIn: (o: number) => boolean): Span[] => {
  const spans: Span[] = [];
  for (let i = 1; i < rows.length; i++) if (isIn((rows[i - 1] + rows[i]) / 2)) spans.push([rows[i - 1], rows[i]]);
  return merged(spans, 0.05).filter(([a, b]) => b - a >= WALL_MIN && b - a <= WALL_MAX);
};

/** Two partitions with less than this between them are the leaves of one wall. */
const CLOSET_MIN = 40;
/** Thinner than this is a window's frame, where one may be; thicker than that is no partition. */
export const PARTITION_MIN = 10;
const PARTITION_MAX = 15;
/** More lines side by side than two walls have layers: steps, a hatching or a tiled floor. */
const ROWS_MAX = 24;

/**
 * Rows of lines as walls: the two faces of one, and the layers between them.
 *
 * Whether four lines are one thick wall or two with a closet or a shaft between them, the lines do not say; how far they
 * are apart does. The faces of a wall are nearer to each other than to the next wall. So rows too wide for one wall are
 * parted at the widest space that leaves a wall on either side, wherever they are counted from; and at the widest there
 * is, where none does: that is a line beside a wall. Rows that one wall could be are one, but for two partitions with
 * room to stand in between them.
 */
const facing = (rows: readonly number[]): Span[] => {
  const spans: Span[] = [];
  const wide = (part: readonly number[]) => part.at(-1)! - part[0];
  const isWall = (part: readonly number[]) => part.length > 1 && wide(part) >= WALL_MIN;
  const part = (own: readonly number[]) => {
    if (!isWall(own)) return;
    let [cut, space, fair] = [0, 0, false];
    for (let i = 1; i < own.length; i++) {
      const both = isWall(own.slice(0, i)) && isWall(own.slice(i));
      if ((both && !fair) || (both === fair && own[i] - own[i - 1] > space)) [cut, space, fair] = [i, own[i] - own[i - 1], both];
    }
    const [one, other] = [own.slice(0, cut), own.slice(cut)];
    if (wide(own) <= WALL_MAX && !(fair && space >= CLOSET_MIN && Math.max(wide(one), wide(other)) <= PARTITION_MAX)) spans.push([own[0], own.at(-1)!]);
    else if (own.length <= ROWS_MAX) [one, other].forEach(part);
    else for (let i = 0; i < own.length; ) {
      const next = own.findIndex((o, k) => k >= i && o - own[i] > WALL_MAX);
      const strip = own.slice(i, next < 0 ? own.length : next);
      if (isWall(strip)) spans.push([strip[0], strip.at(-1)!]);
      i += strip.length;
    }
  };
  // A room lies between them.
  let from = 0;
  for (let i = 1; i <= rows.length; i++) {
    if (i < rows.length && rows[i] - rows[i - 1] <= WALL_MAX) continue;
    part(rows.slice(from, i));
    from = i;
  }
  return spans;
};

/** Whether something of the drawing lies in a gap of a wall. */
export type Evidence = (turn: number, gap: Span, lo: number, hi: number) => boolean;

/**
 * Pieces of wall made whole. Pieces in one line are one wall: solid through where another wall comes
 * in between them, with an opening where the drawing has something in the gap. Then corners are closed,
 * which two strips of parallel lines leave open.
 */
export function joined(pieces: readonly Wall[], isOpening: Evidence, isDoor: Evidence): Wall[] {
  const touching = nearOf(pieces);
  const walls = pieces.filter((w) => !betweenPieces(w, touching(boxAround(w), 2))).map((w) => ({ ...w, solid: w.solid.map(([a, b]): Span => [a, b]) }));
  const nearGap = nearOf(walls);
  const across = (w: Wall, gap: Span) => {
    const mid = placeOf(w.turn, (gap[0] + gap[1]) / 2, (w.lo + w.hi) / 2);
    return nearGap([...mid, ...mid], thickness(w) + 5).some((other) => {
      const off = Math.abs(Math.sin(other.turn - w.turn));
      if (off < 0.5) return false;
      const [s, o] = [alongOf(other.turn, mid), acrossOf(other.turn, mid)];
      // It fills the gap, and reaches this wall.
      return o > other.lo - 1 && o < other.hi + 1 && thickness(other) / off >= gap[1] - gap[0] - 2 && s > other.from - thickness(w) - 2 && s < other.to + thickness(w) + 2;
    });
  };
  const grown = new Set<Wall>();
  const whole = inLines(walls).flatMap((line) => {
    const out: Wall[] = [];
    for (const w of line) {
      const last = out.at(-1);
      const gap: Span | null = last ? [last.to, w.from] : null;
      const wide = gap ? gap[1] - gap[0] : Infinity;
      const through = !!last && (wide < OPENING_MIN || across(last, gap!));
      if (!last || (!through && (wide > OPENING_MAX || !isOpening(last.turn, gap!, last.lo, last.hi)))) {
        out.push(w);
        continue;
      }
      last.solid = merged([...last.solid, ...(through && wide > 0 ? [gap!] : []), ...w.solid]);
      last.to = Math.max(last.to, w.to);
      grown.add(last);
      if (w.marked) last.marked = [...(last.marked ?? []), ...w.marked];
    }
    return out;
  });
  // What may be read either way is in here both ways: it belongs to the wall it was joined to. Joined to none, it is one
  // piece all the same: in another wall's line, else along its longer side.
  const rank = (w: Wall) => (grown.has(w) || !eitherWay(w) ? Infinity : (whole.some((o) => inLine(o, w)) ? WALL_MAX * 2 : 0) + w.to - w.from);
  const ranks = new Map(whole.map((w, i) => [w, { rank: rank(w), i }]));
  const once = whole.filter((w) => {
    const own = ranks.get(w)!;
    return own.rank === Infinity || !whole.some((o) => o !== w && crosses(o, w) && (ranks.get(o)!.rank > own.rank || (ranks.get(o)!.rank === own.rank && ranks.get(o)!.i < own.i)) && covers(o, w));
  });
  walls.splice(0, walls.length, ...once);
  /** A wall is there as far as `place`, beyond one of its ends. It may be glass up to that. */
  const extend = (w: Wall, end: 'from' | 'to', place: number) => {
    if (Math.abs(place - w[end]) > 0.01) w.solid = merged([...w.solid, place > w[end] ? [w[end], place] : [place, w[end]]]);
    w[end] = place;
  };
  /** What may be at an end of a wall, or across a door from it, however far it goes on from here. */
  const aroundIt = nearOf(walls);
  const others = new Map(walls.map((w) => [w, aroundIt(boxAround(w), DOOR_MAX + WALL_MAX * 3)]));
  // Corners: one of the two walls goes on to the far face of the other.
  for (const w of walls) {
    for (const end of ['from', 'to'] as const) {
      const out = end === 'to' ? 1 : -1;
      const corner = others.get(w)!.find((other) => {
        if (other === w || Math.abs(Math.cos(other.turn - w.turn)) > 0.1) return false;
        const face = cornersOf(other).map((p) => alongOf(w.turn, p));
        const near = out > 0 ? Math.min(...face) : Math.max(...face);
        const far = out > 0 ? Math.max(...face) : Math.min(...face);
        if (Math.abs(near - w[end]) > 1.5) return false;
        const reach = cornersOf(other).map((p) => acrossOf(w.turn, p));
        const [first, last] = [Math.min(...reach), Math.max(...reach)];
        // The other one stops at this one's face too, so the square between them is nobody's.
        if (Math.abs(last - w.lo) > 1.5 && Math.abs(first - w.hi) > 1.5) return false;
        const square = placeOf(w.turn, (near + far) / 2, (w.lo + w.hi) / 2);
        return !others.get(w)!.some((each) => inside(square, cornersOf(each)));
      });
      if (!corner) continue;
      const face = cornersOf(corner).map((p) => alongOf(w.turn, p));
      extend(w, end, out > 0 ? Math.max(...face) : Math.min(...face));
    }
  }
  // A door between the end of a wall and the wall across from it: the wall goes on over the door.
  for (const w of walls) {
    for (const end of ['from', 'to'] as const) {
      const out = end === 'to' ? 1 : -1;
      const faces = others.get(w)!.flatMap((other) => {
        if (other === w || Math.abs(Math.cos(other.turn - w.turn)) > 0.1) return [];
        const reach = cornersOf(other).map((p) => acrossOf(w.turn, p));
        if (Math.min(...reach) > w.hi - 1 || Math.max(...reach) < w.lo + 1) return [];
        const face = cornersOf(other).map((p) => alongOf(w.turn, p));
        const near = out > 0 ? Math.min(...face) : Math.max(...face);
        return (near - w[end]) * out > OPENING_MIN && (near - w[end]) * out < DOOR_MAX ? [near] : [];
      });
      if (!faces.length) continue;
      // Right behind a wall across that stands at its end the door is beside that one, and does not go through it.
      const here = others
        .get(w)!
        .filter((other) => other !== w && crosses(other, w))
        .map((other) => ({ face: cornersOf(other).map((p) => alongOf(w.turn, p)), reach: cornersOf(other).map((p) => acrossOf(w.turn, p)) }))
        .find(({ face: own, reach }) => Math.abs((out > 0 ? Math.min(...own) : Math.max(...own)) - w[end]) <= 1.5 && Math.min(...reach) < w.lo + 1 && Math.max(...reach) > w.hi - 1)?.face;
      const face = out > 0 ? Math.min(...faces) : Math.max(...faces);
      const corner = here ? (out > 0 ? Math.max(...here) : Math.min(...here)) : w[end];
      const gap: Span = out > 0 ? [corner, face] : [face, corner];
      const taken = others.get(w)!.some((o) => o !== w && inside(placeOf(w.turn, (gap[0] + gap[1]) / 2, (w.lo + w.hi) / 2), cornersOf(o)));
      if (taken || !isDoor(w.turn, gap, w.lo, w.hi)) continue;
      extend(w, end, corner);
      w[end] = face;
    }
  }
  return walls;
}

/**
 * Doors and windows that a wall is drawn right through, as one is above the sill: `spans` along each
 * wall, opened where the lines that close the wall's ends (`stops`) are near.
 */
export function opened(w: Wall, spans: readonly Span[], stops: readonly number[]): Wall {
  let solid = w.solid;
  for (const [a, b] of merged(spans, 12)) {
    const near = (v: number) => stops.reduce((p, q) => (Math.abs(q - v) < Math.abs(p - v) ? q : p), Infinity);
    const [from, to] = [a, b].map((v) => (Math.abs(near(v) - v) <= 15 ? near(v) : v));
    if (to - from < 30 || from < w.from - 1 || to > w.to + 1) continue;
    const there = solid.slice(1).some(([start], i) => Math.min(start, to) - Math.max(solid[i][1], from) > (to - from) * 0.5);
    if (there) continue;
    solid = solid.flatMap(([p, q]): Span[] => ([[p, Math.min(q, from)], [Math.max(p, to), q]] as Span[]).filter(([x, y]) => y - x > 0.5));
  }
  return { ...w, solid };
}

/** Of two walls drawn over each other the longer one, which is there wherever the other is. */
export function distinct(walls: readonly Wall[]): Wall[] {
  const kept: Wall[] = [];
  const boxes: Box[] = [];
  for (const w of longest(walls)) {
    const own = cornersOf(w);
    const box = boxOf(own);
    // Read either way, which way is right shows when walls are joined.
    const over = kept.find((k, i) => meet(boxes[i], box, 1) && covers(k, w) && !(crosses(k, w) && eitherWay(k) && eitherWay(w)));
    if (!over) {
      kept.push({ ...w });
      boxes.push(box);
      continue;
    }
    // A shape in an opening closes that much of it.
    const s = own.map((p) => alongOf(over.turn, p));
    const spans = Math.abs(Math.cos(over.turn - w.turn)) > 0.99 ? w.solid.map((part) => part.map((e) => alongOf(over.turn, placeOf(w.turn, e, w.lo))).sort((p, q) => p - q) as Span) : [[Math.min(...s), Math.max(...s)] as Span];
    over.solid = merged([...over.solid, ...spans]);
  }
  return kept;
}

/** The same wall, seen from another zero. */
export const movedBy = (w: Wall, zero: Point): Wall => {
  const [s, o] = [alongOf(w.turn, zero), acrossOf(w.turn, zero)];
  return { ...w, from: w.from - s, to: w.to - s, lo: w.lo - o, hi: w.hi - o, solid: w.solid.map(([a, b]): Span => [a - s, b - s]) };
};

/** In the order they are read off a sheet: from the top, and from the left. */
export const inOrder = (walls: readonly Wall[]): Wall[] => {
  const top = (w: Wall) => boxOf(cornersOf(w));
  return [...walls].sort((a, b) => Math.round(top(a)[1] / 20) - Math.round(top(b)[1] / 20) || top(a)[0] - top(b)[0]);
};
