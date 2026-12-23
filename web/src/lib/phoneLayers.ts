/**
 * The phone shell's three layers, worked out as numbers: where each one stands,
 * what a swipe does to them, and how many sessions wait on the user out of sight.
 * `useLayerSwipe` draws what is worked out here.
 *
 * Pure on purpose, like `pointer.ts`: no DOM and no store, so the server's
 * node:test runner can exercise it.
 */
import { isSessionMuted, type SessionGroup, type SessionMeta } from '@lines/shared';
import { sessionRowMeta } from './format.ts';

/** What a phone shows in front. The open sessions stand in for the session layer. */
export type PhoneView = 'machines' | 'sessions' | 'session' | 'open';

/** A layer, bottom to top: the machines, one machine's sessions, the session. */
export type Level = 0 | 1 | 2;

const VIEWS: readonly PhoneView[] = ['machines', 'sessions', 'session'];

/** The layer a view has in front. */
export function levelOf(view: PhoneView): Level {
  return view === 'machines' ? 0 : view === 'sessions' ? 1 : 2;
}

/** The view that has a layer in front. */
export function viewOf(level: number): PhoneView {
  return VIEWS[Math.max(0, Math.min(VIEWS.length - 1, Math.round(level)))];
}

/** How much of a layer moved aside stays in sight at the screen's right edge, in px. */
const LIST_EDGE = 80;
const SESSION_EDGE = 56;
/** The session's edge behind the list's, with the machines in front. */
const FAR_EDGE = 24;

/** A sideways offset: a share of the layer's own width, plus px. */
export interface Offset {
  percent: number;
  px: number;
}

const at = (percent: number, px: number): Offset => ({ percent, px });

/** Where each layer stands with the machines, the sessions and the session in front. */
const STANDS: readonly (readonly [Offset, Offset, Offset])[] = [
  [at(0, 0), at(0, -36), at(0, -36)],
  [at(100, -LIST_EDGE), at(0, 0), at(0, -28)],
  [at(100, -FAR_EDGE), at(100, -SESSION_EDGE), at(0, 0)],
];

/**
 * Where a layer stands at `position`: 0 the machines in front, 1 the sessions, 2
 * the session, fractional while a finger moves them. Past the machines the layers
 * go on moving, for the rubber band; past the session there is nothing to show.
 */
export function layerOffset(level: Level, position: number): Offset {
  const p = Math.min(2, position);
  const from = Math.max(0, Math.min(1, Math.floor(p)));
  const [a, b] = [STANDS[level][from], STANDS[level][from + 1]];
  const t = p - from;
  return at(a.percent + (b.percent - a.percent) * t, a.px + (b.px - a.px) * t);
}

/** `layerOffset` the other way: the position that has a layer `x` px from the left of a screen `width` wide. */
export function positionAt(level: 1 | 2, x: number, width: number): number {
  const xAt = (position: number) => {
    const { percent, px } = layerOffset(level, position);
    return (percent / 100) * width + px;
  };
  for (const from of [0, 1]) {
    const [a, b] = [xAt(from), xAt(from + 1)];
    if (x <= a && x >= b) return from + (a - x) / (a - b);
  }
  return x > 0 ? 0 : 2;
}

/** How dark a layer is under the ones over it, 0 to 1. */
export function layerShade(level: Level, position: number): number {
  return Math.max(0, Math.min(1, position - level)) * 0.45;
}

/** How far a layer has been moved aside: 0 in front, or under another; 1 all the way. */
export function layerAside(level: Level, position: number): number {
  return Math.max(0, Math.min(1, level - position));
}

/** Movement before a press counts as a swipe. */
const DECIDE_PX = 8;
/** The share of a layer's way a swipe has to cover to get there, with its glide. */
const ENOUGH = 0.35;
/** The glide: how long a finger would have gone on at the speed it lifted with. */
const GLIDE_MS = 200;
/** Lifted faster than this (px per ms) on the way back, it has changed its mind. */
const TURNED = 0.2;
/** How much of a drag past either end is followed. */
const RUBBER = 0.22;
/** A finger's speed is that of its last moments, and this long at rest it has none. */
const SPEED_MS = 80;

/**
 * Whether a finger this far from where it went down is swiping: sideways, and more
 * so than up or down. A thumb that starts out crooked is not one yet and may still
 * become one: only the browser says that a finger scrolls, by cancelling its pointer.
 */
export function isSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) >= DECIDE_PX && Math.abs(dx) > Math.abs(dy);
}

/** How far a finger moves for one layer: the session's own way to its edge. */
export function swipeTravel(width: number): number {
  return Math.max(1, width - SESSION_EDGE);
}

/** Where the layers are while a finger that started at `from` has moved `dx`. */
export function dragPosition({
  from,
  dx,
  travel,
  max,
}: {
  from: number;
  /** To the right is back, towards the machines. */
  dx: number;
  travel: number;
  /** The last layer there is to go forward to. */
  max: number;
}): number {
  const p = from - dx / travel;
  if (p < 0) return p * RUBBER;
  return p > max ? max + (p - max) * RUBBER : p;
}

/** Where a finger was, and when. */
export interface Move {
  x: number;
  t: number;
}

/**
 * The moves that can still matter for `swipeSpeed`, with one more. The one before it
 * always does: a busy page may hear of a whole flick as a single move.
 */
export function trackMove(moves: readonly Move[], move: Move): Move[] {
  const recent = moves.filter((m) => move.t - m.t <= SPEED_MS);
  return [...(recent.length ? recent : moves.slice(-1)), move];
}

/** How fast a finger went as it lifted at `upAt`, in px per ms, to the right when positive. */
export function swipeSpeed(moves: readonly Move[], upAt: number): number {
  const [first, last] = [moves[0], moves.at(-1)];
  if (!first || !last || upAt - last.t > SPEED_MS || upAt <= first.t) return 0;
  return (last.x - first.x) / (upAt - first.t);
}

/**
 * The layer a finished swipe lands on. A thumb covers a third of the screen, not
 * half, and slows down before it lifts: so far with the glide its speed stands for
 * is enough. One that turned round goes back to where it started. One layer at
 * most, and never past an end.
 */
export function settleSwipe({
  from,
  dx,
  speed,
  travel,
  max,
}: {
  from: number;
  dx: number;
  /** In px per ms, to the right when positive, as the finger lifted. */
  speed: number;
  travel: number;
  max: number;
}): number {
  const reach = (dx + speed * GLIDE_MS) / travel;
  const turned = speed * dx < 0 && Math.abs(speed) > TURNED;
  const back = turned || Math.abs(reach) < ENOUGH ? 0 : Math.sign(reach);
  return Math.max(0, Math.min(max, from - back));
}

/**
 * How many sessions wait on the user, for a badge that stands in for them.
 * Counted through `sessionRowMeta`, so it agrees with the rows it points at.
 * Archived and muted sessions do not count, nor do those on a machine somebody
 * else shared: theirs to answer, as on the machine rail.
 */
export function waitingCount({
  sessions,
  groups,
  isShared,
  among,
  outside,
  except,
}: {
  sessions: Record<string, SessionMeta>;
  groups?: readonly SessionGroup[];
  isShared?: (sessionId: string) => boolean;
  /** Only these. */
  among?: readonly string[];
  /** All but these. */
  outside?: readonly string[];
  /** Not this one: it is on screen. */
  except?: string | null;
}): number {
  let n = 0;
  for (const session of Object.values(sessions)) {
    const { id } = session;
    if (id === except || (among && !among.includes(id)) || outside?.includes(id)) continue;
    if (session.archived || isSessionMuted(session, groups) || isShared?.(id)) continue;
    if (sessionRowMeta(session).actionable) n++;
  }
  return n;
}
