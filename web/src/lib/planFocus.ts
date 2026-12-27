/**
 * Whether a plan that has just arrived opens beside the chat by itself.
 *
 * Only on a desktop (on a phone it would cover the chat), only in a focused window (a
 * background one must not have changed when the user comes back to it), never while the
 * session is in Design mode (designing is a talk beside the Kubi canvas, and a plan
 * there is the agent misfiring), and never again once the user has closed a plan in the
 * session. The plan's card and the Plan toggle are there either way.
 */
export function shouldAutoOpenPlan(gate: {
  phone: boolean;
  tabFocused: boolean;
  /** The user has closed a plan in this session, in this browser. */
  closed: boolean;
  designing: boolean;
}): boolean {
  return !gate.phone && gate.tabFocused && !gate.closed && !gate.designing;
}
