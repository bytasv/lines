/**
 * Conversation mode: the agent asking something mid-turn — a question with
 * options (AskUserQuestion), a permission to run a tool, or a plan to approve —
 * and how a spoken reply answers it. The panel turns into an answer card for
 * these (ConversationPanel), and what the user says goes to the card instead of
 * being queued behind a turn that is waiting on them.
 *
 * Pure, tested in server/src/conversationAsk.test.ts.
 */
import type { ToolBlock, TranscriptItem } from './transcript.ts';
import { ASSET_DELETE_TOOL, assetsToDelete, GEN_PROPOSE_TOOL, genUsd, readGenSummary } from '@lines/shared';
import { START_SESSION_TOOL } from './startSession.ts';
import { toolSummary } from './toolFields.ts';
import { normalizeUtterance } from './voiceIntent.ts';

export interface AskOption {
  label: string;
  description?: string;
}

export interface AskQuestion {
  /** Its position in the tool input's `questions`, before any were dropped as empty. */
  index: number;
  question: string;
  /** The short tag the agent gave it ("Auth method"), when it gave one. */
  header?: string;
  multiSelect: boolean;
  options: AskOption[];
}

export type ConversationAsk =
  | {
      kind: 'question';
      requestId: string;
      questions: AskQuestion[];
      /** The tool input as asked, echoed back with the answers. */
      input: Record<string, unknown>;
    }
  | {
      kind: 'permission';
      requestId: string;
      title: string;
      detail: string;
      /** The new-session offer: "no" means do it here, not a refusal. */
      offer?: true;
    }
  | { kind: 'plan'; requestId: string; headline: string };

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function parseQuestions(input: Record<string, unknown>): AskQuestion[] {
  const raw = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
  return raw
    .map((q, index) => ({
      index,
      question: str(q.question),
      ...(str(q.header) ? { header: str(q.header) } : {}),
      multiSelect: q.multiSelect === true,
      options: (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : [])
        .map((o) => ({ label: str(o.label), ...(str(o.description) ? { description: str(o.description) } : {}) }))
        .filter((o) => o.label),
    }))
    .filter((q) => q.question);
}

/** The plan's first non-empty line, as its title. */
export function planHeadline(plan: string): string {
  const line =
    plan
      .split('\n')
      .find((l) => l.trim().length > 0)
      ?.replace(/^[#*\s>-]+/, '')
      .trim() ?? '';
  return line.length > 100 ? `${line.slice(0, 100)}…` : line;
}

function permissionAsk(requestId: string, toolName: string, input: Record<string, unknown>): ConversationAsk {
  const firstLine = (v: unknown) => str(v).split('\n')[0] ?? '';
  switch (toolName) {
    case 'Bash':
      return { kind: 'permission', requestId, title: 'Run this command?', detail: firstLine(input.command) };
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { kind: 'permission', requestId, title: 'Edit this file?', detail: str(input.file_path ?? input.notebook_path) };
    case 'Write':
      return { kind: 'permission', requestId, title: 'Write this file?', detail: str(input.file_path) };
    case 'WebFetch':
      return { kind: 'permission', requestId, title: 'Open this page?', detail: str(input.url) };
    case START_SESSION_TOOL:
      return { kind: 'permission', requestId, title: 'Start this as a new session?', detail: firstLine(input.title), offer: true };
    case GEN_PROPOSE_TOOL: {
      const summary = readGenSummary(input);
      return {
        kind: 'permission',
        requestId,
        title: summary ? `Generate this? ${summary.title}, about ${genUsd(summary.estimateUsd)}` : 'Generate this?',
        detail: summary ? `With ${summary.model}` : '',
      };
    }
    case ASSET_DELETE_TOOL: {
      const names = assetsToDelete(input).map((a) => a.name);
      return { kind: 'permission', requestId, title: `Delete ${names.length === 1 ? 'this asset' : `these ${names.length} assets`}?`, detail: names.slice(0, 5).join(', ') };
    }
    default: {
      const tool: ToolBlock = { type: 'tool', id: requestId, name: toolName, input };
      return { kind: 'permission', requestId, title: `Allow ${toolName}?`, detail: toolSummary(tool) };
    }
  }
}

/**
 * What the agent is waiting on in this turn, if anything: its newest
 * unanswered request. `answered` holds requests the user has just answered
 * whose resolution has not come back yet.
 */
export function pendingAsk(items: TranscriptItem[], answered: ReadonlySet<string> = new Set()): ConversationAsk | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind !== 'permission' || item.resolution) continue;
    const { requestId, toolName, input } = item.data;
    if (answered.has(requestId)) return null;
    if (toolName === 'AskUserQuestion') {
      const questions = parseQuestions(input ?? {});
      return questions.length ? { kind: 'question', requestId, questions, input: input ?? {} } : null;
    }
    if (toolName === 'ExitPlanMode') {
      return { kind: 'plan', requestId, headline: planHeadline(str(input?.plan)) || 'The plan is ready' };
    }
    return permissionAsk(requestId, toolName, input ?? {});
  }
  return null;
}

const ORDINALS: Record<string, number> = {
  one: 0,
  first: 0,
  '1': 0,
  two: 1,
  second: 1,
  '2': 1,
  three: 2,
  third: 2,
  '3': 2,
  four: 3,
  fourth: 3,
  '4': 3,
  five: 4,
  fifth: 4,
  '5': 4,
  six: 5,
  sixth: 5,
  '6': 5,
};

/** Words that carry no choice: "let's go with", "I'd pick the", "option", "please". */
const FILLER = new Set([
  'let',
  "let's",
  'lets',
  's',
  'go',
  'with',
  'i',
  "i'd",
  'id',
  'would',
  'pick',
  'choose',
  'take',
  'use',
  'want',
  'the',
  'a',
  'an',
  'option',
  'number',
  'one',
  'please',
  'ok',
  'okay',
  'yeah',
  'yes',
  'um',
  'uh',
  'and',
  'answer',
  'is',
  'it',
  'that',
]);

function words(text: string): string[] {
  return normalizeUtterance(text).split(' ').filter(Boolean);
}

/** A label without its "(Recommended)"-style aside, as words. */
function labelWords(label: string): string[] {
  return words(label.replace(/\([^)]*\)/g, ' '));
}

function containsRun(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * The options a spoken answer picks, or null when it picks none clearly — the
 * caller then sends the words themselves as the free-text answer, which is
 * what the agent asked "Other" for. Recognises an ordinal ("two", "the second
 * one", "option 3") and a label said in full, or most of a longer label's
 * words. Not clear: a single-select answer naming two options, or a pick with
 * more said around it ("Postgres, but only for reads") — the agent should get
 * those words, not a bare label.
 */
export function matchOptions(text: string, q: AskQuestion): string[] | null {
  const said = words(text);
  if (said.length === 0 || q.options.length === 0) return null;
  const rest = said.filter((w) => !FILLER.has(w));
  // An ordinal and nothing else ("the second one" -> "second"; "one" is filler).
  const ordinal = rest.length === 1 && rest[0] in ORDINALS ? rest[0] : rest.length === 0 && said.includes('one') ? 'one' : null;
  if (ordinal !== null) {
    const index = ORDINALS[ordinal];
    return index < q.options.length ? [q.options[index].label] : null;
  }
  const hits = q.options.filter((o) => {
    const lw = labelWords(o.label);
    if (lw.length === 0) return false;
    if (containsRun(said, lw)) return true;
    // Most of a longer label's words, in any order ("existing session view").
    const content = lw.filter((w) => !FILLER.has(w));
    if (content.length < 2) return false;
    return content.filter((w) => said.includes(w)).length / content.length >= 0.67;
  });
  if (hits.length === 0 || (hits.length > 1 && !q.multiSelect)) return null;
  const covered = new Set(hits.flatMap((o) => labelWords(o.label)));
  if (rest.filter((w) => !covered.has(w)).length > 2) return null;
  return hits.map((o) => o.label);
}

const YES = /^(?:yes|yeah|yep|yup|sure|ok|okay|allow|allow it|approve|approved|go ahead|go for it|do it|run it|fine|please do|yes please|that's fine|sounds good)(?: please| go ahead| do it| run it)?$/;
const NO = /^(?:no|nope|nah|deny|denied|don't|do not|don't run it|don't do that|skip it|skip|not now|no thanks)(?: please| thanks)?$/;
const APPROVE = /^(?:yes|yeah|yep|sure|ok|okay|approve|approved|approve it|go ahead|go for it|do it|proceed|ship it|looks good|sounds good|let's do it|lets do it|implement it|build it|start)(?: please| go ahead| do it| approve it)?$/;
const KEEP_PLANNING = /^(?:no|nope|not yet|keep planning|wait|hold on|let's keep planning)(?: please)?$/;
const SUBMIT = /^(?:send|send it|send them|done|i'm done|im done|that's it|thats it|that's all|thats all)(?: please| thanks)?$/;
const DISMISS = /^(?:skip|skip it|cancel|never mind|nevermind|dismiss|forget it)(?: please)?$/;

/** A spoken yes or no to a permission card; null for anything else. */
export function permissionReply(text: string): 'allow' | 'deny' | null {
  const n = normalizeUtterance(text);
  if (YES.test(n)) return 'allow';
  if (NO.test(n)) return 'deny';
  return null;
}

/** A spoken approve (or "keep planning") to a plan; null means feedback on it. */
export function planReply(text: string): 'approve' | 'keep-planning' | null {
  const n = normalizeUtterance(text);
  if (APPROVE.test(n)) return 'approve';
  if (KEEP_PLANNING.test(n)) return 'keep-planning';
  return null;
}

/** "Send" / "done" / "that's it": send the answers given so far (a multiSelect pick list). */
export function submitReply(text: string): boolean {
  return SUBMIT.test(normalizeUtterance(text));
}

/** "Skip" / "never mind" to a question: dismiss it. */
export function dismissReply(text: string): boolean {
  return DISMISS.test(normalizeUtterance(text));
}

/** A question read aloud: the question and its options. */
export function questionLine(q: AskQuestion): string {
  const options = q.options.map((o) => o.label);
  return options.length ? `${q.question} Options: ${options.join(', ')}.` : q.question;
}
