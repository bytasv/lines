import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AssetFolderInfo, AssetInfo } from '@lines/shared';
import { deleteAssets, deletionFor, organize, type LibraryDoor } from './assetOrganize.ts';

/** Tidying the library for an agent, against one that keeps what it is told. */

function library() {
  const asset = (id: string, folder: string | null, made = true) => ({ id, name: id, kind: 'image', folder, starred: false, ...(made ? { made: {} } : {}) }) as AssetInfo;
  const assets = [asset('road', 'ads'), asset('coast', 'ads'), asset('desk', null, false), asset('logo', null, false)];
  const folders: AssetFolderInfo[] = [{ id: 'gen', name: 'Generations', parent: null, generations: true }, { id: 'ads', name: 'Ads', parent: null }, { id: 'q1', name: 'Q1', parent: 'ads' }];
  const calls: [string, string, unknown][] = [];
  const door: LibraryDoor = {
    library: async () => structuredClone({ assets, folders }),
    change: async <T>(method: string, path: string, body?: unknown) => {
      calls.push([method, path, body]);
      const { name, parent } = (body ?? {}) as { name?: string; parent?: string };
      if (name === 'Taken') throw new Error('There is already a folder called Taken here');
      if (path === '/asset-folders') return { folder: { id: `new-${name}`, name, parent: parent ?? null } } as T;
      return (path.startsWith('/asset-folders/') ? { folder: { id: path.split('/')[2], name, parent: null } } : { ok: true }) as T;
    },
  };
  return { door, calls };
}

test('steps are done in order, and a folder made in one is known by its name in the next', async () => {
  const { door, calls } = library();
  const { done, stopped, folders } = await organize(door, [
    { do: 'make_folder', name: 'Launch', assets: ['road'] },
    { do: 'make_folder', name: 'Stills', folder: 'Launch' },
    { do: 'move', assets: ['coast', 'coast', 'desk'], folder: 'Stills' },
    { do: 'rename', assets: ['desk'], name: 'desk-morning' },
    { do: 'rename', folder: 'q1', name: 'First quarter' },
    { do: 'star', assets: ['road', 'coast'] },
    { do: 'unstar', assets: ['road'] },
    { do: 'move', assets: ['logo'], folder: 'uploads' },
  ]);
  assert.equal(stopped, undefined);
  assert.deepEqual(calls, [
    ['POST', '/asset-folders', { name: 'Launch' }],
    ['PATCH', '/assets', { ids: ['road'], folder: 'new-Launch' }],
    ['POST', '/asset-folders', { name: 'Stills', parent: 'new-Launch' }],
    ['PATCH', '/assets', { ids: ['coast', 'desk'], folder: 'new-Stills' }],
    ['PATCH', '/assets/desk', { name: 'desk-morning' }],
    ['PATCH', '/asset-folders/q1', { name: 'First quarter' }],
    ['PATCH', '/assets', { ids: ['road', 'coast'], starred: true }],
    ['PATCH', '/assets', { ids: ['road'], starred: false }],
    ['PATCH', '/assets', { ids: ['logo'], folder: null }],
  ]);
  assert.deepEqual(done.slice(0, 3), ['Made "Launch" (new-Launch) with 1 asset.', 'Made "Stills" (new-Stills) in "Launch".', 'Moved 2 assets to "Stills".']);
  assert.deepEqual(folders.map((f) => f.name), ['Generations', 'Ads', 'First quarter', 'Launch', 'Stills']);
});

test('a folder that is removed leaves its assets, and what was inside it, a level up', async () => {
  const { door, calls } = library();
  const { done, folders } = await organize(door, [{ do: 'remove_folder', folder: 'ads' }]);
  assert.deepEqual([calls, done], [[['DELETE', '/asset-folders/ads', undefined]], ['Removed the folder "Ads"; its 2 assets stay in the library.']]);
  assert.deepEqual(folders.find((f) => f.id === 'q1')?.parent, null);
});

test('it stops at the first step that cannot be done, and says which and why', async () => {
  const cases: [unknown, RegExp][] = [
    [{ do: 'move', assets: ['road', 'nope'], folder: 'ads' }, /there is no asset nope/],
    [{ do: 'move', assets: ['road'], folder: 'nowhere' }, /there is no folder "nowhere"/],
    [{ do: 'move', assets: ['road'], folder: 'uploads' }, /road was generated/],
    [{ do: 'move', folder: 'ads' }, /`assets` must list/],
    [{ do: 'rename', assets: ['road', 'coast'], name: 'x' }, /one asset is renamed at a time/],
    [{ do: 'rename', assets: ['road'] }, /`name` is missing/],
    [{ do: 'remove_folder', folder: 'gen' }, /always there/],
    [{ do: 'make_folder', name: 'Taken' }, /already a folder called Taken/],
    [{ do: 'delete', assets: ['road'] }, /`do` must be one of/],
    [null, /`do` must be one of/],
  ];
  for (const [bad, why] of cases) {
    const { door, calls } = library();
    const got = await organize(door, [{ do: 'star', assets: ['road'] }, bad, { do: 'star', assets: ['coast'] }]);
    assert.deepEqual(got.done, ['Starred 1 asset.']);
    assert.match(got.stopped!, /^Step 2 was not done, and none after it: /);
    assert.match(got.stopped!, why);
    assert.equal(calls.filter(([, , b]) => JSON.stringify(b)?.includes('coast')).length, 0);
  }
  await assert.rejects(organize(library().door, []), /1 to 300/);
  await assert.rejects(organize(library().door, 'all of it'), /1 to 300/);
});

test('a card for deleting names what goes, and nothing is asked about what is not there', async () => {
  const { door, calls } = library();
  assert.deepEqual(await deletionFor(door, { assetIds: ['road', 'desk', 'road'], why: ' Earlier takes ', assets: 'forged' }), {
    assetIds: ['road', 'desk'],
    why: 'Earlier takes',
    assets: [{ id: 'road', name: 'road', kind: 'image' }, { id: 'desk', name: 'desk', kind: 'image' }],
  });
  await assert.rejects(deletionFor(door, { assetIds: ['road', 'nope'] }), /Not in the library: nope\. Read/);
  await assert.rejects(deletionFor(door, { assetIds: [] }), /1 to 200/);
  assert.deepEqual(calls, []);
  assert.equal(await deleteAssets(door, { assetIds: ['road', 'desk'] }), 'Deleted 2 assets.');
  assert.deepEqual(calls, [['PATCH', '/assets', { ids: ['road', 'desk'], deleted: true }]]);
});
