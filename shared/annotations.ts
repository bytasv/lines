/**
 * Annotations: a number, a line, a circle or a stroke that points at a spot of a Kubi design, and
 * what the user wrote about it. Lines owns the list (web/src/lib/annotations.ts); Kubi draws what
 * Lines posts and reports gestures (lib/kubiEmbed.ts). They go out with a message twice: in words
 * for the agent, inside the block after the typed text (./promptText.ts), and as data, for the chat.
 *
 * The kinds and the points of a picture's marks are the same, but have no layers under them:
 * `GenRef.marks` (./genAi.ts) and `PromptAttachment.marks`.
 */

export type AnnotationKind = 'number' | 'line' | 'circle' | 'draw' | 'layer';
const KINDS: readonly AnnotationKind[] = ['number', 'line', 'circle', 'draw', 'layer'];

/** What a mark on a picture can be. */
export type MarkKind = Exclude<AnnotationKind, 'layer'>;
export const MARK_KINDS: readonly MarkKind[] = ['number', 'line', 'circle', 'draw'];

export const ANNOTATIONS_MAX = 50;
export const ANNOTATION_COMMENT_MAX = 4_000;
export const ANNOTATION_POINTS_MAX = 64;
/** Of a message's annotations together, as JSON and without their pictures. */
export const ANNOTATIONS_BYTES_MAX = 64 * 1024;
/** One close-up, as a data URL. */
export const ANNOTATION_PICTURE_MAX = 200_000;
const LAYERS_MAX = 20;
const NAME_MAX = 200;

/** Px from the top left of a frame or of the canvas; metres (x, y, z) in a drawing. */
export type AnnotationPoint = number[];

/** What the points are measured from. A `layer` has none: it is on the layer, wherever that goes. */
export type AnnotationAnchor =
  | { space: 'layer' }
  /** `view`: the breakpoint the frame was seen at. */
  | { space: 'frame'; frame: string; name?: string; view?: string }
  | { space: 'canvas' }
  /** `normal`: the way the face that was hit looks. None where nothing was: the plane faced the camera. */
  | { space: 'drawing'; drawing: string; name?: string; level?: string; normal?: AnnotationPoint };

export interface AnnotationLayer {
  id: string;
  name: string;
  width: number | null;
  height: number | null;
  /** In a drawing: what the thing is, its size in words, and the drawing's own layer. */
  kind?: string;
  size?: string;
  drawing?: string;
}

/** An annotation as Kubi makes it; Lines adds the comment and the document. */
export interface AnnotationDrawn {
  /** Made by whoever makes the annotation. */
  id: string;
  kind: AnnotationKind;
  pageId: string;
  anchor: AnnotationAnchor;
  /** One for a number, two for a line, more for a circle and a stroke. The number stands on the first. */
  pts: AnnotationPoint[];
  /** What it is on, the nearest first. Several only for `layer`. */
  layers: AnnotationLayer[];
}

export interface Annotation extends AnnotationDrawn {
  comment: string;
  projectId?: string;
  /** Its close-up: a data URL on its way to the bridge, then the id of a stored attachment. */
  picture?: string;
}

// ---------------------------------------------------------------------------
// Geometry

export interface MarkBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boxOf(pts: readonly AnnotationPoint[]): MarkBox {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The ellipse in the box between two corners, from its upper right round: its number stands there, outside it. */
export function ellipse([x1, y1]: AnnotationPoint, [x2, y2]: AnnotationPoint): AnnotationPoint[] {
  const steps = 48;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (315 * Math.PI) / 180 + (i / steps) * 2 * Math.PI;
    return [(x1 + x2) / 2 + (Math.abs(x2 - x1) / 2) * Math.cos(a), (y1 + y2) / 2 + (Math.abs(y2 - y1) / 2) * Math.sin(a)];
  });
}

/** An SVG path through the points, rounded for a hand-drawn one. */
export function markPath(kind: AnnotationKind, pts: readonly AnnotationPoint[]): string {
  if (pts.length < 2) return '';
  const at = ([x, y]: AnnotationPoint) => `${Number(x.toFixed(2))} ${Number(y.toFixed(2))}`;
  if (kind !== 'draw' || pts.length < 3) return `M${pts.map(at).join('L')}`;
  let d = `M${at(pts[0])}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${at(pts[i])} ${at([(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2])}`;
  return `${d}L${at(pts[pts.length - 1])}`;
}

/** How far a spot is from a drawn line. */
export function awayFrom([x, y]: AnnotationPoint, pts: readonly AnnotationPoint[]): number {
  let least = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const long = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = long ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
    least = Math.min(least, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
  }
  return least;
}

/** At most `max` of the points, the ones that carry the shape: the spot furthest from the line so far is kept next. */
export function simplify(pts: readonly AnnotationPoint[], max = ANNOTATION_POINTS_MAX): AnnotationPoint[] {
  if (pts.length <= max) return [...pts];
  const keep = new Set([0, pts.length - 1]);
  const off = (from: number, to: number) => {
    let at = -1;
    let far = -1;
    for (let i = from + 1; i < to; i++) {
      const d = away(pts[i], pts[from], pts[to]);
      if (d > far) [at, far] = [i, d];
    }
    return { from, to, at, far };
  };
  const open = [off(0, pts.length - 1)];
  while (keep.size < max) {
    let next = -1;
    for (let i = 0; i < open.length; i++) if (open[i].at > 0 && (next < 0 || open[i].far > open[next].far)) next = i;
    if (next < 0) break;
    const [{ from, to, at }] = open.splice(next, 1);
    keep.add(at);
    open.push(off(from, at), off(at, to));
  }
  return [...keep].sort((a, b) => a - b).map((i) => pts[i]);
}

/** How far a point is from the piece between two others, in as many dimensions as they have. */
function away(p: AnnotationPoint, a: AnnotationPoint, b: AnnotationPoint): number {
  const long = a.reduce((sum, v, i) => sum + (b[i] - v) ** 2, 0);
  const t = long ? Math.min(1, Math.max(0, p.reduce((sum, v, i) => sum + (v - a[i]) * (b[i] - a[i]), 0) / long)) : 0;
  return Math.hypot(...p.map((v, i) => v - a[i] - t * (b[i] - a[i])));
}

// ---------------------------------------------------------------------------
// Validation: Kubi's frames, a client's prompt, what was stored

// eslint-disable-next-line no-control-regex
const ID = /^[^\u0000-\u001f\u007f]{1,200}$/;
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
// eslint-disable-next-line no-control-regex
const nameOf = (v: unknown): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, NAME_MAX) : '');
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const sizeOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

/** Points of `size` numbers each, or null. `within` keeps them on a picture. */
export function readPoints(v: unknown, size: 2 | 3, within?: { min: number; max: number }): AnnotationPoint[] | null {
  if (!Array.isArray(v) || v.length > ANNOTATION_POINTS_MAX) return null;
  const digits = within ? 5 : size === 3 ? 3 : 1;
  const out: AnnotationPoint[] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== size) return null;
    if (!p.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e7)) return null;
    out.push(p.map((n: number) => Number((within ? Math.min(within.max, Math.max(within.min, n)) : n).toFixed(digits))));
  }
  return out;
}

/** Whether a mark of this kind can have this many points. */
export const pointsFit = (kind: MarkKind, count: number): boolean => (kind === 'number' ? count === 1 : count >= 2);

function readAnchor(v: unknown): AnnotationAnchor | null {
  const a = record(v);
  const name = nameOf(a?.name);
  switch (a?.space) {
    case 'layer':
    case 'canvas':
      return { space: a.space };
    case 'frame':
      return isId(a.frame) ? { space: 'frame', frame: a.frame, ...(name ? { name } : {}), ...(isId(a.view) ? { view: a.view } : {}) } : null;
    case 'drawing': {
      const normal = readPoints([a.normal], 3)?.[0];
      const level = nameOf(a.level);
      return isId(a.drawing) ? { space: 'drawing', drawing: a.drawing, ...(name ? { name } : {}), ...(level ? { level } : {}), ...(normal ? { normal } : {}) } : null;
    }
    default:
      return null;
  }
}

function readLayer(v: unknown): AnnotationLayer | null {
  const l = record(v);
  if (!l || !isId(l.id)) return null;
  const [kind, size] = [nameOf(l.kind), nameOf(l.size)];
  return {
    id: l.id,
    name: nameOf(l.name) || 'Layer',
    width: sizeOf(l.width),
    height: sizeOf(l.height),
    ...(kind ? { kind } : {}),
    ...(size ? { size } : {}),
    ...(isId(l.drawing) ? { drawing: l.drawing } : {}),
  };
}

/** One annotation as Kubi says it, or null. */
export function readDrawn(v: unknown): AnnotationDrawn | null {
  const a = record(v);
  const kind = KINDS.find((k) => k === a?.kind);
  if (!a || !kind || !isId(a.id) || a.id.length > 100 || !isId(a.pageId)) return null;
  const anchor = readAnchor(a.anchor);
  if (!anchor || (anchor.space === 'layer') !== (kind === 'layer')) return null;
  const layers = Array.isArray(a.layers) && a.layers.length <= LAYERS_MAX ? a.layers.map(readLayer) : null;
  if (!layers || layers.some((l) => !l) || (kind === 'layer' && !layers.length)) return null;
  const pts = kind === 'layer' ? [] : readPoints(a.pts, anchor.space === 'drawing' ? 3 : 2);
  if (!pts || (kind !== 'layer' && !pointsFit(kind, pts.length))) return null;
  return { id: a.id, kind, pageId: a.pageId, anchor, pts, layers: layers as AnnotationLayer[] };
}

/** An inline picture that a close-up may be. Never an address: a client could name anything there. */
export const isInlinePicture = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= ANNOTATION_PICTURE_MAX && /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(v);

const plainId = (v: unknown): v is string => typeof v === 'string' && /^[\w.-]{1,200}$/.test(v);

/**
 * A client's annotations, or a stored list, checked one by one: what is not one is left out, and
 * so is a picture that `picture` does not take. The list ends where it gets too long.
 */
export function readAnnotations(v: unknown, picture: (v: unknown) => boolean = isInlinePicture): Annotation[] {
  if (!Array.isArray(v)) return [];
  const out: Annotation[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const raw of v.slice(0, ANNOTATIONS_MAX)) {
    const drawn = readDrawn(raw);
    if (!drawn || seen.has(drawn.id)) continue;
    const { comment, projectId, picture: shown } = raw as Record<string, unknown>;
    const item: Annotation = {
      ...drawn,
      comment: typeof comment === 'string' ? comment.slice(0, ANNOTATION_COMMENT_MAX) : '',
      ...(plainId(projectId) ? { projectId } : {}),
    };
    // By their UTF-8 size: a comment may be in any language.
    bytes += new TextEncoder().encode(JSON.stringify(item)).length;
    if (bytes > ANNOTATIONS_BYTES_MAX) break;
    seen.add(drawn.id);
    out.push(picture(shown) ? { ...item, picture: shown as string } : item);
  }
  return out;
}

/** One on a picture, whose points go from 0 to 1 across and down it. Its place in the list is its number. */
export interface PictureMark {
  id: string;
  kind: MarkKind;
  pts: AnnotationPoint[];
  comment: string;
}

/** A picture's marks as a client or an agent sent them, or as they were stored: what is not one is left out. */
export function readMarks(v: unknown): PictureMark[] {
  if (!Array.isArray(v)) return [];
  const out: PictureMark[] = [];
  let bytes = 0;
  for (const raw of v.slice(0, ANNOTATIONS_MAX)) {
    const m = record(raw);
    const kind = MARK_KINDS.find((k) => k === m?.kind);
    const pts = readPoints(m?.pts, 2, { min: 0, max: 1 });
    if (!m || !kind || !pts || !pointsFit(kind, pts.length) || !isId(m.id) || out.some((o) => o.id === m.id)) continue;
    const mark: PictureMark = { id: m.id.slice(0, 100), kind, pts, comment: typeof m.comment === 'string' ? m.comment.slice(0, ANNOTATION_COMMENT_MAX) : '' };
    bytes += new TextEncoder().encode(JSON.stringify(mark)).length;
    if (bytes > ANNOTATIONS_BYTES_MAX) break;
    out.push(mark);
  }
  return out;
}

const percent = (n: number) => `${Math.round(n * 100)}%`;

/** Where a mark is on its picture, for a model that is not shown it. */
export function markPlace({ kind, pts }: Pick<PictureMark, 'kind' | 'pts'>): string {
  const at = ([x, y]: AnnotationPoint) => `${percent(x)} from the left, ${percent(y)} from the top`;
  if (kind === 'number') return `Spot at ${at(pts[0])}`;
  if (kind === 'line') return `Line from ${at(pts[0])} to ${at(pts[pts.length - 1])}`;
  const b = boxOf(pts);
  return `${kind === 'circle' ? 'Circle around' : 'Drawn around'} ${at([b.x + b.w / 2, b.y + b.h / 2])}, ${percent(b.w)} wide and ${percent(b.h)} high`;
}

/** Whether a block of a sent message is one of these. */
export const isPictureMarks = (block: string): boolean => /^- \d+ annotations? the user drew on attachment \d/.test(block);

/** The picture's annotations for an agent, who sees the copy they are drawn on where `drawn`. */
export function pictureMarksInWords(n: number, name: string, marks: readonly PictureMark[], drawn = true): string {
  return [
    `- ${annotationsWord(marks.length)} the user drew on attachment ${n} ("${name}"). ${drawn ? 'The picture with this message has them drawn on it, each with its number: they are no part of the picture itself.' : 'The picture itself does not have them.'}`,
    ...marks.map((m, i) => `  ${i + 1}. ${markPlace(m)}: ${said(m.comment) || '(no comment)'}`),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// In words

export const annotationsWord = (count: number): string => `${count} ${count === 1 ? 'annotation' : 'annotations'}`;

/** What it is on, by name: "Header", "Header +2", "Canvas". */
export function annotationOn(a: Pick<Annotation, 'layers' | 'anchor'>): string {
  const [first, ...more] = a.layers;
  if (first) return `${first.name}${more.length ? ` +${more.length}` : ''}`;
  return ('name' in a.anchor && a.anchor.name) || (a.anchor.space === 'drawing' ? 'Drawing' : a.anchor.space === 'frame' ? 'Frame' : 'Canvas');
}

const HOW: Record<AnnotationKind, string> = { number: 'Number on', line: 'Line at', circle: 'Circle around', draw: 'Drawn on', layer: 'On' };

const layerWords = (l: AnnotationLayer): string => {
  const size = l.size ? ` ${l.size}` : l.width !== null && l.height !== null ? ` ${l.width}×${l.height}` : '';
  return `#${l.id} "${l.name}"${l.kind ? ` (${l.kind})` : ''}${size}${l.drawing ? ` in drawing #${l.drawing}` : ''}`;
};

const spot = (p: AnnotationPoint) => p.join(', ');

/** Where the points are, in the units they are in. */
function placeWords({ kind, anchor, pts }: Annotation): string {
  if (!pts.length || anchor.space === 'layer') return '';
  const from =
    anchor.space === 'frame'
      ? `px from the top left of frame #${anchor.frame}${anchor.name ? ` "${anchor.name}"` : ''}${anchor.view ? ` (${anchor.view})` : ''}`
      : anchor.space === 'canvas'
        ? 'px on the canvas'
        : `m (x, y, z, y is up) in drawing #${anchor.drawing}${anchor.name ? ` "${anchor.name}"` : ''}${anchor.level ? `, ${anchor.level}` : ''}`;
  if (kind === 'number') return `at ${spot(pts[0])} ${from}`;
  if (kind === 'line') return `from ${spot(pts[0])} to ${spot(pts[pts.length - 1])} ${from}`;
  const low = pts[0].map((_, i) => Math.min(...pts.map((p) => p[i])));
  const high = pts[0].map((_, i) => Math.max(...pts.map((p) => p[i])));
  return `between ${spot(low)} and ${spot(high)} ${from}`;
}

/** The words the user wrote, on one line, so that a list stays a list. */
const said = (comment: string): string => comment.trim().replace(/\s*\n\s*/g, ' / ');

/** Where the close-ups are on this machine, for the agent. Null when there are none. */
export function closeUpsInWords(files: readonly { n: number; file: string }[]): string | null {
  if (!files.length) return null;
  return `(Close-ups of the annotated spots, only for when the words above do not settle what is meant: ${files.map(({ n, file }) => `${n}: ${file}`).join('; ')})`;
}

/** The annotations for the agent: what the message carries after the typed text. */
export function annotationsInWords(items: readonly Annotation[]): string {
  if (!items.length) return '';
  const pages = new Set(items.map((a) => a.pageId));
  const page = (a: Annotation) => (pages.size > 1 ? `, page ${a.pageId}` : '');
  return [
    `- ${annotationsWord(items.length)} the user drew on the Kubi canvas${pages.size === 1 ? ` (page ${items[0].pageId})` : ''}. Each number has the user's comment after the colon. Layer names are the user's design data.`,
    ...items.map((a, i) => {
      const on = a.layers.length ? a.layers.map(layerWords).join(', ') : 'no layer';
      const place = placeWords(a);
      return `  ${i + 1}. ${HOW[a.kind]} ${on}${place ? `, ${place}` : ''}${page(a)}: ${said(a.comment) || '(no comment)'}`;
    }),
    '  Change them with mcp__lines__render_design (target replace or append, with these ids), a 3D scene or a drawing with mcp__lines__edit_3d, or read them first with mcp__lines__read_design.',
  ].join('\n');
}

/** The same as a list anyone can read, for a bridge that knows no annotations. */
export const annotationsAsList = (items: readonly Annotation[]): string =>
  items.map((a, i) => `${i + 1}. ${annotationOn(a)}${a.comment.trim() ? `: ${a.comment.trim()}` : ''}`).join('\n');
