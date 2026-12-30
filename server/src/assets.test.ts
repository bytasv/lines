import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fileOfAsset, type AssetFolderInfo, type AssetInfo, type GenJobInfo, type TagInfo } from '@lines/shared';
import {
  afterSessions,
  assetAge,
  assetRatio,
  byFolder,
  bySort,
  countPlaces,
  dropWords,
  fileAsAsset,
  folderPath,
  folderRows,
  foldersIn,
  freeName,
  inPlace,
  isList,
  isPicture,
  matchesQuery,
  meets,
  moves,
  NEW_FOLDER,
  picksAfter,
  placeName,
  placeOf,
  placeOfRun,
  runOf,
  tagPlace,
  takesDrop,
} from '../../web/src/lib/assets.ts';

/** The asset library's list helpers: what is in a folder, search and sort, and what a click picks. */

const FOLDERS: AssetFolderInfo[] = [
  { id: 'ads', name: 'Motion ads', parent: null },
  { id: 'q1', name: 'Q1 variants', parent: 'ads' },
  { id: 'hero', name: 'Landing hero', parent: null },
];
const asset = (id: string, over: Partial<AssetInfo> = {}, made?: { prompt: string; model: string; costUsd: number }): AssetInfo =>
  ({
    id,
    name: id,
    kind: 'image',
    folder: null,
    starred: false,
    createdAt: 0,
    ...(made ? { made: { jobId: 'j', draft: { prompt: made.prompt }, view: { model: made.model }, costUsd: made.costUsd } } : {}),
    ...over,
  }) as AssetInfo;

describe('where an asset is', () => {
  test('a folder holds its own and those of the folders in it', () => {
    const inside = asset('a', { folder: 'q1' });
    assert.deepEqual(['q1', 'ads', 'hero'].map((place) => inPlace(place, FOLDERS)(inside)), [true, true, false]);
    assert.equal(inPlace('q1', FOLDERS)(asset('b', { folder: 'ads' })), false);
  });

  test('the lists every library has', () => {
    const upload = asset('u', { folder: 'hero' });
    const made = asset('m', { starred: true }, { prompt: 'x', model: 'FLUX', costUsd: 0.03 });
    const shown = (place: string) => [upload, made].filter(inPlace(place, FOLDERS)).map((a) => a.id);
    assert.deepEqual([shown('all'), shown('starred'), shown('uploads')], [['u', 'm'], ['m'], ['u']]);
    // Where each is found, with no folder said.
    assert.deepEqual([upload, asset('v'), made].map(placeOf), ['hero', 'uploads', 'all']);
  });

  test('3D has no run behind it, and is a picture for a model once it has one', () => {
    const scene = asset('s', { kind: '3d', made: { draft: { model: 'kubi/3d' }, costUsd: 0 } as AssetInfo['made'] });
    const made = asset('m', {}, { prompt: 'x', model: 'FLUX', costUsd: 0.03 });
    assert.deepEqual([runOf(scene), runOf(asset('u')), runOf(made)], [undefined, undefined, made.made]);
    assert.deepEqual([scene, { ...scene, thumb: 'https://x' }, made, asset('v', { kind: 'video', thumb: 'https://x' })].map(isPicture), [false, true, true, false]);
  });

  test('names: a list, a folder with the one around it, and none for one that is gone', () => {
    assert.equal(placeName('starred', FOLDERS), 'Starred');
    assert.equal(placeName('q1', FOLDERS), 'Q1 variants');
    assert.equal(placeName('gone', FOLDERS), null);
    assert.equal(placeName('going', FOLDERS), 'In progress');
    assert.equal(inPlace('going', FOLDERS)(asset('x')), false, 'runs are in it, never an asset');
    // Not everything an object has is a list.
    assert.equal(isList('toString'), false);
    assert.equal(folderPath(FOLDERS, 'q1'), 'Motion ads › Q1 variants');
    assert.deepEqual([null, 'uploads', 'gone'].map((place) => folderPath(FOLDERS, place)), ['All assets', 'Uploads', 'All assets']);
  });
});

describe('a folder for each session', () => {
  const session = (id: string, name: string, called = name): AssetFolderInfo => ({ id: `of-${id}`, name, parent: 'gen', session: { id, name: called } });
  const ALL: AssetFolderInfo[] = [...FOLDERS, { id: 'gen', name: 'Generations', parent: null, generations: true }, session('s1', 'Dogs'), session('s2', 'Boats'), session('s3', 'Nothing left'), { id: 'mine', name: 'Best of', parent: 'gen' }];
  const assets = [
    asset('new', { folder: 'of-s2', createdAt: 9 }),
    asset('dog', { folder: 'of-s1', createdAt: 5 }, { prompt: '', model: 'm', costUsd: 3 }),
    asset('old', { folder: 'of-s2', createdAt: 1 }, { prompt: '', model: 'm', costUsd: 1 }),
    asset('loose'),
  ];
  const listed = (parent: string | null, sort?: Parameters<typeof foldersIn>[3]) => foldersIn(parent, ALL, byFolder([...assets].sort(bySort(sort ?? 'new'))), sort).map((f) => f.name);

  test('Generations first, the user’s own by name, and a session’s while it holds something', () => {
    assert.deepEqual(listed(null), ['Generations', 'Landing hero', 'Motion ads']);
    assert.deepEqual(listed('gen'), ['Best of', 'Boats', 'Dogs']);
    assert.deepEqual([listed('gen', 'old'), listed('gen', 'cost'), listed('gen', 'name')], [['Best of', 'Boats', 'Dogs'], ['Best of', 'Dogs', 'Boats'], ['Best of', 'Boats', 'Dogs']]);
    assert.deepEqual([listed(null, 'name-desc'), listed('gen', 'name-desc')], [['Generations', 'Motion ads', 'Landing hero'], ['Best of', 'Dogs', 'Boats']]);
    assert.equal(folderPath(ALL, 'of-s1'), 'Dogs', 'they are all in Generations, which goes without saying');
    assert.equal(folderPath(ALL, 'mine'), 'Generations › Best of');
  });

  test('a run goes to the folder it was given, else to its session’s once there is one', () => {
    const run = (folder: string | null, sessionId?: string) => ({ draft: { folder }, sessionId }) as Pick<GenJobInfo, 'draft' | 'sessionId'>;
    assert.deepEqual([run('ads', 's1'), run(null, 's1'), run(null, 's9'), run(null)].map((j) => placeOfRun(j, ALL)), ['ads', 'of-s1', null, null]);
  });

  test('it goes by the session’s name, but not one the user has named', () => {
    const now = [ALL[3], session('s1', 'Dogs'), session('s2', 'For the launch', 'Boats'), session('s3', 'Same')];
    const { folders, names } = afterSessions(now, { s1: { name: 'Cats' }, s2: { name: 'Ships' }, s3: { name: 'Same' } });
    assert.deepEqual(folders.map((f) => f.name), ['Generations', 'Cats', 'For the launch', 'Same']);
    assert.deepEqual(names, { s1: 'Cats', s2: 'Ships' });
    // Told once: it knows the names then. And of a session on another machine there is nothing to tell.
    assert.equal(afterSessions(folders, { s1: { name: 'Cats' }, s2: { name: 'Ships' } }).folders, folders);
  });
});

describe('picking several', () => {
  const ORDER = ['a', 'b', 'c', 'd', 'e'];
  const none = { ids: [], from: null };
  const cmd = { cmd: true, shift: false };
  const shift = { cmd: false, shift: true };

  test('⌘ adds and takes out, starting with the one just opened', () => {
    const two = picksAfter({ ids: [], from: 'b' }, 'd', ORDER, cmd, 'b');
    assert.deepEqual(two.ids, ['b', 'd']);
    assert.deepEqual(picksAfter(two, 'b', ORDER, cmd, 'b').ids, ['d']);
    assert.deepEqual(picksAfter(none, 'd', ORDER, cmd, 'b').ids, ['d'], 'one opened before that is not meant');
    assert.deepEqual(picksAfter({ ids: [], from: 'x' }, 'd', ORDER, cmd, 'x').ids, ['d'], 'nor one that does not show');
    assert.deepEqual(picksAfter({ ids: [], from: 'b' }, 'b', ORDER, cmd, 'b').ids, ['b']);
  });

  test('Shift picks from the last one clicked, either way, and again from the same', () => {
    const down = picksAfter({ ids: ['a'], from: 'b' }, 'd', ORDER, shift);
    assert.deepEqual(down, { ids: ['b', 'c', 'd'], from: 'b' });
    assert.deepEqual(picksAfter(down, 'a', ORDER, shift).ids, ['a', 'b']);
    assert.deepEqual(picksAfter(none, 'd', ORDER, shift, 'c').ids, ['c', 'd'], 'from the open one, with nothing clicked yet');
    assert.deepEqual(picksAfter(none, 'd', ORDER, shift).ids, ['d']);
    assert.deepEqual(picksAfter({ ids: ['e', 'a'], from: 'a' }, 'b', ORDER, { cmd: true, shift: true }).ids, ['e', 'a', 'b'], 'with ⌘, added');
  });

  test('a box picks what it touches', () => {
    const box = { left: 10, top: 10, right: 20, bottom: 20 };
    const at = (left: number, top: number) => ({ left, top, right: left + 5, bottom: top + 5 });
    assert.deepEqual([at(18, 18), at(6, 6), at(20, 12), at(12, 21)].map((b) => meets(b, box)), [true, true, false, false]);
  });
});

describe('search and sort', () => {
  const road = asset('desert-road', { createdAt: 1 }, { prompt: 'A car at sunset', model: 'FLUX.2 Pro', costUsd: 0.03 });
  const clip = asset('drive-10', { createdAt: 3 }, { prompt: 'Dust behind it', model: 'Kling V4', costUsd: 0.79 });
  const photo = asset('drive-9', { createdAt: 2 });

  test('every word has to be there, in the name, the prompt or the model', () => {
    assert.equal(matchesQuery(road, 'flux SUNSET'), true);
    assert.equal(matchesQuery(road, 'flux dust'), false);
    assert.equal(matchesQuery(photo, 'upload'), true);
    assert.equal(matchesQuery(photo, '  '), true);
  });

  test('sorts by age, by name with its numbers as numbers, and by cost', () => {
    const by = (sort: Parameters<typeof bySort>[0]) => [road, clip, photo].sort(bySort(sort)).map((a) => a.id);
    assert.deepEqual(by('new'), ['drive-10', 'drive-9', 'desert-road']);
    assert.deepEqual(by('old'), ['desert-road', 'drive-9', 'drive-10']);
    assert.deepEqual(by('name'), ['desert-road', 'drive-9', 'drive-10']);
    assert.deepEqual(by('name-desc'), ['drive-10', 'drive-9', 'desert-road']);
    assert.deepEqual(by('cost'), ['drive-10', 'desert-road', 'drive-9']);
    assert.deepEqual(by('cost-asc'), ['desert-road', 'drive-10', 'drive-9'], 'what has no price is last either way');
  });

  test('ages and shapes', () => {
    const now = 1_800_000_000_000;
    assert.deepEqual([10_000, 12 * 60_000, 3 * 3_600_000, 50 * 3_600_000].map((ms) => assetAge(now - ms, now)), ['now', '12m', '3h', '2d']);
    assert.equal(assetRatio({ width: 1600, height: 800 }), 2);
    assert.equal(assetRatio({}), 1);
  });
});

describe('the mini library', () => {
  const session = (id: string): AssetFolderInfo => ({ id: `of-${id}`, name: id, parent: 'gen', session: { id, name: id } });
  const NEW: AssetFolderInfo = { id: NEW_FOLDER, name: 'Best', parent: null };
  const ALL: AssetFolderInfo[] = [...FOLDERS, { id: 'gen', name: 'Generations', parent: null, generations: true }, ...['a', 'b', 'c', 'd', 'e'].map(session)];
  const NIGHT = { id: 't1', name: 'night', shown: true } as TagInfo;
  const made = { prompt: '', model: 'm', costUsd: 0 };
  // The sessions' from the latest on: a, b, c, d; nothing is left in e.
  const held = byFolder(['a', 'b', 'c', 'd'].map((s) => asset(`in-${s}`, { folder: `of-${s}` }, made)));
  const rows = (sessionId: string | null, at = 'starred', folders = ALL) => folderRows(folders, held, sessionId, at).map((r) => `${r.deep ? '  ' : ''}${r.folder.name}`);

  test('every folder with those inside it, and the three latest sessions, the open one first', () => {
    assert.deepEqual(rows(null), ['Generations', '  a', '  b', '  c', 'Landing hero', 'Motion ads', '  Q1 variants']);
    assert.deepEqual(rows('d').slice(1, 4), ['  d', '  a', '  b']);
    assert.deepEqual(rows('e').slice(1, 4), ['  a', '  b', '  c'], 'one with nothing in it has no folder to show');
    assert.deepEqual(rows(null, 'of-d').slice(1, 5), ['  a', '  b', '  c', '  d'], 'the chosen one is always there');
  });

  test('a folder just made there stays where it was let go on', () => {
    assert.equal(rows(null, NEW_FOLDER, [NEW, ...ALL]).at(-1), 'Best');
  });

  test('what each place takes', () => {
    const upload = asset('u', { folder: 'hero' });
    const result = asset('m', { folder: 'q1', tags: ['night'] }, made);
    const takes = (place: string, ...of: AssetInfo[]) => takesDrop(place, of, [NIGHT]);
    assert.deepEqual(['all', 'going', 'starred', NEW_FOLDER].map((place) => takes(place, upload)), [false, false, true, true]);
    assert.deepEqual([takes('hero', upload), takes('hero', result), takes('hero', upload, result)], [false, true, true], 'not the folder it is in');
    assert.deepEqual([takes('uploads', upload), takes('uploads', result)], [true, false], 'only an upload can be in no folder');
    assert.deepEqual([takes(tagPlace(NIGHT), upload), takes(tagPlace(NIGHT), result)], [true, false]);
    assert.deepEqual([moves(asset('x'), null), moves(upload, null), moves(result, null)], [false, true, false]);
  });

  test('how many each place holds: a folder with those inside it', () => {
    const counts = countPlaces([asset('u', { folder: 'q1', starred: true }), asset('v', { folder: 'ads', tags: ['night', 'gone'] }, made), asset('w')], ALL, [NIGHT]);
    assert.deepEqual(Object.fromEntries(counts), { all: 3, starred: 1, uploads: 2, q1: 1, ads: 2, 'tag:t1': 1 });
  });

  test('a free name for a new folder', () => {
    assert.equal(freeName('New folder', ['Ads']), 'New folder');
    assert.equal(freeName('New folder', ['New folder', 'New folder 2', 'New folder 4']), 'New folder 3');
  });

  test('says what was done', () => {
    const [one, two] = [[asset('road')], [asset('road'), asset('sea')]];
    assert.equal(dropWords(one, { starred: true }, 1), 'road starred');
    assert.equal(dropWords(one, { starred: true }, 0), 'road is starred already');
    assert.equal(dropWords(one, { starred: true }, 1, true), 'road added and starred');
    assert.equal(dropWords(two, { starred: true }, 2), '2 assets starred');
    assert.equal(dropWords(two, { folder: 'Ads' }, 1), '1 asset moved to Ads');
    assert.equal(dropWords(two, { folder: 'Ads' }, 0), '2 assets are in Ads already');
    assert.equal(dropWords(one, { folder: 'Ads' }, 0, true), 'road added to Ads');
    assert.equal(dropWords(one, { tag: 'night' }, 1, true), 'road added and tagged “night”');
  });

  test('a file as the asset it would be, and none for what the library does not take', () => {
    const file = fileAsAsset('/tmp/cut/take 1.mp4', { url: 'blob:x', width: 1920, height: 1080, seconds: 4 })!;
    assert.deepEqual([file.name, file.kind, file.thumb, file.url, file.seconds, fileOfAsset(file)], ['take 1.mp4', 'video', 'blob:x', '', 4, '/tmp/cut/take 1.mp4']);
    assert.equal(inPlace('uploads', FOLDERS)(file), false);
    assert.equal(fileAsAsset('/tmp/notes.md'), null);
  });
});
