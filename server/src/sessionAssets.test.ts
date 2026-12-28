import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AssetInfo, TranscriptEvent } from '@lines/shared';
import { attachedIn, BROUGHT_IN, EVERYTHING, kindsOf, modelsOf, ofSession, shownIn, type AssetsView } from '../../web/src/lib/sessionAssets.ts';

/** A session's assets beside its chat: which they are, and what the filters leave and offer. */

const asset = (id: string, kind: AssetInfo['kind'], createdAt: number, made?: { model: string; session?: string; costUsd?: number }, over: Partial<AssetInfo> = {}): AssetInfo =>
  ({
    id,
    name: id,
    kind,
    folder: null,
    starred: false,
    createdAt,
    ...(made ? { made: { jobId: `j-${id}`, session: made.session ?? 's1', draft: { model: made.model }, view: { model: made.model.toUpperCase(), makerId: 'm', maker: 'M' }, costUsd: made.costUsd ?? 0 } } : {}),
    ...over,
  }) as AssetInfo;

const LIBRARY = [
  asset('road', 'image', 1, { model: 'flux' }, { starred: true }),
  asset('road-2', 'image', 2, { model: 'flux' }),
  asset('drive', 'video', 3, { model: 'kling', costUsd: 1.5 }, { starred: true }),
  asset('elsewhere', 'image', 4, { model: 'flux', session: 's2' }),
  asset('desk.jpg', 'image', 5),
  asset('unused.jpg', 'image', 6),
];
let seq = 0;
const said = (kind: TranscriptEvent['kind'], ...assets: (string | null)[]): TranscriptEvent => ({
  seq: ++seq,
  ts: 0,
  kind,
  data: { text: 'x', ...(assets.length ? { attachments: assets.map((id) => ({ name: 'f', mediaType: 'image/png', kind: 'image', url: '/x', ...(id ? { asset: id } : {}) })) } : {}) },
});
const ids = (assets: AssetInfo[]) => assets.map((a) => a.id);
const view = (over: Partial<AssetsView>): AssetsView => ({ ...EVERYTHING, ...over });

const attached = attachedIn([said('user'), said('user', null, 'desk.jpg'), said('interject', 'desk.jpg', 'road'), said('sdk', 'unused.jpg')]);
const ALL = ofSession(LIBRARY, 's1', attached);

describe('which are a session’s', () => {
  test('what was made in it, and what came with a message', () => {
    assert.deepEqual(ids(ALL), ['road', 'road-2', 'drive', 'desk.jpg']);
    assert.deepEqual(ids(ofSession(LIBRARY, 's3', new Map())), []);
  });

  test('the first message one came with is where it is', () => {
    assert.deepEqual([...attached], [['desk.jpg', 2], ['road', 3]]);
    assert.equal(attachedIn(undefined).size, 0);
  });
});

describe('what the filters leave', () => {
  const left = (over: Partial<AssetsView>, sort: Parameters<typeof shownIn>[2] = 'new') => ids(shownIn(ALL, view(over), sort));

  test('all of them, in the order picked', () => {
    assert.deepEqual(left({}), ['desk.jpg', 'drive', 'road-2', 'road']);
    assert.deepEqual(left({}, 'old'), ['road', 'road-2', 'drive', 'desk.jpg']);
    assert.deepEqual(left({}, 'cost')[0], 'drive');
  });

  test('one type, one model, the starred, and all of that at once', () => {
    assert.deepEqual(left({ kind: 'video' }), ['drive']);
    assert.deepEqual(left({ model: 'flux' }), ['road-2', 'road']);
    assert.deepEqual(left({ model: BROUGHT_IN }), ['desk.jpg']);
    assert.deepEqual(left({ starred: true }), ['drive', 'road']);
    assert.deepEqual(left({ starred: true, model: 'flux', kind: 'image' }), ['road']);
    assert.deepEqual(left({ starred: true, kind: 'audio' }), []);
  });
});

describe('what they offer', () => {
  const counts = (choices: { value: string; count: number }[]) => choices.map((c) => `${c.value} ${c.count}`);

  test('only the types there are, each with what the other filters leave of it', () => {
    assert.deepEqual(counts(kindsOf(ALL, view({}))), ['all 4', 'image 3', 'video 1']);
    assert.deepEqual(counts(kindsOf(ALL, view({ kind: 'video', starred: true }))), ['all 2', 'image 1', 'video 1']);
    // One that is there stays on offer with nothing left of it.
    assert.deepEqual(counts(kindsOf(ALL, view({ model: 'kling' }))), ['all 1', 'image 0', 'video 1']);
  });

  test('the models, the busiest first, and what no model made', () => {
    assert.deepEqual(modelsOf(ALL, view({})).map((m) => `${m.label} ${m.count}`), ['FLUX 2', 'KLING 1', 'Uploaded 1']);
    assert.deepEqual(counts(modelsOf(ALL, view({ kind: 'video', model: 'flux' }))), ['kling 1', 'flux 0', 'upload 0']);
  });
});
