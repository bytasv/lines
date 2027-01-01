import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type {
  ReasoningEffort,
  ServerMessage,
  SessionMeta,
  WorkflowDef,
  WorkflowState,
  WorkflowStepOverride,
} from '@lines/shared';
import { providerForModel, sanitizeStepOverrides, validateStepContent } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import { WorkflowEngine } from './workflows.ts';

/**
 * Workflow steps across providers.
 *
 * The rule under test is not "which models are allowed" but "what happens to the
 * conversation": nothing links a `claudeSessionId` to a `codexThreadId`, so a
 * step that changes provider has to start a fresh one. A step that says it will
 * inherit the previous step's conversation *and* change provider is the
 * contradiction the runner has to catch, because letting it start would hand the
 * new model a transcript it cannot read.
 */

/** Per-step reasoning effort, absent on both steps unless a test sets one. */
interface StepEfforts {
  first?: ReasoningEffort;
  second?: ReasoningEffort;
}

const twoStep = (
  secondModel: string,
  secondFreshStart: boolean,
  efforts: StepEfforts = {},
): WorkflowDef => ({
  id: 'wf1',
  name: 'cross-provider flow',
  steps: [
    {
      name: 'Step 1',
      promptTemplate: 'do step 1',
      model: 'claude-sonnet-5-6',
      permissionMode: 'default',
      autoAdvance: false,
      freshStart: false,
      ...(efforts.first ? { reasoningEffort: efforts.first } : {}),
    },
    {
      name: 'Step 2',
      promptTemplate: 'do step 2',
      model: secondModel,
      permissionMode: 'default',
      autoAdvance: false,
      freshStart: secondFreshStart,
      ...(efforts.second ? { reasoningEffort: efforts.second } : {}),
    },
  ],
});

function harness(
  secondModel: string,
  secondFreshStart: boolean,
  efforts: StepEfforts = {},
  stepOverrides?: (WorkflowStepOverride | null)[],
) {
  return harnessFor(twoStep(secondModel, secondFreshStart, efforts), stepOverrides, efforts.first);
}

/** Any workflow, parked after its first step, with the session still on that step's Claude conversation. */
function harnessFor(
  def: WorkflowDef,
  stepOverrides?: (WorkflowStepOverride | null)[],
  firstEffort?: ReasoningEffort,
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-wf-provider-'));
  const state: WorkflowState = {
    workflowId: 'wf1',
    started: true,
    stepIndex: 0,
    stepStatuses: def.steps.map((_, i) => (i === 0 ? 'waiting-approval' : 'pending')),
    ...(stepOverrides ? { stepOverrides } : {}),
  };
  const session = {
    id: 's1',
    name: 's1',
    cwd: '/tmp',
    model: 'claude-sonnet-5-6',
    permissionMode: 'default',
    status: 'waiting-approval',
    createdAt: 1,
    workflow: state,
    // What step 1 left behind, so a step that sets no effort of its own can be
    // seen clearing it rather than inheriting.
    ...(firstEffort ? { reasoningEffort: firstEffort } : {}),
    // The conversation the second step would have to strand.
    claudeSessionId: 'claude-abc',
  } as SessionMeta;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([session]));
  fs.writeFileSync(
    path.join(root, 'workflows.json'),
    JSON.stringify([def]),
  );

  const broadcast = (_msg: ServerMessage) => {};
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), broadcast);
  const prompts: string[] = [];
  sessions.attachWorker({
    push: () => {},
    interrupt: () => {},
    close: () => {},
    setModel: () => {},
    setPermissionMode: () => {},
  } as never);
  const realPrompt = sessions.prompt.bind(sessions);
  sessions.prompt = ((id: string, text: string, ...rest: unknown[]) => {
    prompts.push(text);
    return realPrompt(id, text, ...(rest as []));
  }) as typeof sessions.prompt;
  const workflows = new WorkflowEngine(store, sessions, broadcast, 'u1');
  return { workflows, sessions, prompts, routing: () => (workflows as unknown as {
    stepRouting(id: string): { rule?: unknown } | undefined;
  }).stepRouting('s1'), s1: () => sessions.get('s1')! };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** A fresh-start step collects a git diff before it prompts, so its prompt lands
 *  a few macrotasks later than a plain one's. Poll rather than guess a delay. */
async function settleUntil(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
}

test('a step that changes provider without a fresh start is refused, not started', async () => {
  const h = harness('gpt-6.1-terra', false);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.equal(m.workflow!.stepFailure, 'pre-run');
  assert.equal(m.workflow!.stepStatuses[1], 'waiting-approval');
  assert.match(m.errorMessage ?? '', /cannot move between providers/);
  // The conversation is still there: a refused step must not have dropped it.
  assert.equal(m.claudeSessionId, 'claude-abc');
});

test('a fresh-start step may change provider, and the old conversation is dropped', async () => {
  const h = harness('gpt-6.1-terra', true);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.notEqual(m.workflow!.stepFailure, 'pre-run');
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.model, 'gpt-6.1-terra');
  // Dropped before setModel, which would otherwise refuse the switch outright.
  assert.equal(m.claudeSessionId, undefined);
  await settleUntil(() => h.prompts.length > 0);
  assert.equal(h.prompts.length, 1);
});

test('a step applies its own reasoning effort to the session', async () => {
  const h = harness('claude-opus-5-6', false, { first: 'high', second: 'xhigh' });
  h.workflows.approve('s1', 0);
  await settle();

  assert.equal(h.s1().reasoningEffort, 'xhigh');
});

test('a step with no effort clears the previous step’s', async () => {
  // The leak: apply it only when the step names one and a single high-effort step
  // silently sets the price of every step after it.
  const h = harness('claude-opus-5-6', false, { first: 'high' });
  assert.equal(h.s1().reasoningEffort, 'high');

  h.workflows.approve('s1', 0);
  await settle();

  assert.equal(h.s1().reasoningEffort, undefined);
});

test('changing only the effort does not strand the conversation', async () => {
  // Unlike a model change, effort never crosses a provider — so there is nothing
  // to refuse and nothing to reset.
  const h = harness('claude-opus-5-6', false, { second: 'max' });
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.claudeSessionId, 'claude-abc');
});

test('an inheriting step after a manual provider switch starts fresh, not parked', async () => {
  // The wedge this flag exists to prevent: the user switched the session to codex
  // by hand, so the next Claude step *is* crossing providers while set to inherit
  // — the shape runStep refuses. But the conversation it would inherit is one the
  // switch already replaced, so there is nothing left to protect, and parking here
  // would strand the run behind an error only a workflow edit could clear.
  const h = harness('claude-opus-5-6', false);
  const m = h.s1();
  m.claudeSessionId = undefined;
  m.codexThreadId = 'th_1';
  m.model = 'gpt-6.1-terra';
  m.workflow!.providerSwitched = true;
  h.workflows.approve('s1', 0);
  await settle();

  const after = h.s1();
  assert.notEqual(after.workflow!.stepFailure, 'pre-run');
  assert.equal(after.workflow!.stepStatuses[1], 'running');
  assert.equal(after.model, 'claude-opus-5-6', 'the step took its own model back');
  assert.equal(after.codexThreadId, undefined, 'and the switched conversation was dropped');
  // One-shot: the step that consumed it must not leave it armed for the next one.
  assert.equal(after.workflow!.providerSwitched, undefined);
  await settleUntil(() => h.prompts.length > 0);
  assert.equal(h.prompts.length, 1, 'the step really ran');
});

test('without that flag, the same step still parks', async () => {
  // The guard the flag narrows is otherwise untouched: an authoring mistake — a
  // crossing step set to inherit, with nobody having switched anything — still
  // refuses to start.
  const h = harness('claude-opus-5-6', false);
  const m = h.s1();
  m.claudeSessionId = undefined;
  m.codexThreadId = 'th_1';
  m.model = 'gpt-6.1-terra';
  h.workflows.approve('s1', 0);
  await settle();

  assert.equal(h.s1().workflow!.stepFailure, 'pre-run');
  assert.match(h.s1().errorMessage ?? '', /cannot move between providers/);
});

test('a same-provider step still inherits the conversation', async () => {
  const h = harness('claude-opus-5-6', false);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.model, 'claude-opus-5-6');
  assert.equal(m.claudeSessionId, 'claude-abc', 'no provider change, so nothing to drop');
});

test('a step routing rule naming another provider’s model is rejected', () => {
  const step = twoStep('claude-opus-5-6', false).steps[0] as Parameters<typeof validateStepContent>[0];
  const issues = validateStepContent({
    ...step,
    routing: { rule: 'r', models: ['claude-sonnet-5-6', 'gpt-6.2-sol'], efforts: ['low'] },
  });
  assert.ok(issues.some((i) => i.field === 'routing' && /gpt-6.2-sol/.test(i.message)));
  assert.deepEqual(
    validateStepContent({ ...step, routing: { rule: 'r', models: ['claude-sonnet-5-6'], efforts: ['low'] } }),
    [],
  );
});

test('a per-run override replaces the step’s model and effort', async () => {
  const h = harness('claude-sonnet-5-6', false, { second: 'low' }, [
    null,
    { model: 'claude-opus-5-6', reasoningEffort: 'high' },
  ]);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.model, 'claude-opus-5-6');
  assert.equal(m.reasoningEffort, 'high');
  // The stored step is untouched: overrides live on the run only.
  assert.equal((h.workflows.list()[0]!.steps[1] as { model: string }).model, 'claude-sonnet-5-6');
});

test('an override effort of null clears the step’s own effort (Auto)', async () => {
  const h = harness('claude-opus-5-6', false, { second: 'max' }, [null, { reasoningEffort: null }]);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.equal(m.reasoningEffort, undefined);
  assert.equal(m.model, 'claude-opus-5-6', 'no model override, so the step’s own model');
});

test('an absent override field falls through to the step’s value', async () => {
  const h = harness('claude-opus-5-6', false, { second: 'xhigh' }, [null, { model: 'claude-sonnet-5-6' }]);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.equal(m.model, 'claude-sonnet-5-6');
  assert.equal(m.reasoningEffort, 'xhigh');
});

test('the sanitizer keeps an OpenAI model and drops an unknown effort or model', () => {
  assert.deepEqual(
    sanitizeStepOverrides(
      [
        { model: 'gpt-6.1-terra', reasoningEffort: 'high' },
        { model: 'gpt-6.1-terra' },
        { reasoningEffort: 'bogus' },
        { model: 'gpt-6.3-astra', reasoningEffort: 'bogus' },
        { model: 'not-a-model' },
        { model: 'gpt-6-astra' },
      ],
      6,
    ),
    [
      { model: 'gpt-6.1-terra', reasoningEffort: 'high' },
      { model: 'gpt-6.1-terra' },
      null,
      { model: 'gpt-6.3-astra' },
      null,
      // A retired id the legacy map still resolves is kept as sent.
      { model: 'gpt-6-astra' },
    ],
  );
  // Extra entries past the workflow's length are cut, and junk is not an override.
  assert.deepEqual(sanitizeStepOverrides([null, 'x', { model: 'claude-opus-5-6' }], 2), [null, null]);
  assert.deepEqual(sanitizeStepOverrides('nope', 2), []);
});

test('an OpenAI override reaches the step, which starts fresh rather than parking', async () => {
  const h = harness('claude-opus-5-6', false);
  h.workflows.setStepOverrides('s1', [null, { model: 'gpt-6.1-terra' }]);
  assert.deepEqual(h.s1().workflow!.stepOverrides, [null, { model: 'gpt-6.1-terra' }]);
  h.workflows.approve('s1', 0);
  await settle();

  const m = h.s1();
  assert.notEqual(m.workflow!.stepFailure, 'pre-run');
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.model, 'gpt-6.1-terra');
  assert.equal(m.claudeSessionId, undefined, 'the Claude conversation was dropped');
  await settleUntil(() => h.prompts.length > 0);
  assert.equal(h.prompts.length, 1, 'the step really ran');
});

/** Three inheriting Claude steps, none set to start fresh. */
const threeStep = (): WorkflowDef => ({
  id: 'wf1',
  name: 'three steps',
  steps: [1, 2, 3].map((n) => ({
    name: `Step ${n}`,
    promptTemplate: `do step ${n}`,
    model: 'claude-sonnet-5-6',
    permissionMode: 'default' as const,
    autoAdvance: false,
    freshStart: false,
  })),
});

test('an all-steps OpenAI override inherits step 0’s codex thread, with no crossing', async () => {
  const h = harnessFor(threeStep(), [{ model: 'gpt-6.3-astra' }, { model: 'gpt-6.3-astra' }, { model: 'gpt-6.3-astra' }]);
  // Step 0 ran on codex: its thread is the conversation step 1 inherits.
  const m = h.s1();
  m.claudeSessionId = undefined;
  m.codexThreadId = 'th_1';
  m.model = 'gpt-6.3-astra';
  h.workflows.approve('s1', 0);
  await settle();

  const after = h.s1();
  assert.equal(after.workflow!.stepStatuses[1], 'running');
  assert.equal(after.model, 'gpt-6.3-astra');
  assert.equal(after.codexThreadId, 'th_1', 'same provider, so the thread carries on');
});

test('a middle step overridden to OpenAI starts fresh, and so does the Claude step after it', async () => {
  const h = harnessFor(threeStep(), [null, { model: 'gpt-6.3-astra' }, null]);
  h.workflows.approve('s1', 0);
  await settle();

  let m = h.s1();
  assert.notEqual(m.workflow!.stepFailure, 'pre-run');
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.model, 'gpt-6.3-astra');
  assert.equal(m.claudeSessionId, undefined);
  await settleUntil(() => h.prompts.length > 0);

  // Step 1 ran on codex; step 2 (stored Claude, inheriting) crosses back.
  m.codexThreadId = 'th_1';
  m.workflow!.stepStatuses[1] = 'waiting-approval';
  h.sessions.setStatus('s1', 'waiting-approval');
  h.workflows.approve('s1', 1);
  await settle();

  m = h.s1();
  assert.notEqual(m.workflow!.stepFailure, 'pre-run');
  assert.equal(m.workflow!.stepStatuses[2], 'running');
  assert.equal(m.model, 'claude-sonnet-5-6');
  assert.equal(m.codexThreadId, undefined, 'the codex thread was dropped');
});

test('step routing is skipped on a step this run moved to OpenAI', () => {
  const def = threeStep();
  for (const step of def.steps) {
    (step as { routing?: unknown }).routing = { rule: 'r', models: ['claude-sonnet-5-6'], efforts: ['low'] };
  }
  const plain = harnessFor(def);
  assert.equal((plain.routing() as { rule?: { rule: string } }).rule?.rule, 'r');
  const moved = harnessFor(def, [{ model: 'gpt-6.3-astra' }]);
  assert.equal(moved.routing(), undefined);
});

test('a picker attach seeds step 0’s provider, model and effort, as at create', () => {
  const h = harness('gpt-6.1-terra', true);
  h.workflows.save({
    id: 'wf-openai',
    name: 'openai first',
    steps: [
      {
        name: 'Step 1',
        promptTemplate: 'do step 1',
        model: 'gpt-6.1-terra',
        permissionMode: 'default',
        autoAdvance: false,
        freshStart: false,
        reasoningEffort: 'high',
      },
    ],
  });
  const fresh = h.sessions.createSession({
    name: 'fresh',
    cwd: '/tmp',
    model: 'claude-sonnet-5-6',
    permissionMode: 'acceptEdits',
  });
  h.workflows.attachPending(fresh.id, { workflowId: 'wf-openai' });
  const m = h.sessions.get(fresh.id)!;
  assert.equal(m.model, 'gpt-6.1-terra');
  assert.equal(providerForModel(m.model), 'openai');
  assert.equal(m.reasoningEffort, 'high');
  assert.equal(m.permissionMode, 'default');
});

test('switching to Gemini cannot inherit a Claude conversation', async () => {
  const h = harness('agy:gemini-helium',false);
  h.workflows.approve('s1',0);
  await settle();
  assert.match(h.s1().errorMessage ?? '', /cannot move between providers/);
  assert.equal(h.s1().claudeSessionId,'claude-abc');
});
