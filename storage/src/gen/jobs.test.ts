import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, describe, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { draftFor, type GenDraft } from '../../../shared/genAi.ts';
import { guestSeesSession } from './guests.ts';
import { LOST_AFTER_MS, createJobs, jobEnd, monthSpend } from './jobs.ts';
import { createProviders } from './providers.ts';
import { DONE, PICTURE, WAITING, fakeFal, fakeWiro, forget, memoryFiles, newUser, okFetch, skipDb, testPrisma, wholeCatalog } from './testKit.ts';
import { WiroError } from './wiro.ts';

test('a job ends when its runs have, with whatever came of them', () => {
  const t = (status: string, error: unknown = null) => ({ status, error });
  const broke = { code: 'provider', message: 'x' };
  assert.equal(jobEnd([t('succeeded'), t('running')]), null);
  assert.equal(jobEnd([t('failed', broke), t('succeeded')])?.state, 'succeeded');
  assert.deepEqual(jobEnd([t('canceled'), t('failed', broke)]), { state: 'failed', error: broke });
  assert.equal(jobEnd([t('lost'), t('canceled')])?.state, 'lost');
  assert.equal(jobEnd([t('canceled')])?.state, 'canceled');
});

describe('generations', { skip: skipDb }, () => {
  const prisma: PrismaClient = skipDb ? (null as never) : testPrisma();
  const users: string[] = [];
  // After each: a worker takes whatever is due, and must not find another test's tasks.
  afterEach(() => forget(prisma, users));
  after(() => prisma.$disconnect());
  const catalog = wholeCatalog();
  const NANO = 'google/nano-banana-2';
  const GPT = 'openai/gpt-image-2-6-flare';

  function kit() {
    const user = newUser();
    users.push(user);
    const wiro = fakeWiro();
    const fal = fakeFal();
    const files = memoryFiles();
    const clock = { at: Date.now() };
    const make = () => createJobs({ prisma, providers: createProviders({ wiro, fal, now: () => clock.at }), catalog, files, fetch: okFetch, now: () => clock.at, read: async () => PICTURE });
    const jobs = make();
    const draft = async (slug: string, over: Partial<GenDraft> = {}) => draftFor((await catalog.get(slug))!, { prompt: 'A cat on the red chair', ...over });
    const press = async (slug = NANO, over: Partial<GenDraft> = {}, cap = 50, more: object = {}) =>
      jobs.submit(user, cap, { clientKey: randomUUID(), draft: await draft(slug, over), ...more });
    /** Rounds of the worker, with time passing in between. */
    const work = async (rounds = 6, stepMs = 4_000, worker = jobs) => {
      for (let i = 0; i < rounds; i++) {
        await worker.tick();
        clock.at += stepMs;
      }
    };
    const get = async (id: string) => (await jobs.withFiles((await jobs.find(id))!));
    const tasks = (jobId: string) => prisma.genTask.findMany({ where: { jobId }, orderBy: { index: 'asc' } });
    return { user, wiro, fal, files, clock, jobs, make, draft, press, work, get, tasks };
  }

  test('from Generate to an asset, charged what wiro charged', async () => {
    const k = kit();
    const job = await k.press(NANO, {}, 50, { sessionId: 's1', workflowStep: 2, requestId: 'r1' });
    assert.equal(job.state, 'queued');
    assert.equal(job.workflowStep, 2);
    await k.work();
    const { job: done, files } = await k.get(job.id);
    assert.equal(done.state, 'succeeded');
    assert.equal(done.actualUsd, 0.05);
    assert.equal(files[0].name, 'cat-red-chair');
    assert.equal(files[0].made?.costUsd, 0.05);
    assert.equal(files[0].width, 1600);
    assert.equal(k.wiro.sent.length, 1);
    await k.work();
    assert.equal(k.wiro.sent.length, 1, 'and nothing is sent again');
  });

  test('results go to the folder they were given, else to one of their session’s', async () => {
    const k = kit();
    k.wiro.tasks.set('1', { ...DONE, state: 'failed', chargedUsd: 0, error: 'flagged by safety' });
    await k.press(NANO, {}, 50, { sessionId: 's0' });
    await k.work();
    const at = (userId: string) => prisma.assetFolder.findMany({ where: { userId }, include: { assets: true }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(await at(k.user), [], 'none for a run that made nothing');
    await prisma.assetFolder.create({ data: { id: `${k.user}-ads`, userId: k.user, name: 'Ads' } });
    const jobs = [
      await k.press(NANO, { values: { count: '2' } }, 50, { sessionId: 's1' }),
      await k.press(NANO, { folder: `${k.user}-ads` }, 50, { sessionId: 's1' }),
      await k.press(NANO, {}, 50, { sessionId: 's1' }),
      await k.press(),
    ];
    assert.deepEqual(jobs.map((j) => j.draft.folder), [null, `${k.user}-ads`, null, null]);
    await k.work();
    const folders = await at(k.user);
    const [ads, all, own] = ['Ads', 'Generations', 'Cat red chair'].map((name) => folders.find((f) => f.name === name)!);
    assert.deepEqual([folders.length, own.parentId], [3, all.id]);
    assert.deepEqual([ads, all, own].map((f) => f.assets.length), [1, 1, 3]);
    assert.equal((await k.get(jobs[0].id)).job.draft.folder, null, 'and running it again goes by session too');
    assert.deepEqual((await Promise.all([jobs[1], jobs[3]].map(({ id }) => k.get(id)))).map((r) => r.files[0].made?.session), ['s1', undefined], 'an asset knows its session wherever it is');
  });

  test('one run per result, or one for all where the model counts itself', async () => {
    const k = kit();
    const four = await k.press(NANO, { values: { count: '4' } });
    await k.work();
    assert.equal(k.wiro.sent.length, 4);
    const made = await k.get(four.id);
    assert.deepEqual(made.files.map((f) => f.name), [1, 2, 3, 4].map((n) => `cat-red-chair-${n}`));
    assert.ok(Math.abs(made.job.actualUsd! - 0.2) < 1e-9);
    await k.press(GPT, { values: { count: '4' } });
    await k.work();
    assert.equal(k.wiro.sent.length, 5);
    assert.equal(k.wiro.sent[4].input.samples, 4);
  });

  test('some failing leaves the others, at their price', async () => {
    const k = kit();
    k.wiro.tasks.set('1', { ...DONE, state: 'failed', chargedUsd: 0, error: 'flagged by safety' });
    const job = await k.press(NANO, { values: { count: '2' } });
    await k.work();
    const { job: done, files } = await k.get(job.id);
    assert.equal(done.state, 'succeeded');
    assert.equal(files.length, 1);
    assert.equal(done.actualUsd, 0.05);
  });

  test('a blocked prompt fails, and costs nothing because wiro says so', async () => {
    const k = kit();
    k.wiro.tasks.set('1', { ...DONE, state: 'failed', chargedUsd: 0, error: 'flagged by safety' });
    const job = await k.press();
    await k.work();
    const done = (await k.get(job.id)).job;
    assert.deepEqual([done.state, done.error?.code, done.actualUsd], ['failed', 'safety', 0]);
  });

  test('a restart takes a running job up by its id', async () => {
    const k = kit();
    k.wiro.tasks.set('1', WAITING);
    const job = await k.press();
    await k.work(2);
    assert.equal((await k.get(job.id)).job.state, 'running');
    k.wiro.tasks.delete('1');
    await k.work(4, 4_000, k.make());
    assert.equal((await k.get(job.id)).job.state, 'succeeded');
    assert.equal(k.wiro.sent.length, 1);
  });

  /** Resolves once `is` holds. */
  const until = async (is: () => Promise<boolean> | boolean) => {
    for (let i = 0; i < 200 && !(await is()); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(await is());
  };

  test('a server told to go lets go of a running job, and the next one goes on at once', async () => {
    const k = kit();
    const job = await k.press();
    await k.work(1);
    // wiro takes its time to answer, for longer than the server has.
    let asked = false;
    const { task } = k.wiro;
    k.wiro.task = () => {
      asked = true;
      return new Promise(() => {});
    };
    const stop = k.make().start();
    await until(() => asked);
    assert.ok((await k.tasks(job.id))[0].claimedUntil, 'held while it is worked on');
    await stop(50);
    k.wiro.task = task;
    assert.equal((await k.tasks(job.id))[0].claimedUntil, null);
    await k.work(3);
    assert.equal((await k.get(job.id)).job.state, 'succeeded');
    assert.equal(k.wiro.sent.length, 1);
  });

  test('one being sent is waited for, and if that takes too long it is held, and never sent again', async () => {
    const k = kit();
    const { submit } = k.wiro;
    let answer = () => {};
    k.wiro.submit = async (...args) => {
      const id = await submit(...args);
      await new Promise<void>((r) => (answer = r));
      return id;
    };
    const first = await k.press();
    let stop = k.make().start();
    await until(() => k.wiro.sent.length === 1);
    const stopping = stop(5_000);
    answer();
    await stopping;
    const [sent] = await k.tasks(first.id);
    assert.deepEqual([sent.status, sent.claimedUntil], ['running', null], 'its answer was still heard');

    const second = await k.press();
    k.wiro.tasks.set('1', WAITING);
    stop = k.make().start();
    await until(() => k.wiro.sent.length === 2);
    await stop(50);
    const [held] = await k.tasks(second.id);
    assert.equal(held.status, 'submitting');
    assert.ok(held.claimedUntil);
    k.wiro.submit = submit;
    await k.work(4);
    assert.equal(k.wiro.sent.length, 2);
  });

  test('a submit that never said how it went is not sent again, and ends as lost', async () => {
    const k = kit();
    k.wiro.refuse.push(new WiroError('socket hang up', 'unknown', null));
    const job = await k.press();
    await k.work();
    assert.equal((await k.tasks(job.id))[0].status, 'submitting');
    k.clock.at += LOST_AFTER_MS;
    await k.work(1, 0, k.make());
    const done = (await k.get(job.id)).job;
    assert.deepEqual([done.state, done.actualUsd], ['lost', null]);
    assert.equal(k.wiro.sent.length, 1);
    assert.ok((await monthSpend(prisma, k.user, k.clock.at)) > 0, 'it may have been charged, so it counts');
  });

  test('a crash between marking and sending leaves the same', async () => {
    const k = kit();
    const job = await k.press();
    const [task] = await k.tasks(job.id);
    await prisma.genTask.update({ where: { id: task.id }, data: { status: 'submitting', submitNonce: randomUUID(), submittedAt: new Date(k.clock.at), nextAt: new Date(k.clock.at + LOST_AFTER_MS), claimedUntil: new Date(k.clock.at + 60_000) } });
    await k.work(3);
    k.clock.at += LOST_AFTER_MS;
    await k.work(1);
    assert.equal((await k.get(job.id)).job.state, 'lost');
    assert.equal(k.wiro.sent.length, 0);
  });

  test('a busy wiro is asked again later', async () => {
    const k = kit();
    k.wiro.refuse.push(new WiroError('Too many requests', 'busy', null), new WiroError('Too many requests', 'busy', null));
    const job = await k.press();
    await k.work(1);
    assert.equal((await k.get(job.id)).job.state, 'queued');
    await k.work(8, 6_000);
    assert.equal((await k.get(job.id)).job.state, 'succeeded');
    assert.equal(k.wiro.sent.length, 3);
  });

  const full = (n: number) => new WiroError(`You have reached your concurrent task limit. With your current balance of $${n}0.00, you can run up to ${n} tasks at the same time. Add funds to increase your limit.`, 'busy', 96);

  test('what our account has no room for waits here as queued, oldest first, and is not sent to be refused', async () => {
    const k = kit();
    for (let i = 1; i <= 9; i++) k.wiro.tasks.set(String(i), WAITING);
    k.wiro.refuse.push(null, null, full(2));
    const jobs: Awaited<ReturnType<typeof k.press>>[] = [];
    for (let i = 0; i < 6; i++) {
      jobs.push(await k.press(NANO, { prompt: `cat ${i}` }));
      k.clock.at += 10;
      if (i < 3) await k.jobs.tick();
    }
    const states = async () => Promise.all(jobs.map(async (j) => (await k.get(j.id)).job.state));
    assert.deepEqual(await states(), ['running', 'running', 'queued', 'queued', 'queued', 'queued']);
    // Past the half hour a busy model is given, and still none is lost or sent for nothing.
    await k.work(8, 60_000);
    assert.deepEqual([k.wiro.sent.length, (await states()).filter((s) => s === 'queued').length], [3, 4]);
    assert.deepEqual([!!(await k.get(jobs[0].id)).job.startedAt, (await k.get(jobs[5].id)).job.startedAt], [true, undefined]);
    for (let i = 1; i <= 20; i++) k.wiro.tasks.set(String(i), DONE);
    await k.work(20);
    assert.deepEqual(await states(), Array(6).fill('succeeded'));
    // Two places: those of a pair go side by side.
    const order = k.wiro.sent.slice(3).map((s) => String(s.input.prompt).slice(-1));
    assert.deepEqual([order.slice(0, 2).sort(), order.slice(2).sort()], [['2', '3'], ['4', '5']], 'in the order they were asked for');
  });

  test('one of several places is taken by one, and more room is found once there is more', async () => {
    const k = kit();
    k.wiro.refuse.push(full(1));
    const first = await k.press(NANO, { values: { count: '4' } });
    for (let i = 1; i <= 30; i++) k.wiro.tasks.set(String(i), WAITING);
    await k.work(3);
    assert.equal(k.wiro.sent.length, 2, 'four at once, one place');
    assert.equal((await k.get(first.id)).job.state, 'running');
    k.clock.at += 11 * 60_000 - 12_000;
    // Looked at again before it would be stopped for taking too long.
    await prisma.genTask.updateMany({ where: { jobId: first.id, status: 'running' }, data: { submittedAt: new Date(k.clock.at) } });
    await k.work(6);
    assert.equal(k.wiro.sent.length, 5, 'topped up since: they all go');
  });

  test('a refusal that names no number holds everything for a moment', async () => {
    const k = kit();
    k.wiro.refuse.push(new WiroError('Runs you cancelled are still finishing and will be charged about $34.12 when they end.', 'busy', 96));
    const job = await k.press();
    await k.work(5, 4_000);
    assert.equal(k.wiro.sent.length, 1);
    await k.work(8, 4_000);
    assert.equal((await k.get(job.id)).job.state, 'succeeded');
  });

  test('a clear refusal ends it, uncharged', async () => {
    const k = kit();
    k.wiro.refuse.push(new WiroError('Insufficient balance', 'refused', 97));
    const job = await k.press();
    await k.work(2);
    const done = (await k.get(job.id)).job;
    assert.deepEqual([done.state, done.actualUsd], ['failed', 0]);
    assert.equal(k.wiro.sent.length, 1);
  });

  test('two workers never take the same task', async () => {
    const k = kit();
    const job = await k.press(NANO, { values: { count: '4' } });
    await Promise.all([k.jobs.tick(), k.make().tick(), k.make().tick()]);
    assert.equal(k.wiro.sent.length, 4);
    assert.equal((await k.tasks(job.id)).filter((t) => t.status === 'running').length, 4);
  });

  test('the same press twice is one job', async () => {
    const k = kit();
    const req = { clientKey: randomUUID(), draft: await k.draft(NANO) };
    const [a, b] = await Promise.all([k.jobs.submit(k.user, 50, req), k.jobs.submit(k.user, 50, req)]);
    const c = await k.jobs.submit(k.user, 0, req);
    assert.deepEqual([b.id, c.id], [a.id, a.id]);
    assert.equal(await prisma.genJob.count({ where: { userId: k.user } }), 1);
  });

  test('two presses at once cannot both pass the cap', async () => {
    const k = kit();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => k.press(NANO, {}, 0.15)));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2, 'two at $0.067 fit under $0.15');
    const no = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.equal(no.reason.status, 402);
  });

  test('refuses what cannot run', async () => {
    const k = kit();
    const status = (p: Promise<unknown>) => p.then(() => 200, (e: { status?: number }) => e.status);
    assert.equal(await status(k.press(NANO, { prompt: ' ' })), 400);
    assert.equal(await status(k.press('topaz/image-upscale')), 400);
    assert.equal(await status(k.jobs.submit(k.user, 50, { clientKey: 'x', draft: { model: 'who/knows' } })), 400);
    assert.equal(await status(k.jobs.submit(k.user, 50, { draft: await k.draft(NANO) })), 400);
  });

  test('works only from the user’s own pictures, at the rows’ shape', async () => {
    const [mine, theirs] = [kit(), kit()];
    await theirs.press();
    await theirs.work();
    const [foreign] = await prisma.asset.findMany({ where: { userId: theirs.user } });
    await assert.rejects(mine.press(NANO, { refs: [{ id: foreign.id, name: 'mine, honest' }] }), /no longer in Assets/);
    await mine.press();
    await mine.work();
    const [own] = await prisma.asset.findMany({ where: { userId: mine.user } });
    const job = await mine.press(GPT, { refs: [{ id: own.id, name: 'x', ratio: 0.1 }], values: { aspect: 'auto' } });
    assert.equal(job.draft.refs[0].name, own.name);
    await mine.work(1);
    const { input } = mine.wiro.sent.at(-1)!;
    assert.deepEqual(input.inputImage, [`https://files.test/${own.r2Key}`]);
    assert.equal(input.ratio, '16:9', 'Auto, on a model without one, is the ratio nearest the picture’s');
  });

  test('an image sends a split model’s run to its other half', async () => {
    const k = kit();
    await k.press();
    await k.work();
    const [own] = await prisma.asset.findMany({ where: { userId: k.user } });
    await k.press('qwen/qwen-image', { refs: [{ id: own.id, name: 'x' }] });
    await k.work(1);
    assert.equal(k.wiro.sent.at(-1)!.slug, 'qwen/qwen-image-edit');
  });

  test('a clip from a picture, a clip and a sound: each its own file, named the provider’s way', async () => {
    const k = kit();
    const asset = (id: string, kind: string, more: object = {}) =>
      prisma.asset.create({ data: { id: `${k.user}-${id}`, userId: k.user, name: id, r2Key: `k/${id}`, kind, mime: 'x/y', bytes: 1, ...more } });
    const [face, move, voice] = [await asset('face', 'image'), await asset('move', 'video', { posterKey: 'k/move.poster', durationS: 6 }), await asset('voice', 'audio', { durationS: 3 })];
    // What a client says they are is not taken for it.
    const refs = [face, move, voice].map((a) => ({ id: a.id, name: 'x' }));
    const job = await k.press('klingai/kling-v4', { prompt: '@Image 1 moves as in @Video 1 and speaks with @audio 1.', refs: refs.map((r, i) => (i ? { ...r, kind: (['video', 'audio'] as const)[i - 1] } : r)) });
    assert.deepEqual(job.draft.refs.map((r) => [r.name, r.kind, r.seconds]), [['face', undefined, undefined], ['move', 'video', 6], ['voice', 'audio', 3]]);
    assert.equal(job.draft.prompt, '@Image 1 moves as in @Video 1 and speaks with @audio 1.', 'kept as it was written');
    await k.work(1);
    const { slug, input } = k.wiro.sent.at(-1)!;
    assert.equal(slug, 'klingai/kling-v4-reference');
    assert.equal(input.prompt, '@image_1 moves as in @video_1 and speaks with @voice_1.');
    assert.deepEqual([input.inputImageReference, input.inputVideo, input.inputAll], [['https://files.test/k/face'], ['https://files.test/k/move'], ['https://files.test/k/voice']]);

    // On a model that takes pictures alone, a clip is its first frame, and a sound is refused.
    await k.press(NANO, { prompt: 'as in @Image 1', refs: [{ id: move.id, name: 'x', kind: 'video' }] });
    await k.work(1);
    assert.deepEqual(k.wiro.sent.at(-1)!.input.inputImage, ['https://files.test/k/move.poster']);
    assert.equal(k.wiro.sent.at(-1)!.input.prompt, 'as in image 1');
    await assert.rejects(k.press(NANO, { refs: [{ id: voice.id, name: 'x' }] }), /cannot work from voice/);

    // 3D is how it stands at rest, once somebody has drawn it.
    const tree = await asset('tree', '3d', { posterKey: 'k/tree.drawn.webp', width: 1600, height: 800 });
    const seen = await k.press(NANO, { prompt: '@Image 1 in snow', refs: [{ id: tree.id, name: 'x' }] });
    assert.deepEqual(seen.draft.refs.map((r) => [r.name, r.kind, r.ratio]), [['tree', undefined, 2]]);
    await k.work(1);
    assert.deepEqual(k.wiro.sent.at(-1)!.input.inputImage, ['https://files.test/k/tree.drawn.webp']);
    await assert.rejects(k.press(NANO, { refs: [{ id: (await asset('unseen', '3d')).id, name: 'x' }] }), /has no picture to work from/);
  });

  test('a read key opens its own job and no other', async () => {
    const k = kit();
    const [one, two] = ['a', 'b'].map((c) => c.repeat(43));
    const a = await k.press(NANO, {}, 50, { readKey: one });
    const b = await k.press(NANO, {}, 50, { readKey: two });
    assert.equal((await k.jobs.byReadKey(one))?.id, a.id);
    assert.equal((await k.jobs.byReadKey(two))?.id, b.id);
    assert.equal(await k.jobs.byReadKey('c'.repeat(43)), null);
    const row = await prisma.genJob.findUnique({ where: { id: a.id } });
    assert.notEqual(row?.readKeyHash, one, 'only its hash is kept');
    await assert.rejects(k.press(NANO, {}, 50, { readKey: 'short' }));
  });

  test('too long, and it is stopped', async () => {
    const k = kit();
    k.wiro.tasks.set('1', WAITING);
    const job = await k.press();
    await k.work(2);
    k.clock.at += 11 * 60_000;
    await k.work(1);
    assert.equal(k.wiro.stopped.length, 1);
    k.wiro.tasks.set('1', { ...DONE, state: 'canceled', chargedUsd: 0 });
    await k.work(2);
    const done = (await k.get(job.id)).job;
    assert.deepEqual([done.state, done.error?.code, done.actualUsd], ['failed', 'timeout', 0]);
  });

  test('cancelled: what was not sent ends at once, what runs when wiro confirms it', async () => {
    const k = kit();
    const unsent = await k.press();
    const gone = await k.jobs.cancel(k.user, unsent.id);
    assert.deepEqual([gone.state, gone.actualUsd], ['canceled', 0]);
    k.wiro.tasks.set('1', WAITING);
    const job = await k.press();
    await k.work(1);
    assert.equal((await k.jobs.cancel(k.user, job.id)).state, 'running');
    await k.work(1, 2_000);
    k.wiro.tasks.set('1', { ...DONE, state: 'canceled', chargedUsd: 0 });
    await k.work(1);
    const done = (await k.get(job.id)).job;
    assert.deepEqual([done.state, done.actualUsd], ['canceled', 0]);
    await assert.rejects(k.jobs.cancel(newUser(), job.id), /gone/);
  });

  test('never confirmed, a cancel promises nothing about the cost', async () => {
    const k = kit();
    k.wiro.tasks.set('1', WAITING);
    const job = await k.press();
    await k.work(1);
    await k.jobs.cancel(k.user, job.id);
    await k.work(3, 61_000);
    const done = (await k.get(job.id)).job;
    assert.deepEqual([done.state, done.actualUsd], ['canceled', null]);
  });

  test('a guest sees a session’s run only while a share of it is live', async () => {
    const [owner, guest, session, deviceId] = [newUser(), newUser(), randomUUID(), randomUUID()];
    await prisma.device.create({ data: { id: deviceId, userId: owner, name: 'x', secretHash: 'x' } });
    const share = { deviceId, userId: guest, sessionId: session };
    await prisma.sessionShare.create({ data: { ...share, ownerId: owner, caps: {} } });
    assert.equal(await guestSeesSession(prisma, owner, session, guest), true);
    assert.equal(await guestSeesSession(prisma, owner, randomUUID(), guest), false);
    assert.equal(await guestSeesSession(prisma, owner, 'not-a-uuid', guest), false);
    assert.equal(await guestSeesSession(prisma, newUser(), session, guest), false);
    await prisma.sessionShare.updateMany({ where: share, data: { revokedAt: new Date() } });
    assert.equal(await guestSeesSession(prisma, owner, session, guest), false);
    await prisma.sessionShare.deleteMany({ where: share });
    await prisma.device.delete({ where: { id: deviceId } });
  });

  describe('at fal', () => {
    const KREA = 'krea/krea-3';

    test('a run is followed where its job says, and booked at its estimate', async () => {
      const k = kit();
      const job = await k.press(KREA, { values: { count: '2', resolution: '2k' } });
      assert.equal((await prisma.genJob.findUnique({ where: { id: job.id } }))!.provider, 'fal');
      await k.work(2);
      const { job: done, files } = await k.get(job.id);
      assert.deepEqual([done.state, files.length], ['succeeded', 2]);
      assert.ok(Math.abs(done.actualUsd! - 0.12) < 1e-9);
      assert.ok(Math.abs(files[0].made!.costUsd - 0.06) < 1e-9);
      assert.deepEqual([k.fal.sent.length, k.wiro.sent.length], [2, 0]);
      assert.equal(k.fal.sent[0].endpoint, 'krea/v3/text-to-image');
      assert.notEqual(k.fal.sent[0].input.seed, k.fal.sent[1].input.seed);
      assert.match((await k.tasks(job.id))[0].providerTaskId!, /^krea\/v3\/text-to-image#/);
      const other = await k.press(NANO);
      assert.equal((await prisma.genJob.findUnique({ where: { id: other.id } }))!.provider, 'wiro');
    });

    test('takes none of wiro’s places, and waits for none', async () => {
      const k = kit();
      for (let i = 1; i <= 9; i++) k.wiro.tasks.set(String(i), WAITING), k.fal.tasks.set(String(i), WAITING);
      // wiro has one place, and it is taken.
      k.wiro.refuse.push(null, full(1));
      await k.press();
      await k.work(1);
      const waits = await k.press();
      await k.work(2);
      assert.equal((await k.get(waits.id)).job.state, 'queued');
      const fal = await k.press(KREA, { values: { count: '4' } });
      await k.work(1);
      assert.equal(k.fal.sent.length, 4);
      assert.equal((await k.get(fal.id)).job.state, 'running');
      // The place comes free while fal's four still run.
      k.wiro.tasks.set('1', DONE);
      await k.work(4);
      assert.equal((await k.tasks(waits.id))[0].status, 'running');
    });

    test('annotations go on a drawn copy, the pictures in one list', async () => {
      const k = kit();
      const id = `${k.user}-desk`;
      k.files.kept.set('assets/desk.png', await sharp({ create: { width: 1500, height: 1000, channels: 3, background: '#888' } }).png().toBuffer());
      await prisma.asset.create({ data: { id, userId: k.user, name: 'desk', kind: 'image', mime: 'image/png', bytes: 1, width: 1500, height: 1000, r2Key: 'assets/desk.png' } });
      const job = await k.press(KREA, { prompt: '', refs: [{ id, name: 'desk', marks: [{ id: 'm', kind: 'number', pts: [[0.5, 0.5]], comment: 'A red mug' }] }] });
      assert.equal(job.draft.refs[0].mp, 1.5);
      assert.ok(Math.abs(job.estimateUsd - 0.07) < 1e-9);
      await k.work(1);
      const { endpoint, input } = k.fal.sent[0];
      assert.equal(endpoint, 'krea/v3/edit');
      assert.equal((input.image_urls as string[]).length, 2);
      assert.deepEqual(input.image_size, { width: 1248, height: 832 });
      assert.match(String(input.prompt), /^Edit <image-1>\. <image-2> is the same picture/);
    });

    test('one whose model has moved to another provider is not sent there', async () => {
      const k = kit();
      const job = await k.press(NANO);
      await prisma.genJob.update({ where: { id: job.id }, data: { provider: 'fal' } });
      await k.work(1);
      k.clock.at += 31 * 60_000;
      await k.work(1);
      assert.deepEqual([k.fal.sent.length, k.wiro.sent.length], [0, 0]);
      assert.equal((await k.get(job.id)).job.state, 'failed');
    });
  });

  describe('annotated pictures', () => {
    const marks = [{ id: 'm', kind: 'number' as const, pts: [[0.5, 0.5]], comment: 'Take this away' }];
    /** A picture in the library, as an upload leaves it. */
    async function withPicture(k: ReturnType<typeof kit>, name = 'desk') {
      const id = `${k.user}-${name}`;
      const r2Key = `assets/${id}.png`;
      k.files.kept.set(r2Key, await sharp({ create: { width: 60, height: 40, channels: 3, background: '#888' } }).png().toBuffer());
      await prisma.asset.create({ data: { id, userId: k.user, name, kind: 'image', mime: 'image/png', bytes: 1, width: 60, height: 40, r2Key } });
      return { id, name };
    }
    const drawn = (k: ReturnType<typeof kit>) => [...k.files.kept.keys()].filter((key) => key.startsWith('runs/'));

    test('go with a drawn copy beside them, kept until the run has ended', async () => {
      const k = kit();
      const ref = await withPicture(k);
      k.wiro.tasks.set('1', WAITING);
      const job = await k.press(NANO, { prompt: '', refs: [{ ...ref, marks }] });
      assert.deepEqual(job.draft.refs[0].marks, marks, 'Edit settings and Run again have them');
      assert.equal(drawn(k).length, 1, 'drawn before anything is sent');
      await k.work(2);
      const { inputImage, prompt } = k.wiro.sent[0].input as { inputImage: string[]; prompt: string };
      assert.deepEqual(inputImage, [`https://files.test/assets/${ref.id}.png`, `https://files.test/${drawn(k)[0]}`]);
      assert.match(prompt, /1\. Take this away/);
      assert.match(prompt, /Never draw the annotations/);
      k.wiro.tasks.delete('1');
      await k.work();
      assert.equal((await k.get(job.id)).job.state, 'succeeded');
      assert.deepEqual(drawn(k), []);
      assert.equal(await prisma.asset.count({ where: { userId: k.user } }), 2, 'the picture and the result: the copy is no asset');
    });

    test('go on the sheet of a model that has one', async () => {
      const k = kit();
      const job = await k.press(GPT, { refs: [{ ...(await withPicture(k)), marks }] });
      await k.work(1);
      const { inputImage, inputImageMarkup } = k.wiro.sent[0].input as Record<string, string[]>;
      assert.equal(inputImage.length, 1);
      assert.deepEqual(inputImageMarkup, [`https://files.test/runs/${encodeURIComponent(k.user)}/${job.id}/0-marks.png`]);
    });

    test('leave no copy behind when a run is refused or stopped', async () => {
      const k = kit();
      const ref = await withPicture(k);
      await assert.rejects(k.press(NANO, { refs: [{ ...ref, marks }] }, 0.001), /limit/);
      assert.deepEqual(drawn(k), []);
      const job = await k.press(NANO, { refs: [{ ...ref, marks }] });
      assert.equal(drawn(k).length, 1);
      await k.jobs.cancel(k.user, job.id);
      assert.deepEqual(drawn(k), []);
    });

    test('are not paid for when they cannot be drawn', async () => {
      const k = kit();
      const ref = await withPicture(k);
      k.files.kept.set(`assets/${ref.id}.png`, Buffer.from('broken'));
      await assert.rejects(k.press(NANO, { refs: [{ ...ref, marks }] }), /could not be drawn/);
      assert.equal(await prisma.genJob.count({ where: { userId: k.user } }), 0);
    });
  });
});
