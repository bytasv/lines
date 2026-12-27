import { useEffect, useState } from 'react';
import { KEEP_PLANNING_MESSAGE, planCommentsBody, type PlanComment } from '@lines/shared';
import { useStore, writePlanComments } from '../store';
import { send } from '../ws';
import { useCanOnSession } from './can';
import { setPlanQuote } from './planQuote';
import { closePhonePlan, expectPlan, notePlanClosed, paneView, setPaneView } from './sessionPane';
import type { SessionPlan } from './sessionPlans';

/** After a click, until the transcript says what came of it, or it is clear nothing will. */
const ANSWER_WAIT_MS = 4000;

export interface PlanActions {
  /** This user may decide on plans here. */
  mayApprove: boolean;
  /** This plan can be approved now, on this session's machine. */
  canApprove: boolean;
  /** An answer is on its way. */
  busy: boolean;
  approve: (comments: PlanComment[]) => void;
  /** Sends the comments back to the agent; false when they could not go. */
  sendComments: (comments: PlanComment[]) => boolean;
  /** This user may write to the agent: comments and questions. */
  mayWrite: boolean;
}

/** What can be done with a plan: the pane's footer, its card and a phone's dock all act through this. */
export function usePlanActions(
  sessionId: string,
  plan: Pick<SessionPlan, 'requestId' | 'pending' | 'approvable'> | undefined,
): PlanActions {
  const mayApprove = useCanOnSession(sessionId, 'approvePermissions');
  const mayWrite = useCanOnSession(sessionId, 'prompt');
  // An older bridge can only answer the open card.
  const later = useStore(
    (s) => s.machines[s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? '']?.bridge?.planApproval === true,
  );
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(null), ANSWER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [sent]);
  const requestId = plan?.requestId ?? '';
  const pending = plan?.pending ?? false;
  return {
    mayApprove,
    mayWrite,
    canApprove: mayApprove && !!plan?.approvable && (pending || later),
    busy: sent === requestId && sent !== null,
    approve: (comments) => {
      const planComments = comments.length ? comments : undefined;
      const went = later
        ? send({ type: 'approvePlan', sessionId, requestId, planComments })
        : send({ type: 'permissionResponse', sessionId, requestId, allow: true, planComments });
      if (!went) return;
      setSent(requestId);
      writePlanComments(sessionId, requestId, []);
      // The work goes on in the chat.
      closePhonePlan();
      if (paneView(sessionId) === 'plan') closePane(sessionId);
    },
    sendComments: (comments) => {
      const went =
        pending && mayApprove
          ? send({
              type: 'permissionResponse',
              sessionId,
              requestId,
              allow: false,
              denyMessage: KEEP_PLANNING_MESSAGE,
              planComments: comments,
            })
          : send({ type: 'prompt', sessionId, text: `My comments on the plan:\n\n${planCommentsBody(comments)}` });
      if (went) writePlanComments(sessionId, requestId, []);
      return went;
    },
  };
}

/** Closes the pane beside the chat, and shows the chat again if it was hidden. */
export function closePane(sessionId: string): void {
  setPaneView(sessionId, null);
  useStore.getState().setChatHidden(sessionId, false);
}

/** Closes a plan by hand: from now on none opens by itself in this session. */
export function dismissPlan(sessionId: string): void {
  notePlanClosed(sessionId);
  closePane(sessionId);
}

/** Back to the message box, on a phone from whatever lies over the chat. */
export function replyInChat(sessionId: string): void {
  closePhonePlan();
  const { setChatHidden, requestComposerFocus } = useStore.getState();
  setChatHidden(sessionId, false);
  requestComposerFocus(sessionId);
}

/** Attaches a passage of the plan to the next message. */
export function askAboutPlan(sessionId: string, quote: string): void {
  setPlanQuote(sessionId, quote);
  replyInChat(sessionId);
}

/** Leaves Design mode and asks the agent for the plan of the chosen design. */
export function settlePlanDesign(sessionId: string): void {
  if (send({ type: 'settlePlanDesign', sessionId }) && paneView(sessionId) === 'design') expectPlan(sessionId);
}

/** Whether a design here can be settled into a plan: the session is designing, and this user may change its mode. */
export function useDesignSettles(sessionId: string): boolean {
  const canSetMode = useCanOnSession(sessionId, 'setPermissionMode');
  return useStore((s) => {
    const session = s.sessions[sessionId];
    return canSetMode && session?.permissionMode === 'plan' && session.planDesign === true && !session.readOnly;
  });
}
