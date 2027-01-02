import { splitCommands, unwrapShell } from '@lines/shared';
import type { ToolBlock, ToolGroupItem, TranscriptItem } from './transcript.ts';
import { fileName, firstLine, patchChanges, toolSummary } from './toolFields.ts';
import { builtinToolLabel, humanizeToolName, mcpProvider, parseMcpToolName, toolSearchServer, toolSearchTitle } from './mcpTools.ts';

/**
 * One row of a folded turn's checklist: a stretch of the turn
 * that began with a piece of narration, or with a tool call when the agent said
 * nothing first. Inferred from the turn's own structure — agents here don't
 * write todo lists by default — so there are no pending future steps, only
 * what happened. A turn where the agent did keep a task list (TaskCreate /
 * TaskUpdate) shows those tasks instead, planned ones included.
 */
export interface TurnStep {
  kind: 'step';
  /** The step's first item's key: stable while later items are appended. */
  key: string;
  label: string;
  /** `pending` only for a task the agent has listed but not finished. */
  status: 'done' | 'active' | 'pending';
  /** The step's detail, rendered when the row is expanded. */
  items: TranscriptItem[];
  /** Top-level tool calls in the step, for the action count and the diff totals. */
  tools: ToolBlock[];
  /** The MCP server of the step's first tool, when the label names that call: its logo leads the label. */
  mcpServer?: string;
}

/**
 * An item that never hides inside a step: something the user has to act on (a
 * pending permission), the record of a decision the user made on one (it stays
 * where they answered it), the record of a turn that ended badly — the only
 * mount point for Retry — or a compaction in the middle of the turn.
 */
export interface TurnPassthrough {
  kind: 'passthrough';
  item: TranscriptItem;
}

export type TurnEntry = TurnStep | TurnPassthrough;

/** Label cap, in characters. */
const LABEL_CAP = 80;
/** A narration label shorter than this (in words) loses to the tool summary. */
const MIN_LABEL_WORDS = 3;

/** Openers that carry no information about the step ("Now let me check…"). */
const LEAD_IN = /^(?:(?:now|next|then|ok(?:ay)?|great|good|first|alright|so)\b[,:]?\s*|(?:let me|let's|i'll|i will|i'm going to|i need to|i am going to)\s+)/i;

export function isPassthrough(item: TranscriptItem): boolean {
  // Live text is never folded away (foldAgentTurns normally keeps it out of the card).
  if (item.kind === 'interject' || item.kind === 'streaming') return true;
  if (item.kind === 'permission') return !item.resolution || answeredByPerson(item);
  return item.kind === 'result' || item.kind === 'context-compact';
}

/**
 * A permission card that was put to the user and settled there: answered on
 * the card or by a reply, or expired while it waited. Ones an automatic path
 * decided (the guard, plan mode's read-only rule, the AI judge, a recovery)
 * are steps of the turn, not decisions, and fold with it.
 */
function answeredByPerson(item: Extract<TranscriptItem, { kind: 'permission' }>): boolean {
  if (item.data.auto) return false;
  if (item.resolution === 'expired') return true;
  const by = item.data.resolvedBy;
  return !by || by === 'user' || by === 'plan-reply';
}

/**
 * A successful result, or one the bridge is re-sending the turn after: it renders
 * nothing inside a turn card (the last row carries its cost and time), so it gets
 * no entry at all — not a step of its own, and not an empty passthrough slot that
 * would add a gap as the turn ends.
 */
function isQuietResult(item: TranscriptItem): boolean {
  return item.kind === 'result' && !item.isError && !item.stopped;
}

function assistantText(item: Extract<TranscriptItem, { kind: 'assistant' }>): string {
  return item.blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

/** Inline markdown reduced to its visible text. */
function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([^*_~]*?\S)\1/g, '$2')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gm, '');
}

/**
 * A step label from narration: the first sentence, markdown stripped, lead-ins
 * dropped, capped. Null when what remains is too thin to say anything.
 */
export function narrationLabel(text: string): string | null {
  const plain = stripMarkdown(text);
  const firstLine = plain.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';
  // Sentence end: punctuation followed by whitespace, so `foo.ts` stays whole.
  let sentence = firstLine.split(/(?<=[.!?:])\s+/, 1)[0].trim();
  let prev: string;
  do {
    prev = sentence;
    sentence = sentence.replace(LEAD_IN, '');
  } while (sentence !== prev);
  sentence = sentence.replace(/[.:]+$/, '').trim();
  if (sentence.split(/\s+/).filter(Boolean).length < MIN_LABEL_WORDS) return null;
  sentence = sentence[0].toUpperCase() + sentence.slice(1);
  return sentence.length > LABEL_CAP ? sentence.slice(0, LABEL_CAP - 1).trimEnd() + '…' : sentence;
}

/** The spawn tool; mirrors `isAgentTool` in agents.ts, which pulls in JSX and so
 *  can't be imported where this module is unit-tested (the server's node runner). */
function isSpawnTool(name: string): boolean {
  return name === 'Agent' || name === 'Task';
}

/** A subagent spawn's title: its `description`, else its prompt's first line. */
function spawnLabel(tool: ToolBlock): string | null {
  const { description, prompt } = tool.input ?? {};
  if (typeof description === 'string' && description.trim()) return description.trim();
  if (typeof prompt === 'string') {
    const first = prompt.split('\n').find((l) => l.trim() !== '')?.trim();
    if (first) return first.length > LABEL_CAP ? first.slice(0, LABEL_CAP - 1) + '…' : first;
  }
  return null;
}

/** Verb for a tool whose input names a file or a pattern, so the label reads as a phrase. */
const TOOL_VERBS: Record<string, string> = {
  Read: 'Read',
  Write: 'Write',
  Edit: 'Edit',
  MultiEdit: 'Edit',
  NotebookEdit: 'Edit',
  Grep: 'Search for',
  Glob: 'Find',
  WebFetch: 'Fetch',
  WebSearch: 'Search the web for',
  ViewImage: 'View',
};

function capped(text: string): string {
  return text.length > LABEL_CAP ? text.slice(0, LABEL_CAP - 1).trimEnd() + '…' : text;
}

/** `a.ts`, or `a.ts (+2 more)`. */
function named(paths: string[]): string {
  const more = paths.length - 1;
  return more > 0 ? `${fileName(paths[0])} (+${more} more)` : fileName(paths[0]);
}

// Flags whose value is the next argument. A short one can end a cluster (`-nA 3`);
// with anything after it, the value is already there (`-A3`).
const RG_VALUES =
  /^(?:-[^-ABCEMTdefgjmrt]*[ABCEMTdefgjmrt]|--(?:after-context|before-context|colors?|context|file|i?glob|max-(?:columns|count|depth)|regexp|replace|sortr?|type(?:-not)?))$/;
const GREP_VALUES =
  /^(?:-[^-ABCDdefm]*[ABCDdefm]|--(?:after-context|before-context|context|exclude(?:-dir)?|file|include|max-count|regexp))$/;
const HEAD_VALUES = /^(?:-[^-cn]*[cn]|--(?:bytes|lines))$/;
const SED_VALUES = /^(?:-[^-ef]*[ef]|--(?:expression|file))$/;

/** A command's arguments that are neither flags nor the value of one that `values` matches. */
function operands(args: string[], values?: RegExp): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') return [...out, ...args.slice(i + 1)];
    if (values?.test(args[i])) i++;
    else if (!args[i].startsWith('-')) out.push(args[i]);
  }
  return out;
}

/** What `rg` or `grep` looks for. Undefined for `rg --files`, which only lists. */
function searchPattern(args: string[], values: RegExp): string | undefined {
  if (args.includes('--files')) return undefined;
  const flag = args.findIndex((a) => /^(?:-[^-]*e|--regexp)$/.test(a) && values.test(a));
  return flag < 0 ? operands(args, values)[0] : args[flag + 1];
}

/** The files `sed -n '1,9p' <file>` prints. None for a sed that edits or rewrites. */
function sedFiles(args: string[]): string[] {
  const prints = args.some((a) => /^-[^-efi]*n/.test(a)) && !args.some((a) => /^(?:-[^-ef]*i|--in-place)/.test(a));
  if (!prints) return [];
  // The first operand is the script, unless `-e` or `-f` brought one.
  return operands(args, SED_VALUES).slice(args.some((a) => SED_VALUES.test(a)) ? 0 : 1);
}

/**
 * What a shell call does, from its first simple command: `Read b.ts` for
 * `sed -n '1,9p' a/b.ts; …`, `Run npm test` for anything without a better word.
 */
function commandLabel(source: string): string | null {
  const commands = splitCommands(unwrapShell(source));
  // `cd <repo> && …` is how agents open most shell calls; the rest says what it does.
  const command = commands.find((c) => c.words[0] !== 'cd') ?? commands[0];
  if (!command) return null;
  const [program, ...args] = command.words;
  switch (program) {
    case 'rg':
    case 'grep':
    case 'egrep': {
      const pattern = searchPattern(args, program === 'rg' ? RG_VALUES : GREP_VALUES);
      if (pattern) return capped(`Search for ${pattern}`);
      break;
    }
    case 'cat':
    case 'head':
    case 'tail':
    case 'sed': {
      // `cat > a.mjs <<'JS'` is how agents write a file from the shell.
      const written = command.redirects.find((r) => /^1?>>?$/.test(r.operator) && r.target !== '/dev/null');
      if (written) return capped(`Write ${fileName(written.target)}`);
      const files = program === 'sed' ? sedFiles(args) : operands(args, program === 'cat' ? undefined : HEAD_VALUES);
      if (files.length > 0) return capped(`Read ${named(files)}`);
      break;
    }
    case 'ls': {
      const paths = operands(args);
      return capped(`List ${paths.length > 0 ? named(paths) : 'files'}`);
    }
  }
  // `python3 - <<'PY'` has lost its heredoc here; the dash that read it says nothing.
  return capped(`Run ${firstLine(command.text.replace(/ -$/, ''))}`);
}

/** `Edit demo.ts (+1 more)` for a codex patch, by what it does to its files. */
function patchLabel(tool: ToolBlock): string | null {
  const changes = patchChanges(tool);
  if (changes.length === 0) return null;
  const all = (type: string) => changes.every((c) => c.type === type);
  const verb = all('add') ? 'Write' : all('delete') ? 'Delete' : 'Edit';
  return capped(`${verb} ${named(changes.map((c) => c.path))}`);
}

function toolLabel(tools: ToolBlock[]): string | null {
  const first = tools[0];
  if (!first) return null;
  if (isSpawnTool(first.name)) {
    const label = spawnLabel(first);
    if (label) return label;
  }
  // `select:mcp__linear__create_issue` reads `Load Linear · Create issue`.
  if (first.name === 'ToolSearch') {
    const title = toolSearchTitle(first.input);
    if (title) return capped(title);
  }
  // The agent's own words for the call (Bash's `description`) beat any rendering of its input.
  const description = str(first.input?.description);
  if (description) return capped(description[0].toUpperCase() + description.slice(1));
  const path = str(first.input?.file_path) ?? str(first.input?.notebook_path);
  const verb = TOOL_VERBS[first.name];
  if (verb && path) return `${verb} ${path.split('/').pop()}`;
  const target = str(first.input?.pattern) ?? str(first.input?.query) ?? str(first.input?.url);
  if (verb && target) return capped(`${verb} ${target}`);
  const action = first.name === 'Bash' ? commandLabel(str(first.input?.command) ?? '') : patchLabel(first);
  if (action) return action;
  const summary = toolSummary(first);
  // An MCP call reads `Linear · Create issue <summary>`, not its raw `mcp__linear__create_issue`.
  const mcp = parseMcpToolName(first.name);
  if (mcp) {
    const title = `${mcpProvider(mcp.server).label} · ${humanizeToolName(mcp.tool)}`;
    return capped(summary ? `${title} ${summary}` : title);
  }
  return summary ? `${first.name} ${summary}` : builtinToolLabel(first.name);
}

/**
 * The MCP server whose logo leads a step's label: set only when the label is
 * the first tool's own (no narration), and that tool is an MCP call.
 */
function labelServer(tools: ToolBlock[]): string | undefined {
  const first = tools[0];
  if (!first || str(first.input?.description)) return undefined;
  if (first.name === 'ToolSearch') return toolSearchServer(first.input);
  return parseMcpToolName(first.name)?.server;
}

interface Draft {
  items: TranscriptItem[];
  tools: ToolBlock[];
  narration: string | null;
  /** The raw narration, for when neither it nor a tool makes a good label. */
  rawNarration: string | null;
  /** Opened by narration, so it takes every tool call until the next narration. */
  narrated: boolean;
}

/**
 * Sub-groups cut from a merged group, cached on their first tool so a rebuild
 * that didn't touch the run hands back the same object and the memoized
 * ToolGroup underneath skips re-rendering. Tool blocks keep their identity
 * across rebuilds (reconcileItems), so the cache survives them too.
 */
const runCache = new WeakMap<ToolBlock, ToolGroupItem>();

/** `group` split into runs of consecutive calls to the same tool. */
function toolRuns(group: ToolGroupItem): ToolGroupItem[] {
  const runs: ToolBlock[][] = [];
  for (const t of group.tools) {
    const last = runs[runs.length - 1];
    if (last && last[0].name === t.name) last.push(t);
    else runs.push([t]);
  }
  if (runs.length <= 1) return [group];
  return runs.map((tools) => {
    const cached = runCache.get(tools[0]);
    if (cached && cached.tools.length === tools.length && cached.tools.every((t, i) => t === tools[i])) {
      return cached;
    }
    // Keyed like buildTranscript keys a group, by its first tool-use id.
    const run: ToolGroupItem = { kind: 'tool-group', key: `g${tools[0].id}`, tools };
    runCache.set(tools[0], run);
    return run;
  });
}

/** A step a following tool call joins: one opened by narration, or one with no tools yet. */
function takesTools(d: Draft | null): d is Draft {
  return !!d && (d.narrated || d.tools.length === 0);
}

/**
 * Steps inferred from a run of turn items, with passthrough items interleaved
 * where they occurred. `live`: the run is the live end of a running turn, so its
 * last step can be `active`.
 */
function inferSteps(items: TranscriptItem[], live: boolean): TurnEntry[] {
  const out: (Draft | TurnPassthrough)[] = [];
  let cur: Draft | null = null;
  const open = (): Draft => {
    const d: Draft = { items: [], tools: [], narration: null, rawNarration: null, narrated: false };
    out.push(d);
    return d;
  };

  for (const item of items) {
    if (isQuietResult(item)) continue;
    if (isPassthrough(item)) {
      out.push({ kind: 'passthrough', item });
      continue;
    }
    if (item.kind === 'assistant') {
      const text = assistantText(item);
      if (text) {
        const d = (cur = open());
        d.items.push(item);
        d.narration = narrationLabel(text);
        d.rawNarration = text;
        d.narrated = true;
        continue;
      }
      // Thinking-only: leads into the next silent call, else part of the current step.
      (cur = takesTools(cur) ? cur : open()).items.push(item);
      continue;
    }
    if (item.kind === 'tool-group') {
      if (cur?.narrated) {
        cur.items.push(item);
        cur.tools.push(...item.tools);
        continue;
      }
      // Silent calls (no narration since the last step): buildTranscript has already
      // merged them into one group, so a turn that never narrates would be a single
      // row. Each run of the same tool is a step of its own instead.
      for (const run of toolRuns(item)) {
        const d = (cur = takesTools(cur) ? cur : open());
        d.items.push(run);
        d.tools.push(...run.tools);
      }
      continue;
    }
    (cur ??= open()).items.push(item);
  }

  let lastStep = -1;
  for (let i = out.length - 1; i >= 0; i--) {
    if (!('kind' in out[i])) {
      lastStep = i;
      break;
    }
  }

  return out.map((entry, i): TurnEntry => {
    if ('kind' in entry) return entry;
    // The last step of a live turn stays active even between tool calls: the next
    // call usually lands in it, and a done→active flicker per call reads as noise.
    const status = live && i === lastStep ? 'active' : 'done';
    const fromTool = entry.narration ? null : toolLabel(entry.tools);
    const label =
      entry.narration ??
      fromTool ??
      (entry.rawNarration ? stripMarkdown(entry.rawNarration).trim().slice(0, LABEL_CAP) : null) ??
      'Thinking';
    const mcpServer = fromTool ? labelServer(entry.tools) : undefined;
    return {
      kind: 'step',
      key: entry.items[0].key,
      label,
      status,
      items: entry.items,
      tools: entry.tools,
      ...(mcpServer ? { mcpServer } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// The agent's own task list (TaskCreate / TaskUpdate, or update_steps of GPT and Gemini)

/** One task in the agent's list, as of some point in the transcript. */
export interface TaskState {
  /** The CLI's task id (`Task #3 created…`), or `?<tool id>` until the create call returns. */
  id: string;
  /** Tool-use id of the TaskCreate call: stable even while `id` is provisional. */
  createdBy: string;
  subject: string;
  activeForm?: string;
  status: 'pending' | 'in_progress' | 'completed';
}

const TASK_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList', 'update_steps']);

function isTaskTool(name: string): boolean {
  return TASK_TOOLS.has(name);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/**
 * Applies one task-tool call to `tasks` (mutated; ordered by creation).
 * Returns the task an update moved, if any.
 */
function applyTaskCall(tasks: TaskState[], tool: ToolBlock): { id: string; status?: string } | null {
  if (tool.isError) return null;
  if (tool.name === 'TaskCreate') {
    const subject = str(tool.input.subject);
    if (!subject) return null;
    const id = /^Task #(\S+) created/.exec(tool.result ?? '')?.[1] ?? `?${tool.id}`;
    tasks.push({ id, createdBy: tool.id, subject, activeForm: str(tool.input.activeForm), status: 'pending' });
    return null;
  }
  if (tool.name === 'update_steps') return applySteps(tasks, tool);
  if (tool.name !== 'TaskUpdate') return null;
  const id = str(tool.input.taskId)?.replace(/^#/, '');
  const i = id ? tasks.findIndex((t) => t.id === id) : -1;
  if (i < 0) return null;
  const status = tool.input.status;
  if (status === 'deleted') {
    tasks.splice(i, 1);
    return { id: id!, status: 'deleted' };
  }
  const prev = tasks[i];
  tasks[i] = {
    ...prev,
    subject: str(tool.input.subject) ?? prev.subject,
    activeForm: str(tool.input.activeForm) ?? prev.activeForm,
    status: status === 'pending' || status === 'in_progress' || status === 'completed' ? status : prev.status,
  };
  return { id: id!, status: typeof status === 'string' ? status : undefined };
}

/** GPT and Gemini send their whole list with every change, and know a step by its title alone. */
function applySteps(tasks: TaskState[], tool: ToolBlock): { id: string; status: string } | null {
  const steps = (Array.isArray(tool.input.steps) ? tool.input.steps : []).flatMap((s: { title?: unknown; status?: unknown } | null, i) => {
    const subject = str(s?.title);
    if (!subject) return [];
    const status: TaskState['status'] = s!.status === 'in_progress' ? 'in_progress' : s!.status === 'pending' ? 'pending' : 'completed';
    const old = tasks.find((t) => t.subject === subject);
    return [{ id: old?.id ?? `${tool.id}.${i}`, createdBy: old?.createdBy ?? `${tool.id}.${i}`, subject, status }];
  });
  if (!steps.length) return null;
  tasks.splice(0, tasks.length, ...steps);
  const now = steps.find((s) => s.status === 'in_progress');
  return now ? { id: now.id, status: now.status } : { id: '', status: 'completed' };
}

function taskCalls(item: TranscriptItem): ToolBlock[] {
  return item.kind === 'tool-group' ? item.tools.filter((t) => isTaskTool(t.name)) : [];
}

function sameTasks(a: readonly TaskState[], b: readonly TaskState[]): boolean {
  return (
    a.length === b.length &&
    a.every((t, i) => {
      const u = b[i];
      return (
        t.id === u.id &&
        t.createdBy === u.createdBy &&
        t.subject === u.subject &&
        t.activeForm === u.activeForm &&
        t.status === u.status
      );
    })
  );
}

/** The work done while a task was in progress. */
interface Bucket {
  items: TranscriptItem[];
  tools: ToolBlock[];
}

/** What a folded turn's task list has to know of the cards around it. */
export interface TaskCarry {
  /** The open tasks (not completed) it starts with. */
  tasks: readonly TaskState[];
  /**
   * Set when an earlier card of the same turn showed the list: this one goes on with it.
   * `done` are the tasks finished up there, `work` what was done on the open ones, by
   * `createdBy`.
   */
  from?: { done: readonly TaskState[]; work: ReadonlyMap<string, Bucket> };
  /** The tasks (`createdBy`) a later card of the same turn goes on with: no row here. */
  moved?: readonly string[];
}

const NO_CARRY: TaskCarry = { tasks: [] };

const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function sameCarry(a: TaskCarry, b: TaskCarry): boolean {
  if (!sameTasks(a.tasks, b.tasks) || !sameList(a.moved ?? [], b.moved ?? [])) return false;
  if (!a.from || !b.from) return a.from === b.from;
  const { work } = b.from;
  return (
    sameTasks(a.from.done, b.from.done) &&
    a.from.work.size === work.size &&
    [...a.from.work].every(([id, w]) => sameList(w.items, work.get(id)?.items ?? []))
  );
}

/**
 * What each folded turn's task list starts with, keyed by the turn's key: the list
 * carries across turns, so a turn can finish what an earlier one planned. Turns with
 * nothing to know are absent. An entry equal to the one in `prev` is handed back
 * as-is, so a memoized row sees no change.
 *
 * A question, a plan card or a message sent meanwhile cuts one turn into several cards.
 * Every task has its row in one of them only: a finished one in the card it was finished
 * in, an open one, with all the work done on it, in the last card that made a call.
 */
export function taskCarries(items: TranscriptItem[], prev?: ReadonlyMap<string, TaskCarry>): Map<string, TaskCarry> {
  const out = new Map<string, TaskCarry>();
  const tasks: TaskState[] = [];
  /** The last card of the running turn that shows the list. */
  let holder: { key: string; items: TranscriptItem[] } | null = null;
  const apply = (item: TranscriptItem) => {
    for (const t of taskCalls(item)) applyTaskCall(tasks, t);
  };
  const settles = (item: TranscriptItem) => item.kind === 'result' && !item.recovering;
  const endTurn = () => {
    holder = null;
    for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i].status === 'completed') tasks.splice(i, 1);
  };
  for (const item of items) {
    if (item.kind !== 'agent-turn' && item.kind !== 'quick-turn') {
      apply(item);
      if (item.kind === 'user' || settles(item)) endTurn();
      continue;
    }
    const open = tasks.filter((t) => t.status !== 'completed');
    // Without a call of its own a card is words only, and the list stays where it is.
    const from: typeof holder = item.items.some((i) => i.kind === 'tool-group') ? holder : null;
    if (from) {
      const carry = out.get(from.key) ?? NO_CARRY;
      const { buckets } = runTasks(from.items, carry);
      out.set(from.key, { ...carry, moved: open.map((t) => t.createdBy) });
      const work = new Map(open.flatMap((t) => (buckets.has(t.createdBy) ? [[t.createdBy, buckets.get(t.createdBy)!]] : [])));
      out.set(item.key, { tasks: open, from: { done: tasks.filter((t) => t.status === 'completed'), work } });
    } else if (open.length > 0) {
      out.set(item.key, { tasks: open });
    }
    if (from || item.items.some((i) => taskCalls(i).length > 0)) holder = item;
    for (const child of item.items) apply(child);
    if (item.items.some(settles)) endTurn();
  }
  for (const [key, carry] of out) {
    const old = prev?.get(key);
    if (old && sameCarry(old, carry)) out.set(key, old);
  }
  return out;
}

/** The card that shows the call or message `find` matches, when its task moved there from an earlier one. */
export function movedTo(
  carries: ReadonlyMap<string, TaskCarry>,
  find: (items: TranscriptItem[]) => boolean,
): string | undefined {
  // The last card that has it: work can move more than once.
  return [...carries].filter(([, c]) => c.from && [...c.from.work.values()].some((w) => find(w.items))).at(-1)?.[0];
}

/** Walks a turn's items through its task list: the tasks at its end, and where its work went. */
function runTasks(items: TranscriptItem[], carry: TaskCarry) {
  const tasks: TaskState[] = [...(carry.from?.done ?? []), ...carry.tasks].map((t) => ({ ...t }));
  const buckets = new Map<string, Bucket>();
  for (const [id, w] of carry.from?.work ?? []) buckets.set(id, { items: [...w.items], tools: [...w.tools] });
  const before: TranscriptItem[] = [];
  const after: TranscriptItem[] = [];
  const passthrough: TranscriptItem[] = [];
  const compactions: { task: string; item: TranscriptItem }[] = [];
  let owner: string | null = tasks.find((t) => t.status === 'in_progress')?.createdBy ?? null;
  let started = owner !== null;

  const push = (item: TranscriptItem, tools: ToolBlock[]) => {
    if (owner) {
      let b = buckets.get(owner);
      if (!b) buckets.set(owner, (b = { items: [], tools: [] }));
      b.items.push(item);
      b.tools.push(...tools);
    } else {
      (started ? after : before).push(item);
    }
  };

  for (const item of items) {
    if (isQuietResult(item)) continue;
    if (item.kind === 'context-compact') {
      if (owner) compactions.push({ task: owner, item });
      else push(item, []);
      continue;
    }
    if (isPassthrough(item)) {
      passthrough.push(item);
      continue;
    }
    if (item.kind !== 'tool-group') {
      push(item, []);
      continue;
    }
    for (const run of toolRuns(item)) {
      if (!isTaskTool(run.tools[0].name)) {
        push(run, run.tools);
        continue;
      }
      // The bookkeeping calls themselves are the list; they get no row of their own.
      for (const t of run.tools) {
        const moved = applyTaskCall(tasks, t);
        if (!moved) continue;
        const task = tasks.find((x) => x.id === moved.id);
        if (moved.status === 'in_progress' && task) {
          owner = task.createdBy;
          started = true;
        } else if (owner && (!task || task.createdBy === owner) && moved.status !== 'pending') {
          owner = null;
        }
      }
    }
  }

  return { tasks, buckets, before, after, passthrough, compactions, owner, started };
}

/**
 * A turn the agent kept a task list in: one row per task (open ones carried in
 * from earlier turns, then the ones created here), each holding the work done
 * while it was in progress. Work before the first task starts, and after the
 * last one ends, keeps its inferred steps above and below the list, and so does
 * the work of a task dropped since, above it. Passthrough items follow the list,
 * except a compaction: it follows the task it happened in.
 */
function taskSteps(items: TranscriptItem[], live: boolean, carry: TaskCarry): TurnEntry[] {
  const { tasks: all, buckets, before, after, passthrough, compactions, owner, started } = runTasks(items, carry);
  // Each task has one row in the whole turn (taskCarries).
  const above = new Set(carry.from?.done.map((t) => t.createdBy));
  const elsewhere = (t: TaskState) =>
    !!carry.moved?.includes(t.createdBy) ||
    (above.has(t.createdBy) && t.status === 'completed' && !buckets.has(t.createdBy));
  const tasks = all.filter((t) => !elsewhere(t));
  const dropped = [...buckets].filter(([id]) => !all.some((t) => t.createdBy === id)).flatMap(([, b]) => b.items);

  const out: TurnEntry[] = [];
  // Work before any task started is still live only while no task has.
  out.push(...inferSteps([...dropped, ...before], live && !started));
  for (const task of tasks) {
    const b = buckets.get(task.createdBy) ?? { items: [], tools: [] };
    const status: TurnStep['status'] =
      task.status === 'completed' ? 'done' : task.status === 'in_progress' && live ? 'active' : 'pending';
    out.push({
      kind: 'step',
      key: `k${task.createdBy}`,
      label: status === 'active' && task.activeForm ? task.activeForm : task.subject,
      status,
      items: b.items,
      tools: b.tools,
    });
    for (const c of compactions) if (c.task === task.createdBy) out.push({ kind: 'passthrough', item: c.item });
  }
  out.push(...inferSteps(after, live && owner === null));
  // The task a compaction happened in may have been deleted since, or have moved on.
  for (const c of compactions) {
    if (!tasks.some((t) => t.createdBy === c.task)) out.push({ kind: 'passthrough', item: c.item });
  }
  for (const item of passthrough) out.push({ kind: 'passthrough', item });
  return out;
}

/**
 * Splits a folded turn's items into checklist entries. `live` is whether the
 * turn is still running: only then can a step be `active`. `carry` is what its task
 * list starts with ({@link taskCarries}); when the turn itself makes a task call, or goes
 * on with the list of a card above, the rows are those tasks, otherwise steps are inferred.
 */
export function turnSteps(items: TranscriptItem[], live: boolean, carry: TaskCarry = NO_CARRY): TurnEntry[] {
  const goesOn = !!carry.from && carry.tasks.length > 0;
  return goesOn || items.some((i) => taskCalls(i).length > 0) ? taskSteps(items, live, carry) : inferSteps(items, live);
}
