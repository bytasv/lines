/**
 * Conversation mode: what to say about the current turn. Reads the turn's
 * transcript items (the tail after its `user` row, built by `buildTranscript`)
 * and returns every line worth speaking so far, each with a stable key. The
 * hook speaks a key once; a rebuild, a reconnect or a replay returns the same
 * keys and so says nothing twice.
 *
 * Spoken: the agent's 🔊 lines (the summary blockquote and sparing mid-turn
 * news), checklist progress from narration or the task list, cues when the
 * agent needs the user, and the outcome. Never tool calls, MCP calls, results,
 * thinking, subagents or background tasks.
 *
 * Pure, tested in server/src/speechSelector.test.ts.
 */
import { SPOKEN_MARK, spokenLine, type QuickReply } from '@lines/shared';
import type { ToolBlock, TranscriptItem } from './transcript.ts';
import { narrationLabel, turnSteps, type TurnStep } from './turnSteps.ts';
import { firstSentences, speechText } from './speechText.ts';
import { mcpProvider, parseMcpToolName } from './mcpTools.ts';

export type SpeechKind = 'summary' | 'news' | 'checklist' | 'cue' | 'outcome' | 'fallback';

export interface SpeechLine {
  key: string;
  kind: SpeechKind;
  text: string;
  /** The reply text it reads, as the transcript shows it (a block of `spokenView`): marked there while it plays. */
  piece?: string;
  /** The checklist step it reads (a `TurnStep` key): that row is marked while it plays. */
  step?: string;
  /**
   * The tool call it reads about. Marks the row by the call it holds rather than
   * by step key: conversation mode's transcript leaves narration out, so its
   * steps are cut differently from the ones read here.
   */
  tool?: string;
}

/** Checklist intro: at most this many subjects, then "and N more". */
const INTRO_SUBJECTS = 5;

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** Lower-cased words only, for keys that survive whitespace and Markdown differences. */
function keyText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * The 🔊 pieces of one assistant text: a blockquote whose first line starts
 * with the marker (the whole quote is the piece), or a plain line starting with
 * it. `complete` is false for the streaming tail, where only pieces that have
 * already closed count: a quote once a non-quote line follows it, a plain line
 * once its newline has arrived.
 */
export function spokenPieces(text: string, complete: boolean): { text: string; quote: boolean }[] {
  const lines = text.split('\n');
  // The last element is a line still being written unless the text is final.
  const closedCount = complete ? lines.length : lines.length - 1;
  const out: { text: string; quote: boolean }[] = [];
  const isQuote = (line: string) => /^\s{0,3}>/.test(line);
  const unquote = (line: string) => line.replace(/^\s{0,3}(?:>\s?)+/, '');
  for (let i = 0; i < closedCount; i++) {
    const line = lines[i];
    if (isQuote(line) && unquote(line).trimStart().startsWith(SPOKEN_MARK)) {
      const body = [unquote(line)];
      let j = i + 1;
      while (j < lines.length && isQuote(lines[j])) {
        body.push(unquote(lines[j]));
        j++;
      }
      // Closed when a non-quote line follows it, or the text is final.
      const closed = complete ? true : j < closedCount;
      if (!closed) break;
      out.push({ text: body.join('\n'), quote: true });
      i = j - 1;
      continue;
    }
    if (line.trimStart().startsWith(SPOKEN_MARK)) out.push({ text: line, quote: false });
  }
  return out;
}

/** Text blocks of a top-level assistant item, joined. Thinking is never read. */
function assistantText(item: Extract<TranscriptItem, { kind: 'assistant' }>): string {
  return item.blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

/** How much of the checklist is read out: nothing, the agent's own plan, or every step it starts. */
export type ChecklistMode = 'off' | 'tasks' | 'all';

/** Imperative verbs a step label starts with, read as "-ing" ("Run the tests" -> "Running the tests"). */
const STEP_VERBS = new Set(
  (
    'run read check fix add update write edit create remove delete rename search find look install build test ' +
    'start stop open review refactor verify compare move clean inspect list load fetch count measure debug patch ' +
    'revert explore scan try make use set get wire apply generate format lint typecheck investigate trace profile ' +
    'reproduce draft plan replace split merge extract copy compile restart reload deploy commit push pull ' +
    'skim summarize summarise analyze analyse collect gather calculate compute determine identify map document ' +
    'sort filter parse validate examine audit assess evaluate download upload print show dump diff tail watch ' +
    'wait kill call invoke send post query prepare record scaffold seed migrate sync bump tag trim wrap log ' +
    'grep count confirm ensure double-check reorder simplify tighten clarify'
  ).split(' '),
);

/** "run" -> "running", "skim" -> "skimming", "update" -> "updating", "fix" -> "fixing". */
function gerund(verb: string): string {
  const v = verb.toLowerCase();
  // One syllable ending consonant-vowel-consonant doubles its last letter (not w, x, y).
  if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(v)) return `${v}${v.at(-1)}ing`;
  if (v.endsWith('ie')) return `${v.slice(0, -2)}ying`;
  if (v.endsWith('e') && !v.endsWith('ee')) return `${v.slice(0, -1)}ing`;
  return `${v}ing`;
}

/** A label read as what is happening now: "Run the tests" -> "Running the tests". */
function progressive(label: string): string {
  const [first, ...rest] = label.trim().split(/\s+/);
  if (!first || !STEP_VERBS.has(first.toLowerCase())) return label.trim();
  const g = gerund(first);
  return [g[0].toUpperCase() + g.slice(1), ...rest].join(' ');
}

/** File names read without their extension ("SessionView.tsx" -> "SessionView"). */
function dropExtensions(text: string): string {
  return text.replace(/\b([\w-]+)\.(?:tsx?|jsx?|mjs|cjs|json|md|css|scss|html|py|rs|go|rb|java|kt|swift|ya?ml|toml|sh|sql|txt)\b/g, '$1');
}

/** Most words a progress line keeps: shorter is quicker to synthesize and less to listen to. */
const BRIEF_WORDS = 8;

/**
 * A progress line cut to {@link BRIEF_WORDS}, at the last clause break inside
 * them when there is one ("Counting icons across web components and the landing
 * page" -> "Counting icons across web components").
 */
function brief(text: string): string {
  const words = text.split(/\s+/);
  if (words.length <= BRIEF_WORDS) return text;
  const head = words.slice(0, BRIEF_WORDS + 1).join(' ');
  const cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf(' and '), head.lastIndexOf('; '));
  if (cut > 0 && head.slice(0, cut).split(/\s+/).length >= 3) return head.slice(0, cut);
  return words.slice(0, BRIEF_WORDS).join(' ');
}

/** A label cleaned for speech: file extensions and a truncation mark dropped, briefed, no trailing stop. */
function spoken(label: string): string {
  return brief(speechText(dropExtensions(label.replace(/…\s*$/, ''))).replace(/[.…]+$/, '')).replace(/[,;:]+$/, '');
}

/** Starts with an "-ing" word: reads as something going on. */
const PROGRESSIVE = /^\w+ing\b/i;

/**
 * One tool call as what the agent is doing, or null when it has no plain
 * phrasing (it is then not read): its own description first (Bash, subagents),
 * else the file it works on, else what kind of thing it does — never a raw
 * command, a search pattern or a URL.
 */
function toolPhrase(tool: ToolBlock): string | null {
  if (/^Task(?:Create|Update|Get|List)$/.test(tool.name) || tool.name === 'TodoWrite') return null;
  const mcp = parseMcpToolName(tool.name);
  if (mcp) return `Using ${mcpProvider(mcp.server).label}.`;
  const description = typeof tool.input.description === 'string' ? tool.input.description.trim() : '';
  if (description) {
    const text = spoken(progressive(description));
    return text ? (PROGRESSIVE.test(text) ? `${text}.` : `Now: ${text}.`) : null;
  }
  const file = String(tool.input.file_path ?? tool.input.notebook_path ?? '').split('/').pop();
  if (file) {
    const verb = { Read: 'Reading', Write: 'Writing', Edit: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing' }[tool.name];
    if (verb) return `${verb} ${spoken(file)}.`;
  }
  switch (tool.name) {
    case 'Grep':
    case 'Glob':
      return 'Searching the code.';
    case 'WebSearch':
      return 'Searching the web.';
    case 'WebFetch':
      return 'Reading a web page.';
    case 'Bash':
      return 'Running a command.';
    default:
      return null;
  }
}

/**
 * The step as one short spoken line, or null when it should stay silent: the
 * agent's own plan read as it is, narration only when it says what it is about
 * to do ("Let me check the tests" -> "Checking the tests") — a statement or the
 * start of an answer is not a step — and a step that began with a tool call
 * (mode `all`) read from what that call does.
 */
function stepPhrase(step: TurnStep, mode: ChecklistMode): string | null {
  if (step.label === 'Thinking') return null;
  if (step.key.startsWith('k')) {
    const text = spoken(progressive(step.label));
    return text ? (PROGRESSIVE.test(text) ? `${text}.` : `Now: ${text}.`) : null;
  }
  const first = step.items[0];
  const narrated = first?.kind === 'assistant' && narrationLabel(assistantText(first)) === step.label;
  if (narrated) {
    const text = spoken(progressive(step.label));
    return PROGRESSIVE.test(text) ? `${text}.` : null;
  }
  if (mode !== 'all') return null;
  return step.tools[0] ? toolPhrase(step.tools[0]) : null;
}

function questionCue(input: Record<string, unknown>): string {
  const questions = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
  const q = questions[0];
  if (!q || typeof q.question !== 'string') return 'The agent has a question for you on screen.';
  const options = Array.isArray(q.options)
    ? (q.options as Record<string, unknown>[]).map((o) => (typeof o.label === 'string' ? o.label : '')).filter(Boolean)
    : [];
  const more = questions.length > 1 ? ` That's the first of ${questions.length} questions.` : '';
  const choices = options.length ? ` Options: ${options.join(', ')}.` : '';
  return `${speechText(q.question)}${choices}${more}`;
}

function permissionCue(item: Extract<TranscriptItem, { kind: 'permission' }>, toldPlan: boolean): string {
  switch (item.data.toolName) {
    case 'ExitPlanMode': {
      const about = item.data.quick && !toldPlan ? ` ${spokenLine(item.data.quick)}` : '';
      return `The plan is ready.${about} Say approve, or tell me what to change.`;
    }
    case 'AskUserQuestion':
      return questionCue(item.data.input);
    case 'Bash':
      return 'Needs your OK to run a command. Say yes or no.';
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Write':
      return 'Needs your OK to change a file. Say yes or no.';
    default:
      return 'Needs your OK to go on. Say yes or no.';
  }
}

export interface SelectorInput {
  /** The current turn: the items after its `user` row (that row may lead). */
  items: TranscriptItem[];
  /** Key of the turn's `user` row, which namespaces every line key. */
  turnKey: string;
  /** The turn is still running. */
  live: boolean;
  /** How much checklist progress to speak. */
  checklist: ChecklistMode;
  /** A workflow step has parked, waiting for approval. */
  parked?: boolean;
}

/** Every line worth speaking for the turn so far, in transcript order. */
export function selectSpeech(input: SelectorInput): SpeechLine[] {
  const { items, turnKey, live } = input;
  const out: SpeechLine[] = [];
  let spokeMarked = false;
  /** The turn's own short version, read already: a plan's card repeats it. */
  let quickRead: QuickReply | undefined;

  // Checklist: the task list's first appearance, then each step as it becomes active.
  if (input.checklist !== 'off' && live) {
    const agentItems = items.filter((i) => i.kind !== 'user');
    const steps = turnSteps(agentItems, true).filter((e): e is TurnStep => e.kind === 'step');
    const tasks = steps.filter((s) => s.key.startsWith('k'));
    if (tasks.length > 1) {
      // The subjects as created: a running task's row label is its activeForm.
      const created = agentItems.flatMap((i) =>
        i.kind === 'tool-group'
          ? i.tools.filter((t) => t.name === 'TaskCreate' && !t.isError && typeof t.input.subject === 'string')
          : [],
      );
      const labels = created.length === tasks.length ? created.map((t) => String(t.input.subject)) : tasks.map((t) => t.label);
      const subjects = labels.slice(0, INTRO_SUBJECTS).map((l) => speechText(l).replace(/\.$/, ''));
      const rest = tasks.length - subjects.length;
      out.push({
        key: `${turnKey}:tasks`,
        kind: 'checklist',
        text: `${countWord(tasks.length)} steps: ${subjects.join(', ')}${rest > 0 ? `, and ${rest} more` : ''}.`,
      });
    }
    const active = steps.filter((s) => s.status === 'active').at(-1);
    const phrase = active ? stepPhrase(active, input.checklist) : null;
    if (active && phrase) {
      out.push({
        key: `${turnKey}:now:${active.key}`,
        kind: 'checklist',
        text: phrase,
        step: active.key,
        ...(active.tools[0] ? { tool: active.tools[0].id } : {}),
      });
    }
    // Every step: within the step under way, its newest call too ("Running the
    // tests." after "Checking the tests."). Paced by the hook; the newest wins.
    const latest = input.checklist === 'all' && active && active.tools.length > 1 ? active.tools.at(-1) : undefined;
    const latestPhrase = latest ? toolPhrase(latest) : null;
    if (active && latest && latestPhrase && latestPhrase !== phrase) {
      out.push({ key: `${turnKey}:call:${latest.id}`, kind: 'checklist', text: latestPhrase, step: active.key, tool: latest.id });
    }
  }

  for (const item of items) {
    if (item.kind === 'assistant' || item.kind === 'streaming') {
      const text = item.kind === 'assistant' ? assistantText(item) : item.text;
      if (item.quick) {
        quickRead = item.quick;
        spokeMarked = true;
        const line = spokenLine(item.quick);
        out.push({ key: `${turnKey}:say:${keyText(line)}`, kind: 'summary', text: line, piece: line });
      }
      for (const piece of spokenPieces(text, item.kind === 'assistant')) {
        // The summary an agent used to write: the short version says it.
        if (item.quick && piece.quote) continue;
        const spoken = speechText(piece.text);
        if (!spoken) continue;
        spokeMarked = true;
        out.push({
          key: `${turnKey}:say:${keyText(spoken)}`,
          kind: piece.quote ? 'summary' : 'news',
          text: spoken,
          // What spokenView shows for it is the same cleaned text (see spokenOf).
          piece: spoken,
        });
      }
      continue;
    }
    if (item.kind === 'permission' && !item.resolution) {
      out.push({ key: `${turnKey}:perm:${item.data.requestId}`, kind: 'cue', text: permissionCue(item, !!quickRead) });
      continue;
    }
    if (item.kind === 'result') {
      if (item.stopped) out.push({ key: `${turnKey}:result:${item.key}`, kind: 'outcome', text: 'Stopped.' });
      else if (item.isError && !item.recovering) {
        const why = item.error ? firstSentences(item.error, 1) : '';
        out.push({
          key: `${turnKey}:result:${item.key}`,
          kind: 'outcome',
          text: why ? `The turn failed: ${why}` : 'The turn failed. The details are on screen.',
        });
      }
    }
  }

  // Ended with no 🔊 line at all: an older bridge, or the agent ignored the format.
  const fallback = spokeMarked ? null : fallbackAnswer(items);
  if (fallback) {
    out.push({
      key: `${turnKey}:fallback`,
      kind: 'fallback',
      text: fallback.more ? `${fallback.text} There's more in the written answer.` : fallback.text,
      piece: fallback.text,
    });
  }

  if (input.parked) {
    out.push({ key: `${turnKey}:parked`, kind: 'cue', text: 'This step is done. Approve it on screen, or tell me what to change.' });
  }
  return out;
}

/**
 * What a settled turn with no 🔊 line is read as: the first two sentences of
 * its final answer, and whether the answer goes on past them. Null while the
 * turn runs, after a failure or a stop, and when there is no answer text.
 */
function fallbackAnswer(
  items: TranscriptItem[],
): { item: Extract<TranscriptItem, { kind: 'assistant' }>; text: string; more: boolean } | null {
  const ended = items.some((i) => i.kind === 'result' && !i.isError && !i.stopped && !i.recovering);
  if (!ended) return null;
  const item = [...items]
    .reverse()
    .find((i): i is Extract<TranscriptItem, { kind: 'assistant' }> => i.kind === 'assistant' && !!assistantText(i).trim());
  if (!item) return null;
  const text = firstSentences(assistantText(item), 2);
  if (!text) return null;
  return { item, text, more: speechText(assistantText(item)).length > text.length + 2 };
}

/** The spoken parts of one text, as display text: what was (or will be) read out. */
function spokenOf(text: string, complete: boolean): string[] {
  return spokenPieces(text, complete)
    .map((p) => speechText(p.text))
    .filter(Boolean);
}

/**
 * Conversation mode's transcript: in a turn the user spoke, the agent's
 * replies show only what was read aloud — its 🔊 lines (or, when it wrote
 * none, the two sentences read in their place), as ordinary reply text. The
 * written answer and narration between tool calls are left out, except of a reply
 * that has a short version: that one is shown and read, with the rest behind "Full
 * reply" (quickTurns). Tool calls,
 * checklists, cards and results are untouched, and so is every typed turn.
 * Outside the mode the transcript is not passed through this at all, so the
 * full written answers are all there when the user goes back to reading.
 */
export function spokenView(items: TranscriptItem[], since = Infinity): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  let start = 0;
  for (let i = 1; i <= items.length; i++) {
    if (i < items.length && items[i].kind !== 'user') continue;
    out.push(...spokenTurn(items.slice(start, i), since));
    start = i;
  }
  return out;
}

/**
 * A turn is spoken when the bridge recorded its prompt (or a steer in it) as
 * spoken, or when that message was sent after conversation mode was entered
 * (`since`, ms epoch) — the panel stands in for the composer then, so it was
 * said, even on a bridge too old to record it.
 */
function spokenTurn(turn: TranscriptItem[], since: number): TranscriptItem[] {
  const spoken = turn.some((i) => (i.kind === 'user' || i.kind === 'interject') && (i.voice || i.ts >= since));
  if (!spoken) return turn;
  const marked = turn.some(
    (i) =>
      ((i.kind === 'assistant' || i.kind === 'streaming') && !!i.quick) ||
      (i.kind === 'assistant' && spokenOf(assistantText(i), true).length > 0) ||
      (i.kind === 'streaming' && spokenOf(i.text, false).length > 0),
  );
  const fallback = marked ? null : fallbackAnswer(turn);
  const out: TranscriptItem[] = [];
  for (const item of turn) {
    if ((item.kind === 'assistant' || item.kind === 'streaming') && item.quick) {
      out.push(item);
      continue;
    }
    if (item.kind === 'assistant') {
      const thinking = item.blocks.filter((b) => b.type === 'thinking');
      const said = item === fallback?.item ? [fallback.text] : spokenOf(assistantText(item), true);
      // A block per line read, so the one being read can be marked on its own.
      const blocks = [...thinking, ...said.map((text) => ({ type: 'text' as const, text }))];
      if (blocks.length) out.push({ ...item, blocks, spoken: true });
      continue;
    }
    if (item.kind === 'streaming') {
      const said = spokenOf(item.text, false);
      if (said.length) out.push({ ...item, text: said.join('\n\n'), spoken: true });
      continue;
    }
    out.push(item);
  }
  return out;
}

/**
 * The current turn of a session's items: from its last `user` row (a steered
 * `interject` does not start one). Null before any.
 */
export function currentTurn(items: TranscriptItem[]): { turnKey: string; items: TranscriptItem[] } | null {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'user') return { turnKey: items[i].key, items: items.slice(i) };
  }
  return null;
}

/**
 * Checklist lines are paced: at most one per this window, the newest step wins,
 * and never over the user or an answer. Short enough that the wait after "On
 * it." hears what the agent is doing; long enough not to narrate every tool call.
 */
export const CHECKLIST_THROTTLE_MS = 8_000;
