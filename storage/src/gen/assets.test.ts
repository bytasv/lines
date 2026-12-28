import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, describe, test } from 'node:test';
import sharp from 'sharp';
import type { PrismaClient } from '@prisma/client';
import { fileOfAsset } from '../../../shared/genAi.ts';
import { createLibrary } from './assets.ts';
import { nameFrom } from './names.ts';
import { forget, memoryFiles, newUser, skipDb, testPrisma } from './testKit.ts';

test('a name is what the prompt is about', () => {
  assert.equal(nameFrom('Wide shot of a desert road at sunset, one car', 'x'), 'shot-desert-road');
  assert.equal(nameFrom('Saulėlydis virš jūros', 'x').split('-').length, 3);
  assert.equal(nameFrom('a the of', 'flux-2-pro'), 'flux-2-pro');
  assert.equal(nameFrom('@Image 1 dances like @Video 2 in the rain', 'x'), 'dances-like-rain');
});

const clip = (() => {
  try {
    return execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:duration=1:rate=10', '-c:v', 'libvpx', '-f', 'webm', '-']);
  } catch {
    return null;
  }
})();
const picture = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#000' } }).png().toBuffer();

describe('the library', { skip: skipDb }, () => {
  const prisma: PrismaClient = skipDb ? (null as never) : testPrisma();
  const files = memoryFiles();
  const lib = createLibrary({ prisma, files });
  const users: string[] = [];
  after(async () => {
    await forget(prisma, users);
    await prisma.$disconnect();
  });
  const user = () => (users.push(newUser()), users.at(-1)!);

  test('an upload, moved, renamed, starred and deleted', async () => {
    const me = user();
    const folder = await lib.addFolder(me, { name: 'Hero' });
    const a = await lib.upload(me, picture, { name: 'desk.png', folder: folder.id });
    assert.deepEqual([a.kind, a.width, a.folder, a.made], ['image', 30, folder.id, undefined]);
    await lib.change(me, { ids: [a.id], folder: null, starred: true });
    const b = await lib.rename(me, a.id, { name: '  desk\n two ' });
    assert.deepEqual([b.name, b.folder, b.starred], ['desk two', null, true]);
    assert.match(await lib.download(me, a.id), /as=desk two\.png$/);
    const file = await lib.data(me, a.id);
    assert.deepEqual([file.name, file.mime.startsWith('image/'), file.data.length > 0], ['desk two.png', true, true]);
    await lib.change(me, { ids: [a.id], deleted: true });
    assert.equal((await lib.list(me)).assets.length, 0);
    assert.ok((await prisma.asset.findUnique({ where: { id: a.id } }))?.deletedAt, 'the row stays');
    await assert.rejects(lib.get(me, a.id), /gone/);
  });

  test('a file an agent made is one asset of its session, however often it is added', async () => {
    const me = user();
    const about = { name: 'render.png', path: '/tmp/out/render.png', session: 's1', sessionName: 'Turnips', by: 'claude' };
    const [a, twice] = await Promise.all([lib.addMade(me, picture, about), lib.addMade(me, picture, about)]);
    assert.equal(twice.id, a.id);
    assert.deepEqual([a.made?.session, a.made?.draft.model, a.made?.view.model, a.made?.costUsd, fileOfAsset(a)], ['s1', 'agent/file', 'Claude', 0, '/tmp/out/render.png']);
    const { assets, folders } = await lib.list(me);
    assert.deepEqual([assets.length, folders.find((f) => f.id === a.folder)?.name], [1, 'Turnips']);
    await lib.change(me, { ids: [a.id], deleted: true });
    assert.equal((await lib.addMade(me, picture, about)).id, a.id, 'added again after it was deleted');
    assert.equal((await lib.list(me)).assets.length, 1);
    assert.notEqual((await lib.addMade(me, picture, { ...about, session: 's2' })).id, a.id);
    await assert.rejects(lib.addMade(me, Buffer.from('no picture at all'), about));
  });

  test('tags: on several at once, one spelling, and nobody else’s', async () => {
    const [me, other] = [user(), user()];
    const [a, b] = [await lib.upload(me, picture, { name: 'a' }), await lib.upload(me, picture, { name: 'b' })];
    await lib.change(me, { ids: [a.id, b.id], addTags: ['  Night ', '#night', 'desert road', '', 7] });
    await lib.change(me, { ids: [a.id], addTags: ['car'], removeTags: ['Night'] });
    const by = async (who: string) => Object.fromEntries((await lib.list(who)).assets.map((x) => [x.name, x.tags]));
    assert.deepEqual(await by(me), { a: ['car', 'desert road'], b: ['desert road', 'night'] });
    assert.deepEqual((await lib.get(me, a.id)).tags, ['car', 'desert road']);
    await lib.change(other, { ids: [a.id], addTags: ['mine'], removeTags: ['car'] });
    assert.deepEqual((await lib.get(me, a.id)).tags, ['car', 'desert road']);
    await lib.change(me, { ids: [b.id], addTags: Array.from({ length: 30 }, (_, i) => `t${i}`) });
    assert.equal((await lib.get(me, b.id)).tags!.length, 20);
  });

  test('a tag is there before anything has it, and is one thing on all that do', async () => {
    const [me, other] = [user(), user()];
    const [a, b] = [await lib.upload(me, picture, { name: 'a' }), await lib.upload(me, picture, { name: 'b' })];
    const named = async (who = me) => (await lib.list(who)).tags!.map((t) => `${t.name}${t.shown ? '*' : ''}`);
    const night = await lib.addTag(me, { name: ' #Night ', shown: true });
    assert.deepEqual([night.name, night.shown, await named()], ['night', true, ['night*']]);
    await assert.rejects(lib.addTag(me, { name: 'NIGHT' }), { status: 409 });
    await assert.rejects(lib.addTag(me, { name: ' # ' }), { status: 400 });
    const { tags } = await lib.change(me, { ids: [a.id, b.id], addTags: ['night', 'car'] });
    assert.deepEqual(tags!.map((t) => [t.name, t.shown]), [['car', false], ['night', true]], 'one that came with an asset is not in the sidebar');
    assert.deepEqual(await lib.change(me, { ids: [a.id], starred: true }), {}, 'nothing of tags where none changed');

    assert.equal((await lib.changeTag(me, night.id, { name: 'Late' })).name, 'late');
    assert.deepEqual((await lib.list(me)).assets.map((x) => x.tags), [['car', 'late'], ['car', 'late']]);
    await assert.rejects(lib.changeTag(me, night.id, { name: 'car' }), { status: 409 });
    assert.equal((await lib.changeTag(me, night.id, { shown: false })).shown, false);

    await assert.rejects(lib.changeTag(other, night.id, { name: 'mine' }), { status: 404 });
    await lib.removeTag(other, night.id);
    assert.deepEqual([await named(), await named(other)], [['car', 'late'], []]);
    await lib.removeTag(me, night.id);
    assert.deepEqual([(await lib.list(me)).assets.map((x) => x.tags), await named()], [[['car'], ['car']], ['car']]);
    await lib.change(me, { ids: [a.id, b.id], removeTags: ['car'] });
    assert.deepEqual(await named(), ['car'], 'it stays with nothing left on it');
  });

  test('thousands at once', async () => {
    const me = user();
    const ids = Array.from({ length: 4000 }, (_, i) => `${me}-${i}`);
    await prisma.asset.createMany({ data: ids.map((id) => ({ id, userId: me, name: id, kind: 'image', mime: 'image/webp', bytes: 1, r2Key: `${id}.webp` })) });
    await lib.change(me, { ids, addTags: ['night', 'car'] });
    const { assets } = await lib.list(me);
    assert.equal(assets.filter((a) => a.tags?.join() === 'car,night').length, 4000);
    await prisma.asset.deleteMany({ where: { userId: me } });
  });

  test('without the tables there are none, and the library is there', async () => {
    const missing = Object.assign(new Error('no table'), { code: 'P2021' });
    const none = new Proxy({}, { get: () => async () => Promise.reject(missing) });
    const old = createLibrary({ files, prisma: new Proxy(prisma, { get: (p, key) => (key === 'tag' || key === 'assetTag' ? none : Reflect.get(p, key)) }) as PrismaClient });
    const me = user();
    const a = await old.upload(me, picture, { name: 'a' });
    const { assets, tags } = await old.list(me);
    assert.deepEqual([assets[0].tags, tags], [undefined, []]);
    await old.change(me, { ids: [a.id], starred: true });
    await assert.rejects(old.change(me, { ids: [a.id], addTags: ['x'] }), { status: 503 });
    await assert.rejects(old.addTag(me, { name: 'x' }), { status: 503 });
  });

  test('a clip has its small copy beside it, made on asking where there is none', { skip: clip ? skipDb : 'no ffmpeg' }, async () => {
    const [me, other] = [user(), user()];
    const a = await lib.upload(me, clip!, { name: 'clip' });
    const key = [...files.kept.keys()].find((k) => k.endsWith('.scrub.mp4'))!;
    assert.equal(a.scrub, `https://files.test/${key}`);
    files.kept.delete(key);
    await assert.rejects(lib.makeScrub(other, a.id), /gone/);
    const reads = files.get;
    let read = 0;
    files.get = (k) => (read++, reads(k));
    await Promise.all([lib.makeScrub(me, a.id), lib.makeScrub(me, a.id)]);
    files.get = reads;
    assert.deepEqual([files.kept.has(key), read], [true, 1]);
    const seen = await lib.frames(me, a.id);
    assert.deepEqual([seen.columns, seen.at.length, Buffer.from(seen.data, 'base64').toString('hex', 0, 2)], [4, 12, 'ffd8']);
    await assert.rejects(lib.frames(other, a.id), /gone/);
    await assert.rejects(lib.speech(me, a.id), { status: 422 });
    const still = await lib.upload(me, picture, { name: 'still' });
    await assert.rejects(lib.frames(me, still.id), { status: 400 });
    await assert.rejects(lib.speech(me, still.id), { status: 400 });
    assert.equal(still.scrub, undefined);
    await assert.rejects(lib.makeScrub(me, still.id), { status: 400 });
  });

  test('nobody reaches another’s, by any route', async () => {
    const [me, other] = [user(), user()];
    const folder = await lib.addFolder(me, { name: 'Mine' });
    const a = await lib.upload(me, picture, { name: 'mine' });
    const theirs = await lib.upload(other, picture, { name: 'theirs' });
    for (const attempt of [
      () => lib.get(other, a.id),
      () => lib.download(other, a.id),
      () => lib.data(other, a.id),
      () => lib.rename(other, a.id, { name: 'x' }),
      () => lib.change(other, { ids: [theirs.id], folder: folder.id }),
      () => lib.upload(other, picture, { name: 'x', folder: folder.id }),
      () => lib.addFolder(other, { name: 'x', parent: folder.id }),
      () => lib.renameFolder(other, folder.id, { name: 'x' }),
      () => lib.removeFolder(other, folder.id),
    ])
      await assert.rejects(attempt, /gone/);
    // Among their own, one that is not theirs is left out.
    await lib.change(other, { ids: [a.id, theirs.id], starred: true, deleted: true });
    assert.deepEqual([(await lib.get(me, a.id)).starred, (await lib.list(other)).assets, (await lib.list(other)).folders], [false, [], []]);
  });

  test('several move, are starred and are deleted at once', async () => {
    const me = user();
    const folder = await lib.addFolder(me, { name: 'Ads' });
    const ids: string[] = [];
    for (const name of ['a', 'b', 'c']) ids.push((await lib.upload(me, picture, { name })).id);
    await lib.change(me, { ids: ids.slice(0, 2), folder: folder.id });
    await lib.change(me, { ids, starred: true });
    const said = async () => (await lib.list(me)).assets.map((x) => `${x.name} ${x.folder === folder.id} ${x.starred}`).sort();
    assert.deepEqual(await said(), ['a true true', 'b true true', 'c false true']);
    await assert.rejects(lib.change(me, { ids, folder: 'nowhere' }), /gone/);
    await lib.change(me, { ids: [ids[0], 'nothing', 7], deleted: true });
    assert.deepEqual(await said(), ['b true true', 'c false true']);
  });

  test('two folders of one name clash, at the top too, and two levels is the limit', async () => {
    const me = user();
    const top = await lib.addFolder(me, { name: 'Ads' });
    await assert.rejects(lib.addFolder(me, { name: 'Ads' }), { status: 409 });
    const inside = await lib.addFolder(me, { name: 'Ads', parent: top.id });
    await assert.rejects(lib.addFolder(me, { name: 'x', parent: inside.id }), { status: 400 });
    const other = await lib.addFolder(me, { name: 'Other' });
    await assert.rejects(lib.renameFolder(me, other.id, { name: 'Ads' }), { status: 409 });
  });

  test('deleting a folder moves what is in it up', async () => {
    const me = user();
    const top = await lib.addFolder(me, { name: 'Ads' });
    const same = await lib.addFolder(me, { name: 'Ads', parent: top.id });
    const taken = await lib.addFolder(me, { name: 'Other', parent: top.id });
    await lib.addFolder(me, { name: 'Other' });
    const deep = await lib.upload(me, picture, { name: 'deep', folder: same.id });
    const a = await lib.upload(me, picture, { name: 'a', folder: top.id });
    await lib.removeFolder(me, top.id);
    const { folders, assets } = await lib.list(me);
    assert.deepEqual(folders.find((f) => f.id === same.id), { id: same.id, name: 'Ads', parent: null });
    assert.deepEqual(folders.find((f) => f.id === taken.id), { id: taken.id, name: 'Other 2', parent: null });
    assert.equal(assets.find((x) => x.id === a.id)?.folder, null);
    assert.equal(assets.find((x) => x.id === deep.id)?.folder, same.id);
    await lib.removeFolder(me, same.id);
    assert.equal((await lib.get(me, deep.id)).folder, null);
  });
});
