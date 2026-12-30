/**
 * Making sense of a plan: what `planWorker.mjs` read from a PDF or CAD file as walls, openings,
 * rooms and beds, things and marks, to scale. Plain code, no file format and no agent, so a Claude
 * and a GPT session get the same numbers, and the same drawing gives them twice.
 *
 * It says what it did not see. Every guess and every number that does not add up is in the answer;
 * nothing is evened out in silence. What it cannot build from (a scan, a sheet with no scale) comes
 * back as the texts and lengths there are, `approximate`, for the agent to trace.
 */
import type { KubiOpening, KubiPlanSource } from '@lines/shared';
import { acrossOf, alongOf, cornersOf, distinct, gapsOf, inLine, inOrder, isWallSized, joined, merged, movedBy, opened, PARTITION_MIN, placeOf, strips, thickness, wallsFromFills, type Fill, type Span, type Wall } from './planWalls.ts';
import { DOT, doorWidths, grouped, isDoorWide, judged, measuringLines, otherDrawings, printedLengths, readLength, sheetScale, solveEdges, type Printed } from './planNumbers.ts';
import { apart, areaOf, both, boxOf, byPlace, innerPoint, inside, isBox, middle, shown, simplified, spacesBetween, type Box, type Point, type RawPlan } from './planShapes.ts';

/** All lengths in metres; places from the top left corner of what was read, x right, z down the sheet. */
export interface PlanOpening {
  id: string;
  name: string;
  kind: KubiOpening;
  /** From the wall's middle to its own, along the wall. */
  at: number;
  width: number;
  sill: number;
  height: number;
  hinge?: 'left' | 'right';
  opens?: 'front' | 'back';
}
export interface PlanWall {
  id: string;
  name: string;
  from: Point;
  to: Point;
  width: number;
  height: number;
  /** Nobody wrote its height down. */
  guessed: boolean;
  openings: PlanOpening[];
}
/** A fence or a hedge: a line with corners. */
export interface PlanLine {
  id: string;
  name: string;
  corners: Point[];
  width: number;
  height: number;
}
export interface PlanArea {
  id: string;
  name: string;
  corners: Point[];
  /** m², and what the sheet says. */
  area: number;
  printed?: number;
  color?: string;
}
export interface PlanThing {
  id: string;
  name: string;
  kind: 'box' | 'cylinder' | 'sphere';
  at: Point;
  /** Degrees, as `rotation` has it. */
  turn: number;
  /** Width, height, depth. */
  size: [number, number, number];
}
export interface PlanReading {
  format: RawPlan['format'];
  page?: number;
  pages?: number;
  scale: string;
  /** Width and depth of everything. */
  size: Point;
  ceiling: number;
  walls: PlanWall[];
  lines: PlanLine[];
  areas: PlanArea[];
  things: PlanThing[];
  marks: string[];
  /** Notes and labels, with where they are. */
  texts: { text: string; at: Point }[];
  lengths: string[];
  /** What was checked, and how it came out. */
  checks: string[];
  /** What does not add up, both numbers each. */
  differs: string[];
  /** What was assumed, and why. */
  guesses: string[];
  layers: { name: string; count: number; walls: boolean; hidden?: boolean }[];
  /** The plans side by side in a CAD file, metres, where there are several. This is number `page`. */
  plans?: Point[];
  /** Why there is nothing to build from. */
  approximate?: string;
  /** What was taken off the file's own coordinates: metres, and degrees. */
  origin: { x: number; z: number; turn: number; level: number };
}

/** The widest margin a sheet has, in a PDF's points: 3 cm. */
const MARGIN = (3 * 72) / 2.54;
/** What belongs to a drawing around its lengths, in a PDF's points: 5 mm. */
const ASIDE = 14;
const CEILING = 2.7;
const DOOR = 2.1;
const WINDOW_HEAD = 2.4;
const FENCE = 1.5;
const HEDGE = 1.6;
const QUARTER = Math.PI / 2;

const WALLISH = /wall|sien[ao]|m[aå]uer|\bwand|w[aä]nde|\bmurs?\b|muro|pared|parede|vegg|v[aä]gg|sein[aä]|стен|ścian/i;
const NOT_WALL = /patt|hatch|iden|anno|dim|text|tag|note|glaz|cwmg|fire|elev|grid|symb|furn|roof|stog/i;
const DOORISH = /(?<!out|in)door|dur(?:ys|[uų])|\bport(?:es?|as?)?\b|t(?:ü|ue)r(?:en)?\b|\btur(?:en)?\b|puerta|drzwi|двер|dör/i;
const WINDOWISH = /window|\blang(?:as|ai|[uų])|fenster|fen[eê]tre|ventana|glaz|cwmg|okn|окн|fönster/i;
const FENCEISH = /fence|tvor|zaun|cl[oô]ture|ograd|забор|railing/i;
const HEDGEISH = /hedge|gyvatvor|hecke|haie/i;
const TREEISH = /trees?\b|\bmed(?:is|eli|[žz]i)|baum|arbre|[aá]rbol|дерев|\bplants?\b|\bbush|shrub|kr[uū]m|strauch/i;
/** Layers a drawing explains itself on. */
const PAPER = /anno|dim|text|tag|iden|grid|note|title|tittel|frame|border|symb|viewport|defpoints|piket/i;
const BATH = /bath|\bbad|wc\b|toilet|vonia|vonios|tualet|san\.?\s*maz|du[sš]|shower|banheiro|ba[nñ]o|salle d/i;
const GARAGE = /garage|gara[zž]|carport|car park/i;
const KITCHEN = /kitchen|virtuv|k[uü]che|cuisine|cocina|kuchnia/i;

/** What the usual things are called in drawings, how they are drawn here, and how high they are. */
const THINGS: { is: RegExp; name: string; height: number; kind?: PlanThing['kind'] }[] = [
  { is: TREEISH, name: 'Tree', height: 0, kind: 'sphere' },
  { is: /bath\s*tub|\btub\b|vonia|badewanne|baignoire|bath(?!room)/i, name: 'Bath', height: 0.56 },
  { is: /shower|du[sš]|dusche|douche/i, name: 'Shower', height: 2 },
  { is: /toilet|\bwc\b|unitaz|klozet|closet(?!.*ward)/i, name: 'Toilet', height: 0.8 },
  { is: /bidet/i, name: 'Bidet', height: 0.4 },
  { is: /sink|basin|lavabo|lavatory|praustuv|waschbecken|kriaukl/i, name: 'Basin', height: 0.85 },
  { is: /kitchen|virtuv|k[uü]che|counter|cooktop|stove|oven|virykl|\brange\b/i, name: 'Kitchen unit', height: 0.9 },
  { is: /fridge|refrig|[sš]aldytuv/i, name: 'Fridge', height: 1.85 },
  { is: /wash(?:er|ing)|skalb|waschm|dryer/i, name: 'Washing machine', height: 0.85 },
  { is: /\bbed|lova|bett|\blit\b/i, name: 'Bed', height: 0.5 },
  { is: /sofa|couch|settee/i, name: 'Sofa', height: 0.85 },
  { is: /armchair|fotel|sessel/i, name: 'Armchair', height: 0.8 },
  { is: /chair|k[eė]d[eė]|stuhl|chaise/i, name: 'Chair', height: 0.85 },
  { is: /table|stalas|tisch|desk/i, name: 'Table', height: 0.75 },
  { is: /wardrobe|cabinet|closet|spint|schrank|armoire/i, name: 'Wardrobe', height: 2.2 },
  { is: /stair|laipt|trepp|escalier/i, name: 'Stairs', height: 0.2 },
  { is: /\bcar\b|automob|\bauto\b|vehicle/i, name: 'Car', height: 1.5 },
  // Last: a table may be of oak.
  { is: /\b(?:oak|pine|birch|maple|spruce)\b/i, name: 'Tree', height: 0, kind: 'sphere' },
];

/** A name of the file in words: `Sofa_Medium2` is a sofa, and nothing to do with a `medis`. */
const inWords = (name: string) => name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/[_\d]+/g, ' ');
/** What each name was found to say: a file has few of them, on very many things. The worker that reads it is gone after it. */
const told = new Map<RegExp, Map<string, boolean>>();
/** Whether one of the names, a layer's or a block's, says it is that. */
const says = (what: RegExp, ...names: (string | undefined)[]) => {
  const own = told.get(what) ?? new Map<string, boolean>();
  told.set(what, own);
  return names.some((name) => {
    if (!name) return false;
    const is = own.get(name) ?? what.test(inWords(name));
    own.set(name, is);
    return is;
  });
};

const m = (cm: number) => Math.round(cm * 10) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const say = (cm: number) => String(Math.round(cm * 10) / 10);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Words of the file in a sentence of ours: the user's data, so in quotes, on one line and not for ever. */
const quote = (text: string) => `"${text.replace(/\s+/g, ' ').replace(/"/g, "'").slice(0, 120)}"`;

/** The drawing in real centimetres. */
interface Drawn {
  fills: (Fill & { color: string; layer?: string; block?: number; wound?: boolean })[];
  lines: { a: Point; b: Point; width?: number; color?: string; layer?: string; block?: number }[];
  /** The sides of thin painted boxes, as one of which a window's frame may be drawn. */
  sides: Drawn['lines'];
  curves: { points: Point[]; layer?: string }[];
  /** The curves again, as the short strokes they are made of. */
  bends: [Point, Point][];
  circles: { at: Point; r: number; layer?: string; block?: number }[];
  rings: { points: Point[]; clip?: Box[]; color: string; layer?: string; block?: number }[];
  texts: { text: string; at: Point; mid: Point; size: number }[];
  blocks: RawPlan['blocks'];
  marks: RawPlan['marks'];
}

function toCm(raw: RawPlan, k: number, zero: Point = [0, 0]): Drawn {
  const p = ([x, y]: Point): Point => [x * k - zero[0], y * k - zero[1]];
  const box = ([x0, y0, x1, y1]: Box): Box => [...p([x0, y0]), ...p([x1, y1])];
  const shapes = new Map<number, Drawn['fills'][number]>();
  raw.fills.forEach(({ points, clip, of, ...tag }, i) => {
    const key = of ?? -1 - i;
    const shape = shapes.get(key);
    if (shape) shape.parts.push(points.map(p));
    else shapes.set(key, { parts: [points.map(p)], ...(clip ? { clip: clip.map(box) } : {}), ...tag });
  });
  const fills = [...shapes.values()].flatMap((shape) => apart(shape.parts, shape.wound).map((parts) => ({ ...shape, parts })));
  const curves = raw.curves.map((c) => ({ ...c, points: c.points.map(p) }));
  return {
    fills,
    lines: raw.lines.map((l) => ({ ...l, a: p(l.a), b: p(l.b) })),
    sides: fills.flatMap(({ parts: [points, ...holes], layer }) => {
      const own = holes.length || points.length > 5 ? [] : points.map((a, i) => ({ a, b: points[(i + 1) % points.length], layer }));
      return own.some(({ a, b }) => Math.hypot(b[0] - a[0], b[1] - a[1]) < PARTITION_MIN) ? own : [];
    }),
    curves,
    bends: curves.flatMap((c) => c.points.slice(1).map((q, i): [Point, Point] => [c.points[i], q])),
    circles: raw.circles.map((c) => ({ ...c, at: p(c.at), r: c.r * k })),
    rings: raw.rings.map(({ clip, ...r }) => ({ ...r, points: r.points.map(p), ...(clip ? { clip: clip.map(box) } : {}) })),
    texts: raw.texts.map(({ text, at, dir, length, size }) => ({
      text: text.trim(),
      at: p(at),
      // Its middle: half way along, and half a letter up from the baseline.
      mid: p([at[0] + (dir[0] * length) / 2 + dir[1] * size * 0.35, at[1] + (dir[1] * length) / 2 - dir[0] * size * 0.35]),
      size: size * k,
    })),
    blocks: raw.blocks.map((b) => ({ ...b, at: p(b.at), corners: b.corners.map(p) })),
    marks: raw.marks.map((mark) => ({ ...mark, box: box(mark.box), ...(mark.points ? { points: mark.points.map(p) } : {}) })),
  };
}

/** `24.87 m²`, or the bare number. */
const readArea = (text: string): { value: number; sure: boolean } | null => {
  const found = /^(?:[SAF]\s*[=:]?\s*)?(\d{1,5}(?:[.,]\d{1,2})?)\s*(m²|m2|m\^2|kv\.?\s*m\.?|qm|sq\.?\s?m\.?|м²|м2)?\.?$/i.exec(text.trim());
  if (!found || (!found[2] && !/[.,]\d\d$/.test(found[1]))) return null;
  return { value: Number(found[1].replace(',', '.')), sure: !!found[2] };
};

const isName = (text: string) => (text.match(/\p{L}/gu)?.length ?? 0) >= 2 && !readLength(text) && !readArea(text) && text.length <= 60 && !/1\s*:\s*\d/.test(text);

/** A height written on the sheet for `what`, metres. */
function heightNote(texts: readonly string[], what: RegExp, min: number, max: number): number | null {
  for (const text of texts) {
    if (!what.test(text)) continue;
    const found = /(\d{1,4}(?:[.,]\d{1,3})?)\s*(mm|cm|m)?(?![\d²2])/i.exec(text.replace(what, ' '));
    if (!found) continue;
    const value = Number(found[1].replace(',', '.'));
    const unit = found[2]?.toLowerCase();
    for (const metres of unit ? [value * { mm: 0.001, cm: 0.01, m: 1 }[unit as 'mm']] : [value, value / 100, value / 1000]) if (metres >= min && metres <= max) return metres;
  }
  return null;
}

const CEILING_NOTE = /ceiling(?:\s*height)?|room height|patalp\S*\s*aukštis|lub\S*\s*aukštis|raumh[oö]he|\bRH\b|\bLH\b|hauteur sous plafond|\bHSP\b/i;
const SILL_NOTE = /\bsill\b|palang\S*|br[uü]stung\S*|\bBRH\b|all[eè]ge/i;
const FENCE_NOTE = /fence|tvor\S*|zaun|cl[oô]ture/i;

// ── Walls ────────────────────────────────────────────────────────────────────────────────────────

const lightness = (color: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return color === 'pattern' ? 0.5 : (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};

/** The colour a sheet's walls are painted in: of the dark ones the one with the most wall-sized shapes. */
function paintOfWalls(fills: Drawn['fills']): string[] {
  const length = new Map<string, number>();
  for (const { parts, color } of fills) {
    if (lightness(color) > 0.8) continue;
    const box = boxOf(parts.flat());
    const long = parts.length === 1 && areaOf(parts[0]) > 0.9 * (box[2] - box[0]) * (box[3] - box[1]) ? (isWallSized(box) ? Math.max(box[2] - box[0], box[3] - box[1]) : 0) : wallsFromFills([{ parts }]).reduce((sum, w) => sum + w.to - w.from, 0);
    length.set(color, (length.get(color) ?? 0) + long);
  }
  const [first, ...others] = [...length].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] < 300) return [];
  // Outer and inner walls may have a shade each.
  return [first[0], ...others.filter(([, long]) => long > first[1] * 0.35).map(([color]) => color)];
}

const named = (layer: string | undefined, names: readonly string[]) => names.some((n) => n.toLowerCase() === (layer ?? '').toLowerCase());

interface Found {
  /** Pieces of wall, each as far as it is drawn in one go. */
  pieces: Wall[];
  /** The CAD layers they were on. */
  on: string[];
  /** Nobody said that is where the walls are. */
  assumed?: string;
  /** On a sheet: how many ends of its printed lengths are at their edges. */
  ends?: number;
}

const lengthOf = (walls: readonly Wall[]) => walls.reduce((sum, w) => sum + w.to - w.from, 0);

const straight = (w: Wall) => w.turn === 0 || w.turn === QUARTER;
/** Where the straight ones begin and end, along x and along y: what a dimension runs between. */
function edgesOf(walls: readonly Wall[]): [number[], number[]] {
  const edges: [number[], number[]] = [[], []];
  for (const w of walls) {
    if (!straight(w)) continue;
    const flat = w.turn === 0;
    edges[flat ? 0 : 1].push(w.from, w.to, ...w.solid.flat());
    edges[flat ? 1 : 0].push(...(flat ? [w.lo, w.hi] : [-w.lo, -w.hi]));
  }
  return edges;
}

/** A sheet's lengths, cm, the lines they are drawn with and the width of that pen. */
interface Measured {
  lengths: readonly Pick<Printed, 'axis' | 'a' | 'b'>[];
  own: ReadonlySet<number>;
  pen: number;
}

/** Lines but for a hatching: those of a pen with more strokes than any plan's walls have. */
function withoutHatching(lines: Drawn['lines']): Drawn['lines'] {
  const penOf = ({ color, width }: Drawn['lines'][number]) => `${color} ${width}`;
  const strokes = new Map<string, number>();
  for (const line of lines) strokes.set(penOf(line), (strokes.get(penOf(line)) ?? 0) + 1);
  return lines.filter((line) => strokes.get(penOf(line))! <= 20_000);
}

function findWalls(raw: RawPlan, drawn: Drawn, asked: readonly string[] | undefined, measured: Measured = { lengths: [], own: new Set(), pen: 0 }): Found {
  if (raw.format === 'pdf') {
    /** How many ends of the lengths printed on the sheet are at an edge of these. */
    const ends = (walls: readonly Wall[]) => {
      const edges = edgesOf(walls);
      return measured.lengths.reduce((sum, p) => sum + [p.a, p.b].filter((v) => edges[p.axis].some((e) => Math.abs(e - v) < 1.5)).length, 0);
    };
    const colors = asked?.length ? drawn.fills.filter((f) => named(f.color, asked)).map((f) => f.color) : paintOfWalls(drawn.fills);
    const solid = distinct(wallsFromFills(drawn.fills.filter((f) => colors.includes(f.color))));
    if (solid.length >= 3) return { pieces: solid, on: [], ends: ends(solid) };
    // Walls of two lines: anything may be a pair of lines, so only a few long ones make a plan. Those that measure are
    // none. What is cut through is drawn with a heavier pen than they are, on a sheet that has more than one: it is the
    // walls' where the lengths end at its lines, and not a title block's.
    const lines = drawn.lines.filter((_, i) => !measured.own.has(i));
    const isPlan = (walls: readonly Wall[]) => walls.filter((w) => w.to - w.from >= 100).length >= 4;
    const heavy = measured.pen ? distinct(strips(lines.filter((l) => (l.width ?? 0) > measured.pen * 1.2), { least: 1, windows: true })) : [];
    const there = ends(heavy);
    let all: Wall[] = [];
    // Where nearly all lengths end at these, there is no need to look at anything else.
    if (there <= measured.lengths.length * 2 * 0.7) {
      const few = withoutHatching(lines);
      all = distinct(strips(few, { windows: true }));
      if (few.length < lines.length && !isPlan(all)) all = distinct(strips(lines, { windows: true }));
    }
    const isHeavy = there > ends(all) * 0.7;
    const pairs = isHeavy ? heavy : all;
    if (!isPlan(pairs)) return { pieces: [], on: [], ends: 0 };
    return {
      pieces: pairs,
      on: [],
      ends: ends(pairs),
      assumed: `The walls are not filled in: pairs of parallel lines${isHeavy ? ', drawn with a heavier pen than the lengths,' : ''} were taken for walls, which furniture and steps may be too.`,
    };
  }
  const layers = Object.keys(raw.layers);
  let on = asked?.length ? layers.filter((l) => named(l, asked)) : layers.filter((l) => WALLISH.test(l) && !NOT_WALL.test(l));
  let assumed: string | undefined;
  if (!on.length && !asked?.length) {
    // No layer says so: the one whose lines pair up best. Walls run at least two ways, which a hatching does not.
    const best = layers
      .filter((l) => !PAPER.test(l) && !says(DOORISH, l) && !says(WINDOWISH, l))
      .map((layer) => ({ layer, pairs: strips(drawn.lines.filter((l) => l.layer === layer)).filter((w) => w.to - w.from >= 60) }))
      .map(({ layer, pairs }) => ({ layer, long: lengthOf(pairs), across: lengthOf(pairs.filter((w) => Math.abs(Math.sin(w.turn - pairs[0].turn)) > 0.1)) }))
      .filter(({ long, across }) => across > long * 0.1)
      .sort((a, b) => b.long - a.long)[0];
    if (best && best.long >= 1500) {
      on = [best.layer];
      assumed = `No layer is named after walls. The lines on ${quote(best.layer)} pair up like walls, so they were taken. If that is wrong, give the right layers as \`walls\`.`;
    }
  }
  if (!on.length) return { pieces: [], on };
  const windows = !layers.some((l) => says(WINDOWISH, l)) && !raw.blocks.some((b) => says(WINDOWISH, b.name));
  const fromLines = strips(drawn.lines.filter((l) => on.includes(l.layer ?? '')), { windows, ...(assumed ? {} : { least: 1 }) });
  const fromFills = wallsFromFills(drawn.fills.filter((f) => on.includes(f.layer ?? '')));
  // Filled in, there is no doubt what is wall; but not every wall may be.
  const pieces = distinct(lengthOf(fromFills) > lengthOf(fromLines) * 0.9 ? fromFills : [...fromLines, ...fromFills]);
  return { pieces, on, ...(assumed ? { assumed } : {}) };
}

/**
 * Walls have a few thicknesses. Where pairs of lines come in every width there is, what has none of
 * the usual ones is furniture and steps on the walls' layer.
 */
function usualOnes(walls: readonly Wall[], guesses: string[]): Wall[] {
  const kinds = new Map<number, number>();
  const kind = (w: Wall) => Math.round(thickness(w) * 2) / 2;
  for (const w of walls) kinds.set(kind(w), (kinds.get(kind(w)) ?? 0) + w.to - w.from);
  const all = lengthOf(walls);
  const share = [...kinds.values()].sort((a, b) => b - a).slice(0, 8).reduce((a, b) => a + b, 0) / all;
  if (kinds.size <= 12 || share > 0.85) return [...walls];
  const kept = walls.filter((w) => kinds.get(kind(w))! >= all * 0.03);
  guesses.push(`${kept.length} of ${walls.length} pairs of lines have a thickness that comes up again and again and were taken for walls. The others look like furniture or steps drawn with them, and were left out: a real wall may be among them.`);
  return kept;
}

/** A wall with the doors and windows that CAD blocks stand for, where its own lines run through them. */
function letIn(w: Wall, drawn: Drawn, isWall: (layer: string | undefined) => boolean): Wall {
  const spans = drawn.blocks.flatMap(({ layer, name, corners }): Span[] => {
    const isDoor = says(DOORISH, layer, name);
    if (!corners.length || !(isDoor || says(WINDOWISH, layer, name))) return [];
    const [s, o] = [corners.map((p) => alongOf(w.turn, p)), corners.map((p) => acrossOf(w.turn, p))];
    const [from, to, lo, hi] = [Math.min(...s), Math.max(...s), Math.min(...o), Math.max(...o)];
    const mid = (lo + hi) / 2;
    // A door's box has its swing in it: the wall runs along one side of that, not past it.
    const inWall =
      isDoor
        ? Math.min(hi, w.hi) - Math.max(lo, w.lo) > thickness(w) * 0.4 && hi - lo <= (to - from) * 1.3 + thickness(w)
        : mid > w.lo - 5 && mid < w.hi + 5 && hi - lo <= thickness(w) * 2 + 10;
    return inWall && to - from >= 30 && to - from <= 700 && from > w.from - 5 && to < w.to + 5 ? [[from, to]] : [];
  });
  if (!spans.length) return w;
  const stops = drawn.lines.flatMap(({ a, b, layer }) => {
    if (!isWall(layer)) return [];
    const [p, q] = [a, b].map((e): Point => [alongOf(w.turn, e), acrossOf(w.turn, e)]);
    return Math.abs(p[0] - q[0]) < 0.5 && Math.min(p[1], q[1]) < w.lo + 3 && Math.max(p[1], q[1]) > w.hi - 3 ? [(p[0] + q[0]) / 2] : [];
  });
  return opened(w, spans, stops);
}

const nearBy = (mid: Point, reach: number) => (p: Point) => Math.abs(p[0] - mid[0]) < reach && Math.abs(p[1] - mid[1]) < reach;
/** The strokes of a drawing, to find those near a place. */
const strokesOf = (drawn: Drawn) => ({ bends: byPlace(drawn.bends, ([a]) => a), lines: byPlace(drawn.lines, (l) => l.a), sides: byPlace(drawn.sides, (l) => l.a) });
type Strokes = ReturnType<typeof strokesOf>;

/**
 * Whether something is let into the gap between two pieces of a wall: a door or window drawn there,
 * or the ends of the pieces closed off, as they are at an opening and not where a wall just stops.
 */
function openingIn(strokes: Strokes, isWall: (layer: string | undefined) => boolean) {
  return (turn: number, [from, to]: Span, lo: number, hi: number) => {
    const wide = to - from;
    const at = (p: Point): Point => [alongOf(turn, p), acrossOf(turn, p)];
    const [mid, reach] = [placeOf(turn, (from + to) / 2, (lo + hi) / 2), wide / 2 + (hi - lo) + 30];
    const here = nearBy(mid, reach);
    const near = [...strokes.lines(mid, reach), ...strokes.sides(mid, reach)].filter(({ a, b }) => here(a) && here(b));
    const drawnIn = near.some(({ a, b, layer }) => {
      if (isWall(layer)) return false;
      const [p, q] = [at(a), at(b)];
      return Math.abs(p[1] - q[1]) < 1 && p[1] > lo - 3 && p[1] < hi + 3 && Math.min(p[0], q[0]) < from + wide * 0.25 && Math.max(p[0], q[0]) > to - wide * 0.25 && Math.min(p[0], q[0]) > from - 25 && Math.max(p[0], q[0]) < to + 25;
    });
    if (drawnIn || swing(strokes, { turn, from: 0, to: 0, lo, hi, solid: [] }, [from, to])) return true;
    if (wide > 300) return false;
    const closed = (s: number) => near.some(({ a, b, layer }) => {
      if (!isWall(layer)) return false;
      const [p, q] = [at(a), at(b)];
      return Math.abs(p[0] - s) < 1 && Math.abs(q[0] - s) < 1 && Math.min(p[1], q[1]) < lo + 1 && Math.max(p[1], q[1]) > hi - 1;
    });
    return closed(from) && closed(to);
  };
}

const doorIn = (strokes: Strokes) => (turn: number, gap: Span, lo: number, hi: number) => swing(strokes, { turn, from: gap[0], to: gap[1], lo, hi, solid: [] }, gap) !== null;

/** The door that swings in a gap, from the arc its edge draws: which end it hangs at, and which side it opens to. */
function swing({ bends, lines }: Strokes, { turn, lo, hi }: Wall, [from, to]: Span): { hinge: 'left' | 'right'; opens: 'front' | 'back' } | 'both' | null {
  const wide = to - from;
  if (wide < 45 || wide > 250) return null;
  const mid = placeOf(turn, (from + to) / 2, (lo + hi) / 2);
  const near = nearBy(mid, wide * 1.7);
  // An arc, or the short strokes some programs draw one with.
  const strokes = [
    ...bends(mid, wide * 1.7),
    ...lines(mid, wide * 1.7).filter(({ a, b }) => Math.hypot(b[0] - a[0], b[1] - a[1]) < wide * 0.4).map(({ a, b }): [Point, Point] => [a, b]),
  ]
    .filter(([a, b]) => near(a) && near(b))
    .map((stroke) => stroke.map((p): Point => [alongOf(turn, p), acrossOf(turn, p)]) as [Point, Point]);
  /** How much of a quarter circle around a hinge is drawn, degrees: every stroke on it, from end to end. */
  const steps = (hinge: number, face: number, way: 1 | -1, side: 1 | -1, r: number) => {
    const give = r * 0.02 + 1.2;
    const drawnAt = new Uint8Array(91);
    let count = 0;
    for (const [a, b] of strokes) {
      const [u1, v1, u2, v2] = [(a[0] - hinge) * way, (a[1] - face) * side, (b[0] - hinge) * way, (b[1] - face) * side];
      if (u1 < -3 || v1 < -3 || u2 < -3 || v2 < -3 || Math.abs(Math.hypot(u1, v1) - r) > give || Math.abs(Math.hypot(u2, v2) - r) > give) continue;
      const [from, to] = [Math.atan2(v1, u1), Math.atan2(v2, u2)].map((t) => Math.min(90, Math.max(0, Math.round((t * 180) / Math.PI)))).sort((p, q) => p - q);
      for (let d = from; d < to; d++) if (!drawnAt[d]) count += drawnAt[d] = 1;
    }
    return count;
  };
  let best: { steps: number; hinge: 'left' | 'right'; opens: 'front' | 'back' } | null = null;
  // Hung at either face, or somewhere in a thick wall.
  const faces = [lo, hi, ...Array.from({ length: Math.max(0, Math.ceil((hi - lo) / 2) - 1) }, (_, i) => lo + (i + 1) * 2)];
  for (const [hinge, way] of [[from, 1], [to, -1]] as const) {
    for (const face of hi - lo > 15 ? faces : [lo, hi]) {
      for (const side of [1, -1] as const) {
        // The leaf is a little narrower than its frame.
        const count = Math.max(...[0, 4, 8, 12].map((less) => steps(hinge, face, way, side, wide - less)));
        // The wall's own x runs from left to right seen from its front, which is where o grows.
        if (count >= 55 && (!best || count > best.steps)) best = { steps: count, hinge: way > 0 ? 'left' : 'right', opens: side > 0 ? 'front' : 'back' };
      }
    }
  }
  if (best) return { hinge: best.hinge, opens: best.opens };
  const half = (hinge: number, way: 1 | -1) => [lo, hi].some((face) => ([1, -1] as const).some((side) => steps(hinge, face, way, side, wide / 2) >= 55));
  return half(from, 1) && half(to, -1) ? 'both' : null;
}

/** Lines that run through a gap from side to side: a window's frame and glass. */
function panes(drawn: Drawn, isWall: (layer: string | undefined) => boolean, { turn, lo, hi }: Wall, [from, to]: Span): number {
  const wide = to - from;
  const [x0, y0, x1, y1] = boxOf(cornersOf({ turn, from, to, lo, hi }));
  const rows = [...drawn.lines, ...drawn.sides].flatMap(({ a, b, layer }) => {
    if (Math.max(a[0], b[0]) < x0 - 1 || Math.min(a[0], b[0]) > x1 + 1 || Math.max(a[1], b[1]) < y0 - 1 || Math.min(a[1], b[1]) > y1 + 1) return [];
    const [p, q] = [a, b].map((e): Point => [alongOf(turn, e), acrossOf(turn, e)]);
    const covers = Math.min(Math.max(p[0], q[0]), to) - Math.max(Math.min(p[0], q[0]), from);
    const isFace = isWall(layer) && Math.min(Math.abs(p[1] - lo), Math.abs(p[1] - hi)) < 0.5;
    return Math.abs(p[1] - q[1]) < 0.7 && covers > wide * 0.4 && p[1] > lo - 1 && p[1] < hi + 1 ? [{ o: p[1], isFace }] : [];
  });
  // The wall's own faces may go on over any opening. With glass between them they are its frame.
  return rows.every((row) => row.isFace) ? 0 : grouped(rows.map((row) => row.o), 0.4).length;
}

type Between = (walls: readonly Wall[]) => ReturnType<typeof spacesBetween>;

/** Text that belongs in a room: its area, or its name where no areas are printed. */
interface Label {
  mid: Point;
  /** m² */
  value?: number;
}

/**
 * Fronts of glass: lines from wall to wall that close a room the walls leave open. Only for a room
 * somebody wrote in (`labels`), and of all the lines that would do, those that make it the size it
 * says: a terrace's edge or a roof's runs from wall to wall too.
 */
function fronts(drawn: Drawn, walls: readonly Wall[], labels: readonly Label[], between: Between): Wall[] {
  const closed = (more: readonly Wall[]) => between([...walls, ...more]);
  const open = labels.filter(({ mid }) => !closed([]).some((s) => inside(mid, s.ring)));
  if (!open.length) return [];
  const touches = (p: Point) => walls.some((w) => {
    const [s, o] = [alongOf(w.turn, p), acrossOf(w.turn, p)];
    return s > w.from - 6 && s < w.to + 6 && o > w.lo - 6 && o < w.hi + 6;
  });
  /** Along the face of a wall, or in it: how the wall itself is drawn. */
  const along = (a: Point, b: Point) => walls.some((w) => {
    const [p, q] = [a, b].map((e): Point => [alongOf(w.turn, e), acrossOf(w.turn, e)]);
    const covers = Math.min(Math.max(p[0], q[0]), w.to) - Math.max(Math.min(p[0], q[0]), w.from);
    return Math.min(p[1], q[1]) > w.lo - 3 && Math.max(p[1], q[1]) < w.hi + 3 && covers > Math.abs(p[0] - q[0]) * 0.3;
  });
  const lines: Wall[] = [];
  for (const { a, b } of drawn.lines) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < 60 || long > 900 || !touches(a) || !touches(b) || along(a, b)) continue;
    let turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (turn < -0.001 || turn > Math.PI - 0.001) turn += turn < 0 ? Math.PI : -Math.PI;
    turn = Math.abs(turn) < 0.004 ? 0 : Math.abs(turn - QUARTER) < 0.004 ? QUARTER : turn;
    const s = [alongOf(turn, a), alongOf(turn, b)].sort((p, q) => p - q);
    const o = acrossOf(turn, a);
    if (lines.some((l) => Math.abs(l.turn - turn) < 0.01 && Math.abs((l.lo + l.hi) / 2 - o) < 1 && Math.abs(l.from + 6 - s[0]) < 5 && Math.abs(l.to - 6 - s[1]) < 5)) continue;
    // On to the walls it stops short of.
    lines.push({ turn, from: s[0] - 6, to: s[1] + 6, lo: o - 1, hi: o + 1, solid: [] });
  }
  if (!lines.length || lines.length > 120) return [];
  const spaces = closed(lines);
  const isRoom = (p: Point) => spaces.some((s) => inside(p, s.ring));
  // With a room on one side and the outside on the other. Rooms on both sides: furniture, or a step.
  let chosen = lines.filter((w) => {
    const mid = (w.from + w.to) / 2;
    return isRoom(placeOf(w.turn, mid, w.hi + 2)) !== isRoom(placeOf(w.turn, mid, w.lo - 2));
  });
  /** How many of the open labels a choice brings indoors, and how far off the sizes they give it is. */
  const score = (choice: readonly Wall[]) => {
    const own = closed(choice);
    let [count, off] = [0, 0];
    for (const { ring, area } of own) {
      const here = open.filter(({ mid }) => inside(mid, ring));
      count += here.length;
      const said = labels.filter(({ mid }) => inside(mid, ring)).reduce((sum, l) => sum + (l.value ?? 0), 0);
      if (here.length && said) off += Math.abs(area / 10_000 - said);
    }
    return { count, off };
  };
  let now = score(chosen);
  if (!now.count) return [];
  for (const w of [...chosen]) {
    const without = chosen.filter((c) => c !== w);
    const next = score(without);
    if (next.count >= now.count) [chosen, now] = [without, next];
  }
  for (const w of [...chosen]) {
    for (const other of lines) {
      if (chosen.includes(other) || Math.abs(other.turn - w.turn) > 0.01 || Math.abs(other.lo - w.lo) > 300) continue;
      const instead = chosen.map((c) => (c === w || (c.turn === w.turn && c.lo === w.lo) ? other : c));
      const next = score(instead);
      if (next.count >= now.count && next.off < now.off - 0.01) [chosen, now] = [instead, next];
    }
  }
  return chosen;
}

/** What several walls fill, seen along `turn`. */
const boxAlong = (turn: number, walls: readonly Wall[]): Box => boxOf(walls.flatMap(cornersOf).map((p): Point => [alongOf(turn, p), acrossOf(turn, p)]));

/** A sheet, and how far from its edges its border may be. */
interface Page {
  box: Box;
  edge: number;
}

/**
 * The border of a sheet, where it is as thick as a wall: along the edges, closed all round, and around all that is measured
 * (`lengths`). A building that fills its sheet has windows, or at least its lengths outside.
 */
function borderOf(walls: readonly Wall[], { box: page, edge }: Page, lengths: readonly Point[]): Wall[] {
  const sides = [0, 1, 2, 3].map((side) =>
    walls.filter((w) => {
      const box = boxOf(cornersOf(w));
      const other = 1 - (side % 2);
      return w.solid.length === 1 && [box[side % 2], box[(side % 2) + 2]].every((v) => Math.abs(v - page[side]) < edge) && box[other] < page[other] + edge && box[other + 2] > page[other + 2] - edge;
    }),
  );
  const [x0, y0, x1, y1] = boxOf(sides.flat().flatMap(cornersOf));
  return sides.every((s) => s.length) && lengths.every(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1) ? sides.flat() : [];
}

/**
 * Pieces of wall by the plan they belong to, the largest first. A legend or a detail beside it is a
 * group of its own, too small to be a plan (`left`).
 */
function together(all: readonly Wall[], page: Page | undefined, lengths: readonly Point[]): { plans: Wall[][]; left: number } {
  const border = page ? borderOf(all, page, lengths) : [];
  const walls = all.filter((w) => !border.includes(w));
  const boxes = walls.map((w) => boxOf(cornersOf(w)));
  const group = walls.map((_, i) => i);
  const top = (i: number): number => {
    while (group[i] !== i) i = group[i] = group[group[i]];
    return i;
  };
  const order = walls.map((_, i) => i).sort((i, j) => boxes[i][0] - boxes[j][0]);
  order.forEach((i, at) => {
    for (let k = at + 1; k < order.length && boxes[order[k]][0] - 150 < boxes[i][2]; k++) {
      const [a, b] = [boxes[i], boxes[order[k]]];
      if (a[1] - 150 < b[3] && b[1] - 150 < a[3]) group[top(order[k])] = top(i);
    }
  });
  // A wide window in between: the wall goes on behind it.
  walls.forEach((w, i) => {
    for (let k = 0; k < i; k++) if (inLine(w, walls[k], 350)) group[top(i)] = top(k);
  });
  const groups = new Map<number, Wall[]>();
  walls.forEach((w, i) => {
    const own = groups.get(top(i));
    if (own) own.push(w);
    else groups.set(top(i), [w]);
  });
  const sorted: Wall[][] = [];
  const homes: { walls: Wall[]; surrounds: (own: readonly Wall[]) => boolean }[] = [];
  for (const own of [...groups.values()].sort((a, b) => lengthOf(b) - lengthOf(a))) {
    const home = homes.find(({ surrounds }) => surrounds(own));
    if (home) home.walls.push(...own);
    else {
      sorted.push(own);
      // Three sides take three walls.
      if (own.length > 2) homes.push({ walls: own, surrounds: surrounding(own) });
    }
  }
  sorted.sort((a, b) => lengthOf(b) - lengthOf(a));
  const plans = sorted.filter((g) => lengthOf(g) >= lengthOf(sorted[0]) * 0.25 && g.length >= Math.min(4, sorted[0].length));
  return { plans, left: walls.length - plans.flat().length };
}

/**
 * Tells whether walls stand free inside of a plan, however far from its own: a core of stairs and baths, a wall with a
 * fireplace. Looking straight out from their middle there is a wall of the plan on three sides at least; the fourth may
 * be all glass. Beside a building, or in the notch of one, there are two at most.
 */
function surrounding(plan: readonly Wall[]): (own: readonly Wall[]) => boolean {
  const { turn } = plan.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  // As if every opening were closed.
  const boxes = joined(plan, () => true, () => false).map((wall) => boxAlong(turn, [wall]));
  return (own) => {
    const [x, y] = middle(boxAlong(turn, own));
    const sides = new Set<number>();
    for (const [x0, y0, x1, y1] of boxes) {
      if (y > y0 && y < y1) sides.add(x > x1 ? 0 : x < x0 ? 1 : 4);
      if (x > x0 && x < x1) sides.add(y > y1 ? 2 : y < y0 ? 3 : 4);
    }
    sides.delete(4);
    return sides.size >= 3;
  };
}

/** What of a drawing is `near`. */
const kept = (drawn: Drawn, near: (p: Point) => boolean): Drawn => ({
  ...drawn,
  fills: drawn.fills.filter((f) => near(f.parts[0][0])),
  lines: drawn.lines.filter((l) => near(l.a) && near(l.b)),
  sides: drawn.sides.filter((l) => near(l.a) && near(l.b)),
  curves: drawn.curves.filter((c) => near(c.points[0])),
  bends: drawn.bends.filter(([a]) => near(a)),
  circles: drawn.circles.filter((c) => near(c.at)),
  rings: drawn.rings.filter((r) => near(r.points[0])),
  texts: drawn.texts.filter((t) => near(t.mid)),
  // Lines name a block by its place in the list: the list stays, and only what is near is looked at.
  blocks: drawn.blocks.map((b) => (near(b.at) || b.corners.some(near) ? b : { ...b, corners: [], layer: '', name: '' })),
});

/** What is drawn in and around one of several plans, and not what belongs to the others. */
function around(drawn: Drawn, walls: readonly Wall[]): Drawn {
  const box = boxOf(walls.flatMap(cornersOf));
  return kept(drawn, ([x, y]) => x > box[0] - 300 && x < box[2] + 300 && y > box[1] - 300 && y < box[3] + 300);
}

/** How far a drawing goes, cm (Kubi's own limit). */
const REACH = 100_000;

/**
 * A drawing without the few things that lie further off than one reaches: forgotten at the zero point of a file, as a
 * rule, while the building stands at its place in the country. Many are no slip: then the unit is wrong, or it is a map.
 */
function inReach(drawn: Drawn, walls: readonly Wall[], guesses: string[]): Drawn {
  const single = <T extends { block?: number }>(things: readonly T[]) => things.filter((t) => t.block === undefined);
  const places = [...single(drawn.fills).map((f) => f.parts[0][0]), ...single(drawn.rings).map((r) => r.points[0]), ...single(drawn.circles).map((c) => c.at), ...drawn.blocks.map((b) => b.at)];
  if (!places.length) return drawn;
  const [x, y] = [0, 1].map((axis) => places.map((p) => p[axis]).sort((p, q) => p - q)[places.length >> 1]);
  const [x0, y0, x1, y1] = walls.length ? boxOf(walls.flatMap(cornersOf)) : [x, y, x, y];
  const [wide, high] = [(REACH - (x1 - x0)) / 2, (REACH - (y1 - y0)) / 2];
  const near = (p: Point) => p[0] > x0 - wide && p[0] < x1 + wide && p[1] > y0 - high && p[1] < y1 + high;
  const far = places.filter((p) => !near(p)).length;
  if (!far || Math.min(wide, high) < 0 || far > Math.max(walls.length ? 20 : 0, places.length * 0.2)) return drawn;
  guesses.push(`${plural(far, 'thing')} in this file ${far === 1 ? 'lies' : 'lie'} hundreds of metres from the rest and ${far === 1 ? 'was' : 'were'} left out: forgotten at its zero point, as a rule.`);
  return kept(drawn, near);
}

// ── Everything together ──────────────────────────────────────────────────────────────────────────

const UNITS: Record<string, { cm: number; name: string }> = {
  mm: { cm: 0.1, name: 'millimetres' },
  cm: { cm: 1, name: 'centimetres' },
  m: { cm: 100, name: 'metres' },
  in: { cm: 2.54, name: 'inches' },
  ft: { cm: 30.48, name: 'feet' },
};

/** The unit a CAD file is in: the one that was `asked` for, or what it says, unless its doors say otherwise. */
function cadUnit(raw: RawPlan, asked?: string): { cm: number; how: string; note?: string } {
  const given = asked === undefined ? undefined : UNITS[asked];
  if (given) return { cm: given.cm, how: `drawn in ${given.name}, as you gave it` };
  const doors = doorWidths(raw);
  const door = doors.length >= 2 ? doors[doors.length >> 1] : null;
  const fits = (cm: number) => door !== null && isDoorWide(door * cm);
  const nameOf = (cm: number) => Object.values(UNITS).find((u) => u.cm === cm)?.name ?? `units of ${say(cm)} cm`;
  if (raw.unitCm !== null && (door === null || fits(raw.unitCm))) return { cm: raw.unitCm, how: `drawn in ${nameOf(raw.unitCm)}, as the file says${door === null ? '' : `, and its doors are ${say(door * raw.unitCm)} cm wide`}` };
  const other = door === null ? undefined : Object.values(UNITS).find((u) => fits(u.cm));
  if (other) {
    return {
      cm: other.cm,
      how: `drawn in ${other.name}, by its doors, which are ${say(door! * other.cm)} cm wide then`,
      note: raw.unitCm === null ? 'The file does not say its unit; the width of its doors does.' : `The file says it is drawn in ${nameOf(raw.unitCm)}, which would make its doors ${say(door! * raw.unitCm)} cm wide. In ${other.name} they are ${say(door! * other.cm)} cm, so that was taken.`,
    };
  }
  // No doors to go by: the unit that makes something the size of a building or a plot.
  const box = boxOf(raw.lines.flatMap(({ a, b }) => [a, b]));
  const wide = Math.max(box[2] - box[0], box[3] - box[1]);
  const guess = raw.unitCm ?? [0.1, 1, 100].find((cm) => wide * cm >= 500 && wide * cm <= 30_000) ?? 0.1;
  return { cm: guess, how: `drawn in ${nameOf(guess)}${raw.unitCm === null ? ', by its size' : ', as the file says'}`, ...(raw.unitCm === null && wide > 0 ? { note: `The file does not say its unit. In ${nameOf(guess)} it is ${say((wide * guess) / 100)} m across: check that against a length you know, and give the unit as \`scale\` if it is another.` } : {}) };
}

const empty = (raw: RawPlan, over: Partial<PlanReading>): PlanReading => ({
  format: raw.format,
  ...(raw.page !== undefined ? { page: raw.page, pages: raw.pages } : {}),
  scale: 'not known',
  size: [0, 0],
  ceiling: CEILING,
  walls: [],
  lines: [],
  areas: [],
  things: [],
  marks: [],
  texts: [],
  lengths: [],
  checks: [],
  differs: [],
  guesses: [],
  layers: [],
  origin: { x: 0, z: 0, turn: 0, level: 0 },
  ...over,
});

export function makeSense(raw: RawPlan, { scale: askedScale, walls: askedWalls, page = 1 }: Omit<KubiPlanSource, 'file'> = {}): PlanReading {
  const guesses: string[] = [];
  const differs: string[] = [];
  const checks: string[] = [];
  const isPdf = raw.format === 'pdf';
  if (raw.cut.length) {
    const named = raw.cut.filter(Boolean).slice(0, 5).map(quote);
    guesses.push(`There is more in this file than was read${named.length ? `, on or in ${named.join(', ')}` : ''}: ask for the one sheet that is needed if something is missing.`);
  }

  // 1. The scale.
  let k: number;
  let how: string;
  let printed: Printed[] = [];
  /** Lengths that say something else than what is drawn there. */
  let astray: Printed[] = [];
  /** What a sheet's lengths measure, at a scale. */
  let measuredAt: ((cm: number) => Measured) | undefined;
  /** The scale it might have as well. */
  let or: string | undefined;
  /** How far off what is drawn may be, cm. */
  let dot = 0.02;
  const inCm = (p: Printed): Printed => ({ ...p, a: p.a * k, b: p.b * k, row: p.row * k });
  if (isPdf) {
    const picture = Math.max(0, ...raw.images.map((b) => ((b[2] - b[0]) * (b[3] - b[1])) / (raw.size![0] * raw.size![1])));
    const shapes = raw.lines.length + raw.fills.length;
    const scan = picture > 0.4 && shapes < 60;
    let onSheet = printedLengths(raw);
    let read = sheetScale(onSheet, raw, askedScale);
    const others = read.scale ? otherDrawings(onSheet, read.scale.cm) : [];
    if (others.length) {
      // Measured at this one's scale it would be a building of twice the size, or half.
      const isHere = ([x, y]: Point) => !others.some(({ box }) => x > box[0] - ASIDE && x < box[2] + ASIDE && y > box[1] - ASIDE && y < box[3] + ASIDE);
      raw = {
        ...raw,
        fills: raw.fills.filter((f) => isHere(f.points[0])),
        lines: raw.lines.filter((l) => isHere(l.a) && isHere(l.b)),
        curves: raw.curves.filter((c) => isHere(c.points[0])),
        rings: raw.rings.filter((r) => isHere(r.points[0])),
        texts: raw.texts.filter((t) => isHere(t.at)),
      };
      onSheet = printedLengths(raw);
      read = sheetScale(onSheet, raw, askedScale);
      for (const { ratio } of others) guesses.push(`Another drawing on this sheet is at 1:${ratio}, by the lengths printed on it, and was left out. To read that one, give its \`scale\`.`);
    }
    const { scale, written, ...lengths } = read;
    if (scan || shapes < 10 || !scale) {
      const why = scan
        ? 'This sheet is a scan: a picture of a drawing, with no lines to measure.'
        : shapes < 10
          ? 'There are next to no lines on this page. Is the plan on another one?'
          : 'Nothing on this sheet says its scale: too few printed lengths agree with each other. Give `scale` ("1:100"), if the user knows it.';
      // Its places come out in centimetres of paper.
      const sheet = toCm(raw, 100 * (2.54 / 72));
      return empty(raw, {
        approximate: why,
        texts: notes(sheet.texts, [0, 0]),
        lengths: sheet.texts.filter((t) => readLength(t.text)).map((t) => t.text).slice(0, 200),
        ...(written ? { scale: `1:${written} is written on it` } : {}),
        guesses,
      });
    }
    k = scale.cm;
    dot = DOT * k;
    how = scale.how;
    [printed, astray] = [lengths.printed.map(inCm), lengths.astray.map(inCm)];
    const measuring = measuringLines(raw.lines, onSheet);
    measuredAt = (cm) => ({ ...measuring, lengths: onSheet.map(({ axis, a, b }) => ({ axis, a: a * cm, b: b * cm })) });
    or = scale.or;
    if (or) guesses.push(`The lengths on the sheet are taken for centimetres, which makes it ${scale.ratio ? `1:${scale.ratio}` : 'what it is'}. If they are millimetres it is ${or}, and everything ten times smaller: read it again with that as \`scale\`.`);
    if (scale.agree && scale.agree[1]) checks.push(`${scale.agree[0]} of ${scale.agree[1]} printed lengths agree with the scale.`);
    if (written && !askedScale && Math.abs(k / (2.54 / 72) / written - 1) > 0.01) differs.push(`The sheet says 1:${written}, but its printed lengths make it ${scale.ratio ? `1:${scale.ratio}` : `1:${(k / (2.54 / 72)).toFixed(1)}`}: it was not printed at its own size. The lengths were believed.`);
  } else {
    const unit = cadUnit(raw, askedScale);
    if (askedScale && !UNITS[askedScale]) differs.push(`A CAD file is drawn in full size, so ${askedScale} was not used. If its lengths come out wrong, give the unit it is drawn in as \`scale\`: "mm".`);
    k = unit.cm;
    how = unit.how;
    if (unit.note) differs.push(unit.note);
    const isInch = k === UNITS.in.cm || k === UNITS.ft.cm;
    printed = raw.dims.flatMap((d) => {
      const axis = Math.abs(d.dir[0]) > 0.999 ? 0 : Math.abs(d.dir[1]) > 0.999 ? 1 : null;
      if (axis === null || d.drawn * k < 1) return [];
      const [a, b] = [d.a[axis] * k, d.b[axis] * k].sort((p, q) => p - q);
      const own = d.text ? readLength(d.text) : null;
      // Typed over, a dimension says what somebody meant, not what is drawn.
      const value = own ? (own.whole ? [own.cm, own.cm / 10].reduce((p, q) => (Math.abs(q - (b - a)) < Math.abs(p - (b - a)) ? q : p)) : own.cm) : Math.round((b - a) * 100) / 100;
      return [{ axis: axis as 0 | 1, a, b, row: d.a[1 - axis] * k, value, grain: own ? own.grain * (value / own.cm) : 0.1, inch: isInch }];
    });
    ({ right: printed, wrong: astray } = judged(printed, 1, dot));
  }
  let drawn = toCm(raw, k);

  // 2. The walls, and what an owner drew over them.
  const found = findWalls(raw, drawn, askedWalls, measuredAt?.(k));
  if (or && findWalls(raw, toCm(raw, k / 10), askedWalls, measuredAt!(k / 10)).ends! > found.ends!) {
    // Ten times too large, what the lengths run between is no wall.
    return { ...makeSense(raw, { scale: or, walls: askedWalls, page }), scale: `${or}, from the lengths printed on it, which are millimetres` };
  }
  const isWall = (layer: string | undefined) => !isPdf && found.on.includes(layer ?? '');
  if (askedWalls?.length && !found.pieces.length) differs.push(`Nothing on ${askedWalls.join(', ')} looks like walls. ${isPdf ? 'Give fill colours, like "#000000".' : 'The layers are listed below.'}`);
  if (found.assumed) guesses.push(found.assumed);
  const measured = [...printed, ...astray].map(({ axis, a, row }): Point => (axis === 0 ? [a, row] : [row, a]));
  const { plans, left } = together(found.pieces, raw.size && { box: [0, 0, raw.size[0] * k, raw.size[1] * k], edge: MARGIN * k }, measured);
  if (left && plans.length) guesses.push(`${plural(left, 'wall-like shape')} stand${left === 1 ? 's' : ''} apart from the rest and ${left === 1 ? 'was' : 'were'} left out: a legend, a title block or a detail.`);
  /** On a sheet all of them are to be seen; a CAD file often has a whole project in it. */
  const several = !isPdf && plans.length > 1;
  if (several && page > plans.length) return empty(raw, { scale: how, approximate: `There are ${plans.length} plans in this file, so \`page\` goes from 1 to ${plans.length}.` });
  const chosen = isPdf ? plans.flat() : (plans[page - 1] ?? []);
  if (several) drawn = around(drawn, chosen);
  const strokes = strokesOf(drawn);
  let walls = inOrder(usualOnes(joined(chosen, openingIn(strokes, isWall), doorIn(strokes)).filter((w) => w.to - w.from >= 15), guesses).map((w) => (isPdf ? w : letIn(w, drawn, isWall))));

  // Its own zero is the top left corner of the building: numbers are simple from there, not from the
  // edge of a sheet or the middle of a country.
  const corner = [0, 1].map((axis) => {
    // The middle of all that lie there: a printer puts each of them a dot to one side or the other.
    const places = walls.flatMap(cornersOf).map((p) => p[axis]);
    const same = places.filter((v) => v - Math.min(...places) <= dot);
    return same.length ? same.reduce((sum, v) => sum + v, 0) / same.length : 0;
  }) as Point;
  drawn = toCm(raw, k, corner);
  walls = walls.map((w) => movedBy(w, corner));
  drawn = several ? around(drawn, walls) : isPdf ? drawn : inReach(drawn, walls, guesses);
  const fromCorner = (p: Printed): Printed => ({ ...p, a: p.a - corner[p.axis], b: p.b - corner[p.axis], row: p.row - corner[1 - p.axis] });
  [printed, astray] = [printed.map(fromCorner), astray.map(fromCorner)];
  const marks = markWalls(drawn.marks, walls, guesses);

  // 3. The simplest numbers that explain what is printed.
  const edges = edgesOf(walls);
  const solved = solveEdges([grouped(edges[0], Math.max(dot * 0.6, 0.05)), grouped(edges[1], Math.max(dot * 0.6, 0.05))], printed, dot);
  walls = walls.map((w) => {
    // One that is turned stays as it is drawn: moved to a round number, its ends would miss the walls they meet.
    if (!straight(w)) return w;
    const flat = w.turn === 0;
    const s = (v: number) => solved.place(flat ? 0 : 1, v);
    const o = (v: number) => (flat ? solved.place(1, v) : -solved.place(0, -v));
    return { ...w, from: s(w.from), to: s(w.to), lo: o(w.lo), hi: o(w.hi), solid: w.solid.map(([a, b]): Span => [s(a), s(b)]) };
  });
  if (solved.between) {
    checks.push(`${solved.explained} of ${solved.between} printed lengths between two edges of the walls come out exactly; ${solved.moved < 0.05 ? 'no edge had to be moved' : `no edge moved more than ${say(solved.moved)} cm`} from where it is drawn.`);
    for (const { axis, printed: said, is } of solved.off.slice(0, 20)) differs.push(`${axis === 0 ? 'Across' : 'Down'} the sheet ${say(said)} cm is printed where the walls are ${say(is)} cm apart.`);
  } else if (walls.length) guesses.push('No printed length runs between two walls, so the walls are as they are drawn, to the half centimetre.');

  // 4. Fronts of glass, rooms and what they are called.
  /** The free spaces between walls. Edges that nothing put in their place may miss each other by a dot on both sides. */
  const between = (some: readonly Wall[]) => spacesBetween(some.map(cornersOf), Math.max(0.2, dot * 2));
  const labels = labelsOf(drawn, walls, printed, between);
  const glass = walls.length >= 4 ? fronts(drawn, walls, labels, between) : [];
  const spaces = between([...walls, ...glass]).filter((s) => s.area >= 5000);
  const rooms = roomsOf(spaces, drawn, labels, walls.length >= 4, differs, guesses);
  const matched = rooms.filter((r) => r.printed !== undefined);
  if (matched.length) {
    const exact = matched.filter((r) => Math.abs(r.printed! - r.area) <= 0.015).length;
    checks.push(`${plural(matched.length, 'room')} with a printed area: ${exact} within 0.01 m² of it.`);
    for (const r of matched) if (Math.abs(r.printed! - r.area) > Math.max(0.05, r.area * 0.005)) differs.push(`${r.name ? quote(r.name) : 'A room'}: ${r.printed} m² is printed, its walls make it ${r2(r.area)} m².`);
  }

  // 5. Outside: beds, lawns, terraces, trees, fences.
  const garden = gardenOf(drawn, [...walls, ...glass], rooms.map((r) => r.ring), isWall, guesses, raw.size && { box: [-corner[0], -corner[1], raw.size[0] * k - corner[0], raw.size[1] * k - corner[1]], edge: MARGIN * k });
  const things = thingsOf(drawn, raw, isWall, guesses);
  const trees = treesOf(drawn, garden.round, walls.length > 0, rooms.map((r) => r.ring));
  if (trees.length) guesses.push(`${plural(trees.length, 'circle')} ${trees.length === 1 ? 'was taken for a tree, as wide as its crown' : 'were taken for trees, as wide as their crowns'}. How high ${trees.length === 1 ? 'it is' : 'they are'} is not drawn.`);

  if (!walls.length && !garden.areas.length && !garden.lines.length && !things.length && !trees.length) {
    return empty(raw, {
      scale: how,
      approximate: isPdf
        ? 'No walls, areas or things could be told apart on this sheet: its lines do not close, or its walls are drawn in a way this cannot read.'
        : `No walls or areas could be told apart in this file. ${askedWalls?.length ? '' : 'Say which layers are the walls (`walls`), from the list below.'}`,
      texts: notes(drawn.texts, [0, 0]),
      lengths: lengthsOf(printed),
      layers: layersOf(raw, found.on),
      checks,
      differs,
      guesses,
    });
  }

  // 6. The whole of it.
  // Something outside may reach further: a terrace, the edge of a plot.
  const all = boxOf([...walls, ...glass].flatMap(cornersOf).concat(garden.areas.flatMap((a) => a.points), garden.lines.flatMap((l) => l.points), walls.length ? [] : [...things, ...trees].map((t) => t.at)));
  const zero: Point = [Math.round(all[0] * 10) / 10, Math.round(all[1] * 10) / 10];
  const place = ([x, y]: Point): Point => [m(x - zero[0]), m(y - zero[1])];

  for (const { axis, a, b, row, value } of astray.slice(0, 20)) {
    differs.push(`${axis === 0 ? 'Across' : 'Down'} the sheet ${say(value)} cm is printed along a line of ${say(b - a)} cm, at ${place(axis === 0 ? [(a + b) / 2, row] : [row, (a + b) / 2]).join(', ')}.`);
  }

  const said = drawn.texts.map((t) => t.text);
  const ceiling = heightNote(said, CEILING_NOTE, 2, 6);
  const sill = heightNote(said, SILL_NOTE, 0.2, 2);
  if (walls.length) guesses.push(ceiling ? `The ceiling is ${ceiling} m high, by a note on the sheet.` : `Walls are ${CEILING} m high: the drawing does not say, and that is usual for a home.`);

  const seen = openingsOf(walls, glass, drawn, isWall, rooms, { sill, guesses });
  const reading = empty(raw, {
    scale: how,
    size: [m(all[2] - all[0]), m(all[3] - all[1])],
    ceiling: ceiling ?? CEILING,
    walls: seen.map(({ wall, openings, front }, i): PlanWall => {
      const o = (wall.lo + wall.hi) / 2;
      return {
        id: `w${i + 1}`,
        name: front ? `Glass front ${i + 1}` : `Wall ${i + 1}`,
        from: place(placeOf(wall.turn, wall.from, o)),
        to: place(placeOf(wall.turn, wall.to, o)),
        width: m(thickness(wall)),
        height: ceiling ?? CEILING,
        guessed: !ceiling,
        openings: openings.map((each, j) => ({ ...each, id: `w${i + 1}-${each.kind}${openings.length > 1 ? `-${j + 1}` : ''}` })),
      };
    }),
    areas: [
      ...rooms.map((r, i): PlanArea => ({ id: `room-${i + 1}`, name: r.name || `Room ${i + 1}`, corners: simplified(r.ring, true, 0.05).points.map(place), area: r2(r.area), ...(r.printed !== undefined ? { printed: r.printed } : {}) })),
      ...garden.areas.map((a, i): PlanArea => ({ id: `area-${i + 1}`, name: a.name || `Area ${i + 1}`, corners: a.points.map(place), area: r2(a.size), ...(a.printed !== undefined ? { printed: a.printed } : {}), ...(a.color ? { color: a.color } : {}) })),
    ],
    lines: garden.lines.map((l, i) => ({ id: `${l.hedge ? 'hedge' : 'fence'}-${i + 1}`, name: `${l.hedge ? 'Hedge' : 'Fence'} ${i + 1}`, corners: l.points.map(place), width: l.hedge ? 0.6 : 0.05, height: l.hedge ? HEDGE : (heightNote(said, FENCE_NOTE, 0.4, 3) ?? FENCE) })),
    things: [...things, ...trees].map((t, i) => ({ id: `${t.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'thing'}-${i + 1}`.slice(0, 60), name: t.name, kind: t.kind, at: place(t.at), turn: t.turn, size: [m(t.size[0]), m(t.size[1]), m(t.size[2])] })),
    marks: marks.map((mark) => `${mark.what} at ${place(mark.at).join(', ')}: ${mark.does}`),
    texts: notes(drawn.texts, zero, rooms.map((r) => r.name).concat(garden.areas.map((a) => a.name ?? ''))),
    lengths: [],
    checks,
    differs,
    guesses,
    layers: layersOf(raw, found.on),
    origin: { x: m(corner[0] + zero[0]), z: m(corner[1] + zero[1]), turn: 0, level: 0 },
  });
  if (reading.lines.length) guesses.push(`Fences are ${FENCE} m high and hedges ${HEDGE} m, where no note says: the plan is seen from above.`);
  if (several) reading.plans = plans.map((p) => boxOf(p.flatMap(cornersOf))).map((b): Point => [m(b[2] - b[0]), m(b[3] - b[1])]);
  else if (plans.length > 1) guesses.push(`There are ${plans.length} plans on this sheet, storeys side by side perhaps. All of them are in the reading, where they are drawn; take out the ones that are not needed.`);
  if (raw.unread) guesses.push(`${plural(Object.values(raw.unread).reduce((a, b) => a + b, 0), 'object')} of another program could not be read, on ${Object.keys(raw.unread).slice(0, 5).map(quote).join(', ')}. A DXF or PDF of the same drawing has them as plain lines.`);
  return reading;
}

/** What the marks somebody drew over the plan do to its walls. Closing and opening are done to `walls` as they are. */
function markWalls(marks: Drawn['marks'], walls: Wall[], guesses: string[]): { what: string; at: Point; does: string }[] {
  const out: { what: string; at: Point; does: string }[] = [];
  for (const { kind, fill, stroke, text, box, points } of marks) {
    const [wide, high] = [box[2] - box[0], box[3] - box[1]];
    const color = fill ?? stroke;
    const named = !color ? '' : lightness(color) < 0.2 ? 'black ' : lightness(color) > 0.85 ? 'white ' : `${color} `;
    const shape = kind === 'Line' ? 'line' : kind === 'FreeText' ? 'note' : kind === 'Square' ? 'box' : kind.toLowerCase();
    const size = points ? `${say(Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]))} cm long` : `${say(wide)} × ${say(high)} cm`;
    const what = `A ${named}${shape}${text ? ` that says ${quote(text)}` : ''}, ${size},`;
    const at = middle(box);
    let does = 'left for you to say what it means.';
    if (fill && (kind === 'Square' || kind === 'Polygon')) {
      const paint = lightness(fill);
      for (const w of walls) {
        const own = boxOf(cornersOf(w));
        const over = both(own, box);
        if (!over || (over[2] - over[0]) * (over[3] - over[1]) < 0.3 * Math.min(wide * high, (own[2] - own[0]) * (own[3] - own[1]))) continue;
        const span = ([[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]] as Point[]).map((p) => alongOf(w.turn, p));
        const [from, to] = [Math.max(w.from, Math.min(...span)), Math.min(w.to, Math.max(...span))];
        const gap = gapsOf(w).find(([a, b]) => Math.min(b, to) - Math.max(a, from) > (b - a) * 0.4);
        if (paint < 0.35 && gap) {
          w.solid = merged([...w.solid, [gap[0] - 0.5, gap[1] + 0.5]]);
          does = `it closes the opening of ${say(gap[1] - gap[0])} cm under it. It was closed.`;
          guesses.push(`A ${named}box drawn over the plan closes an opening of ${say(gap[1] - gap[0])} cm.`);
        } else if (paint > 0.65 && to - from >= 30) {
          const [a, b] = gap ? [Math.min(gap[0], from), Math.max(gap[1], to)] : [from, to];
          const [start, end] = [Math.round(a), Math.round(b)];
          w.solid = w.solid.flatMap(([p, q]): Span[] => [[p, Math.min(q, start)], [Math.max(p, end), q]].filter(([x, y]) => y - x > 0.5) as Span[]);
          (w.marked ??= []).push({ now: [start, end], was: gap ?? null });
          does = gap ? `it widens the opening of ${say(gap[1] - gap[0])} cm under it to ${say(end - start)} cm. It was widened.` : `it opens the wall for ${say(end - start)} cm. It was opened.`;
          guesses.push(`A ${named}box drawn over the plan makes an opening ${say(end - start)} cm wide.`);
        }
        break;
      }
    }
    out.push({ what, at, does });
  }
  return out;
}

interface Room {
  ring: Point[];
  /** m² */
  area: number;
  name: string;
  printed?: number;
}

const linesOf = (texts: Drawn['texts']) => texts.flatMap((t) => t.text.split('\n').map((text) => ({ text: text.trim(), mid: t.mid })));

/**
 * What is written in rooms. A bare "24.87" is an area where the lengths are whole numbers and some
 * room is just that size, else it may be metres. Names count only where no areas are printed.
 */
function labelsOf(drawn: Drawn, walls: readonly Wall[], printed: readonly Printed[], between: Between): Label[] {
  const read = linesOf(drawn.texts).flatMap(({ text, mid }) => {
    const area = readArea(text);
    return area && area.value >= 0.5 && area.value < 500 ? [{ mid, ...area }] : [];
  });
  const whole = printed.filter((p) => Number.isInteger(p.value)).length >= printed.length * 0.6;
  const spaces = between(walls);
  const fits = read.filter(({ mid, value, sure }) => !sure && spaces.some((s) => inside(mid, s.ring) && Math.abs(value / (s.area / 10_000) - 1) < 0.015)).length;
  const areas = read.filter((a) => a.sure || (whole && fits >= 2));
  if (areas.length) return areas.map(({ mid, value }) => ({ mid, value }));
  const box = boxOf(walls.flatMap(cornersOf));
  return linesOf(drawn.texts).filter(({ text, mid }) => isName(text) && !/\d/.test(text) && mid[0] > box[0] && mid[0] < box[2] && mid[1] > box[1] && mid[1] < box[3]).map(({ mid }) => ({ mid }));
}

/** Codes with a number in them that name things and no rooms: where one stands in several places, all of its family do (`D-04`, `D-05`). */
function codesOfThings(texts: readonly string[]): (text: string) => boolean {
  const family = (text: string) => text.replace(/\d+/g, '#');
  const seen = new Set<string>();
  const families = new Set<string>();
  for (const text of texts) {
    if (!/\d/.test(text)) continue;
    if (seen.has(text)) families.add(family(text));
    seen.add(text);
  }
  return (text) => /\d/.test(text) && families.has(family(text));
}

/** Closed spaces with the names and areas written in them. `walls`: there are walls enough to close some. */
function roomsOf(spaces: { ring: Point[]; area: number }[], drawn: Drawn, labels: readonly Label[], walls: boolean, differs: string[], guesses: string[]): Room[] {
  const lines = linesOf(drawn.texts);
  const isCode = codesOfThings(lines.map((l) => l.text));
  const sorted = [...spaces].sort((a, b) => b.area - a.area);
  const inner = [...sorted].reverse();
  /** What stands in each: in a room that stands free inside another, it is the inner one's. */
  const within = <T extends { mid: Point }>(things: readonly T[]) => {
    const homes = things.map(({ mid }) => inner.find((s) => inside(mid, s.ring)));
    return { of: (space: (typeof sorted)[number]) => things.filter((_, i) => homes[i] === space), outside: things.filter((_, i) => !homes[i]) };
  };
  const names = within(lines.filter(({ text }) => isName(text) && !isCode(text)));
  const values = within(labels.filter((l): l is Required<Label> => l.value !== undefined));
  const rooms = sorted.map((space): Room => {
    const { ring, area } = space;
    const size = area / 10_000;
    const [own, areas] = [names.of(space), values.of(space)];
    /** The name nearest a place. A code with digits in it is a room's number, and only stands in for a name. */
    const far = (name: (typeof own)[number], mid: Point) => Math.hypot(name.mid[0] - mid[0], name.mid[1] - mid[1]) + (/\d/.test(name.text) ? 1000 : 0);
    const nameAt = (mid: Point) => [...own].sort((p, q) => far(p, mid) - far(q, mid))[0]?.text;
    if (areas.length > 1) {
      const all = [...new Set(areas.map((a) => nameAt(a.mid)).filter((n): n is string => !!n))];
      const sum = areas.reduce((total, a) => total + a.value, 0);
      guesses.push(`${all.length > 1 ? all.map(quote).join(', ') : `${areas.length} rooms`} are open to each other: no wall between them, so they are one floor of ${r2(size)} m² (${r2(sum)} m² printed together).`);
      return { ring, area: size, name: all.slice(0, 4).join(', ') };
    }
    return { ring, area: size, name: nameAt(areas[0]?.mid ?? innerPoint(ring)) ?? '', ...(areas[0] ? { printed: areas[0].value } : {}) };
  });
  const open = values.outside;
  if (walls && open.length) differs.push(`${plural(open.length, 'printed area')} (${open.slice(0, 8).map((a) => `${a.value} m²`).join(', ')}) ${open.length === 1 ? 'is' : 'are'} not in a closed room: that room is open to the outside in the drawing, or a wall was not seen.`);
  return rooms;
}

interface Seen {
  wall: Wall;
  front?: boolean;
  openings: Omit<PlanOpening, 'id'>[];
}

function openingsOf(walls: readonly Wall[], glass: readonly Wall[], drawn: Drawn, isWall: (layer: string | undefined) => boolean, rooms: readonly Room[], { sill, guesses }: { sill: number | null; guesses: string[] }): Seen[] {
  // The largest come first, and one may stand inside another.
  const inner = [...rooms].reverse();
  const roomAt = (p: Point) => inner.find((r) => inside(p, r.ring));
  const strokes = strokesOf(drawn);
  const blocks = drawn.blocks.filter((b) => b.corners.length).map((b) => ({ ...b, mid: middle(boxOf(b.corners)) }));
  const counts = { door: 0, window: 0, gate: 0, gap: 0 };
  let doubles = 0;
  let hung = 0;
  const heights = new Set<string>();
  const seen = walls.map((wall): Seen => {
    const mid = (wall.from + wall.to) / 2;
    return {
      wall,
      openings: gapsOf(wall).map((gap) => {
        const wide = gap[1] - gap[0];
        const at = (gap[0] + gap[1]) / 2;
        // What was drawn there before somebody made it wider says what it is.
        const marked = wall.marked?.find((each) => Math.abs(each.now[0] - gap[0]) < 3 && Math.abs(each.now[1] - gap[1]) < 3);
        const [from, to] = marked?.was ?? gap;
        const [front, back] = [roomAt(placeOf(wall.turn, at, wall.hi + 8)), roomAt(placeOf(wall.turn, at, wall.lo - 8))];
        const outside = rooms.length > 0 && (!front || !back);
        const door = swing(strokes, wall, [from, to]);
        const lines = panes(drawn, isWall, wall, [from, to]);
        const over = blocks.filter((b) => {
          const [s, o] = [alongOf(wall.turn, b.mid), acrossOf(wall.turn, b.mid)];
          return s > from && s < to && o > wall.lo - wide && o < wall.hi + wide;
        });
        const said = (what: RegExp) => over.some((b) => says(what, b.layer, b.name));
        const kind: KubiOpening =
          (door || said(DOORISH)) && wide < 220 ? 'door' : wide >= 200 && outside && (said(DOORISH) || (!said(WINDOWISH) && (lines <= 1 || GARAGE.test((front ?? back)?.name ?? '')))) ? 'gate' : said(WINDOWISH) || lines >= (outside || !rooms.length ? 2 : 3) || (marked && !marked.was && outside) ? 'window' : 'gap';
        counts[kind]++;
        const label = `${kind[0].toUpperCase()}${kind.slice(1)} ${counts[kind]}`;
        const base = { name: label, kind, at: m(at - mid), width: m(wide) };
        if (door && door !== 'both') hung++;
        if (door === 'both') doubles++;
        if (kind !== 'window') return { ...base, sill: 0, height: kind === 'gate' ? 2.2 : DOOR, ...(door && door !== 'both' ? door : {}) };
        const room = front ?? back;
        // Down to the floor where it is wide enough to walk out of; high up over a bath; over a worktop in between.
        const usual = wide >= 180 ? 0 : BATH.test(room?.name ?? '') || wide <= 50 ? 1.2 : KITCHEN.test(room?.name ?? '') ? 1.1 : 0.9;
        const low = sill !== null && usual > 0 ? sill : usual;
        heights.add(`${low}`);
        return { ...base, sill: low, height: r2(WINDOW_HEAD - low) };
      }),
    };
  });
  for (const wall of glass) {
    counts.window++;
    const long = wall.to - wall.from;
    seen.push({ wall: { ...wall, lo: (wall.lo + wall.hi) / 2 - 3, hi: (wall.lo + wall.hi) / 2 + 3 }, front: true, openings: [{ name: `Window ${counts.window}`, kind: 'window', at: 0, width: m(long - 12), sill: 0, height: WINDOW_HEAD }] });
  }
  if (glass.length) guesses.push(`${plural(glass.length, 'line')} from wall to wall with a room behind ${glass.length === 1 ? 'it was' : 'them were'} taken for a front of glass, 6 cm thick.`);
  if (hung) guesses.push(`Doors are ${DOOR} m high, the usual. ${plural(hung, 'door')} ${hung === 1 ? 'has its' : 'have their'} hinge and swing from the arc in the drawing.`);
  else if (counts.door) guesses.push(`Doors are ${DOOR} m high, the usual. No arc says which way they open.`);
  if (doubles) guesses.push(`${plural(doubles, 'double door')}: drawn as one opening.`);
  if (counts.window) guesses.push(`Windows end ${WINDOW_HEAD} m above the floor. Those 180 cm and wider start at the floor, others at 0.9 m, over a kitchen's worktop at 1.1 m, in a bathroom or very narrow ones at 1.2 m${sill !== null ? `; a note on the sheet gives ${sill} m` : ''}. The drawing is seen from above and does not show it.`);
  if (counts.gap) guesses.push(`${plural(counts.gap, 'opening')} ${counts.gap === 1 ? 'has' : 'have'} neither a door nor a window drawn in ${counts.gap === 1 ? 'it' : 'them'}: open, ${DOOR} m high.`);
  if (counts.gate) guesses.push(`${plural(counts.gate, 'wide opening')} to the outside with no window drawn in ${counts.gate === 1 ? 'it was' : 'them were'} taken for a gate, 2.2 m high.`);
  return seen;
}

/** A closed outline as the circle it is, or null. */
function asCircle(points: readonly Point[]): { at: Point; r: number } | null {
  const box = boxOf(points);
  const at = middle(box);
  const r = (box[2] - box[0] + box[3] - box[1]) / 4;
  return points.length >= 12 && points.every((p) => Math.abs(Math.hypot(p[0] - at[0], p[1] - at[1]) / r - 1) < 0.12) ? { at, r } : null;
}

/**
 * Closed outlines outside the building that have a name or a colour, and fences and hedges. `round`: circles
 * nobody wrote in, which are trees rather. `page`: a PDF's, and how wide its margin may be.
 */
function gardenOf(drawn: Drawn, walls: readonly Wall[], rooms: readonly Point[][], isWall: (layer: string | undefined) => boolean, guesses: string[], page?: Page) {
  const house = walls.map(cornersOf);
  const indoors = (p: Point) => rooms.some((r) => inside(p, r)) || house.some((h) => inside(p, h));
  const shapes = [
    ...drawn.fills.filter((f) => f.block === undefined && lightness(f.color) < 0.985).map((f) => ({ points: shown(f.parts[0], f.clip), color: f.color === 'pattern' ? undefined : f.color, layer: f.layer })),
    ...drawn.rings.filter((r) => r.block === undefined).map((r) => ({ points: shown(r.points, r.clip), color: undefined, layer: r.layer })),
  ]
    .filter((s) => !isWall(s.layer) && !(s.layer && (PAPER.test(s.layer) || FENCEISH.test(s.layer) || HEDGEISH.test(s.layer))))
    .map((s) => ({ ...s, size: areaOf(s.points) / 10_000 }))
    .filter((s) => s.size >= 1 && s.size < 1_000_000)
    .sort((a, b) => b.size - a.size);
  // The frame of the sheet is no area: a box along the edges of the page, or in a CAD file one as long
  // for its width as paper is, with most of the drawing in it.
  let frame: Box | undefined;
  for (let i = 0; i < Math.min(4, shapes.length); ) {
    const box = boxOf(shapes[i].points);
    const sides = [box[2] - box[0], box[3] - box[1]].sort((a, b) => a - b);
    const others = [...shapes.filter((_, j) => j !== i).map((s) => s.points[0]), ...drawn.texts.map((t) => t.mid)];
    const within = others.filter((p) => p[0] > box[0] && p[0] < box[2] && p[1] > box[1] && p[1] < box[3]).length;
    const isFrame = page
      ? box.every((v, side) => Math.abs(v - page.box[side]) < page.edge)
      : Math.abs(sides[1] / sides[0] / Math.SQRT2 - 1) < 0.01 && others.length >= 6 && within > others.length * 0.6;
    if (isFrame && !shapes[i].color && isBox(shapes[i].points, 5)) {
      shapes.splice(i, 1);
      frame = box;
    } else i++;
  }
  // The innermost outline a text is in is the one it names; and so is the same one drawn over it.
  const small = shapes.map((shape) => ({ shape, box: boxOf(shape.points), texts: [] as Drawn['texts'] })).reverse();
  const textsIn = new Map(small.map(({ shape, texts }) => [shape, texts]));
  for (const text of drawn.texts) {
    const [x, y] = text.mid;
    let least = Infinity;
    for (const { shape, box, texts } of small) {
      if (shape.size * 0.98 > least) break;
      if (x < box[0] || x > box[2] || y < box[1] || y > box[3] || !inside(text.mid, shape.points)) continue;
      least = Math.min(least, shape.size);
      texts.push(text);
    }
  }
  // Nor is a table or a legend: a box with little but text in it.
  const isTable = ({ points, color }: (typeof shapes)[number]) => {
    if (color || !isBox(points, 5)) return false;
    const box = boxOf(points);
    const within = (q: Point) => q[0] > box[0] && q[0] < box[2] && q[1] > box[1] && q[1] < box[3];
    return drawn.texts.filter((t) => within(t.mid)).length >= 10 && !drawn.circles.some((c) => within(c.at)) && !shapes.some((s) => s.points !== points && s.points.every(within));
  };
  const { cells, tables: drawnInCells } = cellsOf(
    shapes.filter((s) => !s.color && isBox(s.points, 5)).map((s) => ({ shape: s, box: boxOf(s.points), texts: textsIn.get(s)! })),
    frame ? { box: frame, edge: page ? page.edge / 15 : (frame[2] - frame[0]) / 200 } : page,
    frame ? 1 : 2,
    page ? page.edge / 30 : 5,
  );
  let tables = drawnInCells;
  /** How far outlines with more corners than a drawing takes are from what they were, cm. */
  const off: number[] = [];
  const drawnAs = (points: readonly Point[], closed = true) => {
    const simple = simplified(points, closed);
    if (simple.off > 0.5) off.push(simple.off);
    return simple.points;
  };
  const round: { at: Point; r: number }[] = [];
  const areas: { points: Point[]; name?: string; color?: string; printed?: number; size: number }[] = [];
  for (const shape of shapes) {
    const { points, color, size, layer } = shape;
    if (areas.length >= 150) break;
    if (cells.has(shape)) continue;
    const box = boxOf(points);
    const same = areas.find((a) => Math.abs(a.size / size - 1) < 0.01 && boxOf(a.points).every((v, i) => Math.abs(v - box[i]) < 5));
    if (same) {
      same.color ??= color;
      continue;
    }
    if (indoors(innerPoint(points))) continue;
    if (isTable(shape)) {
      tables++;
      continue;
    }
    const lines = textsIn.get(shape)!.flatMap((t) => t.text.split('\n').map((l) => l.trim()));
    const name = lines.find(isName) ?? (layer && !/^\d*$/.test(layer) ? layer : undefined);
    const printed = lines.map(readArea).find((a) => a && (a.sure || Math.abs(a.value / size - 1) < 0.05))?.value;
    const circle = !lines.some(isName) && printed === undefined ? asCircle(points) : null;
    if (circle) {
      round.push(circle);
      continue;
    }
    // Beside a house only what is named or coloured is a terrace or a bed; the rest is how something is drawn.
    if (walls.length && !lines.some(isName) && printed === undefined && !color) continue;
    areas.push({ points: drawnAs(points), size, ...(name ? { name } : {}), ...(color ? { color } : {}), ...(printed !== undefined ? { printed } : {}) });
  }
  const lines = [...new Set(drawn.lines.map((l) => l.layer ?? '').filter((l) => FENCEISH.test(l) || HEDGEISH.test(l)))].flatMap((layer) => chains(drawn.lines.filter((l) => l.layer === layer)).map((points) => ({ points: drawnAs(points, false), hedge: HEDGEISH.test(layer) })));
  if (off.length) guesses.push(`${plural(off.length, 'outline')} with more corners than a drawing takes ${off.length === 1 ? 'is' : 'are'} drawn simpler, to within ${say(Math.max(...off))} cm.`);
  if (tables) guesses.push(`${plural(tables, 'box', 'boxes')} full of text ${tables === 1 ? 'was taken for a table or a legend' : 'were taken for tables and legends'}, and left out.`);
  return { areas, round, lines: lines.slice(0, 100) };
}

/**
 * The cells of tables among straight boxes. A cell is hardly higher than what is written in it, and shares a side with the
 * next one; a bed or a terrace may be as small, but stands by itself. With little in them they are a title block where
 * they hang on so many `sides` of `border`, or one box in its corner; then what is beside them belongs to it. `give`: how
 * near is beside.
 */
function cellsOf<T extends object>(boxes: readonly { shape: T; box: Box; texts: Drawn['texts'] }[], border: Page | undefined, sides: number, give: number): { cells: Set<T>; tables: number } {
  const sizeOf = ([x0, y0, x1, y1]: Box) => (x1 - x0) * (y1 - y0);
  const beside = (a: Box, b: Box) => {
    const [x, y] = [0, 1].map((axis) => Math.min(a[axis + 2], b[axis + 2]) - Math.max(a[axis], b[axis]));
    return (Math.abs(x) <= give && y > give) || (Math.abs(y) <= give && x > give);
  };
  const cells = new Set<T>();
  let tables = 0;
  const left = new Set(boxes.filter(({ box, texts }) => texts.reduce((high, t) => high + t.text.split('\n').length * t.size * 1.6, 0) > (box[3] - box[1]) * 0.3));
  for (const first of left) {
    const table = [first];
    // It grows while it is walked through.
    for (const cell of table) for (const other of left) if (!table.includes(other) && beside(cell.box, other.box)) table.push(other);
    table.forEach((cell) => left.delete(cell));
    const whole = boxOf(table.flatMap(({ box: [x0, y0, x1, y1] }): Point[] => [[x0, y0], [x1, y1]]));
    const words = table.reduce((sum, { texts }) => sum + texts.length, 0);
    const on = border ? whole.filter((v, side) => Math.abs(v - border.box[side]) <= border.edge).length : 0;
    const isTitle = table.length > 1 ? on >= sides : on >= 2 && words >= 3;
    if (!isTitle && (table.length < 2 || words < 10)) continue;
    if (isTitle) for (const cell of table) for (const other of boxes) if (!table.includes(other) && beside(cell.box, other.box) && sizeOf(other.box) < sizeOf(whole) * 2) table.push(other);
    table.forEach(({ shape }) => cells.add(shape));
    tables++;
  }
  return { cells, tables };
}

/** Strokes that follow each other as lines with corners. */
function chains(lines: readonly { a: Point; b: Point }[]): Point[][] {
  const out: Point[][] = [];
  for (const { a, b } of lines.slice(0, 5000)) {
    const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 2;
    const chain = out.find((c) => near(c.at(-1)!, a) || near(c.at(-1)!, b));
    if (chain) chain.push(near(chain.at(-1)!, a) ? b : a);
    else out.push([a, b]);
  }
  return out.filter((c) => c.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - c[i - 1][0], p[1] - c[i - 1][1]) : 0), 0) >= 100);
}

interface Thing {
  name: string;
  kind: PlanThing['kind'];
  at: Point;
  turn: number;
  size: [number, number, number];
}

/** CAD blocks that are things: a bath, a bed, a car, with their place, turn and size. */
function thingsOf(drawn: Drawn, raw: RawPlan, isWall: (layer: string | undefined) => boolean, guesses: string[]): Thing[] {
  if (raw.format === 'pdf') return [];
  const times = new Map<string, number>();
  for (const b of drawn.blocks) times.set(b.name, (times.get(b.name) ?? 0) + 1);
  const other = new Map<string, number>();
  const out: Thing[] = [];
  for (const { name, layer, corners } of drawn.blocks) {
    if (!corners.length || isWall(layer) || PAPER.test(layer) || says(DOORISH, layer, name) || says(WINDOWISH, layer, name)) continue;
    const [wide, deep] = [Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]), Math.hypot(corners[2][0] - corners[1][0], corners[2][1] - corners[1][1])];
    if (Math.max(wide, deep) < 15 || Math.max(wide, deep) > 1500) continue;
    // What it is called before what its layer is: a chair may be on one for plants.
    const known = THINGS.find((t) => says(t.is, name)) ?? THINGS.find((t) => says(t.is, layer));
    // Many of one small sign are points somebody measured, not furniture.
    if (!known || (times.get(name)! > 60 && known.name !== 'Tree')) {
      other.set(name, (other.get(name) ?? 0) + 1);
      continue;
    }
    if (out.length >= 300) break;
    const turn = Math.atan2(-(corners[1][1] - corners[0][1]), corners[1][0] - corners[0][0]);
    const high = known.name === 'Tree' ? Math.max(wide, deep) * 1.2 : known.height * 100;
    out.push({ name: known.name, kind: known.kind ?? 'box', at: middle(boxOf(corners)), turn: Math.round((turn * 180) / Math.PI), size: [wide, high, deep] });
  }
  if (out.length) guesses.push(`${plural(out.length, 'thing')} of the drawing ${out.length === 1 ? 'is a plain shape' : 'are plain shapes'} of its size and place, at the usual height for what ${out.length === 1 ? 'it is' : 'each is'}.`);
  if (other.size) guesses.push(`${plural([...other.values()].reduce((a, b) => a + b, 0), 'symbol')} (${plural(other.size, 'kind')}) could not be told what ${other.size === 1 ? 'it is' : 'they are'} and ${other.size === 1 ? 'was' : 'were'} left out.`);
  return out;
}

/** Round shapes in a garden, as wide as a tree's crown. `outlines`: the ones that are no circles of a CAD file. */
function treesOf(drawn: Drawn, outlines: readonly { at: Point; r: number }[], house: boolean, rooms: readonly Point[][]): Thing[] {
  const round: { at: Point; r: number; layer?: string }[] = [...drawn.circles.filter((c) => c.block === undefined && !(c.layer && PAPER.test(c.layer))), ...outlines].filter(
    (c) => c.r >= 40 && c.r <= 900 && !rooms.some((ring) => inside(c.at, ring)),
  );
  // In a house's plan a circle is as likely a number's bubble or a turning circle.
  if (house && !round.some((c) => says(TREEISH, c.layer))) return [];
  const out: Thing[] = [];
  for (const { at, r } of round.sort((a, b) => b.r - a.r)) {
    if (out.length >= 300) break;
    if (out.some((t) => Math.hypot(t.at[0] - at[0], t.at[1] - at[1]) < Math.min(20, r * 0.3))) continue;
    out.push({ name: 'Tree', kind: 'sphere', at, turn: 0, size: [r * 2, r * 2.4, r * 2] });
  }
  return out;
}

const layersOf = (raw: RawPlan, on: readonly string[]): PlanReading['layers'] =>
  [
    ...Object.entries(raw.layers).map(([name, count]) => ({ name, count, walls: on.includes(name) })),
    ...Object.entries(raw.hidden).map(([name, count]) => ({ name, count, walls: false, hidden: true })),
  ]
    .sort((a, b) => b.count - a.count)
    .slice(0, 60);

const lengthsOf = (printed: readonly Printed[]) => printed.slice(0, 200).map((p) => `${say(p.value)} cm ${p.axis === 0 ? 'across' : 'down'}`);

/** What is written on the drawing and is no dimension and no room's name: notes an agent may need. */
function notes(texts: Drawn['texts'], zero: Point, used: readonly string[] = []): { text: string; at: Point }[] {
  const seen = new Set(used.flatMap((u) => u.split(', ')));
  return texts
    .filter(({ text }) => !readLength(text) && !readArea(text) && (text.match(/\p{L}/gu)?.length ?? 0) >= 2)
    .flatMap(({ text, mid }) => {
      const line = text.replace(/\s+/g, ' ').slice(0, 160);
      if (seen.has(line)) return [];
      seen.add(line);
      return [{ text: line, at: [m(mid[0] - zero[0]), m(mid[1] - zero[1])] as Point }];
    })
    .slice(0, 120);
}
