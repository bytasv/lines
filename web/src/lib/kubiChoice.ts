/**
 * The agent's opening question before a bigger UI change, "Design it in Kubi
 * first" or "Skip, implement", which has a card of its own (KubiChoice.tsx).
 * Picking Kubi asks one thing more, what to show first, and both go out as one
 * answer: "Design it in Kubi first, A few directions".
 *
 * The follow-up is a second entry in the same question's `selected`, so the
 * draft, the payload and the wire are those of any other question.
 *
 * Pure, tested in server/src/kubiChoice.test.ts.
 */
import { KUBI_FEW_LABEL, KUBI_ONE_LABEL, picksKubiDesign } from '@lines/shared';
import { OTHER, spokenAnswer, type AskDraft, type DraftQuestion } from './askDraft.ts';
import { dismissReply, matchOptions, submitReply } from './conversationAsk.ts';
import { normalizeUtterance } from './voiceIntent.ts';

export interface ChoiceOption {
  label: string;
  description?: string;
}

export interface KubiChoiceQuestion {
  question: string;
  kubi: ChoiceOption;
  skip: ChoiceOption;
}

/** What to show first: a few takes, one, or the user's own words. */
export type KubiLook = 'few' | 'one' | 'own';

export const KUBI_FOLLOW_UP = 'What do you want to see first?';

export const KUBI_LOOKS: (ChoiceOption & { look: KubiLook })[] = [
  {
    look: 'few',
    label: KUBI_FEW_LABEL,
    description: 'Two or three different takes side by side. Pick one and we iterate on it.',
  },
  { look: 'one', label: KUBI_ONE_LABEL, description: 'My best take, then we iterate on it.' },
];

/** Choosing, answering the follow-up, then one of the two ways it ends. */
export type KubiStep = 'choice' | 'kubi' | 'started' | 'skipped';

export interface KubiChoiceState {
  step: KubiStep;
  /** Null when Kubi was picked and nothing was said about what to show. */
  look: KubiLook | null;
  own: string;
}

/** The opening question, when that is all the request asks; null for any other. */
export function kubiChoice(questions: DraftQuestion[]): KubiChoiceQuestion | null {
  const [q] = questions;
  if (questions.length !== 1 || !q.question || q.multiSelect || q.options.length !== 2) return null;
  const [a, b] = q.options.map((o) => ({ ...o, label: o.label.trim() }));
  if (!a.label || !b.label || picksKubiDesign(a.label) === picksKubiDesign(b.label)) return null;
  const [kubi, skip] = picksKubiDesign(a.label) ? [a, b] : [b, a];
  return { question: q.question, kubi, skip };
}

// --- the draft ---------------------------------------------------------------

function answered(draft: AskDraft, selected: string[], otherText = draft.questions[0]?.otherText ?? ''): AskDraft {
  return { ...draft, questions: [{ selected, otherText }], voice: false };
}

/** Kubi, with the default answer to its follow-up already picked. */
export function pickKubi(draft: AskDraft, choice: KubiChoiceQuestion): AskDraft {
  return pickLook(draft, choice, 'few');
}

export function pickSkip(draft: AskDraft, choice: KubiChoiceQuestion): AskDraft {
  return answered(draft, [choice.skip.label]);
}

/** Answer the follow-up. Own words stay in their field when another answer is picked. */
export function pickLook(draft: AskDraft, choice: KubiChoiceQuestion, look: KubiLook): AskDraft {
  return answered(draft, [choice.kubi.label, KUBI_LOOKS.find((l) => l.look === look)?.label ?? OTHER]);
}

/** Type into the follow-up's own answer: typing picks it, an empty field is no answer. */
export function typeOwn(draft: AskDraft, choice: KubiChoiceQuestion, text: string): AskDraft {
  return answered(draft, [choice.kubi.label, text.trim() ? OTHER : KUBI_FEW_LABEL], text);
}

/** From the follow-up back to the choice. */
export function backToChoice(draft: AskDraft): AskDraft {
  return answered(draft, []);
}

/**
 * Where the card stands by its draft. Null once something else went out: the
 * question was dismissed, or answered in words of the user's own.
 */
export function draftState(choice: KubiChoiceQuestion, draft: AskDraft): KubiChoiceState | null {
  const [side, answer] = draft.questions[0]?.selected ?? [];
  const own = draft.questions[0]?.otherText ?? '';
  if (side === choice.kubi.label) {
    const look = answer === OTHER ? 'own' : (KUBI_LOOKS.find((l) => l.label === answer)?.look ?? null);
    return { step: draft.sent ? 'started' : 'kubi', look, own };
  }
  // An unsent Skip is one that did not go out: still to be chosen.
  if (!draft.sent) return { step: 'choice', look: null, own };
  return side === choice.skip.label ? { step: 'skipped', look: null, own: '' } : null;
}

/** The same from the recorded answer; null when it is neither of the two options. */
export function recordedState(choice: KubiChoiceQuestion, answer: string | undefined): KubiChoiceState | null {
  if (answer === choice.skip.label) return { step: 'skipped', look: null, own: '' };
  if (answer === choice.kubi.label) return { step: 'started', look: null, own: '' };
  // By its exact start, not by commas: own words may hold some.
  const start = `${choice.kubi.label}, `;
  if (!answer?.startsWith(start)) return null;
  const rest = answer.slice(start.length).trim();
  const look = KUBI_LOOKS.find((l) => l.label === rest)?.look;
  return { step: 'started', look: look ?? (rest ? 'own' : null), own: look ? '' : rest };
}

// --- speech ------------------------------------------------------------------

/** "Skip" names an option here; to every other question it is a dismissal. */
const SKIP = /^(?:(?:please|just|let's|lets) )*(?:skip|implement)(?: (?:it|this|that))?(?: please)?$/;
const KUBI = /^(?:(?:please|just|let's|lets|yes|use|in) )*(?:kubi|design it|design it first|design first)(?: please)?$/;
const START = /^(?:start|start designing|go ahead|go)(?: please)?$/;

/**
 * A spoken answer to this card: the draft to send, and what to say back. Null
 * when it is not this card's to read: a dismissal, or, with nothing picked yet,
 * words that name neither option (they go out as an answer of the user's own).
 */
export function spokenKubi(
  choice: KubiChoiceQuestion,
  draft: AskDraft,
  text: string,
): { draft: AskDraft; say: string } | null {
  const said = normalizeUtterance(text);
  if (!said) return null;
  const spoken = (next: AskDraft, say: string) => ({ draft: { ...next, voice: true }, say });
  if (SKIP.test(said)) return spoken(pickSkip(draft, choice), spokenAnswer([choice.skip.label]));
  if (dismissReply(text)) return null;

  const match = (options: ChoiceOption[]) =>
    matchOptions(text, { index: 0, question: '', multiSelect: false, options })?.[0];

  if (draftState(choice, draft)?.step === 'kubi') {
    if (submitReply(text) || START.test(said)) return spoken(draft, 'Sent.');
    const label = match(KUBI_LOOKS);
    const look = KUBI_LOOKS.find((l) => l.label === label)?.look;
    if (look && label) return spoken(pickLook(draft, choice, look), spokenAnswer([label]));
    return spoken(typeOwn(draft, choice, text.trim()), 'Got it.');
  }

  // In the card's order: Kubi is "one", whichever way round the agent listed them.
  const label = KUBI.test(said) ? choice.kubi.label : match([choice.kubi, choice.skip]);
  if (label === choice.kubi.label) return spoken(pickKubi(draft, choice), spokenAnswer([label]));
  if (label === choice.skip.label) return spoken(pickSkip(draft, choice), spokenAnswer([label]));
  return null;
}
