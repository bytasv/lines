import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { StepGoal } from '@lines/shared';
import {
  FILL_MS,
  figuresText,
  headerView,
  isFull,
  isWorking,
  totalFigures,
  trail,
  type HeaderInput,
  type HeaderView,
} from '../../web/src/lib/workflowHeader.ts';

type Patch = Partial<Omit<HeaderInput, 'state'>> & { state?: Partial<HeaderInput['state']> };

/** Step 2 of 3 at work. */
function view({ state, ...patch }: Patch = {}): HeaderView {
  return headerView({
    state: { started: true, stepIndex: 1, stepStatuses: ['done', 'running', 'pending'], ...state },
    status: 'running',
    backgroundCount: 0,
    choosingConcept: false,
    packageBlocked: false,
    planDesign: false,
    rendersNext: false,
    ...patch,
  });
}

const parked = (patch: Patch = {}) =>
  view({
    status: 'waiting-approval',
    ...patch,
    state: { stepStatuses: ['done', 'waiting-approval', 'pending'], ...patch.state },
  });

const goal = (patch: Partial<StepGoal> = {}): StepGoal => ({
  condition: 'All tests pass',
  maxTurns: 10,
  turnsUsed: 2,
  status: 'active',
  setAt: 0,
  stepIndex: 1,
  onMet: 'advance',
  ...patch,
});

const said = (v: HeaderView) => (v.note ?? '') + (v.more ?? '');

describe('headerView', () => {
  test('not started: no note and no button', () => {
    const v = view({ status: 'idle', state: { started: false, stepIndex: 0, stepStatuses: ['pending', 'pending'] } });
    assert.deepEqual([v.phase, said(v), v.button], ['not-started', '', null]);
  });

  test('a plan card over a parked step is a question, not a compaction', () => {
    const v = parked({ status: 'waiting-permission' });
    assert.deepEqual([v.phase, said(v), v.button], ['asking', '', null]);
  });

  test('running: no note, towards a goal or not', () => {
    assert.deepEqual([view().phase, said(view()), view().button], ['running', '', null]);
    assert.equal(said(view({ state: { stepIndex: 2, stepStatuses: ['done', 'done', 'running'] } })), '');
    assert.equal(said(view({ state: { stepGoal: goal() } })), '');
  });

  test('a goal being judged is not an interruption, though no turn is live', () => {
    const judged = view({ status: 'idle', state: { stepGoal: goal({ status: 'evaluating' }) } });
    assert.deepEqual([judged.phase, said(judged)], ['running', '']);
    // Another step's goal says nothing about this one.
    const other = view({ status: 'idle', state: { stepGoal: goal({ status: 'evaluating', stepIndex: 0 }) } });
    assert.equal(other.phase, 'interrupted');
  });

  test('waiting for a permission or an answer', () => {
    const v = view({ status: 'waiting-permission' });
    assert.deepEqual([v.phase, said(v), v.button], ['asking', '', null]);
  });

  test('stopping, marked as completed', () => {
    const v = view({ state: { advanceOnComplete: 'interrupted' } });
    assert.equal(v.phase, 'stopping');
    assert.deepEqual([said(v), v.button], ['', null]);
    // An approved plan flags the same field without stopping anything.
    assert.equal(view({ state: { advanceOnComplete: true } }).phase, 'running');
  });

  test('parked', () => {
    const v = parked();
    assert.equal(v.phase, 'parked');
    assert.equal(said(v), '');
    assert.deepEqual(v.button, { kind: 'approve', label: 'Approve', busy: false, disabled: false, confirm: false });
    assert.equal(said(parked({ state: { stepGoal: goal({ status: 'met' }) } })), '');
    assert.equal(parked({ planDesign: true }).button?.kind, 'settle');
    assert.equal(parked({ planDesign: true }).button?.label, 'Settle plan');
    assert.equal(parked({ rendersNext: true }).button?.label, 'Approve & render');
    assert.equal(parked({ packageBlocked: true }).button?.disabled, true);
  });

  test('parked on a Studio concept: the choice is in the transcript', () => {
    const v = parked({ choosingConcept: true });
    assert.deepEqual([v.phase, said(v), v.button], ['parked', '', null]);
  });

  test('parked with background tasks live: Approve asks first', () => {
    const v = parked({ backgroundCount: 2 });
    assert.equal(said(v), 'Waiting on 2 background tasks — continues when they report back');
    assert.equal(v.button?.confirm, true);
    assert.equal(said(parked({ backgroundCount: 1 })), 'Waiting on 1 background task — continues when it reports back');
  });

  test('parked and compacting: Approve is busy, background tasks or not', () => {
    for (const backgroundCount of [0, 2]) {
      const v = parked({ status: 'running', backgroundCount });
      assert.equal(v.phase, 'compacting');
      assert.equal(said(v), 'Compacting context — still waiting for you');
      assert.equal(v.button?.busy, true);
    }
  });

  test('advancing: at work, not full, with nothing to say', () => {
    const state = (): Patch['state'] => ({ advancing: true, stepStatuses: ['done', 'done', 'pending'] });
    const v = view({ state: state() });
    assert.deepEqual([v.phase, said(v), v.button], ['advancing', '', null]);
    assert.deepEqual([isWorking(v), isFull(v)], [true, false]);
    // The last step advances too, before the run reads as finished.
    assert.equal(view({ state: { advancing: true, stepIndex: 2, stepStatuses: ['done', 'done', 'done'] } }).phase, 'advancing');
    // Skipping a failed step advances with the session still in its error.
    assert.equal(view({ status: 'error', state: state() }).phase, 'advancing');
  });

  test('stopped on an error: the red alert says so and has the actions', () => {
    const running = view({ status: 'error' });
    assert.deepEqual([running.phase, said(running), running.button], ['failed', '', null]);
    const failed = parked({ status: 'error', state: { stepFailure: 'turn' } });
    assert.deepEqual([failed.phase, said(failed), failed.button], ['failed', '', null]);
    // The alert is gone but the failure is not: there has to be a reason and a way on.
    const left = parked({ state: { stepFailure: 'turn' } });
    assert.deepEqual([left.phase, said(left), left.button?.kind], ['failed', 'Stopped on an error', 'approve']);
    const blocked = parked({ packageBlocked: true, state: { stepFailure: 'turn' } });
    assert.deepEqual([said(blocked), blocked.button], ['Stopped on an error', null]);
    // An error after a clean park (a failed compaction) leaves the step approvable.
    assert.equal(parked({ status: 'error' }).phase, 'parked');
  });

  test('interrupted: said only when the Continue banner does not', () => {
    const v = view({ status: 'idle' });
    assert.deepEqual([v.phase, said(v), v.button], ['interrupted', 'Interrupted', null]);
    const bannered = view({ status: 'idle', interruptedAt: 5 });
    assert.deepEqual([bannered.phase, said(bannered)], ['interrupted', '']);
  });

  test('never started', () => {
    const state = { stepStatuses: ['done', 'pending', 'pending'] as HeaderInput['state']['stepStatuses'] };
    const v = view({ status: 'idle', state });
    assert.equal(v.phase, 'stalled');
    assert.equal(said(v), 'Never started, and nothing is running');
    assert.deepEqual(v.button, { kind: 'start', label: 'Start step', confirm: true });
    assert.equal(view({ status: 'running', state }).phase, 'running');
  });

  test('done, but never moved on', () => {
    const v = view({ status: 'waiting-approval', state: { stepStatuses: ['done', 'done', 'pending'] } });
    assert.equal(v.phase, 'resumable');
    assert.equal(v.note, 'Done, but the next step never started');
    assert.equal(v.button?.kind, 'continue');
  });

  test('finished, whatever the session did since', () => {
    for (const status of ['idle', 'running', 'error'] as const) {
      const v = view({ status, state: { stepIndex: 2, stepStatuses: ['done', 'done', 'done'] } });
      assert.deepEqual([v.phase, v.button], ['finished', null]);
    }
  });
});

describe('trail', () => {
  const second = view();
  const advancing = view({ state: { advancing: true, stepStatuses: ['done', 'done', 'pending'] } });
  const third = view({ state: { stepIndex: 2, stepStatuses: ['done', 'done', 'running'] } });
  const thirdPending = view({ status: 'idle', state: { stepIndex: 2, stepStatuses: ['done', 'done', 'pending'] } });

  test('draws the first view as it is', () => {
    assert.deepEqual(trail(null, thirdPending), { draw: thirdPending, hold: 0 });
  });

  test('a step that was at work fills before the next opens', () => {
    const { draw, hold } = trail(second, third);
    assert.deepEqual([draw.phase, draw.at, hold], ['filling', 1, FILL_MS]);
    // Still so while it is held.
    assert.equal(trail(draw, third).hold, FILL_MS);
    assert.equal(trail(third, view({ state: { stepIndex: 2, stepStatuses: ['done', 'done', 'done'] } })).draw.phase, 'filling');
  });

  test('an automatic advance keeps the light, and fills once the next step opens', () => {
    const { draw, hold } = trail(second, advancing);
    assert.deepEqual([draw, hold], [advancing, 0]);
    assert.deepEqual([isWorking(draw), isFull(draw)], [true, false]);
    const opened = trail(draw, third);
    assert.deepEqual([opened.draw.phase, opened.draw.at, opened.hold], ['filling', 1, FILL_MS]);
    assert.equal(trail(draw, thirdPending).draw.phase, 'filling');
  });

  test('a step that parks offers Approve at once', () => {
    const next = parked();
    assert.deepEqual(trail(second, next), { draw: next, hold: 0 });
  });

  test('an approval keeps its button, busy; nothing slides in for an automatic step', () => {
    const { draw, hold } = trail(parked(), advancing);
    assert.equal(hold, 0);
    assert.equal(said(draw), '');
    assert.equal(draw.button?.busy, true);
    assert.deepEqual([isWorking(draw), isFull(draw)], [false, true]);
    assert.equal(trail(draw, advancing).draw.button?.busy, true);
    assert.equal(trail(draw, third).draw, third);
    assert.equal(trail(null, advancing).draw.button, null);
  });

  test('no flash of "Never started" while an advance passes through pending', () => {
    const fromWork = trail(second, thirdPending);
    assert.deepEqual([fromWork.draw.phase, fromWork.draw.at, fromWork.hold], ['filling', 1, FILL_MS]);
    const fromApproval = trail(trail(parked(), advancing).draw, thirdPending);
    assert.deepEqual([fromApproval.draw.at, fromApproval.draw.button?.busy, fromApproval.hold], [1, true, FILL_MS]);
    // Once it has lasted, it is what is on screen.
    assert.equal(trail(thirdPending, thirdPending).hold, 0);
  });

  test('no flash of "Interrupted" between a turn and the engine’s decision', () => {
    const settled = view({ status: 'done' });
    assert.deepEqual(trail(second, settled), { draw: second, hold: FILL_MS });
    assert.equal(trail(settled, settled).hold, 0);
  });
});

describe('figures', () => {
  const step = { usd: 1.12, estimated: false, tokens: 1200, durationMs: 124_000 };

  test('cost and time, counting a turn under way', () => {
    assert.equal(figuresText(step, 0), '$1.12 · 2m 4s');
    assert.equal(figuresText({ ...step, estimated: true, since: 1000 }, 7000), '~$1.12 · 2m 10s');
    assert.equal(figuresText({ usd: 0, estimated: false, tokens: 0, durationMs: 0 }, 0), '');
  });

  test('tokens where the model has no price', () => {
    assert.equal(figuresText({ ...step, usd: 0 }, 0), '1.2k tokens · 2m 4s');
  });

  test('a run is its steps together, estimated if any part is', () => {
    const total = totalFigures([step, { ...step, estimated: true }]);
    assert.equal(figuresText(total, 0), '~$2.24 · 4m 8s');
  });
});
