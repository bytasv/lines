/**
 * What covers the Kubi frame in the Design pane. The frame itself always stays
 * mounted underneath (it is never moved or unmounted to change what shows).
 *
 * - `splash`: Kubi is booting, or the agent is still preparing a design.
 * - `empty`: Kubi reported a page with nothing on it, and nothing is preparing:
 *   a plain open, a turn that ended without drawing, or "Show canvas" before
 *   anything was drawn. Lines' own empty state, never a blank Kubi page.
 * - `none`: the canvas itself.
 *
 * `empty` is null until Kubi reports it, so an older Kubi keeps the old
 * behaviour (no empty state). A problem (signed out, load failed) shows the
 * frame, which says what went wrong. "Open blank canvas" is the user asking for
 * the empty canvas to draw by hand.
 */
export type KubiCover = 'splash' | 'empty' | 'none';

export function kubiCover(state: {
  /** The splash should be up (booting, or the agent preparing). */
  splashWanted: boolean;
  empty: boolean | null;
  problem: boolean;
  blankOpened: boolean;
}): KubiCover {
  if (state.splashWanted) return 'splash';
  if (state.problem) return 'none';
  return state.empty === true && !state.blankOpened ? 'empty' : 'none';
}
