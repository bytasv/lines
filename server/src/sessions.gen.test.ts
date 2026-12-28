import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  assetsToDelete,
  draftFor,
  GEN_PROPOSE_TOOL,
  PLAN_REPLY_MARKER,
  readGenProposal,
  readGenSummary,
  type GenModel,
  type PermissionMode,
  type PermissionRequestData,
  type SessionStatus,
  type TranscriptEvent,
} from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { GenAi } from './genAi.ts';
import { FLUX, MODELS, NANO } from './genFixtures.ts';
import { GEN_REPLY_MESSAGE, SessionManager, type GenRun } from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient, WorkerRpc } from './workerClient.ts';

/** The agent's generation card: when it is raised, what answers it, and when it can still be run. */

const roots: string[] = [];
// At exit, not `after`: the store still saves once the last test has ended.
process.on('exit', () => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const settle = () => new Promise((r) => setTimeout(r, 5));

const fetched = (async (url: string) =>
  new Response(JSON.stringify(String(url).endsWith('/gen/models') ? { models: MODELS } : { enabled: true }))) as unknown as typeof fetch;

async function harness(opts: { mode?: PermissionMode; allowAll?: boolean; enabled?: boolean } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-gen-card-')));
  roots.push(root);
  fs.writeFileSync(
    path.join(root, 'sessions.json'),
    JSON.stringify([
      {
        id: 's1', name: 's1', cwd: root, model: 'claude-opus-5-5', permissionMode: opts.mode ?? 'default', status: 'running', createdAt: 1,
        ...(opts.allowAll ? { planAllowAll: { scope: 'session' } } : {}),
      },
    ]),
  );
  // The judge would allow anything it was asked.
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ aiPermissionJudge: true }));
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const answered: { behavior?: string; message?: string; updatedInput?: Record<string, unknown> }[] = [];
  const pushed: unknown[] = [];
  sessions.attachWorker({
    push: (...args: unknown[]) => pushed.push(args),
    close: () => {},
    setModel: () => {},
    setPermissionMode: () => {},
    rpcResult: (_id: string, result: unknown) => answered.push(result as never),
  } as unknown as WorkerClient);
  const gen = new GenAi({ base: 'https://storage.test', token: () => 'tok', sessions, store, fetch: fetched });
  if (opts.enabled !== false) await gen.checkAccess();
  sessions.genAi = gen;
  const rpc = (kind: 'preToolUse' | 'canUseTool', toolName: string, input: Record<string, unknown>, id = 'r1', resend = false): WorkerRpc => ({
    id, sessionId: 's1', kind, resend,
    payload: kind === 'preToolUse' ? { tool_name: toolName, tool_input: input } : { toolName, input },
  });
  const cards = () => store.loadTranscript('s1').filter((e) => e.kind === 'permission').map((e) => e.data as PermissionRequestData);
  const propose = async (id = 'r1', over = {}) => {
    void sessions.handleWorkerRpc(rpc('canUseTool', GEN_PROPOSE_TOOL, { modelSlug: NANO.slug, prompt: 'a cat', ...over }, id));
    await settle();
  };
  const card = async (m: GenModel, over: Parameters<typeof draftFor>[1] = {}) => (await gen.check(draftFor(m, { prompt: 'a dog', ...over })))!;
  const ran = async (m = FLUX): Promise<GenRun> => ({ jobId: 'job-1', ...(await card(m)) });
  /** The agent's turn is over. */
  const settled = () => void (sessions.get('s1')!.status = 'idle');
  return { store, sessions, answered, pushed, rpc, cards, propose, card, ran, settled, gen };
}

describe('gen_propose asks', () => {
  test('in every mode, the AI judge, Full Auto and plan mode’s "Allow all" included', async () => {
    for (const opts of [{ mode: 'default' }, { mode: 'auto' }, { mode: 'acceptEdits' }, { mode: 'bypassPermissions' }, { mode: 'plan' }, { mode: 'plan', allowAll: true }] as const) {
      const h = await harness(opts);
      await h.sessions.handleWorkerRpc(h.rpc('preToolUse', GEN_PROPOSE_TOOL, { modelSlug: NANO.slug, prompt: 'a cat' }));
      const hook = h.answered[0] as { hookSpecificOutput?: { permissionDecision?: string } };
      assert.equal(hook.hookSpecificOutput?.permissionDecision, 'ask', opts.mode);
      await h.propose();
      assert.equal(h.answered.length, 1, `${opts.mode}: waits for the user`);
      const [card] = h.cards();
      assert.equal(card.resolution, undefined);
      assert.equal(card.allowAllOffer, undefined);
      assert.equal(readGenProposal(card.input)?.model, NANO.slug);
      assert.equal(h.sessions.get('s1')?.pendingPermissionTool, GEN_PROPOSE_TOOL);
    }
  });

  test('nobody about one that cannot run: the agent is told', async () => {
    const h = await harness();
    await h.propose('r1', { settings: { aspect: '17:9' } });
    assert.equal(h.answered[0].behavior, 'deny');
    assert.match(h.answered[0].message!, /not offered/);
    assert.deepEqual(h.cards(), []);
  });

  test('nobody without the flag', async () => {
    const h = await harness({ enabled: false });
    await h.propose();
    assert.match(h.answered[0].message!, /not switched on/);
    assert.deepEqual(h.cards(), []);
  });

  test('once: a card delivered again keeps the proposal it was raised with', async () => {
    const h = await harness();
    await h.propose();
    void h.sessions.handleWorkerRpc(h.rpc('canUseTool', GEN_PROPOSE_TOOL, { modelSlug: NANO.slug, prompt: 'a cat' }, 'r1', true));
    await settle();
    assert.equal(h.cards().length, 1);
  });
});

test('asset_get asks before it saves, and is refused while planning', async () => {
  const tool = 'mcp__lines__asset_get';
  const reads = await harness({ mode: 'plan' });
  await reads.sessions.handleWorkerRpc(reads.rpc('canUseTool', tool, { assetId: 'a' }));
  assert.equal(reads.answered[0].behavior, 'allow');
  await reads.sessions.handleWorkerRpc(reads.rpc('canUseTool', tool, { assetId: 'a', saveTo: 'x.webp' }));
  assert.equal(reads.answered[1].behavior, 'deny');
  const auto = await harness({ mode: 'bypassPermissions' });
  void auto.sessions.handleWorkerRpc(auto.rpc('canUseTool', tool, { assetId: 'a', saveTo: 'x.webp' }));
  await settle();
  assert.deepEqual(auto.answered, []);
});

test('tidying the library asks nobody; deleting asks in every mode, by name', async () => {
  const assets = [{ id: 'a', name: 'desk', kind: 'image', folder: null }, { id: 'b', name: 'road', kind: 'video', folder: null }];
  const tool = 'mcp__lines__asset_delete';
  for (const mode of ['default', 'auto', 'bypassPermissions', 'plan'] as const) {
    const h = await harness({ mode });
    h.gen.library = async () => ({ assets, folders: [] }) as never;
    await h.sessions.handleWorkerRpc(h.rpc('canUseTool', 'mcp__lines__asset_organize', { steps: [{ do: 'star', assets: ['a'] }] }));
    assert.equal(h.answered[0].behavior, 'allow', mode);

    await h.sessions.handleWorkerRpc(h.rpc('preToolUse', tool, { assetIds: ['a', 'b'] }));
    assert.equal((h.answered[1] as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision, 'ask', mode);
    await h.sessions.handleWorkerRpc(h.rpc('canUseTool', tool, { assetIds: ['a', 'gone'] }));
    assert.match(h.answered[2].message!, /Not in the library: gone/);
    const cards = () => h.cards().filter((c) => c.toolName === tool);
    assert.deepEqual(cards(), [], 'nobody is asked about what is not there');

    void h.sessions.handleWorkerRpc(h.rpc('canUseTool', tool, { assetIds: ['a', 'b'], why: 'Old takes' }));
    await settle();
    const [card] = cards();
    assert.deepEqual([assetsToDelete(card.input).map((a) => a.name), card.risk, card.allowAllOffer], [['desk', 'road'], 'destructive', undefined], mode);
    h.sessions.resolvePermission('s1', 'r1', true);
    await settle();
    assert.deepEqual([h.answered[3].behavior, h.answered[3].updatedInput?.assetIds], ['allow', ['a', 'b']]);
  }
});

describe('the answer', () => {
  test('a run answers the card with what the user made of it', async () => {
    const h = await harness();
    await h.propose();
    assert.deepEqual(h.sessions.genRunState('s1', 'r1'), { ok: true, open: true });
    assert.deepEqual(h.sessions.genRan('s1', 'r1', await h.ran()), {});
    await settle();
    const { behavior, updatedInput } = h.answered[0];
    assert.equal(behavior, 'allow');
    assert.deepEqual([updatedInput!.jobId, updatedInput!.modelSlug, updatedInput!.prompt], ['job-1', FLUX.slug, 'a dog']);
    assert.deepEqual(readGenSummary(h.cards().at(-1)!.updatedInput), { title: 'One picture', estimateUsd: 0.03, model: 'FLUX.2 Pro' });
  });

  test('a yes with no run behind it is no yes', async () => {
    const h = await harness();
    await h.propose();
    h.sessions.resolvePermission('s1', 'r1', true, { modelSlug: 'x' });
    await settle();
    assert.deepEqual(h.answered, []);
    assert.equal(h.cards().length, 1, 'the card stays open');
  });

  test('a typed message answers it, with the card as the user has it', async () => {
    const h = await harness();
    await h.propose();
    h.sessions.userPrompt('s1', 'why this one?', [], [], { genCards: [{ requestId: 'r1', card: await h.card(FLUX) }] });
    await settle();
    const { behavior, message } = h.answered[0];
    assert.equal(behavior, 'deny');
    assert.ok(message!.startsWith(GEN_REPLY_MESSAGE));
    assert.ok(message!.includes(FLUX.slug) && message!.includes('a dog'));
    assert.ok(message!.endsWith(`${PLAN_REPLY_MARKER}why this one?`));
    const last = h.cards().at(-1)!;
    assert.deepEqual([last.resolution, last.resolvedBy, readGenProposal(last.updatedInput)?.model], ['deny', 'plan-reply', FLUX.slug]);
    assert.ok(!h.store.loadTranscript('s1').some((e) => e.kind === 'user' || e.kind === 'interject'), 'no message of its own');
  });

  test('several are open at once, and a message answers them all', async () => {
    const h = await harness();
    for (const id of ['r1', 'r2', 'r3']) await h.propose(id);
    assert.deepEqual([h.cards().length, h.answered.length], [3, 0]);
    h.sessions.genRan('s1', 'r2', await h.ran());
    await settle();
    assert.equal(h.sessions.get('s1')?.status, 'waiting-permission', 'the others still wait');
    h.sessions.userPrompt('s1', 'warmer?', [], [], { genCards: [{ requestId: 'r1', card: await h.card(FLUX) }] });
    await settle();
    assert.deepEqual(h.answered.map((a) => a.behavior), ['allow', 'deny', 'deny']);
    assert.ok(h.answered.slice(1).every((a) => a.message!.endsWith(`${PLAN_REPLY_MARKER}warmer?`)));
    assert.deepEqual(h.answered.slice(1).map((a) => a.message!.includes('a dog')), [true, false], 'each as it was left');
    assert.equal(h.sessions.get('s1')?.status, 'running');
    // The agent is at work on the one that ran: the others can join it.
    assert.match((h.sessions.genRunState('s1', 'r1') as { reason: string }).reason, /Wait for the agent/);
    h.sessions.emitEvent('s1', 'gen', { phase: 'start', jobId: 'job-1', requestId: 'r2', by: 'agent' });
    for (const id of ['r1', 'r3']) assert.deepEqual(h.sessions.genRunState('s1', id), { ok: true, open: false });
  });

  test('with files, they follow as a message', async () => {
    const h = await harness();
    await h.propose();
    h.sessions.userPrompt('s1', 'like this', [{ name: 'a.txt', mediaType: 'text/plain', data: 'aGk=' }]);
    await settle();
    assert.ok(!h.answered[0].message!.includes('like this'));
    assert.equal(h.sessions.get('s1')?.queued?.[0]?.text, 'like this');
  });

  test('a message held for the owner, or sent by the coordinator, answers nothing', async () => {
    const h = await harness();
    await h.propose();
    h.sessions.userPrompt('s1', 'hello', [], [], { needsApproval: true });
    h.sessions.userPrompt('s1', 'hello', [], [], { via: { via: 'lines' } });
    await settle();
    assert.deepEqual(h.answered, []);
  });

  test('Dismiss keeps the card as it was left', async () => {
    const h = await harness();
    await h.propose();
    h.sessions.answerGenCard('s1', 'r1', '', { left: await h.card(FLUX) });
    await settle();
    assert.deepEqual([h.answered[0].behavior, h.cards().at(-1)!.denyMessage], ['deny', undefined]);
    assert.equal(readGenProposal(h.cards().at(-1)!.updatedInput)?.model, FLUX.slug);
  });
});

describe('running it afterwards', () => {
  const answered = async () => {
    const h = await harness();
    await h.propose();
    h.sessions.userPrompt('s1', 'why?');
    await settle();
    h.settled();
    return h;
  };
  const refused = (h: Awaited<ReturnType<typeof harness>>, id = 'r1') => {
    const state = h.sessions.genRunState('s1', id);
    return state.ok ? null : state.reason;
  };

  test('after a question it still runs, and the agent is told what ran', async () => {
    const h = await answered();
    assert.deepEqual(h.sessions.genRunState('s1', 'r1'), { ok: true, open: false });
    const { prompt } = h.sessions.genRan('s1', 'r1', await h.ran());
    assert.match(prompt!, /I ran the generation you proposed\. It is job job-1, .*flux-2-pro.*gen_job_status/s);
    assert.equal(h.cards().filter((c) => c.resolution).length, 1, 'its answer stands');
  });

  test('only the newest, with nothing in its place', async () => {
    const h = await answered();
    h.sessions.get('s1')!.status = 'running';
    await h.propose('r2');
    assert.match(refused(h)!, /newer proposal/);
    h.sessions.answerGenCard('s1', 'r2', '');
    h.settled();
    assert.equal(refused(h, 'r2'), null);
    h.sessions.emitEvent('s1', 'gen', { phase: 'start', jobId: 'j', by: 'user' });
    assert.match(refused(h, 'r2')!, /Another generation/);
    assert.match(refused(h, 'ghost')!, /no longer there/);
  });

  test('not twice', async () => {
    const h = await answered();
    h.sessions.emitEvent('s1', 'gen', { phase: 'start', jobId: 'j', requestId: 'r1', by: 'agent' });
    assert.match(refused(h)!, /already been run/);
    const run = await harness();
    await run.propose();
    run.sessions.genRan('s1', 'r1', await run.ran());
    run.settled();
    assert.match(refused(run)!, /already been run/);
  });

  test('not mid-turn, not under an open request, and not past its step', async () => {
    const h = await answered();
    for (const status of ['running', 'waiting-permission'] as SessionStatus[]) {
      h.sessions.get('s1')!.status = status;
      assert.match(refused(h)!, /Wait for the agent/);
    }
    void h.sessions.handleWorkerRpc(h.rpc('canUseTool', 'AskUserQuestion', { questions: [] }, 'q1'));
    await settle();
    assert.match(refused(h)!, /open request/);
    const moved = await answered();
    moved.sessions.emitEvent('s1', 'workflow', { event: 'started', stepIndex: 1 });
    assert.match(refused(moved)!, /moved past/);
  });

  test('not one the agent was stopped at: nobody answered that', async () => {
    const h = await harness();
    await h.propose();
    h.sessions.emitEvent('s1', 'permission', { requestId: 'r1', toolName: '', input: {}, resolution: 'deny', resolvedBy: 'stop' });
    assert.match(refused(h)!, /expired/);
  });
});

test('a run whose turn died with the machine is told to the agent as a message', async () => {
  const h = await harness();
  await h.propose();
  const again = new SessionManager(h.store, new GuardAllowlist(h.store), () => {});
  const pushed: string[] = [];
  again.attachWorker({ push: (_id: string, m: unknown) => pushed.push(JSON.stringify(m)), close: () => {}, setModel: () => {}, rpcResult: () => {} } as unknown as WorkerClient);
  again.genRan('s1', 'r1', await h.ran());
  await settle();
  const said = h.store.loadTranscript('s1').find((e: TranscriptEvent) => e.kind === 'user')?.data as { text: string };
  assert.match(said.text, /job job-1.*gen_job_status/s);
});
