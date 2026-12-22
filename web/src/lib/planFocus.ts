/**
 * Whether a plan card opens focus mode (the fullscreen plan) by itself.
 *
 * Only in a focused tab (a background tab must not steal focus when the user
 * later switches to it), never once the user has closed it, and never while
 * the session is in Design mode: designing is a conversation beside the Kubi
 * canvas, and a plan card there is the agent misfiring, not a plan the user
 * asked to review. The inline card and its maximize button stay either way.
 */
export function shouldAutoOpenPlanFocus(gate: {
  tabFocused: boolean;
  dismissed: boolean;
  designing: boolean;
}): boolean {
  return gate.tabFocused && !gate.dismissed && !gate.designing;
}
