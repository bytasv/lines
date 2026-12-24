/**
 * The card that offers a request as a new session (`start_session`): what is
 * selected on it, and how it reads once answered.
 *
 * Pure apart from the picks map, tested in server/src/startSessionCard.test.ts.
 */
import type { PermissionRequestData, WorkflowDef } from '@lines/shared';

export const START_SESSION_TOOL = 'mcp__lines__start_session';

/** What the agent hears on "Continue here". */
export const CONTINUE_HERE_MESSAGE =
  'The user wants this handled in this session. Continue with it here and do not offer a new session for it again.';

const named = (workflows: readonly WorkflowDef[], ref: string): WorkflowDef | undefined => {
  const needle = ref.trim();
  if (!needle) return undefined;
  const byId = workflows.find((w) => w.id === needle);
  if (byId) return byId;
  // As the bridge resolves it: an exact name, and only when it is the only one.
  const byName = workflows.filter((w) => w.name.trim().toLowerCase() === needle.toLowerCase());
  return byName.length === 1 ? byName[0] : undefined;
};

/**
 * The workflow selected when the card appears: the agent's suggestion, else the
 * one this session runs, else the project's most recent. `runnable` holds only
 * what may start; null (a chat) when none of them is in it.
 */
export function startPreselection(
  runnable: readonly WorkflowDef[],
  from: { suggested?: unknown; current?: string; recent: readonly string[] },
): string | null {
  const suggested = typeof from.suggested === 'string' ? named(runnable, from.suggested) : undefined;
  if (suggested) return suggested.id;
  const ids = [from.current, ...from.recent];
  return ids.find((id): id is string => !!id && runnable.some((w) => w.id === id)) ?? null;
}

/**
 * What is selected on each open card, by request id. Outside the card so a pick
 * survives it unmounting, and so a spoken "yes" starts what the card shows.
 */
const picks = new Map<string, string | null>();
export const startPick = (requestId: string): string | null | undefined => picks.get(requestId);
export const setStartPick = (requestId: string, workflowId: string | null): void => {
  picks.set(requestId, workflowId);
};

/** An answered card's verdict; undefined when nobody answered it (stopped, expired). */
export function startVerdict(
  data: Pick<PermissionRequestData, 'input' | 'updatedInput' | 'resolvedBy'>,
  resolution: 'allow' | 'deny' | 'expired',
  workflows: readonly WorkflowDef[],
): string | undefined {
  if (resolution === 'expired' || data.resolvedBy === 'stop' || data.resolvedBy === 'cancel') return undefined;
  if (resolution === 'deny') return 'Continued here';
  const ref = (data.updatedInput ?? data.input).workflow;
  if (typeof ref !== 'string' || !ref) return 'Started as a chat';
  // Renamed or deleted since, or on a machine whose library is not here.
  return `Started with ${named(workflows, ref)?.name ?? 'a workflow'}`;
}
