import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type {
  GoalState,
  ReplySuggestionsData,
  ServerMessage,
  SessionMeta,
  TranscriptEvent,
  TurnSource,
  WorkflowDef,
  WorkflowState,
} from '@lines/shared';
import { CODEX_NOTIFICATION, keepPlanningReason, waitsForUser } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { GoalEngine } from './goals.ts';
import { lastTurn, parseAbout, parseReplies, replyRequest, ReplySuggester } from './replySuggestions.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import { WorkflowEngine } from './workflows.ts';

const baseMeta = (extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id: 's1',
    name: 's1',
    cwd: '/tmp',
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    status: 'done',
    createdAt: 1,
    ...extra,
  }) as SessionMeta;

const activeGoal = (extra: Partial<GoalState> = {}): GoalState => ({
  condition: 'all tests pass',
  maxTurns: 3,
  turnsUsed: 0,
  status: 'active',
  setAt: 1,
  ...extra,
});

const wfState = (stepStatuses: WorkflowState['stepStatuses'], extra: Partial<WorkflowState> = {}): WorkflowState => ({
  workflowId: 'wf1',
  started: true,
  stepIndex: 0,
  stepStatuses,
  ...extra,
});

const task = { id: 't1', type: 'bash', description: 'build' } as never;

// waitsForUser

const parked = (extra: Partial<WorkflowState> = {}, meta: Partial<SessionMeta> = {}) =>
  baseMeta({ status: 'waiting-approval', workflow: wfState(['waiting-approval', 'pending'], extra), ...meta });

for (const [name, meta, expected] of [
  ['done', baseMeta(), true],
  ['idle', baseMeta({ status: 'idle' }), true],
  ['running', baseMeta({ status: 'running' }), false],
  ['a card to answer', baseMeta({ status: 'waiting-permission' }), false],
  ['failed', baseMeta({ status: 'error' }), false],
  ['interrupted by a restart', baseMeta({ interruptedAt: 1 }), false],
  ['a prompt queued', baseMeta({ queued: [{ id: 'q' } as never] }), false],
  ['a steer pending', baseMeta({ steering: [{ id: 'p' } as never] }), false],
  ['an active goal', baseMeta({ goal: activeGoal() }), false],
  ['a goal being judged', baseMeta({ goal: activeGoal({ status: 'evaluating' }) }), false],
  ['a met goal', baseMeta({ goal: activeGoal({ status: 'met' }) }), true],
  ['background tasks outside a workflow', baseMeta({ backgroundTasks: [task] }), true],
  ['a parked step', parked(), true],
  ['a step parked because it failed', parked({ stepFailure: 'turn' }), false],
  ['a parked step with background tasks', parked({}, { backgroundTasks: [task] }), false],
  ['a parked step whose goal drives it', parked({ stepGoal: { ...activeGoal(), stepIndex: 0, onMet: 'wait' } }), false],
  ['an approved step being merged', parked({ stepStatuses: ['done', 'pending'], advancing: true }), false],
  ['a step settled but not decided', baseMeta({ workflow: wfState(['running', 'pending']) }), false],
  ['a finished workflow', baseMeta({ workflow: wfState(['done', 'done'], { stepIndex: 1 }) }), true],
] as const) {
  test(`waitsForUser: ${name} is ${expected}`, () => {
    assert.equal(waitsForUser(meta), expected);
  });
}

// lastTurn

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: 1, kind, data });
const user = (text = 'go') => ev('user', { text });
const says = (text: string, parent?: string) =>
  ev('sdk', {
    type: 'assistant',
    message: { content: [{ type: 'text', text }] },
    ...(parent ? { parent_tool_use_id: parent } : {}),
  });
const uses = () =>
  ev('sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Read', input: {} }] } });
const result = () => ev('sdk', { type: 'result', subtype: 'success' });

test('lastTurn reads the text the turn ended on', () => {
  const end = result();
  assert.deepEqual(lastTurn([user(), says('looking'), uses(), says('Want me to push?'), end]), {
    resultSeq: end.seq,
    text: 'Want me to push?',
  });
});

test('lastTurn is null when the turn ended on a tool, or has no result', () => {
  assert.equal(lastTurn([user(), says('looking'), uses(), result()]), null);
  assert.equal(lastTurn([user(), says('looking')]), null);
  assert.equal(lastTurn([]), null);
});

test('lastTurn is null after a manual compaction, not after an automatic one', () => {
  const before = [user(), says('Want me to push?'), result()];
  const manual = [
    ev('context-compact', { phase: 'requested', trigger: 'manual' }),
    ev('context-compact', { phase: 'done', trigger: 'manual', ok: true }),
    says('Compacted.'),
    result(),
  ];
  assert.equal(lastTurn([...before, ...manual]), null);
  const auto = [user(), ev('context-compact', { phase: 'done', trigger: 'auto' }), says('Done.'), result()];
  assert.equal(lastTurn([...before, ...auto])?.text, 'Done.');
});

test('lastTurn ignores what a subagent said', () => {
  const events = [user(), says('Want me to push?'), says('subagent report', 'toolu_1'), result()];
  assert.equal(lastTurn(events)?.text, 'Want me to push?');
});

test('lastTurn takes the later of two results without a prompt between them', () => {
  const events = [user(), says('Started it.'), result(), says('The build is done.'), result()];
  assert.equal(lastTurn(events)?.text, 'The build is done.');
  assert.equal(lastTurn([user(), says('Started it.'), result(), result()]), null);
});

// replyRequest and parseReplies

test('reports can suggest a concrete next step without taking over a plan or later workflow step', () => {
  const report = 'Changes are ready but uncommitted.';
  const ordinary = replyRequest(report, { laterSteps: false }).systemPrompt;
  assert.match(ordinary, /"Commit" and "Commit and push"/);
  assert.match(ordinary, /no clear next step/);
  const workflow = replyRequest(report, { laterSteps: true }).systemPrompt;
  assert.match(workflow, /Run the unit tests/);
  assert.match(workflow, /Leave commits, pushes and releases/);
  assert.doesNotMatch(workflow, /"Commit" and "Commit and push"/);
  const plan = replyRequest(report, { laterSteps: false, planOpen: true }).systemPrompt;
  assert.doesNotMatch(plan, /Run the unit tests|Changes are ready but uncommitted/);
});

test('replyRequest leaves the leftover rule out when later steps follow', () => {
  assert.match(replyRequest('x', { laterSteps: false }).systemPrompt, /Push and release/);
  assert.doesNotMatch(replyRequest('x', { laterSteps: true }).systemPrompt, /Push and release/);
  assert.match(replyRequest('x', { laterSteps: true }).systemPrompt, /Yes, commit and push/);
});

test('replyRequest covers several yes/no decisions, whether or not later steps follow', () => {
  for (const laterSteps of [false, true]) {
    const { systemPrompt } = replyRequest('x', { laterSteps });
    assert.match(systemPrompt, /Yes to both/);
    assert.doesNotMatch(systemPrompt, /several unrelated questions/);
  }
});

test('replyRequest sends the end of a long message', () => {
  const { prompt } = replyRequest(`START${'x'.repeat(5_000)}END`, { laterSteps: false });
  assert.ok(prompt.endsWith('END\n</message>'));
  assert.doesNotMatch(prompt, /START/);
  assert.equal(prompt.length, 3_000 + '<message>\n\n</message>'.length);
});

test('replyRequest keeps the Quick question once within the message limit', () => {
  const ask = 'Should I push?';
  const body = 'x'.repeat(4_000);
  for (const text of [ask + body, body + '\n\n' + ask]) {
    const { prompt } = replyRequest(text, { laterSteps: false, ask });
    assert.equal(prompt.split(ask).length, 2);
    assert.equal(prompt.length, 3_000 + '<message>\n\n</message>'.length);
  }
});

test('replyRequest asks what the replies answer only when told to', () => {
  assert.doesNotMatch(replyRequest('x', { laterSteps: false }).systemPrompt, /ABOUT:/);
  assert.match(replyRequest('x', { laterSteps: false, about: true }).systemPrompt, /ABOUT:/);
});

for (const [name, answer, about, replies] of [
  ['a line and replies', 'ABOUT: Takes 1 and 3 can be removed.\nYes, remove them', 'Takes 1 and 3 can be removed.', ['Yes, remove them']],
  ['in bold, after the replies', 'Push\n**About:** The work is not pushed.', 'The work is not pushed.', ['Push']],
  ['in quotes', 'ABOUT: "It is not pushed."\nPush', 'It is not pushed.', ['Push']],
  ['no line', 'Push', undefined, ['Push']],
  ['an empty line', 'ABOUT:\nPush', undefined, ['Push']],
  ['too long', `ABOUT: ${'x'.repeat(161)}\nPush`, undefined, ['Push']],
  ['short enough to be a reply', 'ABOUT: Old takes', 'Old takes', []],
  ['followed by NONE', 'ABOUT: It only reports.\nNONE', 'It only reports.', []],
  ['no answer', null, undefined, []],
] as const) {
  test(`parseAbout: ${name}`, () => {
    assert.equal(parseAbout(answer), about);
    assert.deepEqual(parseReplies(answer), replies);
  });
}

for (const [name, answer, expected] of [
  ['one per line', 'Yes, commit and push\nCommit only', ['Yes, commit and push', 'Commit only']],
  ['several decisions', 'Yes to both\nCommit and push only', ['Yes to both', 'Commit and push only']],
  ['bullets, quotes and backticks', '- "Push"\n* `Push and release`\n• “Done”', ['Push', 'Push and release', 'Done']],
  ['list markers', '1. The list\nA) The sidebar\nC2. The grid', ['1, The list', 'A, The sidebar', 'C2, The grid']],
  ['a bare option', 'A.\n2)', ['A', '2']],
  ['an apostrophe inside', "Yes, don't wait", ["Yes, don't wait"]],
  ['too long', `${'x'.repeat(41)}\nPush`, ['Push']],
  ['commands and questions', '/compact\nWhat changed?\nPush', ['Push']],
  ['repeats and a fourth', 'A\nA\nB\nC\nD', ['A', 'B', 'C']],
  ['NONE', 'NONE', []],
  ['NONE with a reason', 'NONE\nIt only reports.', []],
  [
    'replies, then NONE',
    'Yes, go with steps 1 and 2\nGo, at 720p\nNONE',
    ['Yes, go with steps 1 and 2', 'Go, at 720p'],
  ],
  ['no answer', null, []],
] as const) {
  test(`parseReplies: ${name}`, () => assert.deepEqual(parseReplies(answer), expected));
}

// The engine

const wfDef = (stepCount: number, autoAdvance: boolean): WorkflowDef => ({
  id: 'wf1',
  name: 'test flow',
  steps: Array.from({ length: stepCount }, (_, n) => ({
    name: `Step ${n + 1}`,
    promptTemplate: `do step ${n + 1}{feedback}`,
    model: 'claude-sonnet-5-5',
    permissionMode: 'default' as const,
    autoAdvance,
    freshStart: false,
  })),
});

/**
 * The bridge's own trio over a throwaway store, registered in its order. The
 * helper answers from `replies.next` after running `replies.during`. Calls for
 * other purposes answer nothing and are not counted.
 */
function harness(opts: { meta?: Partial<SessionMeta>; steps?: number; autoAdvance?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-replies-'));
  const workflow = opts.steps
    ? wfState(Array.from({ length: opts.steps }, (_, n) => (n === 0 ? 'running' : 'pending')))
    : undefined;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([baseMeta({ status: 'idle', workflow, ...opts.meta })]));
  fs.writeFileSync(path.join(root, 'workflows.json'), JSON.stringify([wfDef(opts.steps ?? 1, !!opts.autoAdvance)]));
  const events: TranscriptEvent[] = [];
  const broadcast = (msg: ServerMessage) => {
    if (msg.type === 'event') events.push(msg.event);
  };
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), broadcast);
  sessions.attachWorker({
    push: () => {},
    interrupt: () => {},
    close: () => {},
    setModel: () => {},
    setPermissionMode: () => {},
    rpcResult: () => {},
  } as never);
  const replies = {
    next: 'Yes, push' as string | null,
    during: () => {},
    systemPrompts: [] as string[],
    prompts: [] as string[],
  };
  sessions.helper = (async (request) => {
    if (!request.systemPrompt.includes('reply buttons')) return null;
    replies.systemPrompts.push(request.systemPrompt);
    replies.prompts.push(request.prompt);
    await Promise.resolve();
    replies.during();
    return replies.next;
  }) as SessionManager['helper'];
  const workflows = new WorkflowEngine(store, sessions, broadcast, 'u1');
  const goals = new GoalEngine(sessions);
  workflows.setGoalJudge(async () => null);
  new ReplySuggester(sessions, store);
  const s1 = () => sessions.get('s1')!;
  /** A whole turn of `source`, ending on `text`. */
  const turn = async (source: TurnSource, text = 'Want me to push?') => {
    s1().status = 'running';
    s1().turnSource = source;
    sessions.handleWorkerEvent('s1', { type: 'assistant', message: { content: [{ type: 'text', text }] } });
    sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const suggested = () =>
    events.filter((e) => e.kind === 'reply-suggestions').map((e) => e.data as ReplySuggestionsData);
  return { store, sessions, goals, workflows, replies, events, s1, turn, suggested };
}

test('a plain turn gets replies tied to its result', async () => {
  const h = harness();
  await h.turn('user');
  const end = h.events.find((e) => e.kind === 'sdk' && (e.data as { type?: string }).type === 'result')!;
  assert.deepEqual(h.suggested(), [{ resultSeq: end.seq, replies: ['Yes, push'] }]);
});

test('no event when nothing fits', async () => {
  const h = harness();
  h.replies.next = 'NONE';
  await h.turn('user');
  assert.equal(h.replies.systemPrompts.length, 1);
  assert.deepEqual(h.suggested(), []);
});

test('a parked step gets replies, without the leftover rule while steps follow', async () => {
  const h = harness({ steps: 2 });
  await h.turn('workflow');
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.suggested().length, 1);
  assert.doesNotMatch(h.replies.systemPrompts[0], /Push and release/);
});

test('a step that advances by itself is not asked about', async () => {
  const h = harness({ steps: 2, autoAdvance: true });
  await h.turn('workflow');
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('a last step that advances by itself still gets replies', async () => {
  const h = harness({ steps: 1, autoAdvance: true });
  await h.turn('workflow');
  assert.deepEqual(h.s1().workflow?.stepStatuses, ['done']);
  assert.equal(h.suggested().length, 1);
  assert.match(h.replies.systemPrompts[0], /Push and release/);
});

test('a queued prompt goes first', async () => {
  const h = harness();
  h.s1().queued = [{ id: 'q1', text: 'mine', ts: 1 } as never];
  await h.turn('user');
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('an active goal answers for itself', async () => {
  const h = harness();
  h.s1().goal = activeGoal();
  await h.turn('user');
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('a parked step with background tasks resumes by itself', async () => {
  const h = harness({ steps: 2 });
  h.sessions.handleWorkerEvent('s1', {
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: [{ task_id: 'b1', task_type: 'bash', description: 'build' }],
  });
  await h.turn('workflow');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('a prompt sent while the helper runs drops its answer', async () => {
  const h = harness();
  h.replies.during = () => h.sessions.prompt('s1', 'something else');
  await h.turn('user');
  assert.equal(h.replies.systemPrompts.length, 1);
  assert.deepEqual(h.suggested(), []);
});

test('a later turn that settled while the helper ran drops the earlier answer', async () => {
  const h = harness();
  h.replies.during = () => h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await h.turn('user');
  assert.deepEqual(h.suggested(), []);
});

test('a session deleted while the helper runs is not written to again', async () => {
  const h = harness();
  h.replies.during = () => h.sessions.deleteSession('s1');
  await h.turn('user');
  assert.deepEqual(h.suggested(), []);
  assert.deepEqual(h.store.loadTranscript('s1'), []);
});

test('the setting turned off skips the model call', async () => {
  const h = harness();
  h.store.saveSettings({ suggestedReplies: false } as never);
  await h.turn('user');
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('a stopped or failed turn gets none', async () => {
  const h = harness();
  h.s1().status = 'running';
  h.sessions.handleWorkerEvent('s1', { type: 'assistant', message: { content: [{ type: 'text', text: 'Push?' }] } });
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'error_during_execution', is_error: true });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('a helper that rejects is swallowed', async () => {
  const h = harness();
  h.replies.during = () => {
    throw new Error('no provider');
  };
  await h.turn('user');
  assert.deepEqual(h.suggested(), []);
});

// A plan the user answered, still open

/** A planning session whose plan was answered with a question. */
function planned(meta: Partial<SessionMeta> = {}) {
  const h = harness({ meta: { permissionMode: 'plan', ...meta } });
  h.sessions.emitEvent('s1', 'permission', { requestId: 'p1', toolName: 'ExitPlanMode', input: { plan: '# p1' } });
  h.sessions.emitEvent('s1', 'permission', {
    requestId: 'p1', toolName: '', input: {}, resolution: 'deny', resolvedBy: 'plan-reply', denyMessage: keepPlanningReason('why?'),
  });
  return h;
}
const repliesOf = (h: ReturnType<typeof harness>) => h.suggested().map((s) => s.replies);

test('an open plan offers its update first, and three replies at most', async () => {
  const h = planned();
  h.replies.next = 'A, the queue\nUpdate the plan\nB, the table\nDo both';
  await h.turn('user');
  assert.deepEqual(repliesOf(h), [['Update the plan', 'A, the queue', 'B, the table']]);
  assert.doesNotMatch(h.replies.systemPrompts[0], /Push and release/);
  assert.match(h.replies.systemPrompts[0], /a plan that is not approved yet/);
});

test('the update is offered when the model has nothing, or fails', async () => {
  const none = planned();
  none.replies.next = 'NONE';
  await none.turn('user');
  assert.deepEqual(repliesOf(none), [['Update the plan']]);

  const failing = planned();
  failing.replies.during = () => {
    throw new Error('no provider');
  };
  await failing.turn('user');
  assert.deepEqual(repliesOf(failing), [['Update the plan']]);
});

test('no update is offered once the plan is approved, or with the setting off', async () => {
  const approved = planned();
  approved.replies.next = 'NONE';
  approved.replies.during = () => approved.sessions.emitEvent('s1', 'plan-approved', { requestId: 'p1' });
  await approved.turn('user');
  assert.deepEqual(repliesOf(approved), []);

  const off = planned();
  off.store.saveSettings({ suggestedReplies: false } as never);
  await off.turn('user');
  assert.deepEqual(repliesOf(off), []);
  assert.equal(off.replies.systemPrompts.length, 0);
});

// Quick view: the message's short version lists the options already

const optionsReply = (...titles: string[]) =>
  '```quick\n' + JSON.stringify({ title: 'Pick one', options: titles.map((title) => ({ title })) }) + '\n```\n\nThe long version.';

test('options in the short version are the replies, with no model call', async () => {
  const h = harness();
  await h.turn('user', optionsReply('Fix the tests first', 'Push anyway'));
  assert.deepEqual(repliesOf(h), [['Fix the tests first', 'Push anyway']]);
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('more options than fit the row are left to the message box', async () => {
  const h = harness();
  await h.turn('user', optionsReply('A', 'B', 'C', 'D'));
  assert.deepEqual(repliesOf(h), []);
  assert.equal(h.replies.systemPrompts.length, 0);
});

test('an open plan\'s update still comes before the options, and takes the place of none', async () => {
  const h = planned();
  await h.turn('user', optionsReply('The queue', 'The table', 'Both'));
  assert.deepEqual(repliesOf(h), [['Update the plan', 'The queue', 'The table', 'Both']]);
  assert.equal(h.replies.systemPrompts.length, 0);
});

// Quick view: what the replies answer, when the short version does not say it

const shortReply = (quick: object) => '```quick\n' + JSON.stringify(quick) + '\n```\n\nThe long version.';
const ABOUT_ANSWER = 'ABOUT: Takes 1 and 3 can be removed.\nYes, remove takes 1 and 3';

test('Codex choices reach the matching result and a Quick-only question reaches the helper', async () => {
  const h = harness({ meta: { model: 'gpt-6.1-terra' } });
  const complete = (text: string, id: string) => {
    h.s1().status = 'running';
    h.s1().turnSource = 'user';
    h.sessions.handleWorkerEvent('s1', {
      type: CODEX_NOTIFICATION, method: 'item/completed',
      params: { item: { type: 'agentMessage', id, text } },
    });
    h.sessions.handleWorkerEvent('s1', {
      type: CODEX_NOTIFICATION, method: 'turn/completed',
      params: { turn: { id, status: 'completed' } },
    });
  };
  complete(optionsReply('Push', 'Wait'), 'first');
  const result = h.events.find((event) => event.kind === 'sdk' && (event.data as { type: string }).type === 'result');
  assert.ok(result);
  assert.deepEqual(h.suggested(), [{ resultSeq: result.seq, replies: ['Push', 'Wait'] }]);
  assert.equal(h.replies.prompts.length, 0);

  complete(shortReply({ title: 'Ready', ask: 'Should I push?' }), 'second');
  assert.match(h.replies.prompts[0], /Should I push\?/);
});

test('a short version without a question gets what its replies answer', async () => {
  const h = harness();
  h.replies.next = ABOUT_ANSWER;
  await h.turn('user', shortReply({ title: 'Take 2 is calmer' }));
  assert.match(h.replies.systemPrompts[0], /ABOUT:/);
  assert.deepEqual(
    h.suggested().map(({ replies, about }) => ({ replies, about })),
    [{ replies: ['Yes, remove takes 1 and 3'], about: 'Takes 1 and 3 can be removed.' }],
  );
});

test('a short version that asks, or a reply without one, needs no such line', async () => {
  for (const text of [shortReply({ title: 'Take 2 is calmer', ask: 'Should I remove takes 1 and 3?' }), 'Want me to push?']) {
    const h = harness();
    // Even when the model writes it unasked.
    h.replies.next = ABOUT_ANSWER;
    await h.turn('user', text);
    assert.doesNotMatch(h.replies.systemPrompts[0], /ABOUT:/);
    assert.deepEqual(repliesOf(h), [['Yes, remove takes 1 and 3']]);
    assert.equal(h.suggested()[0].about, undefined);
  }
});

test('options from the short version carry no such line', async () => {
  const h = harness();
  await h.turn('user', optionsReply('Push', 'Wait'));
  assert.equal(h.suggested()[0].about, undefined);
});

test('what the replies answer is not stored without a reply of the model', async () => {
  const none = harness();
  none.replies.next = 'ABOUT: It only reports.\nNONE';
  await none.turn('user', shortReply({ title: 'All done' }));
  assert.deepEqual(none.suggested(), []);

  const plan = planned();
  plan.replies.next = 'ABOUT: It only reports.\nNONE';
  await plan.turn('user', shortReply({ title: 'All done' }));
  assert.deepEqual(repliesOf(plan), [['Update the plan']]);
  assert.equal(plan.suggested()[0].about, undefined);
});
