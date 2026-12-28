import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { createLibrary } from './assets.ts';
import { createFolders } from './folders.ts';
import { forget, memoryFiles, newUser, skipDb, testPrisma } from './testKit.ts';

describe('where generations go', { skip: skipDb }, () => {
  const prisma: PrismaClient = skipDb ? (null as never) : testPrisma();
  const lib = createLibrary({ prisma, files: memoryFiles() });
  const users: string[] = [];
  after(async () => {
    await forget(prisma, users);
    await prisma.$disconnect();
  });

  function kit() {
    const me = newUser();
    users.push(me);
    let at = Date.now();
    /** A run with its one result, in no folder. */
    const loose = async (sessionId: string | null, prompt = 'A cat on the red chair', folderId: string | null = null) => {
      const id = randomUUID();
      const createdAt = new Date((at += 1000));
      await prisma.genJob.create({
        data: { id, userId: me, clientKey: id, sessionId, modelSlug: 'a/b', prompt, settings: {}, count: 1, refs: [], folderId, view: { model: 'Model B' }, estimateUsd: 0, createdAt },
      });
      await prisma.asset.create({ data: { id, userId: me, jobId: id, name: 'x', r2Key: 'k', kind: 'image', mime: 'image/webp', bytes: 1, createdAt } });
      return id;
    };
    /** Every folder by its path, with how many are in it. */
    const tree = async () => {
      const { folders, assets } = await lib.list(me);
      const path = (id: string | null): string => {
        const f = folders.find((x) => x.id === id);
        return f ? `${f.parent ? `${path(f.parent)}/` : ''}${f.name}` : '';
      };
      return Object.fromEntries(folders.map((f) => [path(f.id), assets.filter((a) => a.folder === f.id).length]));
    };
    const folderOf = async (sessionId: string) => (await lib.list(me)).folders.find((f) => f.session?.id === sessionId)!;
    return { me, loose, tree, folderOf };
  }

  test('what was in none is filed by session, under what it asked for first', async () => {
    const { me, loose, tree } = kit();
    await loose('s1', 'Two dogs in a forest');
    await loose('s1', 'The same dogs, running');
    await loose('s2', '');
    await loose(null);
    assert.deepEqual(await tree(), { Generations: 1, 'Generations/Two dogs forest': 2, 'Generations/Model B': 1 });
    const { folders } = await lib.list(me);
    assert.deepEqual(folders.map((f) => [f.name, f.generations, f.session?.id]), [['Generations', true, undefined], ['Model B', undefined, 's2'], ['Two dogs forest', undefined, 's1']]);
  });

  test('a session’s folder goes by its name, numbered where that is taken', async () => {
    const { me, loose, tree, folderOf } = kit();
    await loose('s1', 'one');
    await loose('s2', 'two');
    await lib.list(me);
    const named = await lib.nameSessions(me, { s1: 'Dogs  running\n', s2: 'Dogs running', s3: 'No folder yet', s4: 7 });
    assert.deepEqual(named.map((f) => [f.name, f.session]), [['Dogs running', { id: 's1', name: 'Dogs running' }], ['Dogs running 2', { id: 's2', name: 'Dogs running' }]]);
    // Told the same again, it stays what it is.
    await lib.nameSessions(me, { s2: 'Dogs running' });
    // Renamed, and with a run since that was never told.
    await loose('s1', 'three');
    await lib.nameSessions(me, { s1: 'Cats' });
    assert.deepEqual(await tree(), { Generations: 0, 'Generations/Cats': 2, 'Generations/Dogs running 2': 1 });
    assert.deepEqual((await folderOf('s1')).session, { id: 's1', name: 'Cats' });
  });

  test('one the user has named keeps that name', async () => {
    const { me, loose, tree, folderOf } = kit();
    await loose('s1', 'one');
    const { id } = await folderOf('s1');
    await lib.renameFolder(me, id, { name: 'For the launch' });
    await lib.nameSessions(me, { s1: 'Cats' });
    await lib.nameSessions(me, { s1: 'More cats' });
    assert.deepEqual(await tree(), { Generations: 0, 'Generations/For the launch': 1 });
    assert.equal((await folderOf('s1')).session?.name, 'More cats', 'and is not told again');
  });

  test('a long name is cut for the folder, and still known as the session’s', async () => {
    const { me, loose, folderOf } = kit();
    await loose('s1');
    await lib.list(me);
    const long = `${'word '.repeat(15)}end`;
    await lib.nameSessions(me, { s1: long });
    const folder = await folderOf('s1');
    assert.deepEqual([folder.name, folder.session?.name], [long.slice(0, 60).trim(), long]);
    await lib.nameSessions(me, { s1: 'Short' });
    assert.equal((await folderOf('s1')).name, 'Short');
  });

  test('deleted, it leaves what it had to Generations, and the next result makes it again', async () => {
    const { me, loose, tree, folderOf } = kit();
    await loose('s1', 'one');
    await lib.removeFolder(me, (await folderOf('s1')).id);
    assert.deepEqual(await tree(), { Generations: 1 });
    await loose('s1', 'two');
    assert.deepEqual(await tree(), { Generations: 1, 'Generations/Two': 1 });
  });

  test('a result out of a folder of the user’s own is back with its session', async () => {
    const { me, loose, tree } = kit();
    const ads = await lib.addFolder(me, { name: 'Ads' });
    const [a, b] = [await loose('s1', 'one', ads.id), await loose('s1', 'one')];
    await lib.change(me, { ids: [a, b], folder: ads.id });
    assert.deepEqual(await tree(), { Ads: 2 });
    await lib.change(me, { ids: [b], folder: null });
    assert.equal((await lib.get(me, b)).folder, (await lib.list(me)).folders.find((f) => f.session)?.id);
    await lib.removeFolder(me, ads.id);
    assert.notEqual((await lib.get(me, a)).folder, null);
    assert.deepEqual(await tree(), { Generations: 0, 'Generations/One': 2 });
  });

  test('made twice at once it is one, and a Generations of the user’s own will do', async () => {
    const { me, loose, tree } = kit();
    const own = await lib.addFolder(me, { name: 'Generations' });
    await loose('s1', 'one');
    await loose('s2', 'one');
    const auto = createFolders(prisma);
    await Promise.all([auto.fileLoose(me), auto.fileLoose(me), auto.fileLoose(me)]);
    assert.deepEqual(await tree(), { Generations: 0, 'Generations/One': 1, 'Generations/One 2': 1 });
    assert.equal((await lib.list(me)).folders.find((f) => f.generations)?.id, own.id);
  });
});
