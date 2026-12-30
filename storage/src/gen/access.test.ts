import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { capFromEnv, createAccess, grantOf } from './access.ts';
import { genRoutes } from './routes.ts';
import { fixtureCatalog } from './testKit.ts';

describe('who has Gen AI', () => {
  test('only publicMetadata.genAi === true switches it on', () => {
    for (const user of [null, {}, { publicMetadata: {} }, { publicMetadata: { genAi: 'true' } }, { publicMetadata: { genAi: 1 } }, { publicMetadata: { genAi: false } }]) {
      assert.equal(grantOf(user, 50).enabled, false, JSON.stringify(user));
    }
    assert.deepEqual(grantOf({ publicMetadata: { genAi: true } }, 50), { enabled: true, capUsd: 50, models: [] });
  });

  test('unsafeMetadata, which a user writes, gives no flag, cap or model', () => {
    const user = { publicMetadata: {}, unsafeMetadata: { genAi: true, genAiCapUsd: 9999, genAiModels: ['a/b'] } };
    assert.equal(grantOf(user, 50).enabled, false);
    assert.deepEqual(grantOf({ ...user, publicMetadata: { genAi: true } }, 50), { enabled: true, capUsd: 50, models: [] });
  });

  test('restricted models are granted by a list of slugs, and only with the flag', () => {
    const models = (genAiModels: unknown, genAi = true) => grantOf({ publicMetadata: { genAi, genAiModels } }, 50).models;
    assert.deepEqual(models(['a/b', 7, null]), ['a/b']);
    for (const bad of [undefined, null, true, 'a/b', { 0: 'a/b' }]) assert.deepEqual(models(bad), []);
    assert.deepEqual(models(['a/b'], false), []);
  });

  test('the cap is the override when it is an amount, zero included', () => {
    const cap = (genAiCapUsd: unknown) => grantOf({ publicMetadata: { genAi: true, genAiCapUsd } }, 50).capUsd;
    assert.equal(cap(5), 5);
    assert.equal(cap(0), 0);
    for (const bad of [-1, '100', NaN, Infinity, null]) assert.equal(cap(bad), 50);
    assert.equal(capFromEnv(undefined), 50);
    assert.equal(capFromEnv('lots'), 50);
    assert.equal(capFromEnv('12.5'), 12.5);
  });

  test('a failed lookup means off, and is not remembered', async () => {
    let down = true;
    let calls = 0;
    let at = 0;
    const access = createAccess({
      now: () => at,
      getUser: async () => {
        calls++;
        if (down) throw new Error('clerk is away');
        return { publicMetadata: { genAi: true } };
      },
    });
    assert.equal((await access.of('u')).enabled, false);
    down = false;
    assert.equal((await access.of('u')).enabled, true);
    await access.of('u');
    assert.equal(calls, 2, 'a real answer is kept');
    at = 61_000;
    await access.of('u');
    assert.equal(calls, 3, 'and only for a short while');
  });
});

describe('the routes without the flag', () => {
  let base = '';
  let close = () => {};
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      genRoutes({
        prisma: {} as never,
        access: { of: async () => ({ enabled: false, capUsd: 0, models: [] }) },
        catalog: fixtureCatalog(),
        library: null, scenes: null,
        jobs: null,
        canRun: true,
        userIdOf: () => 'someone',
      }),
    );
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => void server.close();
  });
  after(() => close());

  test('what makes something answers 403', async () => {
    const routes: [string, string][] = [
      ['GET', '/gen/models'],
      ['GET', '/gen/models/google/nano-banana-2'],
      ['POST', '/gen/jobs'],
    ];
    for (const [method, path] of routes) assert.equal((await fetch(base + path, { method })).status, 403, `${method} ${path}`);
  });

  test('the library is let through, and so are the runs one has had', async () => {
    const routes: [string, string][] = [
      ['GET', '/gen/jobs'],
      ['GET', '/gen/jobs/x'],
      ['DELETE', '/gen/jobs/x'],
      ['PATCH', '/gen/sessions'],
      ['GET', '/assets'],
      ['PATCH', '/assets'],
      ['POST', '/assets/upload?name=x'],
      ['GET', '/assets/x'],
      ['GET', '/assets/x/download'],
      ['GET', '/assets/x/data'],
      ['GET', '/assets/x/frames'],
      ['GET', '/assets/x/speech'],
      ['POST', '/assets/x/scrub'],
      ['PATCH', '/assets/x'],
      ['POST', '/asset-folders'],
      ['PATCH', '/asset-folders/x'],
      ['DELETE', '/asset-folders/x'],
      ['POST', '/asset-tags'],
      ['PATCH', '/asset-tags/x'],
      ['DELETE', '/asset-tags/x'],
    ];
    // There is none on this server, which is what it says.
    for (const [method, path] of routes) assert.notEqual((await fetch(base + path, { method })).status, 403, `${method} ${path}`);
  });

  test('/gen/access says no, rather than failing', async () => {
    const res = await fetch(`${base}/gen/access`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { enabled: false, assets: false, spentUsd: 0, capUsd: 0 });
  });

  test('/gen/access offers the library where the server keeps files', async () => {
    const app = express();
    app.use(genRoutes({ prisma: {} as never, access: { of: async () => ({ enabled: false, capUsd: 0, models: [] }) }, catalog: fixtureCatalog(), library: {} as never, scenes: null, jobs: null, canRun: false, userIdOf: () => 'someone' }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/gen/access`);
      assert.deepEqual(await res.json(), { enabled: false, assets: true, spentUsd: 0, capUsd: 0 });
    } finally {
      server.close();
    }
  });
});

describe('a restricted model on the routes', () => {
  const SLUG = 'bytedance/seedream-5-5-uncensored-advanced';
  const OPEN = 'google/nano-banana-2';
  const submitted: string[] = [];
  let base = '';
  let close = () => {};
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(
      genRoutes({
        prisma: {} as never,
        access: { of: async (userId) => ({ enabled: true, capUsd: 50, models: userId === 'granted' ? [SLUG] : [] }) },
        catalog: fixtureCatalog(),
        library: null, scenes: null,
        jobs: { submit: async (userId: string, _cap: number, raw: { draft: { model: string } }) => void submitted.push(`${userId} ${raw.draft.model}`) } as never,
        canRun: true,
        userIdOf: (req) => String(req.header('x-user')),
      }),
    );
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => void server.close();
  });
  after(() => close());

  const get = (path: string, user: string) => fetch(base + path, { headers: { 'x-user': user } });
  const run = (model: string, user: string) =>
    fetch(`${base}/gen/jobs`, { method: 'POST', headers: { 'x-user': user, 'content-type': 'application/json' }, body: JSON.stringify({ draft: { model } }) });

  test('is listed and read only by a user granted it', async () => {
    const slugs = async (user: string) => ((await (await get('/gen/models', user)).json()) as { models: { slug: string }[] }).models.map((m) => m.slug);
    const [granted, other] = [await slugs('granted'), await slugs('other')];
    assert.ok(granted.includes(SLUG));
    assert.deepEqual(other, granted.filter((s) => s !== SLUG));
    assert.equal((await get(`/gen/models/${SLUG}`, 'granted')).status, 200);
    assert.equal((await get(`/gen/models/${SLUG}`, 'other')).status, 404);
  });

  test('runs only for a user granted it, asked for by name too', async () => {
    assert.equal((await run(SLUG, 'other')).status, 400);
    assert.deepEqual(submitted, []);
    assert.equal((await run(SLUG, 'granted')).status, 200);
    assert.equal((await run(OPEN, 'other')).status, 200);
    assert.deepEqual(submitted, [`granted ${SLUG}`, `other ${OPEN}`]);
  });
});
