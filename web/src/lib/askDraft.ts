/**
 * The answers to an `AskUserQuestion` card while they are being given, and the
 * one place both ways of giving them write: the transcript card (click, keys,
 * typing) and conversation mode (speech). Each question is its own card; at
 * most one is open, answered ones fold, and Send goes out once all have one.
 *
 * Pure, tested in server/src/askDraft.test.ts.
 */

/** The "own answer" row's pick, in `selected`. */
export const OTHER = '__other__';

export interface QuestionState {
  /** Option labels, or `OTHER` for the typed answer. */
  selected: string[];
  otherText: string;
}

/** The shape of one question the draft answers (AskUserQuestion's input). */
export interface DraftQuestion {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

export interface AskDraft {
  questions: QuestionState[];
  /** The question card that is open, or null when every card is folded. */
  open: number | null;
  /** Set once the answers went out, and by which way. */
  sent?: 'you' | 'voice';
  /** The last answer came by voice: the log says "by voice". */
  voice?: boolean;
}

/** The answer one question contributes, `OTHER` resolved to its typed text. */
export function answerOf(s: QuestionState | undefined): string {
  if (!s) return '';
  const labels = s.selected.map((l) => (l === OTHER ? s.otherText.trim() : l)).filter(Boolean);
  return labels.join(', ');
}

/**
 * The selection after picking `label`: a toggle for multiSelect, a swap
 * otherwise. Picking an option in a multiSelect question drops the typed
 * answer (the long-standing quirk): an own answer stands alone there.
 */
export function nextSelected(s: QuestionState, label: string, multi: boolean): string[] {
  if (!multi) return [label];
  return s.selected.includes(label)
    ? s.selected.filter((l) => l !== label)
    : [...s.selected.filter((l) => l !== OTHER), label];
}

export function emptyDraft(count: number): AskDraft {
  return { questions: Array.from({ length: count }, () => ({ selected: [], otherText: '' })), open: count ? 0 : null };
}

function withQuestion(draft: AskDraft, qi: number, next: QuestionState): AskDraft {
  return { ...draft, questions: draft.questions.map((s, i) => (i === qi ? next : s)) };
}

/** Pick (or, for multiSelect, toggle) one option of question `qi`. */
export function pickAnswer(draft: AskDraft, qi: number, label: string, multi: boolean): AskDraft {
  const s = draft.questions[qi];
  if (!s) return draft;
  return { ...withQuestion(draft, qi, { ...s, selected: nextSelected(s, label, multi) }), voice: false };
}

/** Type into question `qi`'s own answer; typing selects it. */
export function setOwnText(draft: AskDraft, qi: number, text: string, multi: boolean): AskDraft {
  const s = draft.questions[qi];
  if (!s) return draft;
  const selected = s.selected.includes(OTHER) ? s.selected : multi ? [...s.selected, OTHER] : [OTHER];
  return { ...withQuestion(draft, qi, { selected, otherText: text }), voice: false };
}

/**
 * A spoken answer to question `qi`: the options it named, or, when it named
 * none clearly, the words themselves as the typed answer.
 */
export function voiceAnswer(draft: AskDraft, qi: number, labels: string[] | null, text: string): AskDraft {
  const s = draft.questions[qi];
  if (!s) return draft;
  const next = labels?.length ? { selected: labels, otherText: '' } : { selected: [OTHER], otherText: text.trim() };
  return { ...withQuestion(draft, qi, next), voice: true };
}

export function isAnswered(draft: AskDraft, qi: number): boolean {
  return answerOf(draft.questions[qi]).length > 0;
}

export function allAnswered(draft: AskDraft): boolean {
  return draft.questions.length > 0 && draft.questions.every((s) => answerOf(s).length > 0);
}

/** The first question without an answer, or null when all have one. */
export function frontier(draft: AskDraft): number | null {
  const at = draft.questions.findIndex((s) => answerOf(s).length === 0);
  return at === -1 ? null : at;
}

/** The card that is open: the one opened by hand, else the frontier. */
export function openIndex(draft: AskDraft): number | null {
  return draft.open ?? frontier(draft);
}

/** Open card `qi` (null folds them all). */
export function openCard(draft: AskDraft, qi: number | null): AskDraft {
  return { ...draft, open: qi };
}

/**
 * Move on after question `from` was answered: open the next question without
 * an answer (later ones first, then any earlier one skipped). `ready` when
 * every question has one, so Send is the next step; the cards then all fold.
 * An unanswered `from` stays open.
 */
export function advance(draft: AskDraft, from: number): { draft: AskDraft; ready: boolean } {
  if (!isAnswered(draft, from)) return { draft: { ...draft, open: from }, ready: false };
  const n = draft.questions.length;
  for (let step = 1; step < n; step++) {
    const qi = (from + step) % n;
    if (!isAnswered(draft, qi)) return { draft: { ...draft, open: qi }, ready: false };
  }
  return { draft: { ...draft, open: null }, ready: true };
}

/**
 * What goes out: question text to its answer, multiSelect picks joined with
 * ", " — the exact map the card has always sent.
 */
export function answersPayload(questions: DraftQuestion[], draft: AskDraft): Record<string, string> {
  const answers: Record<string, string> = {};
  questions.forEach((q, i) => {
    answers[q.question] = answerOf(draft.questions[i]);
  });
  return answers;
}

/** An option label split from its "(Recommended)" aside, which renders as a tag. */
export function splitRecommended(label: string): { label: string; recommended: boolean } {
  const m = /\s*\(recommended\)\s*/i.exec(label);
  if (!m) return { label, recommended: false };
  const rest = (label.slice(0, m.index) + ' ' + label.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return { label: rest || label, recommended: true };
}

/** Picked labels as they are read back aloud: without the "(Recommended)" aside. */
export function spokenAnswer(labels: string[]): string {
  return `${labels.map((l) => splitRecommended(l).label).join(', ')}.`;
}
