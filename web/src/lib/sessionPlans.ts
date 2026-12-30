/**
 * The plans a session has made: every ExitPlanMode request in its transcript, with
 * what came of it. The Plan pane, its toggle and a phone's docked plan read this.
 *
 * DOM-free on purpose, like sidePanels.ts: the server workspace runs its spec.
 */
import {
  isPlanFilePath,
  type PermissionRequestData,
  type PlanChatEventData,
  type QuickReply,
  type SessionMeta,
  type TranscriptEvent,
} from '@lines/shared';
import { planVerdict } from './askLog.ts';
import { buildTranscript, type TranscriptItem } from './transcript.ts';

/** `waiting` covers a plan the user has only answered with a message: it can still be approved. */
export type PlanState = 'waiting' | 'approved' | 'replaced' | 'declined';

export const PLAN_STATE_LABEL: Record<PlanState, string> = {
  waiting: 'Waiting',
  approved: 'Approved',
  replaced: 'Replaced',
  declined: 'Declined',
};

export interface SessionPlan {
  requestId: string;
  title: string;
  /** The plan as it was proposed. */
  text: string;
  /** The file it was written to, when it was. Two plans can share one. */
  planPath?: string;
  state: PlanState;
  /** Its request is still open: approving answers the card. */
  pending: boolean;
  /** It can be approved now, open card or not (without one only by a bridge that takes `approvePlan`). */
  approvable: boolean;
  data: PermissionRequestData;
  /** The questions once asked about it in its side chat. */
  planChat?: PlanChatEventData[];
  /** Its short version, for Quick view. None once the plan was edited: it would tell of the old one. */
  quick?: QuickReply;
}

/**
 * The short version to show for a plan that reads `text` now: one that is still about that
 * text, and says more than a title and a sentence, which are nothing to approve from.
 */
export function shortPlan(plan: SessionPlan | undefined, text: string): QuickReply | undefined {
  return plan?.quick?.facts && text.trim() === plan.text.trim() ? plan.quick : undefined;
}

/** First non-empty plan line, markdown decoration stripped. */
export function planHeadline(plan: string): string {
  const line = plan.split('\n').find((l) => l.trim().length > 0)?.replace(/^[#*\s>-]+/, '').trim() ?? '';
  return line.length > 100 ? line.slice(0, 100) + '…' : line;
}

type PlanItem = Extract<TranscriptItem, { kind: 'permission' }>;

/**
 * The session's plans, oldest first. Only the main conversation's: a subagent's
 * items lie inside its Task call, not among these.
 */
export function sessionPlans(
  items: readonly TranscriptItem[],
  session: Pick<SessionMeta, 'permissionMode' | 'planDesign'> | undefined,
): SessionPlan[] {
  const cards: PlanItem[] = [];
  /** Whether the workflow left the step the newest plan was made in. */
  let moved = false;
  for (const item of items) {
    if (item.kind === 'permission' && item.data.toolName === 'ExitPlanMode') {
      cards.push(item);
      moved = false;
    } else if (item.kind === 'workflow') {
      const { event } = item.data;
      if (event === 'approved' || event === 'started' || event === 'workflow-done') moved = true;
    }
  }
  return cards.map((card, i) => {
    const latest = i === cards.length - 1;
    const text = String(card.data.input?.plan ?? '');
    const verdict = card.resolution ? planVerdict(card.resolution, card.data.denyMessage) : null;
    // Answered with a message, in a session that is still planning with it.
    const kept = verdict === 'kept-planning' && session?.permissionMode === 'plan' && !moved;
    const state: PlanState =
      verdict === 'approved'
        ? 'approved'
        : verdict === 'declined'
          ? 'declined'
          : !latest
            ? 'replaced'
            : verdict === null || kept
              ? 'waiting'
              : verdict === 'kept-planning' && moved
                ? 'approved'
                : 'declined';
    return {
      requestId: card.data.requestId,
      title: planHeadline(text) || 'Plan',
      text,
      planPath: String(card.data.input?.planPath ?? '') || undefined,
      state,
      pending: verdict === null,
      approvable: latest && (verdict === null || (kept && !session?.planDesign)),
      data: card.data,
      planChat: card.planChat,
      ...(card.data.quick && !(latest && card.planEdited) && !card.planChat?.some((e) => e.role === 'answer' && e.planEdited)
        ? { quick: card.data.quick }
        : {}),
    };
  });
}

/** The events a plan's card is built from: what `buildTranscript` needs of a long transcript for its plans. */
function isPlanEvent(event: TranscriptEvent, planRequests: Set<string>): boolean {
  switch (event.kind) {
    // These end a turn or step, and with it which file write a plan belongs to.
    case 'user':
    case 'workflow':
    case 'goal':
    case 'provider-switch':
    case 'context-compact':
    case 'plan-approved':
    case 'plan-chat':
      return true;
    case 'permission': {
      const data = event.data as PermissionRequestData;
      if (data.toolName === 'ExitPlanMode') planRequests.add(data.requestId);
      return planRequests.has(data.requestId);
    }
    case 'file-snapshot':
      return isPlanFilePath(String((event.data as { filePath?: unknown }).filePath ?? ''));
    case 'sdk': {
      const data = event.data as { type?: string; message?: { content?: unknown } };
      if (data?.type !== 'assistant' || !Array.isArray(data.message?.content)) return false;
      return data.message.content.some((block: { type?: string; input?: { file_path?: unknown } }) => {
        const file = block?.type === 'tool_use' ? block.input?.file_path : undefined;
        return typeof file === 'string' && isPlanFilePath(file);
      });
    }
    default:
      return false;
  }
}

/** {@link sessionPlans} straight from a transcript, without building all of it. */
export function plansOf(
  events: readonly TranscriptEvent[] | undefined,
  session: Pick<SessionMeta, 'permissionMode' | 'planDesign'> | undefined,
): SessionPlan[] {
  const requests = new Set<string>();
  const relevant = (events ?? []).filter((event) => isPlanEvent(event, requests));
  return requests.size ? sessionPlans(buildTranscript(relevant).items, session) : [];
}
