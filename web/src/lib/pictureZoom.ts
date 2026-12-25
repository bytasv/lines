/**
 * A picture full screen under the fingers, worked out as numbers: its size at rest,
 * how far a pinch may take it, and where it may be moved to. `usePictureZoom` draws
 * what is worked out here.
 *
 * Pure on purpose, like `phoneLayers.ts`: no DOM, so the server's node:test runner
 * can exercise it. Points are px from the middle of the stage, the room the picture
 * has.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Where a picture stands: how many times its size at rest, and how far its middle is from the stage's. */
export interface Place extends Point {
  zoom: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Shown whole while that leaves it at least this share of the width it could have. */
const WHOLE_ENOUGH = 0.6;

/**
 * The size a picture has at rest: all of it in sight, and never larger than life. A
 * long page would be too thin to make anything out, so it is as wide as fits instead,
 * and is moved up and down.
 */
export function restSize(picture: Size, stage: Size): Size {
  const across = Math.min(1, stage.width / picture.width);
  const whole = Math.min(across, stage.height / picture.height);
  const scale = whole < across * WHOLE_ENOUGH ? across : whole;
  const px = (v: number) => Math.max(1, Math.round(v * scale));
  return { width: px(picture.width), height: px(picture.height) };
}

/** Where a picture is at rest: in the middle, or from its top when it is taller than the stage. */
export function restPlace(rest: Size, stage: Size): Place {
  return { zoom: 1, x: 0, y: Math.max(0, (rest.height - stage.height) / 2) };
}

/** The most a pinch leaves a picture at: half as large again as life, past which there are no more pixels to see, or twice its size at rest. */
export function maxZoom(picture: Size, rest: Size): number {
  return Math.max(2, (1.5 * picture.width) / rest.width);
}

/** What a double tap zooms to: its real size, where that is a zoom to speak of and not a leap. */
export function tapZoom(picture: Size, rest: Size): number {
  return clamp(picture.width / rest.width, 2, 4);
}

/** Zoomed in, to the eye. */
export function isZoomed({ zoom }: Place): boolean {
  return zoom > 1.01;
}

/** `place` moved back until no edge of the picture has left the stage's without need. */
export function keptIn(place: Place, rest: Size, stage: Size): Place {
  const x = Math.max(0, (rest.width * place.zoom - stage.width) / 2);
  const y = Math.max(0, (rest.height * place.zoom - stage.height) / 2);
  return { zoom: place.zoom, x: clamp(place.x, -x, x), y: clamp(place.y, -y, y) };
}

/** `place` at another zoom, with what is under `at` staying under it. */
export function zoomedAt(place: Place, zoom: number, at: Point): Place {
  const by = zoom / place.zoom;
  return { zoom, x: at.x - (at.x - place.x) * by, y: at.y - (at.y - place.y) * by };
}

/** Where a double tap at `at` takes it: in, or back out. */
export function toggled(place: Place, picture: Size, rest: Size, stage: Size, at: Point): Place {
  return keptIn(zoomedAt(place, isZoomed(place) ? 1 : tapZoom(picture, rest), at), rest, stage);
}

/** Two fingers, and where the picture was when they went down. */
export interface Pinch {
  from: Place;
  a: Point;
  b: Point;
}

const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** How much of a pinch past either end is followed. */
const RUBBER = 0.3;

/** Where a picture is while the two fingers of `pinch` have moved to `a` and `b`: what was between them still is. */
export function pinched({ from, ...began }: Pinch, a: Point, b: Point, max: number): Place {
  const wanted = (from.zoom * distance(a, b)) / Math.max(1, distance(began.a, began.b));
  const zoom = wanted < 1 ? 1 - (1 - wanted) * RUBBER : wanted > max ? max + (wanted - max) * RUBBER : wanted;
  const [start, now] = [between(began.a, began.b), between(a, b)];
  const place = zoomedAt(from, zoom, start);
  return { zoom, x: place.x + now.x - start.x, y: place.y + now.y - start.y };
}

/** Where fingers that let go at `at` leave it: no smaller than at rest, no larger than `max`, and in the stage. */
export function settledAt(place: Place, max: number, rest: Size, stage: Size, at: Point): Place {
  return keptIn(zoomedAt(place, clamp(place.zoom, 1, max), at), rest, stage);
}

/**
 * Whether a finger going this way moves the picture. If not, the drag is the strip's
 * the picture is in: to the next one.
 */
export function movesPicture(place: Place, rest: Size, stage: Size, dx: number, dy: number): boolean {
  if (isZoomed(place)) return true;
  return rest.height > stage.height && Math.abs(dy) > Math.abs(dx);
}

/** The glide: how long a finger would have gone on at the speed it lifted with. */
const GLIDE_MS = 350;
/** How a glide slows down, and how many times its average speed it starts at: the finger's own. */
export const GLIDE_EASE = 'cubic-bezier(0.25, 0.75, 0.3, 1)';
const GLIDE_START = 3;

/** Where a picture let go at `speed` (px per ms) goes on to, and in how many ms. */
export function glide(place: Place, speed: Point, rest: Size, stage: Size): { place: Place; ms: number } {
  const to = keptIn({ ...place, x: place.x + speed.x * GLIDE_MS, y: place.y + speed.y * GLIDE_MS }, rest, stage);
  const fast = Math.hypot(speed.x, speed.y);
  return { place: to, ms: fast ? clamp((distance(place, to) / fast) * GLIDE_START, 0, GLIDE_MS * GLIDE_START) : 0 };
}
