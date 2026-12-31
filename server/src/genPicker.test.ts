import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AssetInfo, GenModel, TranscriptEvent } from '@lines/shared';
import { has3dDrawing, sectionsFor } from '../../web/src/lib/genPicker.ts';
import { renderRequest } from '../../web/src/lib/renderView.ts';
import { NANO, VEO } from './genFixtures.ts';

const model = (name: string, over: Partial<GenModel> = {}): GenModel => ({ ...NANO, photoreal: undefined, name, slug: `m/${name}`, ...over });
const MODELS = [
  model('nano', { photoreal: 2 }),
  model('flux'),
  model('gpt'),
  model('seedream', { photoreal: 1 }),
  model('plain'),
  VEO,
];
const slugs = (...names: string[]) => names.map((n) => `m/${n}`);
const list = (over: Partial<Parameters<typeof sectionsFor>[0]> = {}) =>
  sectionsFor({ models: MODELS, kind: 'image', query: '', recent: [], starred: [], suggested: [], renders: false, ...over }).map((s) => [s.title, ...s.models.map((m) => m.name)]);

describe('the groups of the model picker', () => {
  test('with nothing of the user’s yet, there is one list in our order', () => {
    assert.deepEqual(list(), [['Image models', 'nano', 'flux', 'gpt', 'seedream', 'plain']]);
    assert.deepEqual(list({ kind: 'video' }), [['Video models', VEO.name]]);
  });

  test('a session with a 3D drawing has the ones for a realistic picture first, in our order, below only the starred', () => {
    assert.deepEqual(list({ renders: true })[0], ['Best for realistic renders', 'seedream', 'nano']);
    assert.deepEqual(list({ renders: true, starred: slugs('nano') }), [['Starred', 'nano'], ['Best for realistic renders', 'seedream'], ['More image models', 'flux', 'gpt', 'plain']]);
    assert.ok(!list({ renders: true, kind: 'video' }).some(([title]) => title === 'Best for realistic renders'));
  });

  test('the last three used, and one from before them in its own place', () => {
    assert.deepEqual(list({ recent: slugs('plain', 'gpt', 'gone', 'nano', 'flux') }), [['Recent', 'plain', 'gpt', 'nano'], ['More image models', 'flux', 'seedream']]);
  });

  test('a model is in one group only', () => {
    assert.deepEqual(list({ suggested: slugs('flux', 'flux'), starred: slugs('flux', 'plain'), recent: slugs('plain', 'gpt') }), [['Starred', 'flux', 'plain'], ['Recent', 'gpt'], ['More image models', 'nano', 'seedream']]);
  });
});

test('a session has a 3D drawing once its agent has built one, or a view of one was sent', () => {
  const scene = (session?: string, kind = '3d') => ({ kind, made: { session } }) as AssetInfo;
  const said = (text: string) => ({ seq: 1, ts: 1, kind: 'user', data: { text } }) as TranscriptEvent;
  assert.equal(has3dDrawing('s1', [scene('s2'), scene('s1', 'image'), scene()], [said('Make a picture')]), false);
  assert.equal(has3dDrawing('s1', [scene('s1')]), true);
  assert.equal(has3dDrawing('s1', [], [said(renderRequest('Garden'))]), true);
});
