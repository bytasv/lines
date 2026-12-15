/**
 * The rules behind the transcript's tail window: when the window may grow on
 * its own, and how far the view has to move to keep the reader's row still
 * when rows appear above it.
 *
 * Pure on purpose, like `pointer.ts`: no DOM, no
 * `matchMedia`, so the server's node:test runner can exercise it.
 */

/** How long after the last scroll event the viewport counts as still moving. */
export const SCROLL_SETTLE_MS = 150;

export type GrowthDecision = 'stop' | 'wait' | 'grow';

/**
 * Whether the idle backfill should mount another slice of the window now.
 *
 * A phone never grows on its own: older rows mount only when the reader asks
 * (near-top scroll, "Show earlier", a step reveal or a search jump), so opening
 * a long session leaves the main thread alone. Elsewhere growth waits for the
 * scroller to settle, because the anchor correction that follows a growth is a
 * `scrollTop` write, and on iOS that write kills momentum.
 */
export function idleGrowth(state: {
  hidden: number;
  isPhone: boolean;
  now: number;
  scrollingUntil: number;
}): GrowthDecision {
  if (state.hidden === 0 || state.isPhone) return 'stop';
  return state.now < state.scrollingUntil ? 'wait' : 'grow';
}

/** Milliseconds left until the scroller counts as settled; 0 once it has. */
export function settleDelay(now: number, scrollingUntil: number): number {
  return Math.max(0, scrollingUntil - now);
}

/**
 * The first row of the viewport, recorded so a later commit can put it back
 * where it was. `scrollHeight` is the fallback for when that row no longer
 * exists (a prepend that re-keyed the boundary row).
 */
export type RowAnchor = { key: string; top: number; scrollHeight: number };

/**
 * How far to move `scrollTop` so the anchored row stays where the reader saw
 * it. `top` is the row's current offset from the viewport top, or null when
 * the row is gone, in which case the content growth stands in for its shift.
 */
export function anchorDelta(anchor: RowAnchor | null, top: number | null, scrollHeight: number): number {
  if (!anchor) return 0;
  if (top != null) return top - anchor.top;
  return scrollHeight - anchor.scrollHeight;
}

/**
 * Index of the first row whose bottom edge is below `viewportTop`, by binary
 * search over rows in document order. `bottomAt` returns null for a row that
 * renders nothing; those are skipped. -1 when no row qualifies.
 */
export function firstVisibleRow(count: number, bottomAt: (i: number) => number | null, viewportTop: number): number {
  let best = -1;
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    let j = mid;
    let bottom: number | null = null;
    while (j < hi && (bottom = bottomAt(j)) == null) j++;
    if (bottom == null) {
      hi = mid;
      continue;
    }
    if (bottom > viewportTop) {
      best = j;
      hi = mid;
    } else {
      lo = j + 1;
    }
  }
  return best;
}
