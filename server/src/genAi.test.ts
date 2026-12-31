import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  draftFor,
  readGenProposal,
  readGenSummary,
  viewOf,
  type GenDraft,
  type GenEventData,
  type GenJobInfo,
  type SessionMeta,
  type TranscriptEvent,
  type WorkflowState,
} from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { GenAi } from './genAi.ts';
import { FLUX, KLING, MODELS, NANO, VEO, VOICE } from './genFixtures.ts';
import { runGenTool, saveTarget } from './genTools.ts';
import { SessionManager } from './sessions.ts';
import { SpendHistory } from './spendHistory.ts';
import { createStore } from './store.ts';
import { hearWith } from './speechTimes.ts';
import { GuestGenFilter, guestTranscript, type UserContext } from './userContext.ts';

/** Generations as this machine follows them: sent once, ended once, charged once, whatever went down in between. */

const roots: string[] = [];
// At exit, not `after`: the store still saves once the last test has ended.
process.on('exit', () => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const quiet = () => new Promise((r) => setTimeout(r, 0));

/** The storage server, as far as the bridge calls it. */
class Storage {
  jobs = new Map<string, GenJobInfo & { readKey: string }>();
  calls: { method: string; path: string; auth?: string; key?: string }[] = [];
  enabled = true;
  /** Left out, as a server from before it was told apart does. */
  hasLibrary: boolean | undefined;
  /** What the next run is refused with. */
  refuse: { status: number; error: string } | null = null;
  /** The run goes through and its answer is lost, or nothing is there at all. */
  down: 'after' | 'all' | null = null;
  assets: Record<string, unknown>[] = [];
  models = MODELS;
  file = 'picture';

  fetch = (async (url: string | URL, init: RequestInit = {}) => {
    const { pathname } = new URL(url);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const method = init.method ?? 'GET';
    this.calls.push({ method, path: pathname, auth: headers.authorization, key: headers['x-gen-key'] });
    if (this.down === 'all') throw new Error('fetch failed');
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (pathname === '/file') return new Response(this.file);
    if (pathname === '/gen/access') return json(200, { enabled: this.enabled, assets: this.hasLibrary, spentUsd: 0, capUsd: 50 });
    if (pathname === '/gen/models') return json(200, { models: this.models });
    if (pathname === '/assets') return json(200, { assets: this.assets, folders: [{ id: 'hero', name: 'Hero', parent: null }, { id: 'two', name: 'Two', parent: 'hero' }] });
    if (pathname === '/assets/upload') return json(200, { asset: { name: new URL(url).searchParams.get('name'), folder: new URL(url).searchParams.get('folder'), text: Buffer.from(init.body as Uint8Array).toString() } });
    if (pathname === '/assets/made') return json(200, { asset: { id: 'made-1', name: new URL(url).searchParams.get('name'), about: Object.fromEntries(new URL(url).searchParams) } });
    if (pathname.endsWith('/speech')) return json(200, { data: '' });
    if (pathname.startsWith('/assets/')) {
      const asset = this.assets.find((a) => a.id === pathname.split('/')[2]);
      return asset ? json(200, { asset }) : json(404, { error: 'gone' });
    }
    if (pathname === '/gen/job') {
      const job = [...this.jobs.values()].find((j) => j.readKey === headers['x-gen-key']);
      return job ? json(200, { job, files: [] }) : json(404, { error: 'unknown job' });
    }
    if (pathname === '/gen/jobs' && method === 'POST') {
      if (this.refuse) return json(this.refuse.status, { error: this.refuse.error });
      const body = JSON.parse(String(init.body)) as { clientKey: string; readKey: string; draft: GenDraft; workflowStep?: number; requestId?: string; sessionId: string };
      const m = MODELS.find((x) => x.slug === body.draft.model)!;
      let job = this.jobs.get(body.clientKey);
      if (!job) {
        job = {
          id: `job-${this.jobs.size + 1}`, state: 'running', draft: body.draft, view: viewOf(m, body.draft), sessionId: body.sessionId,
          requestId: body.requestId, workflowStep: body.workflowStep, estimateUsd: 0.1, actualUsd: null, createdAt: 1, assets: [], readKey: body.readKey,
        };
        this.jobs.set(body.clientKey, job);
      }
      if (this.down === 'after') throw new Error('socket hang up');
      return json(201, { job });
    }
    return json(404, { error: 'no route' });
  }) as typeof fetch;

  end(over: Partial<GenJobInfo> = {}) {
    for (const job of this.jobs.values()) {
      Object.assign(job, { state: 'succeeded', actualUsd: 0.13, assets: [{ id: 'a1', name: 'desk-1', kind: 'image', width: 16, height: 9 }], ...over });
    }
  }
}

function harness(opts: { step?: Partial<WorkflowState>; root?: string; storage?: Storage; token?: string | null; mode?: SessionMeta['permissionMode'] } = {}) {
  const root = opts.root ?? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-gen-')));
  const cwd = path.join(root, 'project');
  if (!opts.root) {
    roots.push(root);
    fs.mkdirSync(cwd);
    const wf = opts.step && { workflowId: 'w', started: true, stepIndex: 0, stepStatuses: ['waiting-approval', 'pending'], ...opts.step };
    fs.writeFileSync(
      path.join(root, 'sessions.json'),
      JSON.stringify([{ id: 's1', name: 's1', cwd, model: 'claude-opus-5-5', permissionMode: opts.mode ?? 'default', status: 'idle', createdAt: 1, ...(wf ? { workflow: wf } : {}) }]),
    );
  }
  const store = createStore(root);
  const ledger = new SpendHistory(store, () => {});
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {}, undefined, undefined, undefined, 'local', ledger);
  const pushed: string[] = [];
  const answered: unknown[] = [];
  sessions.attachWorker({
    push: (_id: string, m: unknown) => pushed.push(JSON.stringify(m)),
    close: () => {},
    setModel: () => {},
    rpcResult: (_id: string, r: unknown) => answered.push(r),
  } as never);
  const storage = opts.storage ?? new Storage();
  const signedIn = { token: opts.token === undefined ? 'tok' : opts.token };
  const gen = new GenAi({ base: 'https://storage.test', token: () => signedIn.token, sessions, store, fetch: storage.fetch, pollMs: 1_000_000 });
  sessions.genAi = gen;
  const events = () => store.loadTranscript('s1');
  const genEvents = () => events().filter((e) => e.kind === 'gen').map((e) => e.data as GenEventData);
  const submit = (over: Partial<Parameters<GenAi['submit']>[0]> = {}) =>
    gen.submit({ sessionId: 's1', clientKey: 'press-1', by: 'user', answer: draftFor(NANO, { prompt: 'a cat' }), ...over });
  return { root, cwd, store, sessions, storage, gen, signedIn, pushed, answered, events, genEvents, submit, meta: () => sessions.get('s1')!, ledger, ctx: { genAi: gen, sessions, store } as unknown as UserContext };
}
type Harness = ReturnType<typeof harness>;
const ends = (h: Harness) => h.genEvents().filter((e) => e.phase === 'end');

describe('a run', () => {
  test('is written into its session when it starts and once more when it ends, and is charged then', async () => {
    const h = harness();
    const run = await h.submit();
    assert.ok(run.ok);
    const [start] = h.genEvents();
    assert.ok(start.phase === 'start' && start.by === 'user' && start.draft.prompt === 'a cat' && start.view.model === 'Nano Banana 2');
    assert.equal(h.meta().totalCostUsd, undefined);
    assert.equal(h.meta().status, 'idle', 'it opens no turn');

    await h.gen.poll();
    assert.equal(h.genEvents().length, 1, 'still running');
    h.storage.end();
    await h.gen.poll();
    await h.gen.poll();
    assert.equal(ends(h).length, 1);
    const [end] = ends(h);
    assert.ok(end.phase === 'end' && end.state === 'succeeded' && end.costUsd === 0.13 && end.assets[0].id === 'a1');
    assert.equal(h.meta().totalCostUsd, 0.13);
    assert.deepEqual(h.meta().costByModel, { 'wiro:google/nano-banana-2': { costUsd: 0.13, tokens: 0, turns: 0 } });
    assert.deepEqual(Object.values(h.ledger.snapshot.days)[0], { 'wiro:google/nano-banana-2': { costUsd: 0.13, tokens: 0, turns: 0 } });
    assert.deepEqual(h.store.loadGenJobs().jobs, []);
  });

  test('pressed twice at once is one run, and so is the same press again', async () => {
    const h = harness();
    const both = await Promise.all([h.submit(), h.submit()]);
    assert.deepEqual(both[0], both[1]);
    await h.submit();
    assert.equal(h.genEvents().length, 1);
    assert.equal(h.storage.jobs.size, 1);
  });

  test('names a session nobody has used yet, once, and only for the user’s own run', async () => {
    const h = harness();
    const named: string[] = [];
    (h.sessions as unknown as { autoName: (id: string, text: string) => void }).autoName = (_id, text) => named.push(text);
    h.meta().nameAuto = true;
    await h.submit({ clientKey: 'card', requestId: 'r1', by: 'agent' });
    assert.deepEqual([named, h.meta().nameAuto], [[], true]);
    await h.submit();
    await h.submit({ clientKey: 'press-2' });
    assert.deepEqual(named, ['One picture: a cat']);
    assert.equal(h.meta().nameAuto, false, 'no longer a session that was never used');
  });

  test('of the user’s own is told to the agent with their next message, the agent’s is not', async () => {
    const h = harness();
    const owed: string[] = [];
    h.sessions.oweHint = (_id, key, text) => owed.push(`${key}: ${text}`);
    await h.submit({ clientKey: 'card', requestId: 'r1', by: 'agent' });
    h.storage.end();
    await h.gen.poll();
    assert.deepEqual(owed, []);

    await h.submit({ clientKey: 'p1' });
    h.storage.end();
    await h.gen.poll();
    assert.match(owed[0], /^gen: \(Lines: .* generated this .*: image "desk-1" \(asset a1\), from "a cat"\. asset_get /);
    await h.submit({ clientKey: 'p2', answer: draftFor(NANO, { prompt: 'a dog' }) });
    h.storage.end();
    await h.gen.poll();
    assert.match(owed[1], /from "a cat"; image .* from "a dog"\./, 'both, as neither is told yet');
    h.sessions.emitEvent('s1', 'user', { text: 'what do you think?', source: 'user' });
    for (const n of [3, 4, 5, 6, 7, 8]) {
      await h.submit({ clientKey: `p${n}`, answer: draftFor(NANO, { prompt: `take ${n} ${'x'.repeat(300)}` }) });
      h.storage.end();
      await h.gen.poll();
    }
    assert.ok(!/a cat|a dog|take 3/.test(owed.at(-1)!) && /take 4 x+…".*take 8 .*; and 1 before these\. /.test(owed.at(-1)!), owed.at(-1));

    const failed = owed.length;
    await h.submit({ clientKey: 'p9' });
    h.storage.end({ state: 'failed', assets: [], error: { code: 'unknown', message: 'no' } as never });
    await h.gen.poll();
    assert.equal(owed.length, failed);
  });

  test('refused by the server leaves nothing behind but the reason', async () => {
    const h = harness();
    h.storage.refuse = { status: 402, error: 'This month’s limit is reached.' };
    assert.deepEqual(await h.submit(), { ok: false, reason: 'This month’s limit is reached.' });
    assert.deepEqual(h.genEvents(), []);
    assert.deepEqual(h.store.loadGenJobs().jobs, []);
  });

  test('that cannot run is not sent at all', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.calls.length = 0;
    assert.match(((await h.submit({ answer: draftFor(NANO) })) as { reason: string }).reason, /Write a prompt/);
    assert.match(((await h.submit({ answer: { model: 'no/such' } })) as { reason: string }).reason, /no longer offered/);
    assert.ok(!h.storage.calls.some((c) => c.method === 'POST'));
  });

  test('a model switched on since the list was read can run', async () => {
    const h = harness();
    h.storage.models = MODELS.filter((m) => m.slug !== NANO.slug);
    await h.gen.models();
    h.storage.models = MODELS;
    assert.ok((await h.submit()).ok);
    await h.gen.models(NANO.slug);
    assert.equal(h.storage.calls.filter((c) => c.path === '/gen/models').length, 2, 'and the list is kept again');
  });

  test('without the flag nothing is sent', async () => {
    const h = harness();
    h.storage.enabled = false;
    assert.match(((await h.submit()) as { reason: string }).reason, /not switched on/);
    assert.equal(h.gen.enabled, false);
    assert.equal(h.gen.assets, false, 'a server that does not say has them go together');
    assert.equal(h.storage.jobs.size, 0);
  });

  test('the library without the flag: it is there, kept for the next start, and nothing runs', async () => {
    const h = harness();
    h.storage.enabled = false;
    h.storage.hasLibrary = true;
    await h.gen.checkAccess();
    assert.deepEqual([h.gen.enabled, h.gen.assets], [false, true]);
    assert.deepEqual([h.store.loadGenJobs().enabled, h.store.loadGenJobs().assets], [undefined, true]);
    assert.match(((await h.submit()) as { reason: string }).reason, /not switched on/);
  });

  test('that failed or was cancelled is charged what the provider says, and nothing when it says nothing', async () => {
    const h = harness();
    await h.submit();
    h.storage.end({ state: 'failed', actualUsd: null, assets: [], error: { code: 'safety', message: 'blocked' } });
    await h.gen.poll();
    const [end] = ends(h);
    assert.ok(end.phase === 'end' && end.state === 'failed' && end.costUsd === null && end.error?.code === 'safety');
    assert.equal(h.meta().totalCostUsd, undefined);
  });
});

describe('across a restart', () => {
  test('one that ended while the machine was off is written and charged once, also after a second start', async () => {
    const h = harness({ step: {} });
    await h.submit();
    h.storage.end();
    h.sessions.flushPersist();
    for (const _ of [1, 2]) {
      const again = harness({ root: h.root, storage: h.storage, token: null });
      await again.gen.poll();
      assert.equal(ends(again).length, 1);
      assert.equal(again.meta().totalCostUsd, 0.13);
      again.sessions.flushPersist();
    }
  });

  test('a crash between the end and forgetting the job does not charge again', async () => {
    const h = harness();
    await h.submit();
    const before = h.store.loadGenJobs();
    h.storage.end();
    await h.gen.poll();
    h.store.saveGenJobs(before);
    const again = harness({ root: h.root, storage: h.storage });
    await again.gen.poll();
    assert.equal(ends(again).length, 1);
    assert.equal(again.store.loadGenJobs().jobs.length, 0);
  });

  test('polling goes on with no Clerk token, by the job’s own key', async () => {
    const h = harness();
    await h.submit();
    h.signedIn.token = null;
    h.storage.end();
    h.storage.calls.length = 0;
    await h.gen.poll();
    assert.equal(ends(h).length, 1);
    assert.deepEqual(h.storage.calls.map((c) => [c.path, c.auth, !!c.key]), [['/gen/job', undefined, true]]);
  });

  test('the key is kept in a file only the user can read', async () => {
    const h = harness();
    await h.submit();
    const file = path.join(h.root, 'gen-jobs.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(h.store.loadGenJobs().jobs[0].readKey.length, 43);
    assert.ok(!JSON.stringify(h.events()).includes(h.store.loadGenJobs().jobs[0].readKey));
  });

  test('an answer lost on the way: the run shows up by itself', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.down = 'after';
    assert.match(((await h.submit()) as { reason: string }).reason, /shows up here by itself/);
    assert.equal(h.genEvents().length, 0);
    h.storage.down = null;
    await h.gen.poll();
    assert.deepEqual(h.genEvents().map((e) => e.phase), ['start']);
  });

  test('one that never arrived is forgotten; one the server lost is closed', async () => {
    const h = harness();
    await h.gen.checkAccess();
    await h.gen.models();
    h.storage.down = 'all';
    await h.submit();
    h.storage.down = null;
    await h.gen.poll();
    assert.equal(h.store.loadGenJobs().jobs.length, 1, 'it may still be on its way');
    const file = h.store.loadGenJobs();
    file.jobs[0].at -= 120_000;
    h.store.saveGenJobs(file);
    const again = harness({ root: h.root, storage: h.storage });
    await again.gen.poll();
    assert.deepEqual([again.store.loadGenJobs().jobs, again.genEvents()], [[], []]);

    await again.submit({ clientKey: 'press-2' });
    h.storage.jobs.clear();
    await again.gen.poll();
    const [end] = ends(again);
    assert.ok(end.phase === 'end' && end.state === 'lost' && end.costUsd === null);
  });

  test('the server out of reach changes nothing', async () => {
    const h = harness();
    await h.submit();
    h.storage.down = 'all';
    await h.gen.poll();
    assert.equal(h.store.loadGenJobs().jobs.length, 1);
    assert.equal(ends(h).length, 0);
  });

  test('a session deleted meanwhile: the job is let go', async () => {
    const h = harness();
    await h.submit();
    h.sessions.deleteSession('s1');
    h.storage.end();
    await h.gen.poll();
    assert.deepEqual(h.store.loadGenJobs().jobs, []);
  });
});

test('a run is charged to the step it started in, though that one is approved by the time it ends', async () => {
  const h = harness({ step: { stepCostsUsd: [0.21] } });
  await h.submit();
  const wf = h.meta().workflow!;
  wf.stepIndex = 1;
  wf.stepStatuses = ['done', 'running'];
  h.storage.end();
  await h.gen.poll();
  assert.deepEqual(h.meta().workflow!.stepCostsUsd, [0.21 + 0.13]);
  assert.equal(h.sessions.takeUnreportedSpend('s1'), undefined, 'and is not handed to the next one');
});

describe('genRequest', () => {
  test('goes to storage for Gen AI paths only, and never starts a run', async () => {
    const h = harness();
    assert.equal((await h.gen.relay('GET', '/assets', undefined)).status, 200);
    for (const [method, p] of [['GET', '/workflows'], ['GET', '/gen/../workflows'], ['GET', '/genx'], ['GET', '//evil.test/gen/'], ['PUT', '/assets/a'], ['POST', '/gen/jobs'], ['GET', 7]] as const) {
      assert.equal((await h.gen.relay(method, p, {})).status, 400, String(p));
    }
    assert.notEqual((await h.gen.relay('POST', '/asset-tags', { name: 'night' })).status, 400);
    h.signedIn.token = null;
    assert.equal((await h.gen.relay('GET', '/assets', undefined)).status, 401);
  });
});

describe('genUpload', () => {
  const data = Buffer.from('picture').toString('base64');

  test('the file reaches the library as it was, under its name and in its folder', async () => {
    const h = harness();
    assert.deepEqual(await h.gen.upload('a b&c.png', 'hero', data), { status: 200, body: { asset: { name: 'a b&c.png', folder: 'hero', text: 'picture' } } });
    assert.deepEqual((await h.gen.upload('a.png', undefined, data)).body, { asset: { name: 'a.png', folder: null, text: 'picture' } });
  });

  test('refuses what is no file, and says when it is signed out or out of reach', async () => {
    const h = harness();
    for (const [name, folder, d] of [[7, undefined, data], ['', undefined, data], ['a.png', 7, data], ['a.png', undefined, undefined], ['a.png', undefined, '']]) {
      assert.equal((await h.gen.upload(name, folder, d)).status, 400);
    }
    h.storage.down = 'all';
    assert.equal((await h.gen.upload('a.png', undefined, data)).status, 502);
    h.signedIn.token = null;
    assert.equal((await h.gen.upload('a.png', undefined, data)).status, 401);
  });
});

describe('gen_propose', () => {
  const ask = { modelSlug: NANO.slug, prompt: 'a cat', settings: { aspect: '16:9', count: 2 }, alternatives: [FLUX.slug, 'no/such', VEO.slug, NANO.slug] };

  test('becomes a complete card, with its words and its price', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = [{ id: 'a1', name: 'desk.jpg', kind: 'image', width: 300, height: 200 }];
    const got = await h.gen.propose({ ...ask, referenceAssetIds: ['a1'], folderId: 'hero' });
    assert.ok(got.ok);
    assert.deepEqual(readGenProposal(got.input), {
      model: NANO.slug,
      prompt: 'a cat',
      values: { count: '2', aspect: '16:9', resolution: '1k', safetySetting: 'OFF' },
      refs: [{ id: 'a1', name: 'desk.jpg', ratio: 1.5, mp: 0.06 }],
      folder: 'hero',
      alternatives: [FLUX.slug],
    });
    assert.deepEqual(readGenSummary(got.input), { title: 'Two pictures from desk.jpg', estimateUsd: 0.134, model: 'Nano Banana 2' });
  });

  test('follows what the user drew, by its numbers', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = [{ id: 'a1', name: 'desk.jpg', kind: 'image' }, { id: 'a2', name: 'chair.jpg', kind: 'image' }];
    const marks = [
      { id: 'm1', kind: 'number' as const, pts: [[0.1, 0.2]], comment: 'Away' },
      { id: 'm2', kind: 'line' as const, pts: [[0, 0], [1, 1]], comment: '' },
    ];
    const drawnOn = [{ asset: 'a1', name: 'desk.jpg', marks }, { name: 'photo.png', marks: [marks[0]] }];
    const propose = (annotations: unknown, over = {}) => h.gen.propose({ ...ask, prompt: '', referenceAssetIds: ['a1', 'a2'], annotations, ...over }, drawnOn);
    const got = await propose([{ assetId: 'a1', number: 2, comment: 'Wider' }, { assetId: 'a2', attachment: 'photo.png', number: 1 }]);
    assert.ok(got.ok);
    assert.deepEqual(readGenProposal(got.input)!.refs.map((r) => r.marks), [[{ ...marks[1], comment: 'Wider' }], [marks[0]]]);
    for (const [annotations, message, over] of [
      [[{ assetId: 'a1', number: 3 }], /no annotation 3 on desk\.jpg: it has 2/],
      [[{ assetId: 'a2', number: 1 }], /drew nothing on chair\.jpg/],
      [[{ assetId: 'zz', number: 1 }], /not in `referenceAssetIds`/],
      ['all', /must be a list/],
      [[{ assetId: 'a1', number: 1 }], /cannot follow annotations/, { modelSlug: VOICE.slug, settings: {} }],
    ] as const) {
      const no = await propose(annotations, over);
      assert.ok(!no.ok);
      assert.match(no.message, message);
    }
  });

  test('that cannot run goes back to the agent with what to put right', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = [{ id: 'snd', name: 'beat', kind: 'audio' }];
    for (const [over, message] of [
      [{ modelSlug: 'no/such' }, /no model "no\/such"/],
      [{ prompt: ' ' }, /Write a prompt first/],
      [{ settings: { aspect: '17:9' } }, /`aspect: 17:9` is not offered by Nano Banana 2\. It takes: auto, 1:1/],
      [{ settings: { mood: 'calm' } }, /has no setting `mood`\. It has: count, aspect/],
      [{ settings: { count: 9 } }, /It takes: 1, 2, 4/],
      [{ settings: 'nope' }, /must be an object/],
      [{ referenceAssetIds: ['ghost'] }, /no asset "ghost"/],
      [{ referenceAssetIds: ['snd'] }, /Nano Banana 2 has no place for beat: it takes up to 14 images\./],
      [{ settings: { refsAs: 'frames' } }, /has no setting `refsAs`/],
      [{ folderId: 'ghost' }, /no folder "ghost"/],
    ] as const) {
      const got = await h.gen.propose({ ...ask, ...over });
      assert.ok(!got.ok);
      assert.match(got.message, message);
    }
    assert.ok((await h.gen.propose({ ...ask, settings: '{"aspect":"1:1"}' })).ok, 'settings in a string are read');
  });
});

describe('the agent’s tools', () => {
  const text = (r: { content: { text: string }[] }) => r.content[0].text;

  test('a clip proposed from a picture, a clip and a sound, named as on every model', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = [
      { id: 'pic', name: 'face', kind: 'image', width: 100, height: 50 },
      { id: 'clp', name: 'walk', kind: 'video', width: 160, height: 90, seconds: 6 },
      { id: 'snd', name: 'voice', kind: 'audio', seconds: 3 },
    ];
    const got = await h.gen.propose({ modelSlug: KLING.slug, prompt: '@Image 1 walks as in @Video 1, saying @Audio 1', referenceAssetIds: ['pic', 'clp', 'snd'], settings: { duration: 5 } });
    assert.ok(got.ok);
    const { refs, values, prompt, summary } = got.input as unknown as GenDraft & { summary: { title: string; estimateUsd: number } };
    assert.deepEqual(refs, [{ id: 'pic', name: 'face', ratio: 2, mp: 0.005 }, { id: 'clp', name: 'walk', kind: 'video', ratio: 16 / 9, mp: 0.0144, seconds: 6 }, { id: 'snd', name: 'voice', kind: 'audio', seconds: 3 }]);
    assert.equal(values.refsAs, 'references');
    assert.equal(prompt, '@Image 1 walks as in @Video 1, saying @Audio 1', 'as the user reads it: the model’s own way is for the run');
    assert.equal(summary.title, 'A clip from 3 references');
    assert.ok(Math.abs(summary.estimateUsd - (11 * 0.094 + 0.007)) < 1e-9);
    const lost = await h.gen.propose({ modelSlug: KLING.slug, prompt: 'as @Image 2', referenceAssetIds: ['pic'] });
    assert.ok(!lost.ok && /no @Image 2/.test(lost.message));
  });

  test('a model says what it takes, and what it costs each way', async () => {
    const h = harness();
    await h.gen.checkAccess();
    const ask = async (name: string, args: object) => JSON.parse(text((await runGenTool(h.ctx, 's1', name, args as never)) as never));
    const row = (await ask('gen_list_models', { type: 'video' })).find((m: { slug: string }) => m.slug === KLING.slug);
    assert.equal(row.takes, 'a start and an end frame, or up to 10 images, 5 clips and 3 sounds as references');
    assert.equal(row.priceWithReferences, '$0.16/s');
    const view = await ask('gen_get_model', { modelSlug: KLING.slug, with: 'references' });
    const ids = view.settings.map((p: { id: string }) => p.id);
    assert.ok(ids.includes('refsAs'));
    assert.ok(!ids.includes('audio'), 'one that has a single answer without a clip is not asked');
    assert.equal((await ask('gen_get_model', { modelSlug: NANO.slug })).takes, 'up to 14 images');
  });

  test('gen_job_status waits for the end, and stops with the turn', async () => {
    const h = harness();
    const run = await h.submit();
    assert.ok(run.ok);
    const turn = new AbortController();
    const waiting = runGenTool(h.ctx, 's1', 'gen_job_status', { jobId: run.jobId, wait: true }, turn.signal);
    await quiet();
    turn.abort();
    assert.match(text((await waiting) as never), /"state": "running"/);

    const again = runGenTool(h.ctx, 's1', 'gen_job_status', { jobId: run.jobId, wait: true });
    await quiet();
    h.storage.end();
    await h.gen.poll();
    const done = JSON.parse(text((await again) as never));
    assert.deepEqual([done.state, done.costUsd, done.assets[0].id], ['succeeded', 0.13, 'a1']);
    // Later, and after a restart, straight from the transcript.
    assert.equal(harness({ root: h.root, storage: h.storage }).gen.jobStatus('s1', run.jobId)?.state, 'succeeded');
    assert.equal(h.gen.jobStatus('s2', run.jobId), null, 'its own session’s only');
  });

  test('a wait ends when the user writes, so the agent can answer', async () => {
    const h = await harness();
    const run = await h.submit();
    assert.ok(run.ok);
    const wait = () => runGenTool(h.ctx, 's1', 'gen_job_status', { jobId: run.jobId, wait: true });
    const waiting = wait();
    await quiet();
    h.meta().steering = [{ id: 'm1', ts: 1, text: 'how long?' }];
    h.gen.spokenTo();
    assert.match(text((await waiting) as never), /"state": "running".*answer them first/s);
    // Read by now: the next one waits again.
    h.meta().steering = undefined;
    const again = wait();
    h.gen.spokenTo();
    assert.equal(await Promise.race([again, quiet().then(() => 'waits')]), 'waits');
    h.storage.end();
    await h.gen.poll();
    assert.match(text((await again) as never), /succeeded/);
  });

  test('gen_propose answers only for a run of this session', async () => {
    const h = harness();
    await h.gen.checkAccess();
    const forged = await runGenTool(h.ctx, 's1', 'gen_propose', { modelSlug: NANO.slug, prompt: 'x', jobId: 'job-9' });
    assert.equal(forged.isError, true);
    const run = await h.submit({ by: 'agent', requestId: 'r1' });
    assert.ok(run.ok);
    const got = JSON.parse(text((await runGenTool(h.ctx, 's1', 'gen_propose', { modelSlug: FLUX.slug, prompt: 'x', jobId: run.jobId })) as never));
    assert.deepEqual([got.jobId, got.modelSlug, got.prompt], [run.jobId, NANO.slug, 'a cat'], 'what ran, not what was proposed');
  });

  test('a model is listed once, with its settings and prices on asking', async () => {
    const h = harness();
    await h.gen.checkAccess();
    const list = JSON.parse(text((await runGenTool(h.ctx, 's1', 'gen_list_models', { type: 'image' })) as never)) as { slug: string; photorealisticChoice?: number }[];
    assert.deepEqual(list.flatMap((m) => (m.photorealisticChoice ? [[m.slug, m.photorealisticChoice]] : [])), [[NANO.slug, 2]], 'which one Lines takes first for a photo');
    assert.ok(list.some((m) => m.slug === 'qwen/qwen-image') && !list.some((m) => m.slug === 'qwen/qwen-image-edit' || m.slug === VEO.slug));
    const one = text((await runGenTool(h.ctx, 's1', 'gen_get_model', { modelSlug: NANO.slug })) as never);
    assert.match(one, /4k \(\$0\.15\)/);
    assert.doesNotMatch(one, /aspectRatio/, 'the provider’s own names stay out');
  });

  test('a folder is listed with what is in the ones inside it', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = ['hero', 'two', null].map((folder, i) => ({ id: `a${i}`, name: 'x', kind: 'image', folder, createdAt: 1 }));
    const listed = async (args: object) => {
      const { assets } = JSON.parse(text((await runGenTool(h.ctx, 's1', 'asset_list', { ...args })) as never)) as { assets: { id: string }[] };
      return assets.map((a) => a.id);
    };
    assert.deepEqual([await listed({ folderId: 'hero' }), await listed({ folderId: 'two' }), await listed({})], [['a0', 'a1'], ['a1'], ['a0', 'a1', 'a2']]);
  });

  test('what this session made is listed by itself, wherever it was moved', async () => {
    const h = harness();
    await h.submit();
    h.storage.assets = ['job-1', 'job-9', null].map((jobId, i) => ({ id: `a${i}`, name: 'x', kind: 'image', folder: 'hero', createdAt: 1, ...(jobId ? { made: { jobId, draft: {}, view: {} } } : {}) }));
    const { assets } = JSON.parse(text((await runGenTool(h.ctx, 's1', 'asset_list', { thisSession: true })) as never)) as { assets: { id: string }[] };
    assert.deepEqual(assets.map((a) => a.id), ['a0']);
  });

  test('3D is listed as what it is, and goes to a model as a picture', async () => {
    const h = harness();
    await h.gen.checkAccess();
    const scene = { id: 'sc', name: 'Pines', kind: '3d', width: 1600, height: 800, createdAt: 1, folder: null, made: { jobId: 'sc', session: 's1', draft: { model: 'kubi/3d', prompt: '' }, view: { model: 'Kubi' }, costUsd: 0 } };
    h.storage.assets = [scene, { id: 'a1', name: 'desk', kind: 'image', createdAt: 1, folder: null }];
    const listed = async (args: object) => JSON.parse(text((await runGenTool(h.ctx, 's1', 'asset_list', { ...args })) as never)).assets;
    assert.deepEqual(await listed({ type: '3d' }), [{ id: 'sc', name: 'Pines', type: '3d', folder: null, builtWith: 'edit_3d', added: '1970-01-01T00:00:00.001Z' }]);
    assert.deepEqual((await listed({ thisSession: true })).map((a: { id: string }) => a.id), ['sc'], 'no run made it, but this session did');
    assert.match(text((await runGenTool(h.ctx, 's1', 'asset_transcribe', { assetId: 'sc' })) as never), /Pines is 3D/);
    const got = await h.gen.propose({ modelSlug: NANO.slug, prompt: '@Image 1 in the snow', referenceAssetIds: ['sc'] });
    assert.ok(got.ok);
    assert.deepEqual((got.input as unknown as GenDraft).refs, [{ id: 'sc', name: 'Pines', ratio: 2, mp: 1.28 }]);
  });

  test('what comes out is tagged: by the agent’s own, else from the prompt, and later when nobody is signed in', async () => {
    const h = harness();
    await h.gen.checkAccess();
    const sent: unknown[] = [];
    const asked: string[] = [];
    let told = 0;
    Object.assign((h.gen as unknown as { deps: object }).deps, { ask: async (_: string, { prompt }: { prompt: string }) => (asked.push(prompt), '["cat"]'), onTagged: () => told++ });
    h.gen.change = (async (_m: string, _p: string, body: unknown) => sent.push(body)) as never;
    const run = async (over: object) => {
      assert.ok((await h.submit(over)).ok);
      h.storage.end();
      await h.gen.poll();
      await quiet();
    };
    await run({ clientKey: 'k1' });
    await run({ clientKey: 'k2', by: 'agent', requestId: 'r1', tags: ['Night', '#car'] });
    assert.deepEqual([sent.map((b) => (b as { addTags: string[] }).addTags), asked.length, told], [[['cat'], ['night', 'car']], 1, 2]);
    assert.ok((await h.submit({ clientKey: 'k3' })).ok);
    h.signedIn.token = null;
    h.storage.end();
    await h.gen.poll();
    await quiet();
    assert.equal(sent.length, 2);
    h.signedIn.token = 'tok';
    await h.gen.checkAccess();
    await quiet();
    assert.equal(sent.length, 3);
    const got = await h.gen.propose({ modelSlug: NANO.slug, prompt: 'a cat', tags: ['Cat', 5] });
    assert.ok(got.ok && (got.input.tags as string[]).join() === 'cat');
  });

  test('asset_add takes files of the session or the temporary folder, and says what it could not', async () => {
    const h = harness();
    await h.gen.checkAccess();
    const said: unknown[] = [];
    (h.ctx as unknown as { broadcast: (m: unknown) => void }).broadcast = (m) => said.push(m);
    fs.writeFileSync(path.join(h.cwd, 'cut.mp4'), 'x');
    fs.writeFileSync(path.join(h.cwd, 'notes.txt'), 'x');
    const add = async (paths: string[]) => JSON.parse(text((await runGenTool(h.ctx, 's1', 'asset_add', { paths })) as never)).assets as { id?: string; error?: string }[];
    const got = await add(['cut.mp4', 'notes.txt', 'gone.png', '/etc/hosts.png']);
    assert.equal(got[0].id, 'made-1');
    assert.match(got[1].error!, /pictures, clips/);
    assert.match(got[2].error!, /not there/);
    assert.match(got[3].error!, /outside/);
    assert.deepEqual(said, [{ type: 'genLibraryChanged' }]);
    const about = (await h.gen.addFile(path.join(h.cwd, 'cut.mp4'), 's1')) as unknown as { about: Record<string, string> };
    assert.deepEqual([about.about.session, about.about.by, about.about.name], ['s1', 'claude', 'cut.mp4']);
  });

  test('asset_transcribe says what is said and when, and each word on asking', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = [{ id: 'a1', name: 'story', kind: 'audio', seconds: 1200, createdAt: 1 }, { id: 'a2', name: 'desk', kind: 'image', createdAt: 1 }];
    hearWith({ times: async () => [{ from: 0.51, to: 3.01, text: 'All right.', words: [[0.51, 'All'], [0.8, 'right.']] }], transcribe: async () => '' });
    const heard = async (args: object) => JSON.parse(text((await runGenTool(h.ctx, 's1', 'asset_transcribe', { assetId: 'a1', ...args })) as never));
    assert.deepEqual(await heard({}), { id: 'a1', name: 'story', seconds: 1200, stretches: [{ from: 0.51, to: 3.01, says: 'All right.' }], note: 'Only its first 15 minutes were listened to.' });
    assert.equal((await heard({ words: true })).stretches[0].words, '0.51 All | 0.8 right.');
    hearWith({ times: async () => [], transcribe: async () => '' });
    assert.match((await heard({})).note, /^Nothing is said in it\./);
    assert.match(text((await runGenTool(h.ctx, 's1', 'asset_transcribe', { assetId: 'a2' })) as never), /is a picture/);
  });

  test('asset_get saves inside the project, and nowhere else', async () => {
    const h = harness();
    await h.gen.checkAccess();
    h.storage.assets = [{ id: 'a1', name: 'desk', kind: 'image', folder: null, mime: 'image/webp', bytes: 7, createdAt: 1, url: 'https://r2.test/file' }];
    const saved = JSON.parse(text((await runGenTool(h.ctx, 's1', 'asset_get', { assetId: 'a1', saveTo: 'public/hero.webp' })) as never));
    assert.equal(saved.savedTo, path.join('public', 'hero.webp'));
    assert.equal(fs.readFileSync(path.join(h.cwd, 'public/hero.webp'), 'utf8'), 'picture');
    assert.deepEqual(fs.readdirSync(path.join(h.cwd, 'public')), ['hero.webp'], 'nothing half-written is left');

    const outside = path.join(h.root, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(h.cwd, 'link'));
    fs.symlinkSync(path.join(outside, 'x.webp'), path.join(h.cwd, 'file.webp'));
    for (const saveTo of ['../x.webp', path.join(outside, 'x.webp'), 'link/x.webp', 'file.webp', '.git/hooks/pre-commit', 'public', 'public/', '.']) {
      const got = await runGenTool(h.ctx, 's1', 'asset_get', { assetId: 'a1', saveTo });
      assert.equal(got.isError, true, saveTo);
    }
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.ok('path' in saveTarget('a/b/c.png', h.cwd, [h.cwd]));
  });
});

describe('what a guest gets of a transcript', () => {
  const ev = (kind: TranscriptEvent['kind'], data: unknown, seq = 1) => ({ seq, ts: 0, kind, data }) as TranscriptEvent;
  const use = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} });
  const says = (...content: unknown[]) => ev('sdk', { type: 'assistant', message: { content } });
  const result = (...ids: string[]) => ev('sdk', { type: 'user', message: { content: ids.map((id) => ({ type: 'tool_result', tool_use_id: id, content: 'x' })) } });

  test('no run, no card, no call and no result of one', () => {
    const f = new GuestGenFilter();
    assert.equal(f.strip(ev('gen', { phase: 'start' })), null);
    assert.equal(f.strip(ev('permission', { requestId: 'r', toolName: 'mcp__lines__gen_propose', input: {} })), null);
    assert.equal(f.strip(says(use('t1', 'mcp__lines__gen_list_models'))), null);
    assert.equal(f.strip(result('t1')), null);
    const text = { type: 'text', text: 'hi' };
    const mixed = f.strip(says(text, use('t2', 'mcp__lines__asset_get'), use('t3', 'Bash')))!;
    assert.deepEqual((mixed.data as { message: { content: unknown[] } }).message.content, [text, use('t3', 'Bash')]);
    const plain = says(text);
    assert.equal(f.strip(plain), plain, 'everything else as it is');
    const approved = f.strip(ev('permission', { requestId: 'r', toolName: '', resolution: 'allow', updatedInput: { prompt: 'secret', summary: { title: 't', estimateUsd: 1, model: 'm' } } }))!;
    assert.ok(!JSON.stringify(approved).includes('secret'));
  });

  test('nor a call while it is being written', () => {
    const f = new GuestGenFilter();
    const stream = (event: unknown) => f.strip(ev('sdk', { type: 'stream_event', event }), 's1');
    stream({ type: 'message_start' });
    assert.equal(stream({ type: 'content_block_start', index: 1, content_block: use('t', 'mcp__lines__gen_propose') }), null);
    assert.equal(stream({ type: 'content_block_delta', index: 1, delta: {} }), null);
    assert.ok(stream({ type: 'content_block_delta', index: 0, delta: {} }));
    stream({ type: 'message_start' });
    assert.ok(stream({ type: 'content_block_delta', index: 1, delta: {} }));
  });

  test('in a page too, when the call is on the page before', () => {
    const lines = [ev('user', { text: 'hi' }), says(use('t1', 'mcp__lines__gen_job_status')), result('t1'), ev('gen', { phase: 'end' })].map((e) => JSON.stringify(e));
    assert.deepEqual(guestTranscript(lines.slice(2), lines), []);
    assert.deepEqual(guestTranscript(lines), [lines[0]]);
  });
});
