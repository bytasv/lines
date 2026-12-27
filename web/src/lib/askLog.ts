/**
 * The decision log: how an ask (question, permission, plan) reads once it is
 * over — its verdict, who or what decided it, and when.
 *
 * Pure, tested in server/src/askLog.test.ts.
 */
import {
  DECLINE_PLAN_MESSAGE,
  mcpToolDeletes,
  type PermissionRequestData,
  type PermissionResolutionSource,
  type PermissionRisk,
} from '@lines/shared';
import { parseQuestionAnswers } from './toolFields.ts';

export type Resolution = 'allow' | 'deny' | 'expired';

/**
 * How a resolution came about, when it was not a plain click on the card.
 * 'user' has no note: that is what the verdict already implies.
 */
const SOURCE_NOTE: Partial<Record<PermissionResolutionSource, string>> = {
  'plan-reply': 'resolved by your reply in the composer',
  auto: 'approved automatically by the auto-mode guard',
  'plan-readonly': 'rejected automatically — plan mode is read-only',
  'plan-ai-read': 'approved automatically — Claude Haiku judged it read-only',
  recovery: 'resolved by recovery after an interrupted turn',
  'workflow-advance': 'you approved this; the workflow advanced instead of implementing here',
  'interrupt-expire': 'closed when the interrupted session was resumed',
  stop: 'closed when the turn was stopped',
  cancel: 'cancelled by the agent',
};

/** Why a resolution is what it is, when no person clicked it; undefined for a click. */
export function resolutionNote(
  data: Pick<PermissionRequestData, 'resolvedBy' | 'resolution' | 'guardReason'>,
): string | undefined {
  // The AI judge both allows and denies, so its note depends on which.
  if (data.resolvedBy === 'ai-judge') {
    return data.resolution === 'deny'
      ? 'blocked by AI judge'
      : `approved automatically — AI judge${data.guardReason ? `: ${data.guardReason}` : ''}`;
  }
  // The scope rides along on a call that never raised a card; a card a grant closed has none.
  if (data.resolvedBy === 'allow-all') {
    const scope = data.guardReason === 'step' || data.guardReason === 'session' ? data.guardReason : 'step or session';
    return `approved automatically — you allowed all in this ${scope}`;
  }
  return data.resolvedBy ? SOURCE_NOTE[data.resolvedBy] : undefined;
}

export type Tone = 'ok' | 'no' | 'muted';

/** A permission's verdict, as the log row reads it. */
export function permissionVerdict(resolution: Resolution): { label: string; tone: Tone } {
  if (resolution === 'allow') return { label: 'Allowed', tone: 'ok' };
  if (resolution === 'deny') return { label: 'Denied', tone: 'no' };
  return { label: 'Expired', tone: 'muted' };
}

export type PlanVerdict = 'approved' | 'kept-planning' | 'declined' | 'expired';

/**
 * A plan's verdict. A deny is not a rejection: the session stayed in plan
 * mode — unless the user left plan mode and typed what to do instead.
 */
export function planVerdict(resolution: Resolution, denyMessage?: string): PlanVerdict {
  if (resolution === 'allow') return 'approved';
  if (resolution === 'expired') return 'expired';
  return denyMessage?.startsWith(DECLINE_PLAN_MESSAGE) ? 'declined' : 'kept-planning';
}

export const PLAN_VERDICT_LABEL: Record<PlanVerdict, string> = {
  approved: 'Approved',
  'kept-planning': 'Kept planning',
  declined: 'Declined',
  expired: 'Expired',
};

/** hh:mm, local time, 24-hour. */
export function clockTime(ts: number | undefined): string {
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * How many sections a plan has: its second-level headings, or its top-level
 * ones when it has none. Zero for a plan with no headings at all.
 */
export function planSections(plan: string): number {
  const lines = plan.split('\n');
  const count = (re: RegExp) => lines.filter((l) => re.test(l)).length;
  const h2 = count(/^##\s+\S/);
  if (h2) return h2;
  return count(/^#\s+\S/);
}

/**
 * The answers an old transcript's question card never recorded, recovered
 * from the tool's result (question text to answer, in question order).
 * Questions without a recovered answer are left out.
 */
export function answersFromResult(input: Record<string, unknown>, result: string | undefined): Record<string, string> {
  const questions = Array.isArray(input.questions) ? (input.questions as { question?: unknown }[]) : [];
  const answers = parseQuestionAnswers(result);
  const out: Record<string, string> = {};
  questions.forEach((q, i) => {
    const text = typeof q?.question === 'string' ? q.question : '';
    if (text && answers[i]) out[text] = answers[i];
  });
  return out;
}

/**
 * How many comments a plan approval carried, read from the note the server
 * delivers with it (`formatPlanComments(…, 'approve')`); null for any other text.
 */
export function approvalCommentCount(text: string): number | null {
  const m = /^The user approved the plan and left (\d+) comments? on it\./.exec(text);
  return m ? Number(m[1]) : null;
}

/**
 * What a permission card warns about, for the colour of its allow button: it
 * deletes something, or something about it is off. The bridge says (`risk`); a
 * card from one that does not yet is read from the same facts it carries. A card
 * raised only because the mode asks about everything warns about nothing.
 */
export function permissionRisk(
  data: Pick<PermissionRequestData, 'toolName' | 'risk' | 'guardReason' | 'planRead' | 'vetting'>,
): PermissionRisk | null {
  if (data.risk !== undefined) return data.risk;
  if (mcpToolDeletes(data.toolName)) return 'destructive';
  const doubt = data.guardReason || data.planRead || (data.vetting && data.vetting.level !== 'known');
  return doubt ? 'caution' : null;
}
