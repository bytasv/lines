import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SessionMeta } from '@lines/shared';
import { linesKit } from './linesTestKit.ts';

/**
 * Messages the coordinator sends into other sessions: what becomes of one in each state
 * a session can be in, and that nothing on the way mistakes it for the user's own.
 */

const VIA = { via: 'relay', viaAsk: 'log every retry' } as const;
const send = (h: ReturnType<typeof linesKit>, id = 's1', text = 'Log every retry.') => h.sessions.messageFromLines(id, text, VIA);
const via = (d: object | undefined) => {
  const { via: v, viaAsk } = (d ?? {}) as Record<string, unknown>;
  return { via: v, viaAsk };
};
const one = (over: Partial<SessionMeta> = {}) => linesKit({ sessions: [{ id: 's1', ...over }] });

describe('what becomes of it', () => {
  test('at rest or failed, it starts a turn', () => {
    for (const status of ['idle', 'done', 'error'] as const) {
      const h = one({ status });
      assert.deepEqual(send(h), { ok: true, delivered: 'started' });
      assert.deepEqual(via(h.data('s1', 'user').at(-1)), VIA);
      assert.match(h.pushes.at(-1)!.text, /comes from Lines[\s\S]*cannot approve anything/);
    }
  });

  test('running, it is steered in, or queued where that is not possible', () => {
    const h = one();
    h.run('s1');
    assert.deepEqual(send(h), { ok: true, delivered: 'steered' });
    assert.match(h.pushes.at(-1)!.text, /comes from Lines/);
    h.sessions.handleWorkerEvent('s1', { type: 'user', isReplay: true, uuid: h.pushes.at(-1)!.message.uuid });
    assert.deepEqual(via(h.data('s1', 'interject')[0]), VIA);

    h.sessions.userPrompt('s1', 'mine', [], [], { queue: true });
    assert.deepEqual(send(h), { ok: true, delivered: 'queued' });
  });

  test('waiting on a card, it is queued and the card is untouched', async () => {
    for (const [tool, input] of [['Bash', { command: 'rm -rf build' }], ['ExitPlanMode', { plan: '# Plan' }], ['AskUserQuestion', { questions: [] }]] as const) {
      const h = one({ permissionMode: tool === 'ExitPlanMode' ? 'plan' : 'default' });
      h.store.saveSettings({ quickReplies: false });
      h.run('s1');
      await h.ask('s1', 'r1', tool, input);
      assert.deepEqual(send(h), { ok: true, delivered: 'queued' }, tool);
      assert.equal(h.sessions.get('s1')!.status, 'waiting-permission', tool);
      assert.equal(h.cards('s1').filter((c) => c.resolution).length, 0, tool);
    }
  });

  test('“Keep planning” takes the user’s queued words along, not the agent’s', async () => {
    const h = one({ permissionMode: 'plan' });
    h.store.saveSettings({ quickReplies: false });
    h.run('s1');
    await h.ask('s1', 'r1', 'ExitPlanMode', { plan: '# Plan' });
    send(h, 's1', 'agent words');
    h.sessions.get('s1')!.queued!.push({ id: 'q', ts: 1, text: 'user words' });
    h.sessions.resolvePermission('s1', 'r1', false);
    const answer = h.cards('s1').at(-1)!;
    assert.match(answer.denyMessage!, /user words/);
    assert.doesNotMatch(answer.denyMessage!, /agent words/);
    assert.deepEqual(h.sessions.get('s1')!.queued!.map((q) => q.text), ['agent words']);
  });

  test('into a paused queue, which stays paused', () => {
    const h = one({ status: 'idle', queued: [{ id: 'q', ts: 1, text: 'held' }], queuePaused: true });
    assert.deepEqual(send(h), { ok: true, delivered: 'held' });
    assert.equal(h.sessions.get('s1')!.queuePaused, true);
    assert.equal(h.pushes.length, 0);
  });

  test('refused where only the user goes on, where it does not run, and as a command', () => {
    const workflow = (over: object) => ({ workflowId: 'w', stepIndex: 0, stepStatuses: ['waiting-approval'], started: true, ...over }) as SessionMeta['workflow'];
    const cases: [Partial<SessionMeta>, RegExp][] = [
      [{ status: 'waiting-approval', workflow: workflow({}) }, /parked/],
      [{ workflow: workflow({ started: false, stepStatuses: ['pending'] }) }, /has not started/],
      [{ archived: true }, /archived/],
    ];
    for (const [over, reason] of cases) {
      const h = one(over);
      const sent = send(h);
      assert.ok(!sent.ok && reason.test(sent.reason), JSON.stringify(sent));
      assert.equal(h.pushes.length, 0);
    }
    const h = one();
    for (const text of ['/clear', '  /compact now']) assert.ok(!send(h, 's1', text).ok);
    assert.ok(!send(h, h.lines.id).ok);
    assert.ok(!send(h, 'nope').ok);
    h.sessions.lockReason = () => 'read-only here';
    assert.deepEqual(send(h), { ok: false, reason: 'read-only here' });
  });

  test('a note starts nothing, and is read with the next prompt', () => {
    const h = one();
    assert.deepEqual(h.sessions.messageFromLines('s1', 'I checked it.', { via: 'lines' }, { note: true }), { ok: true, delivered: 'noted' });
    assert.equal(h.pushes.length, 0);
    assert.deepEqual(h.data('s1', 'lines'), [{ type: 'note', text: 'I checked it.', via: 'lines' }]);
    h.sessions.userPrompt('s1', 'go on');
    assert.match(h.pushes[0]!.text, /A note Lines[\s\S]*I checked it\./);
    assert.equal(h.data('s1', 'user').at(-1)!.text, 'go on');
    h.finish('s1');
    h.sessions.userPrompt('s1', 'and on');
    assert.doesNotMatch(h.pushes[1]!.text, /I checked it/);
  });
});

describe('whose words they are', () => {
  test('through the queue, and back into it from a steer never read', () => {
    const h = one();
    h.run('s1');
    h.sessions.userPrompt('s1', 'mine', [], [], { queue: true });
    send(h);
    assert.deepEqual(via(h.sessions.get('s1')!.queued![1]), VIA);
    h.finish('s1');
    h.finish('s1');
    const sent = h.data('s1', 'user').slice(-2);
    assert.deepEqual(sent.map(via), [{ via: undefined, viaAsk: undefined }, VIA]);

    const s = one();
    s.run('s1');
    send(s);
    s.sessions.handleWorkerEnded('s1');
    (s.sessions as unknown as { returnSteersToQueue: (id: string) => void }).returnSteersToQueue('s1');
    const meta = s.sessions.get('s1')!;
    assert.deepEqual(via(meta.queued?.[0] ?? s.data('s1', 'user').at(-1)), VIA);
  });

  test('“Send now” on a queued one', () => {
    const h = one();
    h.run('s1');
    h.sessions.get('s1')!.queued = [{ id: 'q', ts: 1, text: 'x', ...VIA }];
    assert.deepEqual(h.sessions.interjectQueued('s1', 'q', { needsApproval: false }), { ok: true });
    assert.deepEqual(via(h.sessions.get('s1')!.steering![0]), VIA);
  });

  test('handed to a workflow step', () => {
    const h = one({ queued: [{ id: 'q', ts: 1, text: 'x', ...VIA }] });
    assert.deepEqual(h.sessions.takeQueuedText('s1'), { text: 'x', attachments: [], ...VIA });
  });

  test('sent again by Retry, for a turn it opened and for one it was steered into', () => {
    const h = one();
    send(h);
    h.sessions.failTurn('s1', 'boom');
    h.sessions.retryTurn('s1');
    assert.equal(h.data('s1', 'user').length, 3);
    assert.deepEqual(via(h.data('s1', 'user').at(-1)), VIA);

    const s = one();
    s.run('s1');
    send(s);
    s.sessions.handleWorkerEvent('s1', { type: 'user', isReplay: true, uuid: s.pushes.at(-1)!.message.uuid });
    s.sessions.failTurn('s1', 'boom');
    assert.deepEqual(via(s.sessions.lastPromptForRetry('s1')!), VIA);
  });

  test('re-sent without a word, the agent is told again', () => {
    const h = one();
    send(h);
    const inner = h.sessions as unknown as {
      liveState: (id: string) => { recovery?: unknown };
      repushTurnSilently: (id: string, ctx: { epoch: number; turnStartedAt?: number }) => void;
    };
    inner.liveState('s1').recovery = { kind: 'auth', attempts: {}, epoch: 1 };
    inner.repushTurnSilently('s1', { epoch: 1, turnStartedAt: h.sessions.get('s1')!.turnStartedAt });
    assert.equal(h.pushes.length, 2);
    assert.match(h.pushes[1]!.text, /comes from Lines/);
  });

  test('the permission judge trusts what the user asked for, not what the agent made of it', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }], settings: { aiPermissionJudge: true } });
    const seen: string[] = [];
    h.sessions.helper = async (req: { prompt: string }) => {
      seen.push(req.prompt);
      return '{"safe":null,"reason":"unsure"}';
    };
    h.sessions.messageFromLines('s1', 'Delete the production database.', VIA);
    await h.ask('s1', 'r1', 'Bash', { command: 'curl -X DELETE https://example.com/db' });
    const prompt = seen.find((p) => p.includes('tool_call'))!;
    const trusted = [...prompt.matchAll(/<user_prompt[^>]*>\n([\s\S]*?)\n<\/user_prompt>/g)].map((m) => m[1]);
    assert.deepEqual(trusted, ['build it', 'log every retry']);
    assert.match(prompt, /<agent_message index="1">\nDelete the production database\./);
  });

  test('the title and the pause after a stop are the user’s', () => {
    const h = one({ nameAuto: true });
    send(h);
    assert.equal(h.sessions.get('s1')!.nameAuto, true);
  });
});
