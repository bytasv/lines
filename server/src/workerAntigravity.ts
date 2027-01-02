// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * The worker's Antigravity half: one `agy acp` process per turn, and what may run beside it.
 *
 * Here for the reason workerCodex.ts is: a bridge reload must not end a turn. Three things
 * run on it, all through `runTurn`:
 *
 * - The session's own turn. A message sent while it runs is a second prompt to the same
 *   process, which the CLI takes in at its next step.
 * - Kubi jobs: a helper in a conversation of its own. The CLI has sub-agents, but a turn
 *   stays open until they end, which would hold the chat. A job is reported the way the
 *   Claude CLI reports a background task, under the card of the call that started it.
 * - Commands started with `IsDaemon`. They live as long as the process, so it is kept
 *   between turns while there are any, and the next turn runs on it.
 *
 * What each call is called, and what a question or an answer looks like, is in
 * shared/antigravity.ts. Who may do what is the bridge's to say.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { promisify } from 'node:util';
import {
  addAgyUsage,
  agyAnswers,
  agyCall,
  agyCallMessage,
  agyMessage,
  agyQuestions,
  agyResultMessage,
  agyTextDelta,
  agyThoughtDelta,
  agyToolUseId,
  agyUsage,
  kubiJobCall,
  type AgyCall,
  type AgyUpdate,
  type AgyUsage,
} from '../../shared/antigravity.ts';
import { splitCommands } from '../../shared/shellCommand.ts';
import { acp, acpServers } from './antigravityAcp.ts';
import { agyStatus } from './antigravityCli.ts';
import { planModeVerdict } from './autoGuard.ts';

type Event = Record<string, unknown> & { type: string };

interface Answer {
  behavior?: string;
  /** Question text to chosen labels, for `AskUserQuestion`. */
  answers?: Record<string, string>;
}

export interface AgyHooks {
  event: (id: string, message: Event) => void;
  ended: (id: string, error?: string) => void;
  /** Ask the bridge about one call, by the id of its row. `signal`: what asks is over, and its card with it. */
  approve: (id: string, name: string, input: Record<string, unknown>, toolUseId?: string, signal?: AbortSignal) => Promise<Answer>;
}

/** What a push carries. Built by the bridge (`buildAgyOptions`). */
interface AgyOptions {
  cwd?: unknown;
  model?: unknown;
  effort?: unknown;
  resume?: string;
  planning?: boolean;
  designing?: boolean;
  /** The plan was answered with a message: talk about it, without asking the CLI for another. */
  discussing?: boolean;
  mcpServers?: Record<string, unknown>;
  additionalDirectories?: string[];
  /** Lines' own rules, added to the CLI's system prompt. */
  instructions?: string;
  /** Folders outside the project it may read without asking. */
  readable?: string[];
}

interface AgyMessage {
  text: string;
  images?: string[];
  /** Goes into the turn that runs, under this id. */
  steer?: boolean;
  clientId?: string;
  compact?: boolean;
  /** Work for a Kubi job instead of the session's own conversation. */
  job?: { id: string; title: string };
}

const INIT_MS = 30_000;
/** How long a cancelled turn has to end by itself. */
const CANCEL_MS = 2_500;
const DAEMON_POLL_MS = 3_000;

const dataDir = () => join(homedir(), '.gemini', 'lines-agy');

/** A process with its conversation loaded. */
interface Conversation {
  client: ReturnType<typeof acp>;
  on: Parameters<typeof acp>[2];
  sessionId: string;
  /** Commands that outlive their turn, by the id of their row. */
  daemons: Map<string, string>;
  /** The process's children before the first of them: its tool servers. */
  servers?: Set<number>;
  poll?: NodeJS.Timeout;
}

/** A turn in flight. */
interface Turn {
  steer: (message: AgyMessage) => void;
  stop: () => void;
  stopping: boolean;
  /** The next turn was asked for while this one was being stopped: how it ended is no news. */
  replaced?: boolean;
  over: Promise<void>;
}

interface Job {
  sessionId: string;
  title: string;
  toolUseId: string;
  turn?: Turn;
  stopped: boolean;
}

/** How what happens in a turn is told: the session's own, or a job's. */
interface Sink {
  /** The card its messages belong under; null for the session's own. */
  parent: string | null;
  event: (message: Event) => void;
  approve: (name: string, input: Record<string, unknown>, toolUseId?: string, signal?: AbortSignal) => Promise<Answer>;
}

interface Outcome {
  status: 'completed' | 'failed' | 'stopped';
  error?: string;
  usage?: AgyUsage;
  /** The last thing it said. */
  text: string;
  plan?: string;
  messageId?: string;
}

const turns = new Map<string, Turn>();
/** Processes kept between turns for the commands that run in them. */
const kept = new Map<string, Conversation>();
const jobs = new Map<string, Job>();
/** Rows of calls that start a job, until the job they start arrives from the bridge. */
const jobCalls = new Map<string, { toolUseId: string; title: string }[]>();
let hooks: AgyHooks | undefined;

/** The session's job at work, if it has one. */
const jobOf = (sessionId: string) => [...jobs].find(([, job]) => job.sessionId === sessionId);

function backgroundTasks(sessionId: string) {
  return [
    ...[...jobs]
      .filter(([, job]) => job.sessionId === sessionId)
      .map(([id, job]) => ({ task_id: id, task_type: 'local_agent', description: job.title })),
    ...[...(conversationOf(sessionId)?.daemons ?? [])].map(([id, description]) => ({ task_id: id, task_type: 'local_bash', description })),
  ];
}

/** Conversations of turns in flight, for the commands they have started. */
const open = new Map<string, Conversation>();
const conversationOf = (sessionId: string) => open.get(sessionId) ?? kept.get(sessionId);

const tellTasks = (sessionId: string) =>
  hooks?.event(sessionId, { type: 'system', subtype: 'background_tasks_changed', tasks: backgroundTasks(sessionId) });

/** What of a session is alive here, for the `hello` snapshot. */
export function agyLiveInfo() {
  const ids = new Set([...turns.keys(), ...kept.keys(), ...[...jobs.values()].map((job) => job.sessionId)]);
  return [...ids].map((sessionId) => ({
    sessionId,
    busy: turns.has(sessionId),
    backgroundTasks: backgroundTasks(sessionId),
  }));
}

export const hasAgySession = (sessionId: string): boolean =>
  turns.has(sessionId) || kept.has(sessionId) || jobOf(sessionId) !== undefined;

/** Stop the session's own turn. Its jobs and commands go on. */
export const interruptAgy = (sessionId: string): void => turns.get(sessionId)?.stop();

/** Stop everything of the session: its conversation is going away. */
export function closeAgy(sessionId: string): void {
  turns.get(sessionId)?.stop();
  for (const [id, job] of [...jobs]) if (job.sessionId === sessionId) stopJob(id, job);
  const idle = kept.get(sessionId);
  if (idle) endDaemons(sessionId, idle, 'stopped');
}

export function stopAgyTask(sessionId: string, taskId: string): void {
  const job = jobs.get(taskId);
  if (job?.sessionId === sessionId) return stopJob(taskId, job);
  const conversation = conversationOf(sessionId);
  if (!conversation?.daemons.has(taskId)) return;
  // The CLI ends a conversation's commands together, and only by closing it.
  if (kept.has(sessionId)) {
    conversation.client.request('session/close', { sessionId: conversation.sessionId }).catch(() => {});
    endDaemons(sessionId, conversation, 'stopped');
    return;
  }
  // Under a turn, only what runs in it is ended.
  void childrenOf(conversation.client.pid)
    .then((children) => {
      for (const pid of children) if (!conversation.servers?.has(pid)) process.kill(pid);
    })
    .catch((err) => console.warn('[worker] Antigravity command stop:', String(err)));
  endDaemons(sessionId, conversation, 'stopped', false);
}

export function shutdownAgy(): void {
  for (const turn of turns.values()) turn.stop();
  for (const job of jobs.values()) job.turn?.stop();
  for (const conversation of [...open.values(), ...kept.values()]) conversation.client.end();
}

/** One message from the bridge. */
export async function pushAntigravity(
  id: string,
  rawOptions: Record<string, unknown>,
  rawMessage: unknown,
  to: AgyHooks
): Promise<void> {
  hooks = to;
  const options = rawOptions as AgyOptions;
  const message = rawMessage as AgyMessage;
  if (message.job) return pushJob(id, options, message, message.job);
  const running = turns.get(id);
  if (message.steer) {
    // The turn ended meanwhile: the bridge has it, and sends the message as the next turn.
    if (!running) console.warn('[worker] Antigravity steer with no live turn: dropped');
    running?.steer(message);
    return;
  }
  if (running?.stopping) {
    running.replaced = true;
    await running.over;
  }
  if (turns.has(id)) return to.ended(id, 'An Antigravity turn is already running.');
  const started = runTurn(id, options, message, {
    parent: null,
    event: (event) => to.event(id, event),
    approve: (name, input, toolUseId, signal) => to.approve(id, name, input, toolUseId, signal),
  });
  const turn = turns.get(id);
  const out = await started;
  if (turn?.replaced) return;
  if (out.status === 'failed') return to.ended(id, out.error);
  // Stopped before it was up, it has nothing to settle with: the bridge writes the closing row.
  if (out.status === 'stopped' && !out.usage) return to.ended(id);
  to.event(id, {
    type: 'result',
    subtype: 'success',
    is_error: false,
    usage: out.usage,
    _engine: 'antigravity',
    // Where a rewind forks (see forkAgy).
    ...(out.messageId ? { _agyMessageId: out.messageId } : {}),
    ...(out.plan ? { _agyPlan: true } : {}),
  });
  if (out.plan) to.event(id, { type: 'agy_plan', plan: out.plan });
}

// --- Kubi jobs -------------------------------------------------------------------

async function pushJob(sessionId: string, options: AgyOptions, message: AgyMessage, { id, title }: { id: string; title: string }) {
  const at = jobs.get(id);
  if (at) {
    at.turn?.steer(message);
    return;
  }
  // The bridge started it while it was being stopped.
  if (message.steer) return;
  const calls = jobCalls.get(sessionId) ?? [];
  const call = calls.find((c) => c.title === title) ?? calls[0];
  jobCalls.delete(sessionId);
  const job: Job = { sessionId, title, toolUseId: call?.toolUseId ?? agyToolUseId(id), stopped: false };
  jobs.set(id, job);
  tellTasks(sessionId);
  hooks?.event(sessionId, {
    type: 'system',
    subtype: 'task_started',
    task_id: id,
    task_type: 'local_agent',
    subagent_type: 'kubi-designer',
    description: title,
    tool_use_id: job.toolUseId,
  });
  const out = await runTurn(id, options, message, {
    parent: job.toolUseId,
    event: (event) => hooks?.event(sessionId, event),
    approve: (name, input, toolUseId, signal) => hooks?.approve(sessionId, name, input, toolUseId, signal) ?? Promise.resolve({}),
  }, job);
  if (out.usage) hooks?.event(sessionId, { type: 'agy_usage', job: id, usage: out.usage });
  endJob(id, job, job.stopped ? 'stopped' : out.status, out.status === 'failed' ? out.error ?? 'It failed.' : out.text);
}

/** Once per job, however it ends. */
function endJob(id: string, job: Job, status: string, summary: string) {
  if (!jobs.delete(id)) return;
  hooks?.event(job.sessionId, {
    type: 'system',
    subtype: 'task_notification',
    task_id: id,
    tool_use_id: job.toolUseId,
    status,
    summary,
    description: job.title,
  });
  tellTasks(job.sessionId);
}

function stopJob(id: string, job: Job) {
  job.stopped = true;
  job.turn?.stop();
  endJob(id, job, 'stopped', '');
}

// --- commands that outlive their turn ----------------------------------------------

async function childrenOf(pid: number | undefined): Promise<Set<number>> {
  if (!pid) return new Set();
  const { stdout } = await promisify(execFile)('/bin/ps', ['-axo', 'pid=,ppid=']);
  return new Set(
    stdout.split('\n').flatMap((line) => {
      const [child, parent] = line.trim().split(/\s+/).map(Number);
      return parent === pid ? [child!] : [];
    })
  );
}

function startDaemon(sessionId: string, conversation: Conversation, toolUseId: string, call: AgyCall) {
  const description = String(call.input.description ?? call.input.command);
  conversation.daemons.set(toolUseId, description);
  tellTasks(sessionId);
  hooks?.event(sessionId, {
    type: 'system',
    subtype: 'task_started',
    task_id: toolUseId,
    task_type: 'local_bash',
    description,
    tool_use_id: toolUseId,
  });
}

/** Keep a process whose turn is over, until nothing runs in it any more. */
function keep(sessionId: string, conversation: Conversation) {
  kept.set(sessionId, conversation);
  // Between turns only the end of a command is news.
  conversation.on.update = (update: AgyUpdate) => {
    if (update.toolCallId) daemonOver(sessionId, conversation, update);
  };
  conversation.on.approve = async () => false;
  conversation.client.onExit(() => {
    if (kept.get(sessionId) === conversation) endDaemons(sessionId, conversation, 'completed');
  });
  // Without `ps` there is no telling: it goes on until the user stops it.
  if (process.platform === 'win32') return;
  conversation.poll = setInterval(() => {
    void childrenOf(conversation.client.pid)
      .then((children) => {
        if (kept.get(sessionId) !== conversation) return;
        if ([...children].every((pid) => conversation.servers?.has(pid))) endDaemons(sessionId, conversation, 'completed');
      })
      .catch(() => {});
  }, DAEMON_POLL_MS);
  conversation.poll.unref?.();
}

/** One of them ended by itself, and the CLI said so. */
function daemonOver(sessionId: string, conversation: Conversation, update: AgyUpdate) {
  const id = agyToolUseId(update.toolCallId);
  const description = conversation.daemons.get(id);
  if (description === undefined || !agyResultMessage(update, undefined, '')) return;
  conversation.daemons.delete(id);
  const { content, is_error } = agyResultMessage(update, undefined, '')!.message.content[0]!;
  hooks?.event(sessionId, {
    type: 'system',
    subtype: 'task_notification',
    task_id: id,
    tool_use_id: id,
    status: is_error ? 'failed' : 'completed',
    summary: typeof content === 'string' ? content.slice(-2000) : '',
    description,
  });
  tellTasks(sessionId);
  if (!conversation.daemons.size && kept.get(sessionId) === conversation) endDaemons(sessionId, conversation, 'completed');
}

function endDaemons(sessionId: string, conversation: Conversation, status: 'completed' | 'stopped', end = true) {
  clearInterval(conversation.poll);
  const ended = [...conversation.daemons];
  conversation.daemons.clear();
  if (kept.get(sessionId) === conversation) kept.delete(sessionId);
  if (end) conversation.client.end();
  for (const [id, description] of ended) {
    hooks?.event(sessionId, {
      type: 'system',
      subtype: 'task_notification',
      task_id: id,
      tool_use_id: id,
      status,
      summary: '',
      description,
    });
  }
  if (ended.length) tellTasks(sessionId);
}

// --- a turn ------------------------------------------------------------------------

/** Start the CLI with its conversation, or go on with the process that has it. */
async function load(key: string, path: string, cwd: string, options: AgyOptions, on: Parameters<typeof acp>[2], onClient: (c: ReturnType<typeof acp>) => void): Promise<Conversation> {
  const idle = kept.get(key);
  if (idle) {
    kept.delete(key);
    clearInterval(idle.poll);
    if (idle.sessionId === options.resume && !idle.client.closed) {
      Object.assign(idle.on, on);
      onClient(idle.client);
      return idle;
    }
    endDaemons(key, idle, 'stopped');
  }
  const handlers = { ...on };
  const client = acp(path, cwd, handlers);
  onClient(client);
  const init = await client.request('initialize', {
    protocolVersion: 1,
    clientCapabilities: on.ask ? { elicitation: { form: {} } } : {},
  });
  if (init.protocolVersion !== 1) throw Error('Unsupported Antigravity protocol');
  const session = await client.request(options.resume ? 'session/resume' : 'session/new', {
    cwd,
    mcpServers: acpServers(options.mcpServers ?? {}),
    ...(options.additionalDirectories?.length ? { additionalDirectories: options.additionalDirectories } : {}),
    ...(options.resume ? { sessionId: options.resume } : {}),
    ...(options.instructions ? { _meta: { antigravity: { systemPrompt: { append: options.instructions } } } } : {}),
  });
  const sessionId = options.resume || session?.sessionId;
  if (!sessionId) throw Error('No Antigravity session');
  return { client, on: handlers, sessionId, daemons: new Map() };
}

const promptOf = (message: AgyMessage) => [
  { type: 'text', text: message.text },
  ...(message.images ?? []).map((file) => ({
    type: 'image',
    data: readFileSync(file).toString('base64'),
    mimeType: /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg',
  })),
];

const QUOTA_NOTICE = /^\s*⚠️?\s*(?:Individual|Weekly|Daily) quota (?:reached|exhausted)\b/i;
const QUOTA_SPENT = 'Antigravity quota exhausted. Retry later or switch models.';

/**
 * One turn of one conversation, from its first prompt to the last answer. Never throws: how
 * it went is the outcome, and how that is told is the caller's.
 */
async function runTurn(key: string, options: AgyOptions, first: AgyMessage, sink: Sink, job?: Job): Promise<Outcome> {
  const { model } = options;
  const planning = options.planning === true;
  const designing = planning && options.designing === true;
  /** What is being said: one message, or the thinking ahead of it. */
  let saying: { id?: string; kind: 'text' | 'thinking'; text: string } | undefined;
  let last = '';
  let messageId: string | undefined;
  let plan = '';
  let quotaSpent = false;
  let denied = false;
  let failed = false;
  let stopped = false;
  let usage: AgyUsage | undefined;
  let conversation: Conversation | undefined;
  let client: ReturnType<typeof acp> | undefined;
  let cancelTimer: NodeJS.Timeout | undefined;
  const prompts: { answer: Promise<{ stopReason?: string; usage?: object }>; message: AgyMessage }[] = [];
  const calls = new Map<string, AgyCall>();
  /** Commands let through that are to outlive the turn. The CLI says no more of one that runs. */
  const launched = new Set<string>();
  /** A plan looks like any edit until the CLI asks about it: held back until it does. */
  const held = new Map<string, Event>();
  const captured = new Set<string>();

  // A job streams nothing: its finished messages go under its card.
  const stream = (event: Event) => {
    if (sink.parent === null) sink.event(event);
  };
  const block = (type: 'content_block_start' | 'content_block_stop', content?: object) =>
    stream({ type: 'stream_event', parent_tool_use_id: null, _engine: 'antigravity', event: { type, index: 0, ...(content ? { content_block: content } : {}) } });

  /** What was being said is whole. Deltas alone are not kept. */
  function flush() {
    const said = saying;
    saying = undefined;
    if (!said) return;
    block('content_block_stop');
    if (!said.text.trim()) return;
    if (said.kind === 'text' && QUOTA_NOTICE.test(said.text)) {
      // The CLI says this as an ordinary answer, with no error.
      quotaSpent = true;
      return;
    }
    if (said.kind === 'text') last = said.text;
    sink.event(
      agyMessage(
        said.kind === 'text' ? { type: 'text', text: said.text.replace(/^\n+/, '') } : { type: 'thinking', thinking: said.text, signature: '' },
        String(model),
        randomUUID(),
        sink.parent
      )
    );
  }

  function say(kind: 'text' | 'thinking', update: { messageId?: string; content?: { text?: unknown } }) {
    const text = update.content?.text;
    if (typeof text !== 'string') return;
    if (update.messageId) messageId = update.messageId;
    if (saying && (saying.kind !== kind || saying.id !== update.messageId)) flush();
    if (!saying) {
      saying = { id: update.messageId, kind, text: '' };
      block('content_block_start', kind === 'text' ? { type: 'text', text: '' } : { type: 'thinking', thinking: '' });
    }
    saying.text += text;
    stream(kind === 'text' ? agyTextDelta(text) : agyThoughtDelta(text));
  }

  const absolute = (file: string) => (isAbsolute(file) ? file : join(String(options.cwd), file));
  const read = (file: string) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  };

  function show(id: string) {
    const start = held.get(id);
    held.delete(id);
    if (start) sink.event(start);
  }

  function onCall(update: AgyUpdate) {
    const id = update.toolCallId;
    if (captured.has(id)) return;
    if (update.sessionUpdate === 'tool_call' && !calls.has(id)) {
      flush();
      const raw = update.rawInput ?? {};
      let call = agyCall(update.name ?? 'AntigravityTool', raw, absolute, read);
      if (call.name === 'mcp__lines__kubi_job' && !job && call.input.stop !== true && !jobOf(key)) {
        call = kubiJobCall(call.input);
        const waiting = jobCalls.get(key) ?? [];
        jobCalls.set(key, [...waiting, { toolUseId: agyToolUseId(id), title: String(call.input.description) }]);
      }
      calls.set(id, call);
      block('content_block_start', { type: 'tool_use', name: call.name });
      const start = agyCallMessage(id, call, String(model), randomUUID(), sink.parent);
      if (planning && !designing && (call.name === 'Write' || update.name === 'write_file')) held.set(id, start);
      else sink.event(start);
      return;
    }
    const end = agyResultMessage(update, calls.get(id), randomUUID(), sink.parent);
    if (!end) return;
    // One that ended before anything else happened was no background work.
    launched.delete(id);
    if (conversation?.daemons.has(agyToolUseId(id))) return daemonOver(key, conversation, update);
    show(id);
    if (update.status === 'failed') failed = true;
    sink.event(end);
  }

  /** What was launched is at work: its card says so, and it is listed. */
  function settleLaunched() {
    for (const id of launched) {
      launched.delete(id);
      const call = calls.get(id);
      if (!call || !conversation) continue;
      const running: AgyUpdate = { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: 'Running in the background.' };
      sink.event(agyResultMessage(running, call, randomUUID(), sink.parent)!);
      startDaemon(key, conversation, agyToolUseId(id), call);
    }
  }

  async function approve(tool: AgyUpdate): Promise<boolean> {
    if (stopped) return false;
    const id = tool.toolCallId;
    const raw = (tool.rawInput ?? {}) as Record<string, unknown>;
    // Take the plan without letting the CLI write it: the card shows it.
    const artifact = raw.ArtifactMetadata as { RequestFeedback?: unknown } | undefined;
    if (
      planning && !designing && artifact?.RequestFeedback === true && typeof raw.Content === 'string' && raw.Content.trim() &&
      typeof raw.Path === 'string' && raw.Path.endsWith('/implementation_plan.md')
    ) {
      plan = raw.Content;
      captured.add(id);
      held.delete(id);
      return false;
    }
    show(id);
    // The CLI's own files: a tool's schema before it is called, and its notes on the work.
    if (ownFile(tool.name, raw, conversation?.sessionId) || readsOwnFile(tool.name, raw, conversation?.sessionId)) return true;
    // What the instructions point at: Claude's notes and skills.
    if (readsIn(options.readable ?? [], tool.name, raw)) return true;
    const call = calls.get(id) ?? agyCall(tool.name ?? 'AntigravityTool', raw, absolute, read);
    // Lines' own server: its route on the bridge refuses a call or raises its card, as for GPT.
    if (raw.ServerName === 'lines' && tool.name === 'call_mcp_tool' && Object.hasOwn(options.mcpServers ?? {}, 'lines')) return true;
    if (call.input.run_in_background === true && conversation && !conversation.servers) {
      conversation.servers = await childrenOf(conversation.client.pid).catch(() => new Set<number>());
    }
    const answer = await sink.approve(call.name, call.input, agyToolUseId(id), over.signal);
    if (answer.behavior !== 'allow') denied = true;
    else if (!stopped && !job && call.name === 'Bash' && call.input.run_in_background === true) launched.add(id);
    return !stopped && answer.behavior === 'allow';
  }

  const on = {
    update: (u: AgyUpdate & { messageId?: string; content?: { text?: unknown }; used?: unknown; size?: unknown; _meta?: { antigravity?: { turnUsage?: object } } }) => {
      if (launched.size && (u.sessionUpdate === 'tool_call' || u.sessionUpdate.endsWith('_chunk'))) settleLaunched();
      if (u.sessionUpdate === 'agent_message_chunk') say('text', u);
      else if (u.sessionUpdate === 'agent_thought_chunk') say('thinking', u);
      else if (u.sessionUpdate === 'usage_update') {
        // Right after a resume it says what the conversation held before, with no turn in it.
        const spent = u._meta?.antigravity?.turnUsage;
        if (typeof u.used !== 'number' || sink.parent !== null) return;
        sink.event({
          type: 'agy_usage',
          used: u.used,
          ...(typeof u.size === 'number' ? { size: u.size } : {}),
          ...(spent ? { usage: addAgyUsage(usage, agyUsage(spent)) } : {}),
        });
      } else if (u.toolCallId) onCall(u);
    },
    approve,
    // A job has nobody to ask.
    ask: job
      ? undefined
      : async (params: { requestedSchema?: unknown; toolCallId?: string }) => {
          const answer = await sink.approve('AskUserQuestion', agyQuestions(params.requestedSchema), params.toolCallId && agyToolUseId(params.toolCallId), over.signal);
          return answer.behavior === 'allow' ? agyAnswers(params.requestedSchema, answer.answers ?? {}) : null;
        },
  };

  function prompt(message: AgyMessage) {
    const answer = client!.request('session/prompt', { sessionId: conversation!.sessionId, prompt: promptOf(message) });
    answer.catch(() => {});
    prompts.push({ answer, message });
  }

  /** Fires when the turn is stopped or done: no card of it may stay up. */
  const over = new AbortController();
  const early: AgyMessage[] = [];
  let finish = () => {};
  const turn: Turn = {
    stopping: false,
    over: new Promise((resolve) => (finish = resolve)),
    steer: (message) => {
      if (stopped) return;
      if (conversation && prompts.length) prompt(message);
      else early.push(message);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      turn.stopping = true;
      over.abort();
      if (!conversation) return client?.close();
      client?.send({ method: 'session/cancel', params: { sessionId: conversation.sessionId } });
      cancelTimer = setTimeout(() => client?.close(), CANCEL_MS);
    },
  };
  if (job) job.turn = turn;
  else {
    turns.set(key, turn);
    jobCalls.delete(key);
  }

  const settled = (outcome: Pick<Outcome, 'status' | 'error'>): Outcome => ({ ...outcome, usage, text: last, messageId });
  const startup = setTimeout(() => client?.close(new Error('Antigravity startup timed out')), INIT_MS);
  try {
    if (typeof model !== 'string' || !model.startsWith('agy:')) throw Error('Invalid Antigravity configuration');
    const { path, reason } = agyStatus();
    if (reason) throw Error(reason);
    if (!path || typeof options.cwd !== 'string') throw Error('Invalid Antigravity configuration');
    conversation = await load(key, path, options.cwd, options, on, (c) => (client = c));
    if (stopped) return settled({ status: 'stopped' });
    if (!job) open.set(key, conversation);
    const { sessionId } = conversation;
    for (const [configId, value] of [
      // Read-only all the same while a plan is being talked about: the bridge keeps to it.
      ['mode', planning && !designing && !options.discussing && !job ? 'plan' : 'default'],
      ['model', model.slice(4)],
      ['thought_level', options.effort ?? 'high'],
    ]) {
      await client!.request('session/set_config_option', { sessionId, configId, value });
    }
    clearTimeout(startup);
    if (!job) sink.event({ type: 'agy_session', sessionId });
    if (stopped) return settled({ status: 'stopped' });
    prompt(first.compact ? { text: '/compact' } : first);
    for (const message of early.splice(0)) prompt(message);
    for (let i = 0; i < prompts.length; i++) {
      // The CLI answers a prompt as soon as the next one has joined its turn.
      const answer = await prompts[i]!.answer;
      usage = addAgyUsage(usage, agyUsage(answer.usage));
      if (answer.stopReason === 'cancelled' && stopped) break;
      if (answer.stopReason !== 'end_turn') throw Error(`Antigravity stopped: ${answer.stopReason}`);
      const next = prompts[i + 1];
      if (next?.message.clientId) {
        flush();
        sink.event({ type: 'user', isReplay: true, uuid: next.message.clientId, _engine: 'antigravity' });
      }
    }
    flush();
    settleLaunched();
    for (const id of [...held.keys()]) show(id);
    if (stopped) return settled({ status: 'stopped' });
    if (quotaSpent) throw Error(QUOTA_SPENT);
    if (first.compact) {
      sink.event({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual' }, _engine: 'antigravity' });
      return settled({ status: 'completed' });
    }
    if (!plan.trim() && !last.trim()) {
      if (denied) throw Error('A tool request was denied. Antigravity stopped without replying.');
      if (failed) throw Error('An Antigravity tool failed and the agent stopped without replying.');
      throw Error('Antigravity ended without a plan or reply. Retry the turn.');
    }
    // Ordinary answers and questions never become approval cards.
    const proposal = plan || last.match(/<proposed_plan>\s*([\s\S]+?)\s*<\/proposed_plan>\s*$/)?.[1];
    return {
      ...settled({ status: 'completed' }),
      ...(planning && !designing && !job && proposal?.trim() ? { plan: proposal } : {}),
    };
  } catch (e) {
    // A stopped or failed turn keeps what it had already said.
    flush();
    for (const id of [...held.keys()]) show(id);
    if (stopped) return settled({ status: 'stopped' });
    const reason = e instanceof Error ? e.message : 'Antigravity failed';
    return settled({ status: 'failed', error: quotaSpent || /quota|resource_exhausted|429/i.test(reason) ? QUOTA_SPENT : reason });
  } finally {
    clearTimeout(startup);
    clearTimeout(cancelTimer);
    over.abort();
    if (!job) {
      turns.delete(key);
      open.delete(key);
    }
    if (conversation?.daemons.size && !client?.closed) keep(key, conversation);
    else {
      if (conversation) endDaemons(key, conversation, 'stopped', false);
      client?.end();
    }
    finish();
  }
}

/**
 * Whether a call only touches the CLI's own files: the schema of a tool it is about to call
 * or one of its built-in guides (read), or a note it keeps with this conversation.
 */
function ownFile(tool: string | undefined, raw: Record<string, unknown>, sessionId: string | undefined): boolean {
  const file = raw.Path;
  if (typeof file !== 'string' || normalize(file) !== file) return false;
  const reads = tool === 'read_file';
  const inside = (dir: string) => file.startsWith(`${dir}/`);
  const own =
    (reads && (inside(join(dataDir(), 'mcp')) || inside(join(dataDir(), 'builtin')))) ||
    (!!sessionId && inside(join(dataDir(), 'brain', sessionId)) && (reads || tool === 'write_file' || tool === 'edit_file'));
  return own && throughNoLink(file);
}

/** Whether a path is the place itself, as far as it exists. */
function throughNoLink(file: string): boolean {
  let at = file;
  while (!existsSync(at)) at = dirname(at);
  try {
    return realpathSync(at) === at;
  } catch {
    return false;
  }
}

const READERS = new Set(['cat', 'head', 'tail', 'wc', 'rg', 'grep', 'egrep', 'jq']);
const SYSTEM_BIN = /(^|[\s;|&])(?:\/opt\/homebrew|\/usr\/local|\/usr)?\/bin\/(?=(?:cat|head|tail|wc|rg|e?grep|jq)\s)/g;
/** Their first operand is what they look for. */
const SEARCHERS = new Set(['rg', 'grep', 'egrep', 'jq']);

/**
 * The same through the shell: the CLI puts a long tool output into a file of the conversation,
 * and the agent looks through it with a command. Plain readers of such files, one or several,
 * and nothing else; whatever is less clear asks as any command does.
 */
function readsOwnFile(tool: string | undefined, raw: Record<string, unknown>, sessionId: string | undefined): boolean {
  const command = raw.CommandLine;
  if (tool !== 'run_command' || typeof command !== 'string' || raw.IsDaemon === true || !sessionId) return false;
  // With a system folder ahead of its name, a reader is the same reader.
  const plain = command.replace(SYSTEM_BIN, '$1');
  if (planModeVerdict('Bash', { command: plain }, []).kind !== 'read') return false;
  const notes = `${join(dataDir(), 'brain', sessionId)}/`;
  return readersOf(plain, (f) => f.startsWith(notes) && ownFile('read_file', { Path: f }, sessionId));
}

/** Whether a call only reads files in `folders`, by the read tool or a plain command. */
function readsIn(folders: readonly string[], tool: string | undefined, raw: Record<string, unknown>): boolean {
  const inside = (f: string) => normalize(f) === f && folders.some((dir) => f.startsWith(`${dir}/`)) && throughNoLink(f);
  if (tool === 'read_file') return typeof raw.Path === 'string' && inside(raw.Path);
  if (tool !== 'run_command' || typeof raw.CommandLine !== 'string' || raw.IsDaemon === true) return false;
  const plain = raw.CommandLine.replace(SYSTEM_BIN, '$1');
  return planModeVerdict('Bash', { command: plain }, []).kind === 'read' && readersOf(plain, inside);
}

/** Whether a command is plain readers and nothing else, each of files that are `allowed`. */
function readersOf(plain: string, allowed: (file: string) => boolean): boolean {
  const own = (f: string) => !/[$`*?{}\[\]]/.test(f) && allowed(f);
  return splitCommands(plain).every(({ separator, words: [program, ...args], redirects }) => {
    if (!program || !READERS.has(program) || separator === '&') return false;
    if (!redirects.every((r) => /^[12]?>&?$/.test(r.operator) && ['/dev/null', '1', '2'].includes(r.target))) return false;
    if (args.some((a) => /^(?:-\w*f|--(?:file|from-file|rawfile|slurpfile))/.test(a))) return false;
    // The number of `-C 2` is no operand.
    const operands = args.filter((a, i) => !a.startsWith('-') && !(/^\d+$/.test(a) && /^-\w$/.test(args[i - 1] ?? '')));
    const files = operands.slice(SEARCHERS.has(program) ? 1 : 0);
    // With no file of its own it has to be given one by the command before it.
    return files.length ? files.every(own) : separator === '|';
  });
}

// --- without a turn ------------------------------------------------------------------

/**
 * A new conversation that holds this one's, up to and with the turn `messageId` is in, or all
 * of it. The old one stays as it is. Null when the CLI cannot make it.
 */
export async function forkAgy(cwd: string, sessionId: string, messageId?: string): Promise<string | null> {
  const { path, reason } = agyStatus();
  if (!path || reason) return null;
  const client = acp(path, cwd, { update() {}, approve: async () => false });
  const timer = setTimeout(() => client.close(), INIT_MS);
  try {
    await client.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const forked = await client.request('session/fork', {
      sessionId,
      cwd,
      mcpServers: [],
      ...(messageId ? { _meta: { jetbrains: { air: { fork: { messageId } } } } } : {}),
    });
    return typeof forked?.sessionId === 'string' && forked.sessionId !== sessionId ? forked.sessionId : null;
  } catch (err) {
    console.warn('[worker] Antigravity fork failed:', String(err));
    return null;
  } finally {
    clearTimeout(timer);
    client.end();
  }
}

/** One question to Gemini with no tools at all (see helperQuery.ts); null when it has no answer. */
export async function askAgy(request: { cwd: string; system: string; prompt: string; timeoutMs: number }): Promise<string | null> {
  const { path, reason } = agyStatus();
  if (!path || reason) return null;
  let text = '';
  const client = acp(path, request.cwd, {
    update: (u) => {
      if (u.sessionUpdate === 'agent_message_chunk' && typeof u.content?.text === 'string') text += u.content.text;
    },
    approve: async () => false,
  });
  const timer = setTimeout(() => client.close(), request.timeoutMs);
  try {
    await client.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    const { sessionId } = await client.request('session/new', {
      cwd: request.cwd,
      mcpServers: [],
      _meta: { antigravity: { disableBuiltInTools: true, systemPrompt: { append: request.system } } },
    });
    for (const [configId, value] of [['model', 'gemini-4-hydrogen'], ['thought_level', 'low']]) {
      await client.request('session/set_config_option', { sessionId, configId, value });
    }
    const answer = await client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: request.prompt }] });
    return answer.stopReason === 'end_turn' && text.trim() && !QUOTA_NOTICE.test(text) ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    client.end();
  }
}
