import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  declinePlanReason,
  keepPlanningReason,
  isKeepPlanningReason,
  LEGACY_KEEP_PLANNING_ANSWER_MESSAGE,
  LEGACY_KEEP_PLANNING_MESSAGE,
  type SessionMeta,
  type TranscriptEvent,
} from '@lines/shared';
import { plansOf, sessionPlans } from '../../web/src/lib/sessionPlans.ts';
import { buildTranscript, type TranscriptItem } from '../../web/src/lib/transcript.ts';

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: seq++, ts: 1000 + seq, kind, data });
const plan = (requestId: string, text = `# Plan ${requestId}\n\nDo it.`) =>
  ev('permission', { requestId, toolName: 'ExitPlanMode', input: { plan: text } });
const answer = (requestId: string, resolution: string, denyMessage?: string) =>
  ev('permission', { requestId, toolName: '', input: {}, resolution, resolvedBy: 'user', ...(denyMessage ? { denyMessage } : {}) });
const kept = (requestId: string) => answer(requestId, 'deny', keepPlanningReason('why?'));

const planning = { permissionMode: 'plan' } as Pick<SessionMeta, 'permissionMode' | 'planDesign'>;
const states = (events: TranscriptEvent[], session = planning) =>
  plansOf(events, session).map((p) => `${p.requestId}:${p.state}${p.approvable ? '+' : ''}`);

test('plans come oldest first, titled by their first line', () => {
  const plans = plansOf([plan('a', '\n## Cap the **backoff**\n\ntext'), kept('a'), plan('b', '')], planning);
  assert.deepEqual(plans.map((p) => p.title), ['Cap the **backoff**', 'Plan']);
  assert.equal(plans[0].text, '\n## Cap the **backoff**\n\ntext');
});

test('a session with no plan has none', () => {
  assert.deepEqual(plansOf(undefined, planning), []);
  assert.deepEqual(plansOf([ev('user', { text: 'hi' })], planning), []);
});

test('a plan waits while its card is open, and after a message has answered it', () => {
  assert.deepEqual(states([plan('a')]), ['a:waiting+']);
  assert.equal(plansOf([plan('a')], planning)[0].pending, true);
  assert.deepEqual(states([plan('a'), kept('a')]), ['a:waiting+']);
  assert.equal(plansOf([plan('a'), kept('a')], planning)[0].pending, false);
  for (const before of [LEGACY_KEEP_PLANNING_MESSAGE, LEGACY_KEEP_PLANNING_ANSWER_MESSAGE]) {
    assert.ok(isKeepPlanningReason(`${before}\n\nThe user's message:\nwhy?`));
    assert.deepEqual(states([plan('a'), answer('a', 'deny', before)]), ['a:waiting+']);
  }
});

test('only the latest plan can be approved: the one before it was replaced', () => {
  assert.deepEqual(states([plan('a'), kept('a'), plan('b')]), ['a:replaced', 'b:waiting+']);
  assert.deepEqual(states([plan('a'), answer('a', 'allow'), plan('b'), kept('b')]), ['a:approved', 'b:waiting+']);
});

test('approved, declined and expired plans cannot be approved', () => {
  assert.deepEqual(states([plan('a'), answer('a', 'allow')]), ['a:approved']);
  assert.deepEqual(states([plan('a'), answer('a', 'deny', declinePlanReason('do X'))]), ['a:declined']);
  assert.deepEqual(states([plan('a'), answer('a', 'expired')]), ['a:declined']);
});

test('a kept plan stops waiting once the session leaves plan mode, and is held while designing', () => {
  const events = [plan('a'), kept('a')];
  assert.deepEqual(states(events, { permissionMode: 'auto' }), ['a:declined']);
  assert.deepEqual(states(events, { permissionMode: 'plan', planDesign: true }), ['a:waiting']);
});

test('a kept plan is over once the workflow has moved on from its step', () => {
  const step = (event: string) => ev('workflow', { stepIndex: 0, stepName: 'Plan', event });
  assert.deepEqual(states([plan('a'), kept('a'), step('approved')]), ['a:approved']);
  assert.deepEqual(states([plan('a'), kept('a'), step('waiting-approval')]), ['a:waiting+']);
});

test('plan-approved turns the kept card into an approved one', () => {
  const events = [plan('a'), kept('a'), ev('plan-approved', { requestId: 'a' })];
  assert.deepEqual(states(events), ['a:approved']);
  const card = buildTranscript(events).items.find((i) => i.kind === 'permission');
  assert.ok(card?.kind === 'permission');
  assert.equal(card.resolution, 'allow');
  assert.equal(card.data.denyMessage, undefined);
  assert.equal(card.resolvedTs, events[2].ts);
});

test('a plan inside a subagent’s call is not one of the session’s', () => {
  const own = buildTranscript([plan('sub')]).items;
  const task: TranscriptItem = {
    kind: 'tool-group',
    key: 'g1',
    tools: [{ type: 'tool', id: 't1', name: 'Task', input: {}, children: own }],
  } as never;
  assert.deepEqual(sessionPlans([task], planning), []);
});

test('the plan file its turn wrote is known, in the short read as in the whole transcript', () => {
  const file = '/repo/.claude/plans/p.md';
  const events = [
    ev('user', { text: 'plan it' }),
    ev('sdk', {
      type: 'assistant',
      message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: file, content: '# From file' } }] },
    }),
    ev('sdk', { type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'Done.' }] } }),
    plan('a', ''),
  ];
  const [a] = plansOf(events, planning);
  assert.equal(a.planPath, file);
  assert.equal(a.title, 'From file');
  assert.deepEqual(sessionPlans(buildTranscript(events).items, planning), [a]);
});
