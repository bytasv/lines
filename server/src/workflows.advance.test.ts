import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type {
  InlineStep,
  SessionMeta,
  StepPromptInfo,
  ServerMessage,
  TranscriptEvent,
  WorkflowDef,
  WorkflowMarkerData,
  WorkflowState,
} from '@lines/shared';
import { formatPlanComments, isAlertTransition } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import { WorkflowEngine } from './workflows.ts';

const wfDef = (stepCount: number, autoAdvance = false): WorkflowDef => ({
  id: 'wf1',
  name: 'test flow',
  steps: Array.from({ length: stepCount }, (_, n) => ({
    name: `Step ${n + 1}`,
    promptTemplate: `do step ${n + 1}{feedback}`,
    model: 'claude-sonnet-5-6',
    permissionMode: 'default' as const,
    autoAdvance,
    // No fresh start: keeps runStep off the hand-off path.
    freshStart: false,
  })),
});

const meta = (workflow: WorkflowState): SessionMeta =>
  ({
    id: 's1',
    name: 's1',
    cwd: '/tmp',
    model: 'claude-opus-5-6',
    permissionMode: 'default',
    status: 'waiting-approval',
    createdAt: 1,
    workflow,
  }) as SessionMeta;

/**
 * A manager + engine over a throwaway store holding one session parked mid-workflow.
 * `upserts` collects every broadcast session meta, in order — the wire the client sees;
 * `events` collects the transcript events alongside it (workflow markers included).
 */
function harness(stepCount: number, workflow: Partial<WorkflowState> = {}, autoAdvance = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-advance-'));
  const state: WorkflowState = {
    workflowId: 'wf1',
    started: true,
    stepIndex: 0,
    stepStatuses: Array.from({ length: stepCount }, (_, n) => (n === 0 ? 'waiting-approval' : 'pending')),
    ...workflow,
  };
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta(state)]));
  fs.writeFileSync(path.join(root, 'workflows.json'), JSON.stringify([wfDef(stepCount, autoAdvance)]));

  const upserts: SessionMeta[] = [];
  const events: TranscriptEvent[] = [];
  const broadcast = (msg: ServerMessage) => {
    // Snapshot: metas are mutated in place, so the live object would show final state.
    if (msg.type === 'sessionUpsert') upserts.push(structuredClone(msg.session));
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
  const workflows = new WorkflowEngine(store, sessions, broadcast, 'u1');
  return { root, store, sessions, workflows, upserts, events, s1: () => sessions.get('s1')! };
}

/** One session mid-step: step 0 running, and its turn live and workflow-sourced. */
function running(stepCount: number, opts: { autoAdvance?: boolean; workflow?: Partial<WorkflowState> } = {}) {
  const h = harness(
    stepCount,
    {
      stepIndex: 0,
      stepStatuses: Array.from({ length: stepCount }, (_, n) => (n === 0 ? 'running' : 'pending')),
      ...opts.workflow,
    },
    opts.autoAdvance,
  );
  const m = h.s1();
  m.status = 'running';
  m.turnSource = 'workflow';
  return h;
}

const markerEvents = (h: ReturnType<typeof harness>) =>
  h.events.filter((e) => e.kind === 'workflow').map((e) => (e.data as WorkflowMarkerData).event);

/** Let the void-ed advance() chain (and the runStep it queues) run to completion. */
const settle = () => new Promise((r) => setTimeout(r, 0));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('approve raises the in-flight flag in the same tick as the click', () => {
  const h = harness(2);
  h.workflows.approve('s1', 0);

  // No await yet: the flag must already be on the wire, before consolidation.
  const flagged = h.upserts.filter((m) => m.workflow?.advancing === true);
  assert.equal(flagged.length, 1, 'exactly one advancing broadcast, synchronously');
  assert.equal(flagged[0].workflow!.stepStatuses[0], 'done', 'the finished step is already done');
});

test('the flag clears once the next step starts', async () => {
  const h = harness(2);
  h.workflows.approve('s1', 0);
  await settle();

  const last = h.upserts.at(-1)!;
  assert.equal(last.workflow?.advancing, false);
  assert.equal(last.workflow?.stepIndex, 1);
  assert.equal(last.workflow?.stepStatuses[1], 'running');
  // Nothing after the clear may still claim an advance is in flight.
  const flags = h.upserts.map((m) => m.workflow?.advancing);
  const lastFlagged = flags.lastIndexOf(true);
  const lastCleared = flags.lastIndexOf(false);
  assert.ok(lastCleared > lastFlagged, 'the terminal broadcast is the cleared one');
});

test('the flag clears when the last step finishes the workflow', async () => {
  const h = harness(1);
  h.workflows.approve('s1', 0);
  await settle();

  const last = h.upserts.at(-1)!;
  assert.equal(last.workflow?.advancing, false);
  assert.equal(last.status, 'idle');
});

test('a consolidation failure still clears the flag', async () => {
  const h = harness(2);
  h.sessions.consolidateStepOutput = async () => {
    throw new Error('one-shot query failed');
  };
  h.workflows.approve('s1', 0);
  await settle();

  assert.equal(h.s1().workflow?.advancing, false, 'in memory');
  assert.equal(h.upserts.at(-1)!.workflow?.advancing, false, 'and re-broadcast');
});

test('a flag persisted by a crashed process is cleared on load', () => {
  const h = harness(2, { advancing: true, stepStatuses: ['done', 'pending'] });
  assert.equal(h.s1().workflow?.advancing, false, 'cleared by the constructor load loop');
});

test('a hand-off from another instance never inherits the flag', () => {
  const h = harness(2);
  const synced = meta({
    workflowId: 'wf1',
    started: true,
    stepIndex: 0,
    stepStatuses: ['done', 'pending'],
    advancing: true,
  });
  synced.updatedAt = 999; // LWW: must beat the locally loaded copy to be adopted
  synced.status = 'running'; // and exercise the existing isSessionActive reset alongside
  h.sessions.adoptSynced(synced);
  assert.equal(h.s1().workflow?.advancing, false);
});

test('reconcile leaves a live advance alone', () => {
  // The rejected alternative: clearing in reconcileWithWorker would kill the flag
  // mid-consolidation on a healthy bridge, every time the worker reports in.
  const h = harness(2, { advancing: true, stepStatuses: ['done', 'pending'] });
  const m = h.s1();
  m.workflow!.advancing = true;
  m.status = 'running';
  h.sessions.reconcileWithWorker([{ sessionId: 's1', busy: true }]);
  assert.equal(h.s1().workflow?.advancing, true);
});

test('Stop does not flag an advance', async () => {
  const h = running(2);
  h.workflows.forceAdvanceSettleMs = 5;
  h.sessions.interrupt('s1');

  assert.equal(h.s1().workflow?.advanceOnComplete, undefined, 'Stop means stop, not "step done"');
  assert.equal(h.s1().status, 'idle');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'running', 'still the current step until it settles');

  // Only an explicit force-advance arms the watchdog: a plain Stop must still park.
  await sleep(20);
  assert.equal(h.s1().workflow?.stepIndex, 0, 'no watchdog fired');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
});

test('a stopped step parks on the SDK result', () => {
  const h = running(2);
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.deepEqual(h.s1().workflow?.stepStatuses, ['waiting-approval', 'pending']);
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.stepIndex, 0);
});

/** How the SDK reports a user interrupt: an error result, indistinguishable from a
 *  real failure except for the bridge's own record that the user asked for it. */
const interruptResult = () => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  errors: ['Interrupted by user'],
});

/** The trailing workflow marker, which is what the transcript row reads. */
const lastMarker = (h: ReturnType<typeof harness>) =>
  h.events.filter((e) => e.kind === 'workflow').at(-1)!.data as WorkflowMarkerData;

test('a stopped step parks clean when the SDK reports the interrupt as an error', () => {
  const h = running(2);
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', interruptResult());

  assert.deepEqual(h.s1().workflow?.stepStatuses, ['waiting-approval', 'pending']);
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.stepFailure, undefined);
  assert.equal(lastMarker(h).failed, undefined);
});

test('Stop still parks an autoAdvance step reported as an error', () => {
  // The `interrupted && !forced` branch comes first, so the advance is never reached
  // — the park does not depend on `failed` being true.
  const h = running(2, { autoAdvance: true });
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', interruptResult());

  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
});

test('a step that really failed still parks with stepFailure', () => {
  const h = running(2);
  h.sessions.handleWorkerEvent('s1', interruptResult());

  assert.equal(h.s1().workflow?.stepFailure, 'turn');
  assert.equal(h.s1().status, 'error');
  assert.equal(lastMarker(h).failed, true);
});

/** A transient overload — the failure the bridge re-drives rather than settles. */
const overloadedResult = () => ({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  result: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}',
});

/** Microtask drain: `settle` is timer-based, which mocked timers would hold. */
const microtasks = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

test('a step whose turn is being re-driven neither parks nor advances', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = running(2, { autoAdvance: true });
  h.sessions.emitEvent('s1', 'user', { text: 'do step 1', source: 'workflow' });
  h.sessions.handleWorkerEvent('s1', overloadedResult());
  await microtasks();

  // The turn never settled, so the engine was never told it ended: the step is
  // still running, and autoAdvance has nothing to advance past.
  assert.equal(h.s1().status, 'running');
  assert.deepEqual(h.s1().workflow?.stepStatuses, ['running', 'pending']);
  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(h.s1().workflow?.stepFailure, undefined);
});

test('a step parks exactly as before once the re-drive gives up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = running(2);
  h.sessions.emitEvent('s1', 'user', { text: 'do step 1', source: 'workflow' });
  for (const delay of [2_000, 8_000]) {
    h.sessions.handleWorkerEvent('s1', overloadedResult());
    await microtasks();
    t.mock.timers.tick(delay);
    await microtasks();
  }
  // Budget spent: this one is the real failure.
  h.sessions.handleWorkerEvent('s1', overloadedResult());
  await microtasks();

  assert.equal(h.s1().status, 'error');
  assert.equal(h.s1().errorKind, 'overloaded');
  assert.equal(h.s1().workflow?.stepFailure, 'turn');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(lastMarker(h).failed, true);
});

test('a step Retry re-sends the mid-turn refine notes, not the step template', () => {
  const h = running(2);
  h.sessions.emitEvent('s1', 'user', { text: 'do step 1', source: 'workflow' });
  h.sessions.emitEvent('s1', 'permission', {
    requestId: 'p1',
    toolName: 'ExitPlanMode',
    input: {},
  });
  h.sessions.emitEvent('s1', 'permission', {
    requestId: 'p1',
    toolName: '',
    input: {},
    resolution: 'deny',
    resolvedBy: 'user',
    denyMessage: formatPlanComments([{ id: 'a', quote: 'step 3', note: 'add a rollback' }], 'refine'),
  });
  h.sessions.handleWorkerEvent('s1', interruptResult());
  assert.equal(h.s1().workflow?.stepFailure, 'turn', 'the guards retryIfFailed checks');

  // Stubbed on the real manager (the precedent is consolidateStepOutput above):
  // the re-sent text is the whole point of the assertion, and prompting for real
  // needs a live query.
  const prompted: string[] = [];
  h.sessions.prompt = (_id: string, text: string) => {
    prompted.push(text);
  };

  assert.equal(h.workflows.retryIfFailed('s1'), true);
  assert.match(prompted.at(-1)!, /On "step 3": add a rollback/);
  assert.ok(!prompted.at(-1)!.includes('do step 1'), 'the step is not replayed');
});

test('a stopped step parks when the query ends without a result', () => {
  const h = running(2);
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEnded('s1');

  assert.deepEqual(h.s1().workflow?.stepStatuses, ['waiting-approval', 'pending']);
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.stepIndex, 0);
});

test('Stop parks an autoAdvance step', () => {
  // Stop is explicit intent to halt: the toggle does not get to override it.
  const onResult = running(2, { autoAdvance: true });
  onResult.sessions.interrupt('s1');
  onResult.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(onResult.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(onResult.s1().workflow?.stepIndex, 0);

  // Same for a query that dies without emitting a final result.
  const onEnded = running(2, { autoAdvance: true });
  onEnded.sessions.interrupt('s1');
  onEnded.sessions.handleWorkerEnded('s1');

  assert.equal(onEnded.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(onEnded.s1().workflow?.stepIndex, 0);
});

test('Stop discards a pending plan-approval advance', () => {
  // The plan was approved, then the user stopped before the turn ended.
  const h = running(2, { workflow: { advanceOnComplete: true, advanceOnCompleteStep: 0 } });
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().workflow?.stepIndex, 0);
  // Flag and stamp both gone, so no later settle can replay the advance.
  assert.equal(h.s1().workflow?.advanceOnComplete, undefined);
  assert.equal(h.s1().workflow?.advanceOnCompleteStep, undefined);
});

test('autoAdvance still advances on a normal settle', async () => {
  const h = running(2, { autoAdvance: true });
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
});

test('a plan-approval advance still fires on a normal settle', async () => {
  const h = running(2, { workflow: { advanceOnComplete: true, advanceOnCompleteStep: 0 } });
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.ok(markerEvents(h).includes('approved'));
});

test('a prompt sent mid-advance waits for the next step instead of joining the old conversation', async () => {
  // A plan-approval advance: the step's turn has settled ('done'), so only the
  // advance itself can hold the prompt back.
  const h = running(2, { workflow: { advanceOnComplete: true, advanceOnCompleteStep: 0 } });
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  h.sessions.consolidateStepOutput = async () => {
    await held;
    return '';
  };
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().workflow?.advancing, true);

  h.sessions.userPrompt('s1', 'also do X');
  assert.equal(h.s1().queued?.length, 1, 'held, not pushed into a conversation the next step may drop');
  assert.notEqual(h.s1().status, 'running');

  release();
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().queued?.length, 1, 'still held while the next step runs');

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().queued?.length ?? 0, 0, 'drained into the next step');
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.equal(markerEvents(h).at(-1), 'retried');
});

test('a queued follow-up survives the park', () => {
  const h = running(2);
  h.sessions.userPrompt('s1', 'also do X');
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().status, 'waiting-approval');
  // Held, not consumed: the park must not swallow the follow-up into a re-run.
  assert.equal(h.s1().queued?.length, 1);
  assert.equal(h.s1().queuePaused, true);
});

test('force-advance still advances a running step', async () => {
  const h = running(2);
  h.workflows.forceAdvance('s1', 0);

  assert.equal(h.s1().workflow?.advanceOnComplete, 'interrupted', 'flagged by forceAdvance itself');
  assert.equal(h.s1().status, 'idle', 'and the live turn is stopped');

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepStatuses[0], 'done');
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.ok(markerEvents(h).includes('interrupted'), 'the stop-and-complete marker');
});

test("force-advance advances even when the live turn isn't the step's own", async () => {
  const h = running(2);
  h.s1().turnSource = 'user'; // e.g. a worker error skipped the settle, then the user typed
  h.workflows.forceAdvance('s1', 0);

  // The step stamp — not the turn source — is what keeps the flag off a later step.
  assert.equal(h.s1().workflow?.advanceOnComplete, 'interrupted');
  assert.equal(h.s1().workflow?.advanceOnCompleteStep, 0);

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.ok(markerEvents(h).includes('interrupted'));
});

test('a user prompt clears a pending force-advance flag', () => {
  const h = running(2);
  h.workflows.forceAdvance('s1', 0);
  h.sessions.prompt('s1', 'hold on', 'user');

  assert.equal(h.s1().workflow?.advanceOnComplete, undefined);
  assert.equal(h.s1().workflow?.advanceOnCompleteStep, undefined, 'the stamp goes with it');
});

test('a flag stamped for an earlier step is not honored', async () => {
  const h = harness(3, {
    stepIndex: 1,
    stepStatuses: ['done', 'running', 'pending'],
    advanceOnComplete: 'interrupted',
    advanceOnCompleteStep: 0, // left over from a step-0 force-advance
  });
  const m = h.s1();
  m.status = 'running';
  m.turnSource = 'workflow';
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1, 'the stale stamp advanced nothing');
  assert.equal(h.s1().workflow?.stepStatuses[1], 'waiting-approval', 'it parked normally instead');
});

test('the watchdog advances when the interrupted turn never settles', async () => {
  const h = running(2);
  h.workflows.forceAdvanceSettleMs = 5;
  h.workflows.forceAdvance('s1', 0);
  // No 'result', no 'ended' — a wedged worker.
  await sleep(20);
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.equal(h.s1().workflow?.advanceOnComplete, undefined, 'the flag was consumed, not left set');
  assert.ok(markerEvents(h).includes('interrupted'));
});

test('a late result after the watchdog advanced does not touch the next step', async () => {
  const h = running(2);
  h.workflows.forceAdvanceSettleMs = 5;
  // Hold the advance mid-consolidation, which is the window the abandoned turn's
  // result lands in: stepIndex already bumped, the next step not started yet.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  h.sessions.consolidateStepOutput = async () => {
    await held;
    return '';
  };
  h.workflows.forceAdvance('s1', 0);
  await sleep(20);
  assert.equal(h.s1().turnSource, undefined, 'the watchdog disowned the abandoned turn');

  // It finally reports in: source-less, stamp consumed — a no-op either way.
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  release();
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1, 'the abandoned turn advanced nothing');
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running', 'and parked nothing');
});

test('a consolidation that hangs still advances', async () => {
  const h = harness(2);
  // An iterated step (two user turns inside step 0) is the only shape that runs the
  // consolidation query — a single-turn step returns its text with no await at all.
  const ev = (seq: number, kind: TranscriptEvent['kind'], data: unknown) =>
    ({ seq, ts: seq, kind, data }) as TranscriptEvent;
  h.store.appendTranscript('s1', ev(0, 'workflow', { stepIndex: 0, stepName: 'Step 1', event: 'started' }));
  h.store.appendTranscript('s1', ev(1, 'user', { text: 'do step 1' }));
  h.store.appendTranscript('s1', ev(2, 'sdk', { type: 'assistant', message: { content: [{ type: 'text', text: 'first draft' }] } }));
  h.store.appendTranscript('s1', ev(3, 'user', { text: 'tighten it' }));
  h.store.appendTranscript('s1', ev(4, 'sdk', { type: 'assistant', message: { content: [{ type: 'text', text: 'tightened' }] } }));

  h.sessions.consolidateTimeoutMs = 5;
  // The query itself never resolves — the timeout is the only way out.
  (h.sessions as unknown as { consolidateQuery: () => Promise<string | null> }).consolidateQuery = () =>
    new Promise(() => {});
  h.workflows.approve('s1', 0);
  await sleep(20);
  await settle();

  assert.equal(h.s1().workflow?.advancing, false, 'the loader does not hang');
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  // Fallback output, not an empty hand-off.
  assert.equal(h.s1().workflow?.lastStepOutput, 'tightened');
});

/** A workflow whose advance landed on step 1 but never queued its turn. */
function stalled() {
  const h = harness(2, { stepIndex: 1, stepStatuses: ['done', 'pending'] });
  h.s1().status = 'idle';
  return h;
}

test('startStep runs a step an advance left pending', () => {
  const h = stalled();
  h.workflows.startStep('s1', 1);

  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.equal(h.s1().status, 'running');
  assert.ok(markerEvents(h).includes('started'));
});

test('startStep ignores a step that is not stalled', () => {
  // Running: forceAdvance owns that step, not startStep.
  const r = running(2);
  r.workflows.startStep('s1', 0);
  assert.equal(r.s1().workflow?.stepStatuses[0], 'running');
  assert.equal(markerEvents(r).length, 0, 'no second turn was queued');

  // A live turn is already on its way to starting the step.
  const live = stalled();
  live.s1().status = 'running';
  live.workflows.startStep('s1', 1);
  assert.equal(live.s1().workflow?.stepStatuses[1], 'pending');

  // So is an advance mid-consolidation.
  const mid = stalled();
  mid.s1().workflow!.advancing = true;
  mid.workflows.startStep('s1', 1);
  assert.equal(mid.s1().workflow?.stepStatuses[1], 'pending');

  // A stale click from a tab showing an older stepper.
  const stale = stalled();
  stale.workflows.startStep('s1', 0);
  assert.equal(stale.s1().workflow?.stepStatuses[1], 'pending');
});

test('startStep does not run step 0 before the task description arrives', () => {
  const h = harness(2, { started: false, stepStatuses: ['pending', 'pending'] });
  h.s1().status = 'idle';
  h.workflows.startStep('s1', 0);

  assert.equal(h.s1().workflow?.stepStatuses[0], 'pending', 'the first prompt is what starts it');
});

/**
 * The state a bridge death mid-consolidation leaves behind: step 0 already marked 'done'
 * by advance(), `stepIndex` never bumped past it, and `advancing` cleared on load. The
 * session status is the stale 'waiting-approval' from the park before the approve.
 */
function halfAdvanced() {
  const h = harness(2, { stepIndex: 0, stepStatuses: ['done', 'pending'] });
  h.s1().workflow!.advancing = false;
  return h;
}

test('the bumped stepIndex is persisted before the next step is queued', async () => {
  const h = harness(2);
  // runStep is what normally broadcasts the bump; stub it out to prove the bump goes out
  // on its own rather than riding a later message that a bailing runStep never sends.
  (h.workflows as unknown as { runStep: () => Promise<void> }).runStep = async () => {};
  h.workflows.approve('s1', 0);
  await settle();

  assert.equal(h.upserts.at(-1)?.workflow?.stepIndex, 1, 'the bump reached the client');
  // The write itself is debounced like every other status write, so flush to read it.
  h.sessions.flushPersist();
  assert.equal(h.store.loadSessions()[0]?.workflow?.stepIndex, 1, 'and was queued for disk');
});

test('force-advance resumes an advance that died before bumping', async () => {
  const h = halfAdvanced();
  h.workflows.forceAdvance('s1', 0);
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1, 'the stalled advance completed');
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.ok(markerEvents(h).includes('started'));
});

test('force-advance leaves a done step alone when it is not a stall', async () => {
  // An advance genuinely in flight owns the step — nothing to recover.
  const mid = halfAdvanced();
  mid.s1().workflow!.advancing = true;
  mid.workflows.forceAdvance('s1', 0);
  await settle();
  assert.equal(mid.s1().workflow?.stepIndex, 0, 'the live advance was not disturbed');

  // The last step reading 'done' is a finished workflow, not a stall.
  const last = harness(2, { stepIndex: 1, stepStatuses: ['done', 'done'] });
  last.s1().status = 'idle';
  last.workflows.forceAdvance('s1', 1);
  await settle();
  assert.equal(last.s1().workflow?.stepIndex, 1);
  assert.equal(markerEvents(last).length, 0, 'the workflow was not re-finished');

  // A stale click from a tab showing an older stepper.
  const stale = halfAdvanced();
  stale.workflows.forceAdvance('s1', 1);
  await settle();
  assert.equal(stale.s1().workflow?.stepIndex, 0);
});

test('a classified failure banner survives the park that follows it', () => {
  const h = running(2);
  h.sessions.handleWorkerEvent('s1', {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    result: 'API Error: 400 {"type":"invalid_request_error","message":"Output blocked by content filtering policy"}',
  });

  const m = h.s1();
  assert.equal(m.workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(m.workflow?.stepFailure, 'turn');
  assert.equal(m.status, 'error', 'the park must not settle the session out of error');
  // The park persists the meta rather than re-setting the status, which is the only
  // reason the rewritten banner (and its kind) are still here.
  assert.equal(m.errorKind, 'filtered');
  assert.match(m.errorMessage!, /smaller pieces/);
  // Parked as failed, so skipping the step is one of the offers.
  assert.match(m.errorMessage!, /approve the step/);
});

// ---------------------------------------------------------------------------
// A manual compaction is the one turn that runs over a *parked* step. The step
// controls freeze for its duration, and the park comes back when it settles.
// ---------------------------------------------------------------------------

/** Step 0 parked, with a manual compaction live over it. */
function compactingParked(stepCount = 2) {
  const h = harness(stepCount);
  const m = h.s1();
  // What contextCompactBlock needs before it will allow a manual compaction: a CLI
  // conversation to compact, and an occupancy reading to compact it against.
  m.claudeSessionId = 'cli-1';
  m.contextUsage = {
    inputTokens: 10,
    cacheReadTokens: 1_000,
    cacheCreationTokens: 100,
    outputTokens: 20,
    model: 'claude-opus-5-6',
    at: 1,
  };
  assert.deepEqual(h.sessions.compactContext('s1'), { ok: true });
  assert.equal(h.s1().status, 'running');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  return h;
}

test('a prompt sent during a parked compaction queues instead of iterating', () => {
  const h = compactingParked();
  assert.equal(
    h.workflows.iterateIfWaiting('s1', 'also do X'),
    false,
    'the engine declines, so index.ts falls through to userPrompt',
  );
  h.sessions.userPrompt('s1', 'also do X');
  assert.equal(h.s1().queued?.length, 1);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval', 'no second turn was pushed');
});

test('approve and force-advance are refused while a parked step compacts', () => {
  const h = compactingParked();
  h.workflows.approve('s1', 0);
  // Falsy, not strictly undefined: the constructor load loop writes an explicit
  // `false` (see 'a flag persisted by a crashed process is cleared on load'), so the rule
  // under test is "no advance was started", not "the flag was never touched".
  assert.ok(!h.s1().workflow?.advancing, 'no advance was started');
  h.workflows.forceAdvance('s1', 0); // routes to approve for a parked step
  assert.ok(!h.s1().workflow?.advancing);
  assert.equal(h.s1().workflow?.stepIndex, 0);
});

test('a prompt queued during a parked compaction re-runs the same step on settle', () => {
  const h = compactingParked();
  h.sessions.userPrompt('s1', 'also do X');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(h.s1().queued?.length ?? 0, 0, 'drained, not stranded');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'running', 'iterated, never advanced');
  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(markerEvents(h).at(-1), 'retried');
});

test('a parked compaction with nothing queued settles straight back to the park', () => {
  const h = compactingParked();
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().workflow?.stepIndex, 0);
  // Approve works again the moment it settles.
  h.workflows.approve('s1', 0);
  assert.equal(h.s1().workflow?.advancing, true);
});

// ---------------------------------------------------------------------------
// Only a step's first clean park alerts. A reply into the park marks the step as
// iterated, so the parks that follow stay quiet until the workflow moves on.
// ---------------------------------------------------------------------------

test('iterating a clean park marks the step, and its next park does not alert', () => {
  const h = harness(2);
  assert.equal(h.workflows.iterateIfWaiting('s1', 'also do X'), true);
  assert.equal(h.s1().workflow?.iteratedStep, 0);

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(isAlertTransition('running', h.s1()), false, 'an iteration park is silent');
});

test('a Retry of a failed turn does not mark the step as iterated', () => {
  const h = running(2);
  h.sessions.emitEvent('s1', 'user', { text: 'do step 1', source: 'workflow' });
  h.sessions.handleWorkerEvent('s1', interruptResult());
  assert.equal(h.s1().workflow?.stepFailure, 'turn');

  assert.equal(h.workflows.retryIfFailed('s1'), true);
  assert.equal(h.s1().workflow?.iteratedStep, undefined);

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(isAlertTransition('running', h.s1()), true, "the retried step's first good park alerts");
});

test("after an advance, the next step's first park alerts again", async () => {
  const h = harness(2, { iteratedStep: 0 });
  h.workflows.approve('s1', 0);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().workflow?.stepStatuses[1], 'waiting-approval');
  assert.equal(h.s1().workflow?.iteratedStep, 0, 'stale, and ignored by index');
  assert.equal(isAlertTransition('running', h.s1()), true);
});

// ---------------------------------------------------------------------------
// What the inbox reads off a workflow: a run that ended by itself is finished news
// until the user looks at it, and a parked step until it has been seen.
// ---------------------------------------------------------------------------

test('a workflow that ends by itself stays done, until it is seen', async () => {
  const h = running(1, { autoAdvance: true });
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.deepEqual(h.s1().workflow?.stepStatuses, ['done']);
  assert.equal(h.s1().status, 'done');
  assert.equal(h.upserts.at(-1)!.workflow?.advancing, false, 'the clear still rides the last broadcast');
  assert.equal(h.upserts.at(-1)!.status, 'done');

  h.sessions.ackSession('s1');
  assert.equal(h.s1().status, 'idle');
});

test('a run whose last turn was seen while its output merged ends idle', async () => {
  const h = running(1, { autoAdvance: true });
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  h.sessions.ackSession('s1');
  await settle();

  assert.deepEqual(h.s1().workflow?.stepStatuses, ['done']);
  assert.equal(h.s1().status, 'idle');
});

test('a prompt queued during the last step is still released when the run ends done', async () => {
  const h = running(1, { autoAdvance: true });
  const sent: string[] = [];
  h.sessions.userPrompt('s1', 'one more thing');
  h.sessions.prompt = (_id: string, text: string) => void sent.push(text);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.deepEqual(sent, ['one more thing']);
});

test('looking at a parked step marks it seen and leaves it parked; the next park is news again', () => {
  const h = running(2);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().workflow?.parkSeen, undefined);

  h.sessions.ackSession('s1');
  assert.equal(h.s1().workflow?.parkSeen, true);
  assert.equal(h.s1().status, 'waiting-approval');
  const told = h.upserts.length;
  h.sessions.ackSession('s1');
  assert.equal(h.upserts.length, told, 'seen twice is nothing new');

  assert.equal(h.workflows.iterateIfWaiting('s1', 'also do X'), true);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.parkSeen, undefined);
});

test('a compaction over a seen park leaves it seen', () => {
  const h = compactingParked();
  h.s1().workflow!.parkSeen = true;
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.parkSeen, true);
});

// ---------------------------------------------------------------------------
// A `result` is not always a step's last word: the CLI can run another turn in
// the same conversation (a notification turn for a background task, an
// interjection run as a turn of its own). The park re-opens when the main agent
// visibly carries on, and the real result settles the step.
// ---------------------------------------------------------------------------

/** A stream delta, from the main agent unless it names a parent `Task` call. */
const streamDelta = (parent: string | null = null) => ({
  type: 'stream_event',
  parent_tool_use_id: parent,
  event: { type: 'content_block_delta' },
});

test('a parked step re-opens when its conversation keeps working, then re-parks on the real result', () => {
  const h = harness(2, { stepCostsUsd: [0.5] });
  h.sessions.handleWorkerEvent('s1', streamDelta());

  assert.equal(h.s1().workflow?.stepStatuses[0], 'running');
  assert.equal(h.s1().status, 'running', 'so the composer offers Stop and Queue again');
  assert.equal(h.s1().turnSource, 'workflow', 'so the real result settles the step');
  assert.equal(h.upserts.at(-1)?.workflow?.stepStatuses[0], 'running', 'and the client was told');
  assert.equal(markerEvents(h).length, 0, 'no marker: the resumed turn is part of the step');

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', total_cost_usd: 0.25 });

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().workflow?.stepCostsUsd?.[0], 0.75, 'the resumed turn bills to the step');
  assert.deepEqual(markerEvents(h), ['waiting-approval']);
});

test('a result that lands while the step is parked is charged to that step', () => {
  // A background agent finishing after the step parked: its spend is the step's,
  // though no turn of the step's own was running to settle it.
  const h = harness(2, { stepCostsUsd: [0.5] });
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', total_cost_usd: 0.25 });

  assert.equal(h.s1().workflow?.stepCostsUsd?.[0], 0.75);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval', 'still parked');
});

test('a turn that dies with no result charges its step nothing', () => {
  // The old rule re-read `lastCostUsd` here — the previous turn's — and charged
  // the step a second time.
  const h = running(2, { workflow: { stepCostsUsd: [0.5] } });
  h.s1().lastCostUsd = 0.5;
  h.sessions.handleWorkerEnded('s1', 'read ECONNRESET');

  assert.equal(h.s1().workflow?.stepCostsUsd?.[0], 0.5);
});

test('activity that does not prove the main agent is mid-turn re-opens nothing', () => {
  const quiet: (Record<string, unknown> & { type: string })[] = [
    streamDelta('toolu_bg'), // a background subagent, streaming on its own schedule
    { type: 'assistant', parent_tool_use_id: 'toolu_bg', message: { content: [] } },
    { type: 'system', subtype: 'task_started', task_id: 't1' },
    { type: 'system', subtype: 'task_notification', task_id: 't1' },
    { type: 'system', subtype: 'init' },
    { type: 'user', isReplay: true, parent_tool_use_id: null, message: { content: [] } },
    { type: 'rate_limit_event' },
  ];
  for (const msg of quiet) {
    const h = harness(2);
    h.sessions.handleWorkerEvent('s1', msg);
    const label = JSON.stringify(msg);
    assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval', label);
    assert.equal(h.s1().status, 'waiting-approval', label);
    assert.equal(h.s1().turnSource, undefined, label);
  }
});

test('events trailing a Stop over a parked step re-open nothing', () => {
  const h = harness(2);
  // A background subagent's answered card left the park reading 'running', which
  // is what put Stop in front of the user.
  h.s1().status = 'running';
  h.sessions.interrupt('s1');
  h.sessions.handleWorkerEvent('s1', streamDelta());

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.notEqual(h.s1().status, 'running');
});

test('a compaction over the park is not taken for the step resuming', () => {
  const h = compactingParked();
  h.sessions.handleWorkerEvent('s1', streamDelta());

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval', 'the compaction is a turn on record');
  assert.equal(h.s1().turnSource, 'user');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  assert.equal(h.s1().status, 'waiting-approval', 'and settles straight back to the park');
});

test('a step that failed before its prompt ran stays parked whatever arrives', () => {
  const h = harness(2, { stepFailure: 'pre-run' });
  h.s1().status = 'error';
  h.sessions.handleWorkerEvent('s1', streamDelta());

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().workflow?.stepFailure, 'pre-run', 'its Retry still re-renders the step');
  assert.notEqual(h.s1().turnSource, 'workflow', 'no result settles it as the step’s');
});

test('activity during an advance re-opens nothing', async () => {
  const h = harness(2);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  h.sessions.consolidateStepOutput = async () => {
    await held;
    return '';
  };
  h.workflows.approve('s1', 0);
  h.sessions.handleWorkerEvent('s1', streamDelta());

  assert.equal(h.s1().workflow?.stepStatuses[0], 'done');
  assert.equal(h.s1().workflow?.advancing, true);
  release();
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1, 'the advance went ahead untouched');
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
});

test('a follow-up sent while a re-opened step runs re-runs the step on the real result', () => {
  const h = harness(2);
  h.sessions.handleWorkerEvent('s1', streamDelta());
  assert.equal(h.workflows.iterateIfWaiting('s1', 'also do X'), false, 'the step is running, so it queues');
  h.sessions.userPrompt('s1', 'also do X');
  assert.equal(h.s1().queued?.length, 1);

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });

  assert.equal(h.s1().queued?.length ?? 0, 0, 'drained, not stranded');
  assert.equal(h.s1().workflow?.stepStatuses[0], 'running', 'iterated, never advanced');
  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(markerEvents(h).at(-1), 'retried');
});

test('a failed autoAdvance step that keeps working advances on its real result', async () => {
  const h = harness(2, { stepFailure: 'turn' }, true);
  const m = h.s1();
  m.status = 'error';
  m.errorMessage = 'API Error: 529 overloaded';
  m.errorKind = 'overloaded';
  h.sessions.handleWorkerEvent('s1', streamDelta());

  assert.equal(h.s1().workflow?.stepFailure, undefined, 'the verdict was the premature result’s');
  assert.equal(h.s1().errorMessage, undefined);
  assert.equal(h.s1().errorKind, undefined, 'cleared with the message it qualifies');

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
});

test('a plan approved while a re-opened plan step runs still advances the workflow', async () => {
  const h = harness(2, { stepPermissionMode: 'plan' });
  h.store.saveSettings({ quickReplies: false });
  h.sessions.handleWorkerEvent('s1', streamDelta());
  void h.sessions.handleWorkerRpc({
    id: 'p1',
    sessionId: 's1',
    kind: 'canUseTool',
    resend: false,
    payload: { toolName: 'ExitPlanMode', input: { plan: '1. do it' } },
  });
  await microtasks();
  assert.equal(h.s1().status, 'waiting-permission');
  h.sessions.resolvePermission('s1', 'p1', true);

  assert.equal(h.s1().workflow?.advanceOnComplete, true, 'the plan-step gate saw a running step');
  assert.equal(h.s1().workflow?.advanceOnCompleteStep, 0);

  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
  assert.ok(markerEvents(h).includes('approved'));
});

test('advancing clears on the wire when the workflow vanishes mid-advance', async () => {
  const h = harness(2);
  h.sessions.consolidateStepOutput = async () => {
    // e.g. the workflow was deleted from another tab while the output consolidated.
    h.workflows.delete('wf1');
    return '';
  };
  h.workflows.approve('s1', 0);
  await settle();

  const last = h.upserts.at(-1)!;
  assert.equal(last.workflow?.advancing, false, 'the cleared flag reached the client');
  assert.equal(last.workflow?.stepIndex, 1, 'and the bumped index with it');
});

test('a fresh-start step with no tokens gets only the previous output prepended', async () => {
  // The git-diff hand-off is gone: a fresh step is seeded with the previous step's
  // output and nothing else.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-advance-'));
  const wf: WorkflowDef = {
    id: 'wf1',
    name: 'fresh flow',
    steps: [
      {
        name: 'Step 1',
        promptTemplate: 'do step 1{feedback}',
        model: 'claude-sonnet-5-6',
        permissionMode: 'default',
        autoAdvance: false,
        freshStart: false,
      },
      {
        name: 'Review',
        promptTemplate: 'Review it.{feedback}',
        model: 'claude-sonnet-5-6',
        permissionMode: 'default',
        autoAdvance: false,
        freshStart: true,
      },
    ],
  };
  const state: WorkflowState = {
    workflowId: 'wf1',
    started: true,
    stepIndex: 0,
    stepStatuses: ['waiting-approval', 'pending'],
  };
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta(state)]));
  fs.writeFileSync(path.join(root, 'workflows.json'), JSON.stringify([wf]));

  const pushed: Record<string, unknown>[] = [];
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  sessions.attachWorker({
    push: (_id: string, message: Record<string, unknown>) => pushed.push(message),
    interrupt: () => {},
    close: () => {},
    setModel: () => {},
    setPermissionMode: () => {},
  } as never);
  sessions.consolidateStepOutput = async () => 'PLAN TEXT';
  const workflows = new WorkflowEngine(store, sessions, () => {}, 'u1');

  workflows.approve('s1', 0);
  await settle();

  const text = JSON.stringify(pushed.at(-1));
  assert.match(text, /## Context from the previous step\\n\\nPLAN TEXT\\n\\n---\\n\\nReview it\./);
  assert.doesNotMatch(text, /git diff/);
});

test('entering a step clears a manual routing pause', async () => {
  const h = harness(2);
  h.s1().routingPaused = true;
  h.workflows.approve('s1', 0);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().routingPaused, undefined);
});

test('step overrides persist across an advance, and a retry reuses them', async () => {
  const h = harness(3, {
    stepOverrides: [null, { model: 'claude-opus-5-6', reasoningEffort: 'high' }, null],
  });
  h.workflows.approve('s1', 0);
  await settle();

  let m = h.s1();
  assert.equal(m.workflow!.stepIndex, 1);
  assert.equal(m.model, 'claude-opus-5-6');
  assert.equal(m.reasoningEffort, 'high');
  assert.deepEqual(m.workflow!.stepOverrides?.[1], { model: 'claude-opus-5-6', reasoningEffort: 'high' });

  // Something moved the session off the override in between; Retry re-applies it.
  m.model = 'claude-sonnet-5-6';
  m.reasoningEffort = undefined;
  m.workflow!.stepStatuses[1] = 'waiting-approval';
  m.status = 'waiting-approval';
  h.workflows.retry('s1', 1, 'again');
  await settle();

  m = h.s1();
  assert.equal(m.workflow!.stepStatuses[1], 'running');
  assert.equal(m.model, 'claude-opus-5-6');
  assert.equal(m.reasoningEffort, 'high');

  // And the stored workflow never learned about it.
  assert.equal((h.workflows.list()[0]!.steps[1] as { model: string }).model, 'claude-sonnet-5-6');
});

test('setStepOverrides only changes pending steps', () => {
  const r = running(3, {
    workflow: {
      stepIndex: 1,
      stepStatuses: ['done', 'running', 'pending'],
      stepOverrides: [{ model: 'claude-opus-5-6' }, null, null],
    },
  });
  r.workflows.setStepOverrides('s1', [
    { model: 'claude-haiku-4-5' },
    { model: 'claude-haiku-4-5' },
    { model: 'claude-opus-5-6', reasoningEffort: null },
  ]);

  assert.deepEqual(r.s1().workflow!.stepOverrides, [
    { model: 'claude-opus-5-6' },
    null,
    { model: 'claude-opus-5-6', reasoningEffort: null },
  ]);
});

test('setStepOverrides before the start re-seeds step 0 on the session', () => {
  const h = harness(2, { started: false, stepStatuses: ['pending', 'pending'] });
  h.s1().status = 'idle';
  h.workflows.setStepOverrides('s1', [{ model: 'claude-opus-5-6', reasoningEffort: 'max' }, null]);

  const m = h.s1();
  assert.equal(m.model, 'claude-opus-5-6');
  assert.equal(m.reasoningEffort, 'max');

  // Clearing the overrides puts step 0's own model back.
  h.workflows.setStepOverrides('s1', []);
  assert.equal(h.s1().model, 'claude-sonnet-5-6');
  assert.equal(h.s1().reasoningEffort, undefined);
  assert.equal(h.s1().workflow!.stepOverrides, undefined);
});

test('attach with overrides seeds the session from step 0’s effective values', () => {
  const h = harness(2);
  h.s1().workflow = undefined;
  h.workflows.attach('s1', 'wf1', [{ model: 'claude-opus-5-6', reasoningEffort: 'high' }, null]);

  const m = h.s1();
  assert.equal(m.model, 'claude-opus-5-6');
  assert.equal(m.reasoningEffort, 'high');
  assert.deepEqual(m.workflow!.stepOverrides, [{ model: 'claude-opus-5-6', reasoningEffort: 'high' }, null]);

  // Without overrides the step's own values win, and nothing is stored.
  h.workflows.attach('s1', 'wf1');
  assert.equal(h.s1().model, 'claude-sonnet-5-6');
  assert.equal(h.s1().workflow!.stepOverrides, undefined);
});

/**
 * A two-step workflow over a throwaway store, collecting transcript events, for
 * the `step` metadata the opening 'user' event of each step carries.
 */
function stepPromptHarness(
  steps: Partial<InlineStep>[],
  workflow: Partial<WorkflowState> = {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-step-prompt-'));
  const wf: WorkflowDef = {
    id: 'wf1',
    name: 'step prompt flow',
    steps: steps.map((s, n) => ({
      name: `Step ${n + 1}`,
      promptTemplate: `do step ${n + 1}{feedback}`,
      model: 'claude-sonnet-5-6',
      permissionMode: 'default' as const,
      autoAdvance: false,
      freshStart: false,
      ...s,
    })),
  };
  const state: WorkflowState = {
    workflowId: 'wf1',
    started: true,
    stepIndex: 0,
    stepStatuses: steps.map((_, n) => (n === 0 ? 'waiting-approval' : 'pending')),
    ...workflow,
  };
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta(state)]));
  fs.writeFileSync(path.join(root, 'workflows.json'), JSON.stringify([wf]));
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
  sessions.consolidateStepOutput = async () => 'PLAN TEXT';
  const workflows = new WorkflowEngine(store, sessions, broadcast, 'u1');
  const lastUser = () => {
    const e = events.filter((x) => x.kind === 'user').at(-1);
    assert.ok(e, 'a user event was emitted');
    return e.data as { text: string; step?: StepPromptInfo };
  };
  return { sessions, workflows, events, lastUser };
}

test('the entry step carries the typed task as its step userText', async () => {
  const h = stepPromptHarness([{ name: 'Plan', promptTemplate: 'Plan this: {task}{feedback}' }, {}], {
    started: false,
    stepStatuses: ['pending', 'pending'],
  });
  assert.equal(h.workflows.startIfPending('s1', 'add dark mode'), true);
  await settle();
  const data = h.lastUser();
  assert.match(data.text, /^Plan this: add dark mode/);
  assert.equal(data.step?.index, 0);
  assert.equal(data.step?.name, 'Plan');
  assert.equal(data.step?.model, 'claude-sonnet-5-6');
  assert.equal(data.step?.userText, 'add dark mode');
});

test('an advanced step carries step metadata but no userText, even when it substitutes {task}', async () => {
  const h = stepPromptHarness([{}, { name: 'Build', promptTemplate: 'Build {task}{feedback}' }], {
    task: 'add dark mode',
  });
  h.workflows.approve('s1', 0);
  await settle();
  const data = h.lastUser();
  assert.equal(data.step?.index, 1);
  assert.equal(data.step?.name, 'Build');
  assert.equal(data.step?.userText, undefined);
  assert.equal(data.step?.contextEnd, undefined);
  assert.equal(data.step?.goalStart, undefined);
});

test('a retry carries the raw feedback as its step userText', async () => {
  const h = stepPromptHarness([{}, {}]);
  h.workflows.retry('s1', 0, 'make it shorter');
  await settle();
  const data = h.lastUser();
  assert.equal(data.step?.index, 0);
  assert.equal(data.step?.userText, 'make it shorter');
  assert.match(data.text, /asked for changes: make it shorter/);
});

test('a hand-off prefix and a goal suffix are tagged by offsets into the prompt', async () => {
  const h = stepPromptHarness([{}, { name: 'Review', promptTemplate: 'Review it.{feedback}', freshStart: true }], {
    stepOverrides: [null, { goal: { condition: 'tests pass', maxTurns: 3, onMet: 'wait' } }],
  });
  h.workflows.approve('s1', 0);
  await settle();
  const { text, step } = h.lastUser();
  assert.ok(step?.contextEnd !== undefined, 'contextEnd recorded');
  assert.ok(step?.goalStart !== undefined, 'goalStart recorded');
  const context = text.slice(0, step.contextEnd);
  assert.ok(context.startsWith('## Context from the previous step'));
  assert.match(context, /PLAN TEXT/);
  assert.equal(text.slice(step.contextEnd, step.goalStart), 'Review it.');
  assert.match(text.slice(step.goalStart), /This step has a goal\. Keep working until it holds: tests pass/);
});

// ---------------------------------------------------------------------------
// An implicit advance (autoAdvance, a plan approved mid-step) is held while the
// session's CLI still owns live background tasks: the step parks, their
// notification turn reopens it, and that turn's settle decides again.
// ---------------------------------------------------------------------------

const bgChanged = (...ids: string[]) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: ids.map((id) => ({ task_id: id, task_type: 'subagent', description: `task ${id}` })),
});

/** The background agents finished, and their notification turn ran on the main thread. */
const notificationTurn = (h: ReturnType<typeof harness>) => {
  h.sessions.handleWorkerEvent('s1', bgChanged());
  h.sessions.handleWorkerEvent('s1', streamDelta());
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
};

test('autoAdvance parks while background tasks run, then advances on the notification turn', async () => {
  const h = running(2, { autoAdvance: true });
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().workflow?.stepStatuses[1], 'pending');

  notificationTurn(h);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.stepStatuses[1], 'running');
});

test('a plan approved while background tasks run parks with the flag kept, then advances as approved', async () => {
  const h = running(2, { workflow: { advanceOnComplete: true, advanceOnCompleteStep: 0 } });
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().workflow?.advanceOnComplete, true);
  assert.equal(h.s1().workflow?.advanceOnCompleteStep, 0);
  assert.ok(!markerEvents(h).includes('approved'));

  notificationTurn(h);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.ok(markerEvents(h).includes('approved'));
  assert.equal(h.s1().workflow?.advanceOnComplete, undefined);
});

test('a follow-up typed into a held plan approval drops it: the iteration parks', async () => {
  const h = running(2, { workflow: { advanceOnComplete: true, advanceOnCompleteStep: 0 } });
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.workflows.iterateIfWaiting('s1', 'actually, change X'), true);
  assert.equal(h.s1().workflow?.advanceOnComplete, undefined);
  h.sessions.handleWorkerEvent('s1', bgChanged());
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
});

test('Approve on a held plan approval advances and clears the flag', async () => {
  const h = running(2, { workflow: { advanceOnComplete: true, advanceOnCompleteStep: 0 } });
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  h.workflows.approve('s1', 0);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().workflow?.advanceOnComplete, undefined);
  assert.equal(h.s1().workflow?.advanceOnCompleteStep, undefined);
});

test('a force-advance is not held by background tasks', async () => {
  const h = running(2);
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.workflows.forceAdvance('s1', 0);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.ok(markerEvents(h).includes('interrupted'));
});

test('the force-advance watchdog still advances with background tasks live', async () => {
  const h = running(2);
  h.workflows.forceAdvanceSettleMs = 5;
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.workflows.forceAdvance('s1', 0);
  await sleep(30);

  assert.equal(h.s1().workflow?.stepIndex, 1);
});

test('a failed autoAdvance turn with background tasks parks as a failure', async () => {
  const h = running(2, { autoAdvance: true });
  h.sessions.handleWorkerEvent('s1', bgChanged('a'));
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'error_during_execution', is_error: true });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'waiting-approval');
  assert.equal(h.s1().workflow?.stepFailure, 'turn');
});

test('a stale persisted background-task list does not hold autoAdvance', async () => {
  const h = running(2, { autoAdvance: true });
  h.s1().backgroundTasks = [{ id: 'old', type: 'subagent', description: 'gone' }];
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();

  assert.equal(h.s1().workflow?.stepIndex, 1);
});

test('a plan step in Design mode parks without a plan, and Settle then approval advances', async () => {
  const h = running(2, { workflow: { stepPermissionMode: 'plan' } });
  h.store.saveSettings({ quickReplies: false });
  const m = h.s1();
  m.permissionMode = 'plan';
  m.planDesign = true;
  // A design turn ends with a plain reply: no ExitPlanMode, so the step parks.
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();
  assert.deepEqual(h.s1().workflow?.stepStatuses, ['waiting-approval', 'pending']);
  assert.equal(h.s1().workflow?.advanceOnComplete, undefined);

  // Settle: Design mode ends and the settle prompt iterates the same step.
  const text = h.sessions.settlePlanDesign('s1');
  assert.ok(text);
  assert.equal(h.s1().planDesign, undefined);
  assert.equal(h.workflows.iterateIfWaiting('s1', text!, [], undefined), true);
  assert.equal(h.s1().workflow?.stepStatuses[0], 'running');

  // The plan card arrives and is approved: the workflow moves on when the turn ends.
  void h.sessions.handleWorkerRpc({
    id: 'p1',
    sessionId: 's1',
    kind: 'canUseTool',
    resend: false,
    payload: { toolName: 'ExitPlanMode', input: { plan: '# plan' } },
  });
  await settle();
  h.sessions.resolvePermission('s1', 'p1', true);
  assert.equal(h.s1().workflow?.advanceOnComplete, true);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
});
