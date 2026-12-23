/**
 * The live drafts of `AskUserQuestion` cards, by requestId: the one source of
 * truth that the transcript card (clicks, keys, typing) and conversation mode
 * (speech) both write, so a spoken answer fills and folds the same card a click
 * would. Kept outside the component because the transcript windows its items and
 * remounts cards freely, and the voice engine has no component at all.
 */
import { useCallback } from 'react';
import { create } from 'zustand';
import { send } from '../ws';
import { allAnswered, answersPayload, emptyDraft, type AskDraft, type DraftQuestion } from './askDraft';

interface Drafts {
  drafts: Record<string, AskDraft>;
}

const useDrafts = create<Drafts>(() => ({ drafts: {} }));

export function getAskDraft(requestId: string, count: number): AskDraft {
  const d = useDrafts.getState().drafts[requestId];
  return d && d.questions.length === count ? d : emptyDraft(count);
}

export function setAskDraft(requestId: string, draft: AskDraft): void {
  useDrafts.setState((s) => ({ drafts: { ...s.drafts, [requestId]: draft } }));
}

/** How a sent draft went out ('you' or 'voice'), for the decision log. */
export function useAskSentBy(requestId: string): AskDraft['sent'] {
  return useDrafts((s) => s.drafts[requestId]?.sent);
}

export function useAskDraft(requestId: string, count: number): [AskDraft, (next: AskDraft) => void] {
  const stored = useDrafts((s) => s.drafts[requestId]);
  const draft = stored && stored.questions.length === count ? stored : null;
  const set = useCallback((next: AskDraft) => setAskDraft(requestId, next), [requestId]);
  return [draft ?? emptyDraft(count), set];
}

/**
 * Send the answers, once. Exactly the message the card has always sent: the
 * questions echoed back with the answer map. False when it did not go out:
 * already sent, a question without an answer, or no connection, which leaves
 * the answers on the card to send again.
 */
export function sendAskAnswers(
  sessionId: string,
  requestId: string,
  input: Record<string, unknown>,
  questions: DraftQuestion[],
  draft: AskDraft,
  by: 'you' | 'voice',
): boolean {
  const current = useDrafts.getState().drafts[requestId];
  if (current?.sent || draft.sent || !allAnswered(draft)) return false;
  const answers = answersPayload(questions, draft);
  setAskDraft(requestId, { ...draft, open: null, sent: by });
  const out = send({
    type: 'permissionResponse',
    sessionId,
    requestId,
    allow: true,
    updatedInput: { questions: input.questions, answers },
    answers,
  });
  if (!out) setAskDraft(requestId, draft);
  return out;
}

/** Mark a request answered elsewhere (a skip, a voice dismissal) so neither path sends again. */
export function markAskSent(requestId: string, count: number, by: 'you' | 'voice'): void {
  setAskDraft(requestId, { ...getAskDraft(requestId, count), open: null, sent: by });
}
