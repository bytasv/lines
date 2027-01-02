import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import sharp from 'sharp';
import type { PrismaClient } from '@prisma/client';
import type { KubiScene } from '../../../shared/kubiDesign.ts';
import { createLibrary } from './assets.ts';
import { createJobs } from './jobs.ts';
import { composeScene, readGlb } from './glb.ts';
import { readMedia, turnOf } from './media.ts';
import { createProviders } from './providers.ts';
import { createScenes } from './scenes.ts';
import { fakeFal, fakeWiro, fixtureCatalog, forget, memoryFiles, newUser, skipDb, testPrisma } from './testKit.ts';

/** 3D in the library: scenes the agent builds in Kubi, a `.glb` brought in, and their pictures. */

const box = (color: string): KubiScene => ({ objects: [{ id: 'a', name: 'Box', kind: 'box', position: [0, 0, 0], rotation: [0, 0, 0], size: [1, 1, 1], color }], view: 'corner', grid: true });
/** Two model files, a box of its colour each. */
const FILES: Record<string, Buffer> = { 'https://cdn.kubi.test/oak.glb': composeScene(box('#805030'), new Map()), 'https://cdn.kubi.test/pine.glb': composeScene(box('#305030'), new Map()) };
const [OAK, PINE] = Object.keys(FILES);
const serve = (async (url: URL) => (FILES[url.href] ? new Response(new Uint8Array(FILES[url.href])) : new Response('', { status: 404 }))) as unknown as typeof fetch;
const scene = (...srcs: string[]): KubiScene => ({
  objects: srcs.map((src, i) => ({ id: `o${i}`, name: `Tree ${i}`, kind: 'model' as const, src, position: [i * 2, 0, 0], rotation: [0, 0, 0], size: [1, 1, 1] })),
  view: 'front', background: '#F3F3F3', grid: true,
});
const ffmpeg = (() => {
  try {
    return execFileSync('ffmpeg', ['-version']).length > 0;
  } catch {
    return false;
  }
})();
const plain = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } });
/** As Kubi draws one: a line of words over each of four pictures, the first of them red. */
const sheet = await plain(1280, 1008, '#fff').composite([{ input: await plain(640, 480, '#f00').png().toBuffer(), left: 0, top: 24 }]).png().toBuffer();

describe('3D', { skip: skipDb }, () => {
  const prisma: PrismaClient = skipDb ? (null as never) : testPrisma();
  const users: string[] = [];
  after(async () => {
    await forget(prisma, users);
    await prisma.$disconnect();
  });
  const kit = () => {
    const files = memoryFiles();
    const library = createLibrary({ prisma, files });
    const scenes = createScenes({ prisma, files, library, fetch: serve });
    const me = newUser();
    users.push(me);
    const keep = (of: KubiScene, over: object = {}) => scenes.keep(me, { project: 'p1', node: 'n1', name: 'Two trees', scene: of, turn: 't1', session: { id: 's1', name: 'Garden' }, ...over });
    const all = async () => (await library.list(me)).assets;
    return { files, library, scenes, me, keep, all };
  };

  test('a scene is one asset of its session, with what it is made of beside it', async () => {
    const k = kit();
    const id = await k.keep(scene(OAK, PINE, OAK), { picture: sheet.toString('base64') });
    const { assets, folders } = await k.library.list(k.me);
    const [a] = assets;
    assert.deepEqual([assets.length, a.id, a.name, a.kind, a.width, a.height, a.scrub], [1, id, 'Two trees', '3d', 640, 480, undefined]);
    assert.deepEqual([a.made?.session, a.made?.costUsd, a.made?.view.model, folders.find((f) => f.id === a.folder)?.name], ['s1', 0, 'Kubi', 'Garden']);
    const poster = (await prisma.asset.findUnique({ where: { id } }))!.posterKey!;
    const { dominant } = await sharp(k.files.kept.get(poster)).stats();
    assert.ok(dominant.r > 200 && dominant.g < 60, 'the first of the four pictures, without its words');
    assert.equal(readGlb(await k.files.get(new URL(a.url).pathname.slice(1))).json.scenes![0].nodes!.length, 3);
    const apart = await k.scenes.parts(k.me, id);
    assert.deepEqual([apart.scene?.objects.length, Object.keys(apart.models).length, apart.scene?.view], [3, 2, 'front']);
    assert.ok(apart.scene!.objects.every((o) => apart.models[o.src!]));
    assert.deepEqual(await k.scenes.sides(k.me, id), sheet);
    assert.match(await k.library.download(k.me, id), /as=Two trees\.glb$/);
  });

  test('it is kept up to date, and once a model has left it, that one stays', async () => {
    const k = kit();
    const first = await k.keep(scene(OAK));
    const before = (await k.all())[0].url;
    // While the agent is at it, one try after another is the same asset.
    assert.equal(await k.keep(scene(PINE)), first);
    assert.notEqual((await k.all())[0].url, before, 'a changed file has an address of its own');
    const left = [...k.files.kept.keys()].map((key) => (key.includes('/models/') ? 'model' : key.replace(/^.*\.[0-9a-f]{16}/, '')));
    assert.deepEqual(left.sort(), ['.glb', '.scene.json', 'model', 'model'], 'the one before is gone, but for its model');
    // Later on it only grows, or moves about: still the same.
    assert.equal(await k.keep(scene(PINE, OAK), { turn: 't2', name: 'More trees' }), first);
    assert.deepEqual((await k.all()).map((a) => a.name), ['More trees']);
    // The pine is gone from it: the scene goes on as another.
    const second = await k.keep(scene(OAK), { turn: 't3', name: 'One tree' });
    assert.notEqual(second, first);
    assert.deepEqual((await k.all()).map((a) => [a.id, a.name]), [[second, 'One tree'], [first, 'More trees']]);
    assert.equal(await k.keep(scene(OAK, OAK), { turn: 't4' }), second);
    // Another design's, or another layer's, is another.
    assert.notEqual(await k.keep(scene(OAK), { node: 'n2' }), second);
    assert.notEqual(await k.keep(scene(OAK), { project: 'p2' }), second);
  });

  test('a name the user gave it stays; deleted, it is not brought back', async () => {
    const k = kit();
    const id = await k.keep(scene(OAK));
    await k.library.rename(k.me, id, { name: 'My oak' });
    await k.keep(scene(OAK), { name: 'Oak, second try' });
    assert.deepEqual((await k.all()).map((a) => a.name), ['My oak']);
    await k.library.change(k.me, { ids: [id], deleted: true });
    assert.notEqual(await k.keep(scene(OAK)), id);
    assert.equal((await k.all()).length, 1);
  });

  test('what is no scene, or has a model that cannot be read, changes nothing', async () => {
    const k = kit();
    await k.keep(scene(OAK));
    for (const wrong of [{ scene: { objects: [] } }, { scene: 'no' }, { node: '' }]) await assert.rejects(k.keep(scene(OAK), wrong), /not a 3D scene/);
    await assert.rejects(k.keep(scene('https://cdn.kubi.test/gone.glb')), /could not be read/);
    await assert.rejects(k.keep(scene('http://127.0.0.1/x.glb')), /could not be read/);
    assert.equal((await k.scenes.parts(k.me, (await k.all())[0].id)).scene?.objects.length, 1);
    await assert.rejects(k.scenes.parts(newUser(), (await k.all())[0].id), /gone/);
  });

  test('it is no run: not listed among them, and nothing starts it', async () => {
    const k = kit();
    await k.keep(scene(OAK));
    const wiro = fakeWiro();
    const jobs = createJobs({ prisma, providers: createProviders({ wiro, fal: fakeFal() }), catalog: fixtureCatalog(), files: k.files });
    assert.deepEqual([await jobs.list(k.me, {}), await jobs.list(k.me, { sessionId: 's1' })], [[], []]);
    await jobs.tick();
    assert.equal(wiro.sent.length, 0);
  });

  test('one with light keeps it, and its first picture out of the three rows of its sheet', async () => {
    const k = kit();
    const lit: KubiScene = { ...scene(OAK), light: { hour: 21 }, objects: scene(OAK).objects.map((o) => ({ ...o, lamp: { lumens: 450, beam: 36 }, shade: true as const })) };
    const tall = await plain(1280, 1512, '#fff').composite([{ input: await plain(640, 480, '#f00').png().toBuffer(), left: 0, top: 24 }]).png().toBuffer();
    const id = await k.keep(lit, { picture: tall.toString('base64') });
    const [a] = await k.all();
    assert.deepEqual([a.width, a.height], [640, 480]);
    const kept = (await k.scenes.parts(k.me, id)).scene!;
    assert.deepEqual([kept.light, kept.objects[0].lamp, kept.objects[0].shade], [{ hour: 21 }, { lumens: 450, beam: 36 }, true]);
  });

  test('a browser draws it: then it can be turned on its thumbnail, and be a picture for a model', { skip: ffmpeg ? false : 'no ffmpeg' }, async () => {
    const k = kit();
    const a = await k.library.upload(k.me, FILES[OAK], { name: 'oak.glb' });
    assert.deepEqual([a.kind, a.mime, a.thumb, a.scrub, a.made], ['3d', 'model/gltf-binary', undefined, undefined, undefined]);
    await assert.rejects(k.library.frames(k.me, a.id), /Nobody has seen oak\.glb yet/);
    const file = path.basename(new URL(a.url).pathname);
    const around = await plain(96 * 3, 72 * 3, '#080').png().toBuffer();
    const front = await plain(1600, 1200, '#080').webp().toBuffer();
    await assert.rejects(k.scenes.drawn(k.me, a.id, around, { as: 'around', file: 'another.glb', columns: '3' }), /changed since/);
    await assert.rejects(k.scenes.drawn(k.me, a.id, around, { as: 'around', file, columns: '1' }), /could not be drawn/);
    await k.scenes.drawn(k.me, a.id, around, { as: 'around', file, columns: '3' });
    assert.equal((await k.library.get(k.me, a.id)).scrub, undefined, 'not before it is all there');
    await k.scenes.drawn(k.me, a.id, front, { as: 'front', file });
    const drawn = await k.library.get(k.me, a.id);
    assert.deepEqual([drawn.width, drawn.height, !!drawn.thumb, !!drawn.scrub], [1600, 1200, true, true]);
    assert.equal((await k.library.frames(k.me, a.id)).at.length > 1, true, 'and an agent sees it from all sides');
    const whole = await k.scenes.parts(k.me, a.id);
    assert.deepEqual([whole.scene, Object.keys(whole.models)], [null, ['whole']]);
    assert.ok((await k.library.data(k.me, a.id)).data.length > 0);
  });

  test('changed, it is Kubi’s picture again until it is drawn anew', { skip: ffmpeg ? false : 'no ffmpeg' }, async () => {
    const k = kit();
    const id = await k.keep(scene(OAK), { picture: sheet.toString('base64') });
    const file = path.basename(new URL((await k.all())[0].url).pathname);
    await k.scenes.drawn(k.me, id, await plain(288, 216, '#080').png().toBuffer(), { as: 'around', file, columns: '3' });
    await k.scenes.drawn(k.me, id, await plain(1600, 1200, '#080').png().toBuffer(), { as: 'front', file });
    assert.ok((await k.all())[0].scrub);
    await k.keep(scene(OAK, PINE), { picture: sheet.toString('base64') });
    assert.deepEqual([(await k.all())[0].scrub, (await k.all())[0].width], [undefined, 640]);
  });
});

test('a turn is as many moments as there are pictures', { skip: ffmpeg ? false : 'no ffmpeg' }, async () => {
  const clip = await turnOf(await plain(60 * 6, 40 * 6, '#fff').png().toBuffer(), 6);
  const media = await readMedia(clip!, { convert: false });
  assert.deepEqual([media.kind, media.width, media.height, media.seconds], ['video', 60, 40, 2.4]);
});

test('a broken model is refused with a reason', async () => {
  const cut = FILES[OAK].subarray(0, 40);
  await assert.rejects(readMedia(cut, { convert: false }), /not a 3D model/);
});
