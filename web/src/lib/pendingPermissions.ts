/**
 * The permission requests a session is stopped on, for the card a phone docks
 * above the composer.
 *
 * Pure on purpose, like `pointer.ts`: the server's node:test runner exercises it.
 */
import type { PermissionRequestData, TranscriptEvent } from '@lines/shared';

/** These have cards of their own, in the transcript. */
const OWN_CARD = new Set(['AskUserQuestion', 'ExitPlanMode']);

/**
 * Requests nobody has answered yet, newest first. An answer, or an expiry, is a
 * second event under the same `requestId`. Newest first because that is the one a
 * spoken "yes" answers in conversation mode (see `pendingAsk`).
 */
export function pendingPermissions(events: readonly TranscriptEvent[]): PermissionRequestData[] {
  const open = new Map<string, PermissionRequestData>();
  for (const event of events) {
    if (event.kind !== 'permission') continue;
    const data = event.data as PermissionRequestData;
    if (data.resolution) open.delete(data.requestId);
    else if (!OWN_CARD.has(data.toolName)) open.set(data.requestId, data);
  }
  return [...open.values()].reverse();
}
