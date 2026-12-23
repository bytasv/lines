/**
 * Whether a hover-revealed control should be visible.
 *
 * Six places gate an action on a React `hovered` boolean feeding inline
 * `opacity` and `pointerEvents`. On a touchscreen `hovered` is never true, so
 * those actions — delete a session, rewind a turn, edit a queued prompt — simply
 * do not exist. A CSS `@media (hover: none)` override cannot fix it: these are
 * inline styles, and inline wins.
 *
 * So the rule moves into one pure function every site calls. On a coarse pointer
 * everything is shown outright; with a mouse the behaviour is exactly what it
 * was. Pure so it can be tested without a DOM.
 */
export function revealActions(hovered: boolean, coarse: boolean): boolean {
  return coarse || hovered;
}

/**
 * Whether a sent message shows its own actions (copy, edit, delete). With a mouse
 * they come with the hover. A finger has none, and showing them outright put a row
 * of buttons under every message of the conversation: they wait for a tap on the
 * message instead, as a queued message's do.
 */
export function messageActionsShown(state: { hovered: boolean; coarse: boolean; tapped: boolean }): boolean {
  return state.coarse ? state.tapped : state.hovered;
}

/**
 * Whether a tap on a message is one that shows its actions, or puts them away:
 * not one on something in it with a use of its own (a link, an image), nor the
 * one that ends selecting its text.
 */
export function tapsMessage(tap: { coarse: boolean; onControl: boolean; selecting: boolean }): boolean {
  return tap.coarse && !tap.onControl && !tap.selecting;
}

/*
 * Nothing is imported here, deliberately. A `node:test` imports this function —
 * the repo has no browser test runner — so a single import of `@mantine/hooks`
 * (or of `./layout`, which uses `matchMedia`) would pull a browser runtime into
 * a node process at module load. The hook that consumes this lives in
 * `./layout.ts`, where browser globals belong.
 */
