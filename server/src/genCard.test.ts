import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GEN_PROPOSE_TOOL, type GenDraft, type GenView, type PermissionRequestData, type SessionMeta, type TranscriptEvent } from '@lines/shared';
import { canRunProposal, genGist, openGenRequests, withoutGen, withPresses, type GenPress } from '../../web/src/lib/genCard.ts';
import { pendingAsk } from '../../web/src/lib/conversationAsk.ts';
import { genSpendByKind, sessionStatusDetail, waitingPermissionMeta } from '../../web/src/lib/format.ts';
import { answerWords } from '../../web/src/lib/inbox.ts';
import { buildTranscript, findItemIndexForSeq, foldAgentTurns, reconcileItems } from '../../web/src/lib/transcript.ts';

/** Gen AI in a transcript: its card and its runs, the words for a request, and what a viewer without it sees. */

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: 1_000 * seq, kind, data });
const input = { model: 'm/a', values: { count: '2' }, prompt: 'a cat', refs: [], folder: null, summary: { title: 'Two pictures', estimateUsd: 0.06, model: 'Model A' } };
const ask = (requestId: string, toolName = GEN_PROPOSE_TOOL) => ev('permission', { requestId, toolName, input });
const answer = (requestId: string, resolution: 'allow' | 'deny' | 'expired', over: Partial<PermissionRequestData> = {}) =>
  ev('permission', { requestId, toolName: GEN_PROPOSE_TOOL, input: {}, resolution, resolvedBy: 'user', ...over });
const draft: GenDraft = { model: 'm/a', values: { count: '2' }, prompt: 'a cat', refs: [], folder: null };
const view: GenView = { title: 'Two pictures', kind: 'image', makes: 'image', model: 'Model A', makerId: 'm', maker: 'M', brief: '16:9', settings: [], count: 2, ratio: 1, seconds: 5 };
const started = (jobId: string, requestId?: string) => ev('gen', { phase: 'start', jobId, by: requestId ? 'agent' : 'user', draft, view, estimateUsd: 0.06, ...(requestId ? { requestId } : {}) });
const ended = (jobId: string) => ev('gen', { phase: 'end', jobId, state: 'succeeded', assets: [], costUsd: 0.06 });
const user = (text: string) => ev('user', { text });
const says = (text: string) => ev('sdk', { type: 'assistant', message: { content: [{ type: 'text', text }] } });
const calls = (...names: string[]) =>
  ev('sdk', { type: 'assistant', message: { content: names.map((name) => ({ type: 'tool_use', id: `t${++seq}`, name, input: {} })) } });

const parked = { status: 'waiting-approval' } as Pick<SessionMeta, 'status'>;

describe('a run in a transcript', () => {
  test('an agent’s run is drawn on its own card, with its end', () => {
    const { items } = buildTranscript([user('make two'), ask('r1'), answer('r1', 'allow'), started('j1', 'r1'), ended('j1')], true);
    const card = items.find((i) => i.kind === 'permission');
    assert.equal(items.some((i) => i.kind === 'gen'), false);
    assert.equal(card?.kind === 'permission' && card.run?.start.jobId, 'j1');
    assert.equal(card?.kind === 'permission' && card.run?.end?.state, 'succeeded');
  });

  test('a run from the Gen AI tab has a row of its own, and opens no turn', () => {
    const { items } = buildTranscript([user('hi'), says('hello'), started('j2'), ended('j2')], true);
    const row = items.find((i) => i.kind === 'gen');
    assert.equal(row?.kind === 'gen' && row.run.end?.jobId, 'j2');
    assert.equal(items.filter((i) => i.kind === 'user').length, 1);
  });

  test('both are found by their job, wherever they are drawn', () => {
    const items = foldAgentTurns(buildTranscript([user('one'), started('j5'), ended('j5'), user('two'), says('here'), ask('r5'), answer('r5', 'allow'), started('j6', 'r5'), ended('j6'), says('done')], true).items);
    const at = (jobId: string) => items[findItemIndexForSeq(items, 0, jobId)];
    assert.equal(at('j5')?.kind, 'gen');
    assert.ok(at('j6') && at('j6') !== at('j5'), 'the turn its card is in');
    assert.equal(findItemIndexForSeq(items, 0, 'j7'), -1);
  });

  test('an end nobody saw the start of draws nothing', () => {
    assert.deepEqual(buildTranscript([ended('j3')], true).items, []);
  });

  test('the end makes a new item, and nothing else does', () => {
    const events = [started('j4')];
    const before = buildTranscript(events, true).items;
    assert.equal(reconcileItems(before, buildTranscript(events, true).items), before);
    const after = reconcileItems(before, buildTranscript([...events, ended('j4')], true).items);
    assert.notEqual(after[0], before[0]);
  });

  test('a card is left as the user had it', () => {
    const { items } = buildTranscript([ask('r2'), answer('r2', 'deny', { updatedInput: { ...input, prompt: 'a dog' } })], true);
    assert.equal(items[0].kind === 'permission' && items[0].data.updatedInput?.prompt, 'a dog');
  });

  test('its card does not fold into the turn around it', () => {
    const { items } = buildTranscript([user('make two'), calls('Read'), says('Here it is.'), ask('r3'), answer('r3', 'allow'), started('j5', 'r3'), calls('Grep', 'Read'), says('Done.')], true);
    const folded = foldAgentTurns(items);
    assert.equal(folded.some((i) => i.kind === 'permission' && i.run?.start.jobId === 'j5'), true);
  });
});

describe('an answered card can still run', () => {
  test('only the newest, answered by somebody without running it', () => {
    const events = [ask('r1'), answer('r1', 'deny', { denyMessage: 'why this one?', resolvedBy: 'plan-reply' })];
    assert.equal(canRunProposal(events, parked, 'r1'), true);
    assert.equal(canRunProposal([...events, ask('r2'), answer('r2', 'deny')], parked, 'r1'), false);
    assert.equal(canRunProposal([...events, ask('r2'), answer('r2', 'deny')], parked, 'r2'), true);
  });

  test('not once another run or the next step came in its place', () => {
    const events = [ask('r1'), answer('r1', 'deny')];
    assert.equal(canRunProposal([...events, started('j9')], parked, 'r1'), false);
    assert.equal(canRunProposal([started('j9'), ...events], parked, 'r1'), true);
    assert.equal(canRunProposal([...events, ev('workflow', { event: 'started', stepIndex: 1 })], parked, 'r1'), false);
  });

  test('not while the agent is at work, or anything else is asked', () => {
    const events = [ask('r1'), answer('r1', 'deny')];
    assert.equal(canRunProposal(events, { status: 'running' }, 'r1'), false);
    assert.equal(canRunProposal([...events, ask('b1', 'Bash')], parked, 'r1'), false);
  });

  test('each of those proposed together, one after the other', () => {
    const events = [ask('r1'), ask('r2'), ask('r3'), ...['r1', 'r2', 'r3'].map((id) => answer(id, 'deny'))];
    const runs = (more: TranscriptEvent[], session = parked) => ['r1', 'r2', 'r3'].filter((id) => canRunProposal([...events, ...more], session, id));
    assert.deepEqual(runs([]), ['r1', 'r2', 'r3']);
    assert.deepEqual(runs([started('j1', 'r2')]), ['r1', 'r3']);
    assert.deepEqual(runs([], { status: 'running' }), [], 'the agent has not had its say');
    assert.deepEqual(runs([started('j1', 'r2')], { status: 'running' }), ['r1', 'r3'], 'at work on one, it takes the others in');
    assert.deepEqual(runs([started('j1', 'r2')], { status: 'waiting-permission' }), []);
    assert.deepEqual(runs([started('j9')]), [], 'a run of the user’s own came in their place');
    assert.deepEqual(runs([ask('r4'), answer('r4', 'deny')]), [], 'a newer proposal did');
  });

  test('not once it ran, expired or was stopped', () => {
    assert.equal(canRunProposal([ask('r1'), answer('r1', 'deny'), started('j1', 'r1')], parked, 'r1'), false);
    assert.equal(canRunProposal([ask('r1'), answer('r1', 'expired')], parked, 'r1'), false);
    assert.equal(canRunProposal([ask('r1'), answer('r1', 'deny', { resolvedBy: 'stop' })], parked, 'r1'), false);
  });
});

describe('the words for the request', () => {
  test('a session waiting on it needs an answer, not a permission', () => {
    assert.equal(waitingPermissionMeta(GEN_PROPOSE_TOOL).label, 'needs answer');
    const session = { status: 'waiting-permission', pendingPermissionTool: GEN_PROPOSE_TOOL } as SessionMeta;
    assert.equal(sessionStatusDetail(session), null);
  });

  test('in one line: what, and for how much', () => {
    assert.equal(genGist(input), 'Two pictures, $0.06');
    assert.equal(genGist({}), null);
  });

  test('what a session spent on generations, by what they made', () => {
    const models = [{ slug: 'a/pic', kind: 'image' }, { slug: 'b/pic', kind: 'image' }, { slug: 'c/voice', kind: 'audio' }] as const;
    const row = (costUsd: number) => ({ costUsd, tokens: 0, turns: 0 });
    const spend = { 'wiro:c/voice': row(0.5), 'claude-opus-5-5': row(9), 'wiro:a/pic': row(0.25), 'wiro:b/pic': row(0.5), 'wiro:gone': row(1) };
    assert.deepEqual(genSpendByKind(spend, models), [{ kind: 'image', usd: 0.75 }, { kind: 'audio', usd: 0.5 }, { kind: null, usd: 1 }]);
    assert.deepEqual([genSpendByKind({ 'claude-opus-5-5': row(9) }, models), genSpendByKind(undefined, models)], [[], []]);
  });

  test('once answered', () => {
    assert.equal(answerWords({ toolName: GEN_PROPOSE_TOOL }, { resolution: 'allow' }), 'Generating');
    assert.equal(answerWords({ toolName: GEN_PROPOSE_TOOL }, { resolution: 'deny' }), 'Dismissed');
    assert.equal(answerWords({ toolName: GEN_PROPOSE_TOOL }, { resolution: 'deny', denyMessage: 'cheaper' }), 'Dismissed: “cheaper”');
  });

  test('spoken', () => {
    const { items } = buildTranscript([ask('r1')], true);
    const spoken = pendingAsk(items);
    assert.equal(spoken?.kind === 'permission' && spoken.title, 'Generate this? Two pictures, about $0.06');
    assert.equal(spoken?.kind === 'permission' && spoken.detail, 'With Model A');
  });

  test('a message answers every card that is open', () => {
    const open = (...events: TranscriptEvent[]) => openGenRequests(events).map((r) => r.requestId);
    assert.deepEqual(open(ask('r1'), answer('r1', 'deny'), ask('r2'), ask('r3')), ['r2', 'r3']);
    assert.deepEqual(open(ask('r1'), answer('r1', 'deny')), []);
    assert.deepEqual(open(ask('b1', 'Bash')), []);
  });
});

describe('a viewer without Gen AI', () => {
  test('sees no run, no card and none of the calls behind them', () => {
    const events = [user('make two'), calls('Read', 'mcp__lines__gen_list_models'), calls('mcp__lines__asset_list'), ask('r1'), answer('r1', 'allow'), started('j1', 'r1'), started('j2'), says('Done.')];
    const items = withoutGen(buildTranscript(events, true).items);
    const text = JSON.stringify(items);
    assert.equal(/gen_|asset_|Two pictures/.test(text), false);
    assert.equal(text.includes('Done.') && text.includes('"Read"'), true);
  });

  test('of a transcript with nothing of it, gets the same list back', () => {
    const { items } = buildTranscript([user('hi'), says('hello')], true);
    assert.equal(withoutGen(items), items);
    const folded = foldAgentTurns(items);
    assert.equal(withoutGen(folded), folded);
  });
});

describe('a press of Generate', () => {
  const press = (key: string, over: Partial<GenPress> = {}): GenPress => ({
    key,
    sessionId: 's1',
    run: { start: { phase: 'start', jobId: '', by: 'user', draft, view, estimateUsd: 0.06 }, startedTs: 1, sending: true },
    ...over,
  });
  const withKey = (jobId: string, clientKey: string) => ev('gen', { phase: 'start', jobId, clientKey, by: 'user', draft, view, estimateUsd: 0.06 });

  test('is in the transcript at once, and its run takes the same row', () => {
    const before = withPresses(buildTranscript([user('hi')], true).items, [press('k1')]);
    assert.equal(before.at(-1)?.kind === 'gen' && before.at(-1)?.key, 'gkk1');
    const after = withPresses(buildTranscript([user('hi'), withKey('j1', 'k1')], true).items, [press('k1')]);
    assert.equal(after.filter((i) => i.kind === 'gen').length, 1);
    assert.equal(after.at(-1)?.key, before.at(-1)?.key);
    assert.equal(after.at(-1)?.kind === 'gen' && (after.at(-1) as { run: { start: { jobId: string } } }).run.start.jobId, 'j1');
  });

  test('on the agent’s card adds no row: the card itself is the run', () => {
    const { items } = buildTranscript([ask('r1')], true);
    assert.equal(withPresses(items, [press('r1', { requestId: 'r1' })]), items);
  });

  test('a refusal is a change the card is drawn again for', () => {
    const sent = withPresses([], [press('k2')]);
    const refused = withPresses([], [press('k2', { run: { ...press('k2').run, sending: undefined, refused: 'Over the limit' } })]);
    assert.notEqual(reconcileItems(sent, refused)[0], sent[0]);
  });
});
