import type { GoalOnMet, SessionMeta, StepGoal, TranscriptEvent, WorkflowDef, WorkflowStepOverride } from '@lines/shared';
import { SESSION_IDLE } from '../../fixtures';

/** `wrapping`: approved, its output being gathered. */
type Phase = 'running' | 'waiting' | 'wrapping' | 'failed' | 'finished';

/*
 * What stands behind the workflow header's interactive version (design only): a
 * scripted agent that works through a workflow's steps. It writes real transcript
 * events, so the app's own transcript, composer and dialogs draw the session; it
 * hears what they send through mocks/ws (TryIt.tsx).
 */

interface Call {
  name: string;
  input: Record<string, unknown>;
  result: string;
}

interface Step {
  name: string;
  prompt: string;
  model: string;
  mode: 'default' | 'plan' | 'acceptEdits';
  /** Goes on by itself once done, rather than waiting for an approval. */
  auto?: boolean;
  /** What it costs and takes in the story; on screen it is over in seconds. */
  usd: number;
  s: number;
  work: Call[][];
  answer: string;
}

const read = (path: string, result: string): Call => ({ name: 'Read', input: { file_path: path }, result });
const bash = (command: string, description: string, result: string): Call => ({ name: 'Bash', input: { command, description }, result });
const edit = (path: string, from: string, to: string): Call => ({
  name: 'Edit',
  input: { file_path: path, old_string: from, new_string: to },
  result: `The file ${path} has been updated.`,
});

const CONTEXT: Step = {
  name: 'Context Agent',
  prompt: 'Load only the context the task needs.',
  model: 'claude-sonnet-5-5',
  mode: 'default',
  auto: true,
  usd: 0.25,
  s: 26,
  work: [
    [read('docs/codebase/feature-index.md', '| `storage-availability-banner` | Quiet header sync indicator |')],
    [
      read('web/src/ws.ts', 'export function send(msg: ClientMessage): boolean {'),
      { name: 'Grep', input: { pattern: 'queuedPrompts', path: 'web/src' }, result: 'web/src/store.ts:412\nweb/src/components/QueuedMessages.tsx:88' },
    ],
  ],
  answer:
    '**Relevant files**\n\n- `web/src/ws.ts`: the socket, its backoff and `send`\n- `web/src/store.ts`: `queuedPrompts`\n- `web/src/components/QueuedMessages.tsx`: the card above the composer\n\nNo uncommitted changes overlap.',
};
const PLANNING: Step = {
  name: 'Planning Agent',
  prompt: 'Write an implementation plan.',
  model: 'claude-opus-5-5',
  mode: 'plan',
  usd: 1.12,
  s: 124,
  work: [
    [read('web/src/ws.ts', 'const OUTBOX_LIMIT = 50;'), read('web/src/lib/backoff.ts', 'export function nextDelay(attempt: number): number {')],
    [read('server/src/sessions.ts', 'case "prompt":')],
  ],
  answer:
    '**Plan**\n\n1. Keep prompts typed while the link is down in `queuedPrompts`, per session.\n2. Send them in order once the bridge says `hello` again.\n3. Show them above the composer until they are sent.\n\n**Tests:** the order they leave in, and a drop halfway through.\n\n**Risk:** a prompt sent twice when the socket drops mid-flush. Each one gets an id the bridge can recognise.',
};
const IMPLEMENTATION: Step = {
  name: 'Implementation Agent',
  prompt: 'Implement the approved plan.',
  model: 'claude-opus-5-5',
  mode: 'acceptEdits',
  usd: 2.94,
  s: 668,
  work: [
    [edit('web/src/store.ts', 'queuedPrompts: [],', 'queuedPrompts: loadQueued(),')],
    [edit('web/src/ws.ts', '  if (!open) return false;', '  if (!open) return hold(msg);'), edit('web/src/ws.ts', 'onHello(msg);', 'onHello(msg);\n  void flushHeld();')],
    [bash('npm run typecheck -w web', 'Typecheck the web app', '> tsc --noEmit')],
  ],
  answer:
    'Prompts typed offline are now held and sent in order when the link is back. Each carries an id, so a drop halfway through never sends one twice.\n\nTypecheck passes, and the queue has four new tests.',
};
const DOCUMENTATION: Step = {
  name: 'Documentation Agent',
  prompt: 'Update the documentation the change touches.',
  model: 'claude-sonnet-5-5',
  mode: 'acceptEdits',
  auto: true,
  usd: 0.34,
  s: 82,
  work: [[edit('docs/codebase/features/hosted-machine-access.md', 'A dropped link loses the prompt.', 'A prompt typed while the link is down is held and sent on reconnect.')]],
  answer: 'Described the offline queue in `hosted-machine-access.md` and added its tests to the index.',
};
const CHANGELOG: Step = {
  name: 'Changelog Agent',
  prompt: 'Write the changelog entry.',
  model: 'claude-sonnet-5-5',
  mode: 'acceptEdits',
  usd: 0.12,
  s: 21,
  work: [[read('changelog.json', '{ "web": [{ "version": "0.1.74" }] }')]],
  answer: '**Web 0.1.75:** messages you write while disconnected are kept, and sent when the connection is back.',
};
const COMMIT: Step = {
  name: 'Commit Agent',
  prompt: 'Commit the change.',
  model: 'claude-sonnet-5-5',
  mode: 'default',
  auto: true,
  usd: 0.16,
  s: 33,
  work: [
    [bash('git status --short', 'Show what changed', ' M web/src/store.ts\n M web/src/ws.ts\n M docs/codebase/features/hosted-machine-access.md')],
    [bash('git commit -m "feat(web): hold prompts typed offline and send them on reconnect"', 'Commit the change', '[main 4f1c2ab] feat(web): hold prompts typed offline')],
  ],
  answer: 'Committed as `4f1c2ab` on main.',
};

export type RunName = 'three' | 'six' | 'ten';

const RUNS: Record<RunName, Step[]> = {
  three: [
    { ...PLANNING, name: 'Plan' },
    { ...IMPLEMENTATION, name: 'Build', auto: true },
    { ...CHANGELOG, name: 'Review', prompt: 'Review the diff.', auto: true, answer: 'No bugs found. The queue limit deserves a comment.' },
  ],
  six: [CONTEXT, PLANNING, IMPLEMENTATION, DOCUMENTATION, CHANGELOG, COMMIT],
  ten: [
    CONTEXT,
    PLANNING,
    { ...CHANGELOG, name: 'Design Agent', prompt: 'Design the change.', usd: 0.8, s: 160, answer: 'Drew the queued card in three states: one message, many, and sending.' },
    { ...IMPLEMENTATION, auto: true },
    { ...CONTEXT, name: 'Review Agent', prompt: 'Review the diff.', usd: 0.62, s: 108, answer: 'No bugs found. The queue limit deserves a comment.' },
    {
      ...COMMIT,
      name: 'Test Agent',
      prompt: 'Run the tests.',
      auto: false,
      usd: 0.71,
      s: 211,
      work: [[bash('npm test', 'Run every test', '# pass 412\n# fail 0')]],
      answer: 'All 412 tests pass.',
    },
    DOCUMENTATION,
    CHANGELOG,
    COMMIT,
    { ...COMMIT, name: 'Release Agent', prompt: 'Release it.', usd: 0.35, s: 129, work: [[bash('npm run ship', 'Build and publish', 'ship exit=0')]], answer: 'Desktop 0.2.95 is live.' },
  ],
};

interface Spent {
  usd: number;
  s: number;
}

export interface TryState {
  run: RunName;
  steps: Step[];
  events: TranscriptEvent[];
  at: number;
  phase: Phase;
  /** Per step, settled. */
  spent: Spent[];
  /** The turn under way: what it will come to, and when it began and ends. */
  turn: (Spent & { from: number; ms: number }) | null;
  goal?: StepGoal;
  /** Parked or moving on because it was stopped, not because it had finished. */
  stopped: boolean;
  overrides?: (WorkflowStepOverride | null)[];
  failNext: boolean;
}

export const TRY_SESSION_ID = 'kubi-session-workflow-try';
const WRAP_MS = 1100;

let seq = 60_000;
const event = (kind: string, data: unknown) => ({ seq: ++seq, ts: Date.now(), kind, data }) as unknown as TranscriptEvent;
const says = (...content: unknown[]) => event('sdk', { type: 'assistant', message: { content } });
const returns = (id: string, content: string) =>
  event('sdk', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });

const initial = (run: RunName): TryState => ({
  run,
  steps: RUNS[run],
  events: [],
  at: 0,
  phase: 'running',
  spent: [],
  turn: null,
  stopped: false,
  failNext: false,
});

export function createEngine(first: RunName) {
  let state = initial(first);
  const listeners = new Set<() => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let ids = 0;
  /** Tools called and not answered yet, for a stop part way. */
  let pending: string[] = [];

  const set = (patch: Partial<TryState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const push = (...events: TranscriptEvent[]) => set({ events: [...state.events, ...events] });
  const later = (ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };
  const halt = () => {
    timers.forEach(clearTimeout);
    timers.clear();
    if (pending.length) push(...pending.map((id) => returns(id, 'Stopped.')));
    pending = [];
  };

  /** The agent's side of a turn: its tools in groups, then what it says. */
  const work = (groups: Call[][], answer: string, share: number, done: () => void) => {
    const step = state.steps[state.at];
    let t = 700;
    for (const group of groups) {
      const calls = group.map((call) => ({ ...call, id: `wl_tool_${++ids}` }));
      later(t, () => {
        pending = calls.map((c) => c.id);
        push(says(...calls.map(({ id, name, input }) => ({ type: 'tool_use', id, name, input }))));
      });
      t += 1100;
      later(t, () => {
        pending = [];
        push(...calls.map((c) => returns(c.id, c.result)));
      });
      t += 400;
    }
    t += 500;
    set({ phase: 'running', stopped: false, turn: { usd: step.usd * share, s: step.s * share, from: Date.now(), ms: t } });
    later(t, () => {
      push(says({ type: 'text', text: answer }));
      done();
    });
  };

  /** The turn's figures go to its step. `part` of them when it was cut short, by a stop or by `error`. */
  const settle = (part = 1, error?: string) => {
    const { at, turn } = state;
    if (!turn) return;
    const spent = [...state.spent];
    const before = spent[at] ?? { usd: 0, s: 0 };
    spent[at] = { usd: before.usd + turn.usd * part, s: before.s + turn.s * part };
    set({ spent, turn: null });
    push(
      event('sdk', {
        type: 'result',
        duration_ms: turn.s * part * 1000,
        total_cost_usd: spent.reduce((sum, x) => sum + (x?.usd ?? 0), 0),
        ...(error ? { subtype: 'error_during_execution', is_error: true, result: error } : { subtype: 'success', is_error: false }),
      }),
    );
  };

  const next = () => {
    const at = state.at + 1;
    if (at < state.steps.length) return begin(at);
    push(event('workflow', { event: 'workflow-done', stepIndex: state.at, stepName: state.steps[state.at].name }));
    set({ phase: 'finished', goal: undefined });
  };

  const land = () => (state.steps[state.at].auto && !state.goal ? next() : set({ phase: 'waiting' }));

  const run = () => {
    const step = state.steps[state.at];
    if (state.failNext) {
      set({ failNext: false });
      return work(step.work.slice(0, 1), 'I was about to go on when the connection to the model broke.', 0.3, () => {
        settle(1, 'API Error: 529 Overloaded');
        set({ phase: 'failed' });
      });
    }
    work(step.work, step.answer, 1, () => {
      settle();
      land();
    });
  };

  const begin = (at: number) => {
    const { name, prompt } = state.steps[at];
    set({ at, goal: undefined });
    push(event('workflow', { event: 'started', stepIndex: at, stepName: name }), event('user', { text: prompt, source: 'workflow', step: { index: at, name } }));
    run();
  };

  /** One turn towards the goal. The second one meets it, if there is one. */
  const tryGoal = () => {
    const goal = { ...state.goal!, turnsUsed: state.goal!.turnsUsed + 1 };
    const { turnsUsed, maxTurns, stepIndex } = goal;
    const met = turnsUsed >= 2;
    set({ goal });
    work(
      [[bash('npm test -w server', 'Run the server tests', met ? '# pass 412\n# fail 0' : '# pass 410\n# fail 2')]],
      met ? 'Both were the same missing id. Fixed, and every test passes.' : 'Two tests still fail: the flush sends in the wrong order after a second drop.',
      0.2,
      () => {
        settle();
        push(event('goal', { event: met ? 'met' : 'unmet', reason: met ? 'All tests pass.' : 'Two tests still fail.', turnsUsed, maxTurns, stepIndex }));
        if (met) {
          set({ goal: { ...goal, status: 'met' } });
          return goal.onMet === 'advance' ? next() : land();
        }
        if (turnsUsed < maxTurns) return tryGoal();
        push(event('goal', { event: 'paused', pauseReason: 'cap', turnsUsed, maxTurns, stepIndex }));
        set({ goal: { ...goal, status: 'paused', pauseReason: 'cap' } });
        land();
      },
    );
  };

  const reset = (which: RunName = state.run) => {
    timers.forEach(clearTimeout);
    timers.clear();
    pending = [];
    set({ ...initial(which), goal: undefined, overrides: undefined, turn: null });
    begin(0);
  };

  return {
    get: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    dispose: () => {
      timers.forEach(clearTimeout);
      timers.clear();
    },
    reset,
    /** Approve, or skip a step that failed. */
    approve: () => {
      if (state.phase !== 'waiting' && state.phase !== 'failed') return;
      set({ phase: 'wrapping', stopped: false });
      later(WRAP_MS, next);
    },
    /** Mark as completed: the turn is stopped, and what it has is its output. */
    complete: () => {
      if (state.phase !== 'running') return;
      halt();
      settle(0.5);
      set({ phase: 'wrapping', stopped: true });
      later(WRAP_MS, next);
    },
    /** Stop in the composer: the step parks, it never moves on. */
    stop: () => {
      if (state.phase !== 'running') return;
      halt();
      settle(0.5);
      set({ phase: 'waiting', stopped: true });
    },
    /** A message from the composer: a parked step works on it and parks again. */
    reply: (text: string) => {
      push(event('user', { text }));
      if (state.phase === 'running') return;
      if (state.phase === 'finished') return later(900, () => push(says({ type: 'text', text: 'The workflow has finished. **Start over** runs it again.' })));
      halt();
      set({ goal: undefined });
      work([[read('web/src/ws.ts', 'function hold(msg: ClientMessage): boolean {')]], 'Done, that is in now. Anything else, or shall I go on?', 0.15, () => {
        settle();
        set({ phase: 'waiting' });
      });
    },
    retry: () => {
      if (state.phase === 'failed') run();
    },
    setGoal: (condition: string, maxTurns: number, onMet: GoalOnMet) => {
      if (state.phase !== 'waiting' && state.phase !== 'running') return;
      const editing = state.phase === 'running' && !!state.goal;
      const goal: StepGoal = { condition, maxTurns, onMet, stepIndex: state.at, turnsUsed: editing ? state.goal!.turnsUsed : 0, status: 'active', setAt: Date.now() };
      push(event('goal', { event: 'set', condition, maxTurns, onMet, stepIndex: state.at }));
      set({ goal });
      if (!editing) {
        halt();
        tryGoal();
      }
    },
    /** Start a step nothing is working on. */
    start: () => {
      if (!state.turn && state.phase !== 'finished' && state.phase !== 'wrapping') run();
    },
    override: (overrides: (WorkflowStepOverride | null)[]) => set({ overrides }),
    setFailNext: (failNext: boolean) => set({ failNext }),
  };
}

export type Engine = ReturnType<typeof createEngine>;

const STATUS: Record<Phase, SessionMeta['status']> = {
  running: 'running',
  waiting: 'waiting-approval',
  wrapping: 'waiting-approval',
  failed: 'error',
  finished: 'done',
};

/** The session as the bridge would describe it. */
export function sessionOf(state: TryState): SessionMeta {
  const { steps, at, phase, spent, goal, overrides, run } = state;
  const stopping = phase === 'wrapping' && state.stopped;
  const def = {
    id: `wf_fixture_try_${run}`,
    name: 'Implement',
    steps: steps.map((s) => ({
      name: s.name,
      promptTemplate: s.prompt,
      model: s.model,
      permissionMode: s.mode,
      autoAdvance: !!s.auto,
      freshStart: false,
    })),
  } as unknown as WorkflowDef;
  return {
    ...SESSION_IDLE,
    id: TRY_SESSION_ID,
    name: 'Offline queue for prompts',
    // Marked as completed: its turn is still being stopped.
    status: stopping ? 'running' : STATUS[phase],
    errorMessage: phase === 'failed' ? 'API Error: 529 Overloaded' : undefined,
    turnStartedAt: state.turn?.from,
    totalCostUsd: spent.reduce((sum, x) => sum + x.usd, 0),
    workflow: {
      workflowId: def.id,
      stepIndex: at,
      stepStatuses: steps.map((_, i) =>
        i < at || phase === 'finished' || (i === at && phase === 'wrapping' && !stopping)
          ? 'done'
          : i > at
            ? 'pending'
            : phase === 'running' || stopping
              ? 'running'
              : 'waiting-approval',
      ),
      ...(stopping ? { advanceOnComplete: 'interrupted' } : phase === 'wrapping' ? { advancing: true } : {}),
      started: true,
      task: 'Hold prompts typed while the link is down and send them on reconnect.',
      stepCostsUsd: spent.map((x) => x.usd),
      stepDurationsMs: spent.map((x) => x.s * 1000),
      ...(phase === 'failed' ? { stepFailure: 'turn' } : {}),
      ...(goal ? { stepGoal: goal } : {}),
      ...(overrides ? { stepOverrides: overrides } : {}),
      def,
    },
  } as SessionMeta;
}
