import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { SessionMeta } from '@lines/shared';
import { LINES_WAKES_MAX } from '@lines/shared';
import { linesKit } from './linesTestKit.ts';
import { LINES_WATCH_DELAY_MS } from './linesWatch.ts';

/** Two sessions at work and Lines at rest, watching them, with the clock in hand. */
function watching(t: TestContext, ids = ['s1', 's2'], asked = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = linesKit({ sessions: [{ id: 's1' }, { id: 's2' }] });
  for (const id of ids) h.run(id);
  h.sessions.setLinesState(h.lines.id, { watches: [{ id: 'w1', sessionIds: ids, note: 'check the result', asked, at: 1 }] });
  return {
    ...h,
    meta: (id: string) => h.sessions.get(id)!,
    pass: (ms = LINES_WATCH_DELAY_MS) => t.mock.timers.tick(ms),
    wakes: () => h.data(h.lines.id, 'user').filter((d) => d.source === 'watch'),
  };
}

test('it is woken once, when the last of them is done', (t) => {
  const h = watching(t);
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 0);
  h.finish('s2');
  h.pass(LINES_WATCH_DELAY_MS - 1);
  assert.equal(h.wakes().length, 0, 'not at once');
  h.pass(1);
  assert.equal(h.wakes().length, 1);
  assert.match(String(h.wakes()[0]!.text), /\[s1\]\(\/session\/s1\).* finished its turn[\s\S]*check the result/);
  assert.deepEqual(h.wakes()[0]!.watch, ['s1', 's2']);
  assert.deepEqual([h.meta(h.lines.id).lines!.watches, h.meta(h.lines.id).lines!.wakes], [[], 1]);
  h.finish(h.lines.id);
  h.pass(LINES_WATCH_DELAY_MS * 5);
  assert.equal(h.wakes().length, 1);
});

test('a woken turn may go on with the sessions of the user’s watch, and is not theirs', (t) => {
  const h = watching(t);
  h.finish('s1');
  h.finish('s2');
  h.pass();
  assert.equal(h.sessions.linesAsk(h.lines.id).asked, false);
  assert.equal(h.gate('message_session', { session: 's1' }), 'allow');
  assert.equal(h.gate('start_session'), 'ask');
  assert.equal(h.meta(h.lines.id).queued, undefined, 'it never went through the queue');
});

test('a queued message about to start is not the end', (t) => {
  const h = watching(t, ['s1']);
  h.sessions.userPrompt('s1', 'and then this', [], [], { queue: true });
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 0);
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 1);
});

test('neither is a turn a goal has yet to judge, even when it says nothing after', (t) => {
  const h = watching(t, ['s1']);
  const goal = { condition: 'tests pass', status: 'evaluating', turns: 1, maxTurns: 5 } as unknown as SessionMeta['goal'];
  h.meta('s1').goal = goal;
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 0);
  h.meta('s1').goal = { ...goal!, status: 'met' };
  h.pass();
  assert.equal(h.wakes().length, 1);
});

test('neither is a workflow step the engine has yet to settle', (t) => {
  const h = watching(t, ['s1']);
  const step = (status: string) =>
    ({ workflowId: 'w', stepIndex: 0, stepStatuses: [status], started: true }) as unknown as SessionMeta['workflow'];
  h.finish('s1');
  h.meta('s1').workflow = step('running');
  assert.equal(h.sessions.restState('s1'), null);
  h.meta('s1').workflow = { ...step('running')!, advancing: true };
  assert.equal(h.sessions.restState('s1'), null);
  h.meta('s1').workflow = step('waiting-approval');
  assert.equal(h.sessions.restState('s1'), 'parked');
});

test('neither is a background task that has not reported', (t) => {
  const h = watching(t, ['s1']);
  h.sessions.handleWorkerEvent('s1', {
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: [{ task_id: 't1', task_type: 'bash', description: 'build' }],
  });
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 0);
  // It ends, and its report opens a turn of its own a moment later.
  h.sessions.handleWorkerEvent('s1', { type: 'system', subtype: 'background_tasks_changed', tasks: [] });
  h.pass(LINES_WATCH_DELAY_MS / 2);
  h.sessions.handleWorkerEvent('s1', { type: 'assistant', message: { content: [{ type: 'text', text: 'built' }] } });
  h.pass();
  assert.equal(h.wakes().length, 0);
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 1);
});

test('a completed plan with a short version still waits on its approval card after the result', async (t) => {
  const h = watching(t, ['s1']);
  const quick = {
    title: 'Ready for review',
    text: 'Add a flag.',
    facts: ['Usage', 'Default', 'Tests'].map((title) => ({ title, text: 'Covered in the plan.' })),
  };
  h.sessions.handleWorkerEvent('s1', {
    type: 'assistant',
    message: { content: [{ type: 'text', text: '```quick\n' + JSON.stringify(quick) + '\n```\n\nthe plan' }] },
  });
  h.finish('s1');
  h.pass(LINES_WATCH_DELAY_MS / 2);
  await h.ask('s1', 'plan', 'ExitPlanMode', { plan: 'the plan' });
  assert.deepEqual(h.cards('s1').at(-1)?.quick, quick);
  h.pass(LINES_WATCH_DELAY_MS * 2);
  assert.equal(h.sessions.restState('s1'), null);
  assert.equal(h.wakes().length, 0);
});

test('failed, stopped and deleted sessions count as done, and are told apart', (t) => {
  const h = watching(t);
  h.sessions.failTurn('s1', 'boom');
  assert.equal(h.sessions.restState('s1'), 'failed');
  h.sessions.deleteSession('s2');
  h.pass();
  assert.match(String(h.wakes()[0]!.text), /\(id s1\) failed[\s\S]*\(id s2\) was deleted/);

  h.run('s1');
  h.sessions.interrupt('s1');
  assert.equal(h.sessions.restState('s1'), null, 'the stop has not landed');
  h.finish('s1');
  assert.equal(h.sessions.restState('s1'), 'stopped');
});

test('while Lines itself is at work or asking, it waits', async (t) => {
  const h = watching(t, ['s1']);
  h.say('something else');
  h.finish('s1');
  h.pass();
  assert.equal(h.wakes().length, 0);
  h.finish(h.lines.id);
  h.pass();
  assert.equal(h.wakes().length, 1);
});

test('a watch outlives the bridge', (t) => {
  const h = watching(t, ['s1']);
  h.finish('s1');
  h.sessions.flushPersist();
  const again = linesKit({ root: h.root });
  assert.equal(again.sessions.get(h.lines.id)!.lines!.watches.length, 1);
  // The first bridge is gone, and with it its timer.
  h.sessions.setLinesState(h.lines.id, { watches: [] });
  t.mock.timers.tick(LINES_WATCH_DELAY_MS);
  assert.equal(again.data(h.lines.id, 'user').filter((d) => d.source === 'watch').length, 1);
});

test('after ten times without a word from the user it says so and waits', (t) => {
  const h = watching(t, ['s1']);
  h.finish('s1');
  h.sessions.setLinesState(h.lines.id, { wakes: LINES_WAKES_MAX });
  h.pass();
  h.pass(LINES_WATCH_DELAY_MS * 3);
  assert.equal(h.wakes().length, 0);
  assert.deepEqual(h.data(h.lines.id, 'lines'), [{ type: 'paused' }]);
  assert.equal(h.meta(h.lines.id).status, 'done');

  h.say('go on');
  assert.equal(h.meta(h.lines.id).lines!.wakes, 0);
  h.finish(h.lines.id);
  h.pass();
  assert.equal(h.wakes().length, 1);
});
