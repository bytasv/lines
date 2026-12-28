import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatPlanComments, type TranscriptEvent } from '@lines/shared';
import { buildTranscript, foldAgentTurns, reconcileItems, type ToolBlock, type TranscriptItem } from '../../web/src/lib/transcript.ts';

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: 1_000 * seq, kind, data });

const QUESTIONS = [
  { question: 'Which store?', header: 'Store', multiSelect: false, options: [{ label: 'Postgres' }, { label: 'SQLite' }] },
];
const askCall = (id: string) =>
  ev('sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: QUESTIONS } }] } });
const askResult = (id: string, answer: string) =>
  ev('sdk', {
    type: 'user',
    message: {
      content: [{ type: 'tool_result', tool_use_id: id, content: `Your questions have been answered: "Which store?"="${answer}". You can now continue.` }],
    },
  });
const request = (requestId: string, toolName = 'AskUserQuestion', input: Record<string, unknown> = { questions: QUESTIONS }) =>
  ev('permission', { requestId, toolName, input });
const resolve = (requestId: string, toolName: string, extra: Record<string, unknown>) =>
  ev('permission', { requestId, toolName, input: {}, ...extra });

const tools = (items: TranscriptItem[]): ToolBlock[] =>
  items.flatMap((it) => (it.kind === 'tool-group' ? it.tools : []));
const perms = (items: TranscriptItem[]) =>
  items.filter((it): it is Extract<TranscriptItem, { kind: 'permission' }> => it.kind === 'permission');

test('an interjection keeps its attachments, and reuse notices them', () => {
  const shot = { name: 'shot.png', mediaType: 'image/png', kind: 'image', url: '/attachments/s1/shot.png' };
  const event = ev('interject', { text: '', attachments: [shot] });
  const items = buildTranscript([event], false).items;
  assert.equal(items[0].kind, 'interject');
  assert.deepEqual((items[0] as { attachments?: unknown }).attachments, [shot]);
  assert.equal(reconcileItems(items, buildTranscript([event], false).items)[0], items[0]);
  const bare = buildTranscript([{ ...event, data: { text: '' } }], false).items;
  assert.notEqual(reconcileItems(bare, items)[0], bare[0]);
});

describe('buildTranscript: asks', () => {
  test('a question permission links to its tool call, either order', () => {
    const after = buildTranscript([askCall('t1'), request('r1')], false).items;
    assert.equal(tools(after)[0].askRequestId, 'r1');
    const before = buildTranscript([request('r2'), askCall('t2')], false).items;
    assert.equal(tools(before)[0].askRequestId, 'r2');
  });

  test('a call that already has its result, or another tool, is not linked', () => {
    const items = buildTranscript([askCall('t1'), askResult('t1', 'SQLite'), request('r1')], false).items;
    assert.equal(tools(items)[0].askRequestId, undefined);
    const bash = buildTranscript(
      [ev('sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'ls' } }] } }), request('r9', 'Bash', { command: 'ls' })],
      false,
    ).items;
    assert.equal(tools(bash)[0].askRequestId, undefined);
  });

  test('the resolution merges who answered and when', () => {
    const actor = { userId: 'u_alice', name: 'Alice' };
    const items = buildTranscript(
      [askCall('t1'), request('r1'), resolve('r1', 'AskUserQuestion', { resolution: 'allow', resolvedBy: 'user', resolvedActor: actor, answers: { 'Which store?': 'Postgres' } })],
      false,
    ).items;
    const [p] = perms(items);
    assert.equal(p.resolution, 'allow');
    assert.deepEqual(p.data.resolvedActor, actor);
    assert.equal(p.resolvedTs, 1_000 * seq);
    assert.deepEqual(p.data.answers, { 'Which store?': 'Postgres' });
  });

  test('an old transcript without recorded answers takes them from the tool result', () => {
    const items = buildTranscript(
      [askCall('t1'), request('r1'), resolve('r1', 'AskUserQuestion', { resolution: 'allow' }), askResult('t1', 'SQLite')],
      false,
    ).items;
    assert.deepEqual(perms(items)[0].data.answers, { 'Which store?': 'SQLite' });
  });

  test('a plan approved with comments records how many', () => {
    const comment = { id: 'c', quote: 'step 2', note: 'use a map' };
    const items = buildTranscript(
      [
        request('p1', 'ExitPlanMode', { plan: '# Plan\n## One' }),
        resolve('p1', 'ExitPlanMode', { resolution: 'allow' }),
        ev('interject', { text: formatPlanComments([comment, { ...comment, id: 'd' }], 'approve') }),
      ],
      false,
    ).items;
    assert.equal(perms(items)[0].planComments, 2);
  });
});

describe('foldAgentTurns: asks', () => {
  test('an answered question card stays out of the folded turn', () => {
    const items = buildTranscript(
      [
        ev('user', { text: 'quiz me' }),
        ev('sdk', { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hmm' }] } }),
        askCall('tq'),
        request('rq'),
        resolve('rq', 'AskUserQuestion', { resolution: 'allow', answers: { 'Which store?': 'SQLite' } }),
        askResult('tq', 'SQLite'),
        ev('sdk', { type: 'assistant', message: { content: [{ type: 'text', text: 'Wrong.' }] } }),
      ],
      false,
    ).items;
    const top = foldAgentTurns(items);
    assert.ok(top.some((it) => it.kind === 'permission' && it.data.requestId === 'rq'));
  });
});
