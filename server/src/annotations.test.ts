import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import {
  ANNOTATIONS_MAX,
  ANNOTATION_COMMENT_MAX,
  annotationsAsList,
  annotationsInWords,
  closeUpsInWords,
  ellipse,
  markPlace,
  readAnnotations,
  readDrawn,
  readMarks,
  simplify,
  type Annotation,
} from '@lines/shared';
import {
  addAnnotation,
  annotatedSessionIds,
  annotationsOf,
  annotationsView,
  commentAnnotation,
  editAnnotation,
  layerAnnotation,
  moveAnnotation,
  peekAnnotations,
  pictureAnnotation,
  pruneAnnotations,
  removeAnnotation,
  resetAnnotationsForTests,
  restoreAnnotations,
  setCloseUpStore,
  setLostAnnotations,
  takeAnnotations,
  undoAnnotation,
} from '../../web/src/lib/annotations.ts';

/** Annotations: checked wherever they come in, put in words for the agent, and the list that waits to be sent. */

const memory = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
  key: (i: number) => [...memory.keys()][i] ?? null,
  get length() {
    return memory.size;
  },
};

const PICTURE = 'data:image/webp;base64,UklGRg==';
const made = (id: string, over: Partial<Annotation> = {}): Annotation => ({
  id,
  kind: 'number',
  pageId: 'page-1',
  anchor: { space: 'frame', frame: 'f1', name: 'Product page' },
  pts: [[12, 30.5]],
  layers: [{ id: 'l1', name: 'Add to bag', width: 180, height: 44 }],
  comment: `about ${id}`,
  projectId: 'doc',
  ...over,
});

beforeEach(() => {
  memory.clear();
  resetAnnotationsForTests();
  setCloseUpStore(null);
});

describe('what is let in', () => {
  test('a good one passes whole; numbers are rounded to what the units need', () => {
    assert.deepEqual(readAnnotations([made('a', { pts: [[12.04, 30.5]] })]), [made('a', { pts: [[12, 30.5]] })]);
    const wall = readDrawn({ ...made('w'), anchor: { space: 'drawing', drawing: 'd', level: 'Ground floor', normal: [0, -1, 0] }, pts: [[1.23456, 2, 0.5]] });
    assert.deepEqual(wall?.pts, [[1.235, 2, 0.5]]);
    assert.deepEqual(wall?.anchor, { space: 'drawing', drawing: 'd', level: 'Ground floor', normal: [0, -1, 0] });
  });

  test('what is malformed is left out, the rest stays', () => {
    const bad = [
      null,
      { ...made('kind'), kind: 'arrow' },
      { ...made('pts'), pts: [[1, Number.NaN]] },
      { ...made('many'), pts: Array.from({ length: 65 }, () => [0, 0]) },
      { ...made('flat'), anchor: { space: 'drawing', drawing: 'd' } },
      { ...made('two'), pts: [[1, 1], [2, 2]] },
      { ...made('layer'), kind: 'layer' },
      { ...made('page'), pageId: 'a\nb' },
      { ...made('id'), id: '' },
    ];
    assert.deepEqual(readAnnotations([...bad, made('ok'), made('ok')]).map((a) => a.id), ['ok']);
    assert.deepEqual(readAnnotations('nope'), []);
  });

  test('a picture is inline or it is not taken: never an address', () => {
    const from = (picture: unknown) => readAnnotations([{ ...made('a'), picture }])[0].picture;
    assert.equal(from(PICTURE), PICTURE);
    for (const bad of ['https://evil.example/x.png', '/attachments/other/file.webp', 'data:text/html;base64,PGI+', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,${'A'.repeat(200_000)}`, 7])
      assert.equal(from(bad), undefined, String(bad).slice(0, 40));
  });

  test('limits: how many, how long a comment, how large together', () => {
    assert.equal(readAnnotations(Array.from({ length: 80 }, (_, i) => made(`a${i}`))).length, ANNOTATIONS_MAX);
    assert.equal(readAnnotations([made('a', { comment: 'x'.repeat(9_000) })])[0].comment.length, ANNOTATION_COMMENT_MAX);
    const large = readAnnotations(Array.from({ length: 50 }, (_, i) => made(`a${i}`, { comment: 'ž'.repeat(4_000) })));
    assert.ok(large.length < 9 && large.length > 5, String(large.length));
  });

  test('a mark on a picture stays on it', () => {
    assert.deepEqual(readMarks([{ id: 'm', kind: 'line', pts: [[-0.2, 0.5], [1.4, 0.123456]], comment: 'x' }, { id: 'n', kind: 'layer', pts: [] }]), [
      { id: 'm', kind: 'line', pts: [[0, 0.5], [1, 0.12346]], comment: 'x' },
    ]);
    assert.equal(markPlace({ kind: 'circle', pts: [[0.25, 0.5], [0.75, 0.9]] }), 'Circle around 50% from the left, 70% from the top, 50% wide and 40% high');
  });
});

test('a long stroke is cut to 64 points that keep its shape', () => {
  const round = Array.from({ length: 900 }, (_, i) => [Math.cos(i / 150) * 100, Math.sin(i / 150) * 100]);
  const kept = simplify([...round.slice(0, 450), [0, 0], ...round.slice(450)]);
  assert.equal(kept.length, 64);
  assert.ok(kept.some(([x, y]) => x === 0 && y === 0), 'the spike is what is kept');
  assert.deepEqual([kept[0], kept.at(-1)], [round[0], round.at(-1)]);
  assert.equal(ellipse([0, 0], [10, 10]).length, 49, 'a circle needs none of it');
  assert.equal(simplify([[0, 0], [0, 0], [0, 0]], 2).length, 2);
});

describe('in words', () => {
  test('number, kind, layer, place and comment, one line each', () => {
    const words = annotationsInWords([
      made('a', { comment: 'as wide\n\nas the column' }),
      made('b', { kind: 'circle', pts: [[10, 20], [110, 60]], layers: [], comment: '' }),
      made('c', { kind: 'line', anchor: { space: 'drawing', drawing: 'd1', name: 'Flat', level: 'Ground floor' }, pts: [[1, 2, 0], [1, 4, 0]], layers: [{ id: 'sofa', name: 'Sofa', width: null, height: null, kind: 'furniture', size: '2.1 × 0.9 m', drawing: 'd1' }] }),
      layerAnnotation({ pageId: 'page-1', items: [{ id: 'x', name: 'Header', width: 10, height: 5 }] }, 'taller'),
    ]).split('\n');
    assert.equal(words.length, 6);
    assert.match(words[0], /^- 4 annotations the user drew on the Kubi canvas \(page page-1\)/);
    assert.equal(words[1], '  1. Number on #l1 "Add to bag" 180×44, at 12, 30.5 px from the top left of frame #f1 "Product page": as wide / as the column');
    assert.equal(words[2], '  2. Circle around no layer, between 10, 20 and 110, 60 px from the top left of frame #f1 "Product page": (no comment)');
    assert.equal(words[3], '  3. Line at #sofa "Sofa" (furniture) 2.1 × 0.9 m in drawing #d1, from 1, 2, 0 to 1, 4, 0 m (x, y, z, y is up) in drawing #d1 "Flat", Ground floor: about c');
    assert.equal(words[4], '  4. On #x "Header" 10×5: taller');
    assert.match(words[5], /mcp__lines__render_design/);
  });

  test('on several pages, each says which', () => {
    assert.match(annotationsInWords([made('a'), made('b', { pageId: 'page-2' })]), /1\. .*, page page-1: about a\n.*2\. .*, page page-2: about b/);
  });

  test('for a bridge that knows none, a list anyone can read', () => {
    assert.equal(annotationsAsList([made('a'), made('b', { layers: [], comment: ' ' })]), '1. Add to bag: about a\n2. Product page');
  });

  test('close-ups are a hint, and only where there are any', () => {
    assert.equal(closeUpsInWords([]), null);
    assert.match(closeUpsInWords([{ n: 2, file: '/x/2.webp' }])!, /only for when the words above do not settle.*2: \/x\/2\.webp/);
  });
});

describe('the list that waits', () => {
  test('add, comment, remove, undo with its comment and place, take', () => {
    for (const id of ['a', 'b', 'c']) addAnnotation('s', made(id, { comment: '' }), true);
    assert.equal(annotationsView('s').editing, 'c');
    commentAnnotation('s', 'b', 'mine');
    editAnnotation('s', null);
    removeAnnotation('s', 'b');
    assert.deepEqual(annotationsOf('s').map((a) => a.id), ['a', 'c']);
    undoAnnotation('s');
    assert.deepEqual(annotationsOf('s').map((a) => [a.id, a.comment]), [['a', ''], ['b', 'mine'], ['c', '']]);
    assert.equal(annotationsView('s').picked, 'b');
    undoAnnotation('s');
    assert.equal(takeAnnotations('s').length, 3);
    assert.deepEqual([annotationsOf('s'), annotationsOf('other')], [[], []]);
    undoAnnotation('s');
    assert.deepEqual(annotationsOf('s'), [], 'a send is not undone');
  });

  test('one already there is not added twice, and there is an end to it', () => {
    addAnnotation('s', made('a'));
    assert.equal(addAnnotation('s', made('a')), true);
    assert.equal(annotationsOf('s').length, 1);
    for (let i = 1; i < ANNOTATIONS_MAX; i++) addAnnotation('s', made(`x${i}`));
    assert.equal(addAnnotation('s', made('more')), false);
  });

  test('moved, it loses the picture of its old place and keeps its comment', () => {
    addAnnotation('s', made('a', { picture: PICTURE }));
    const { comment: _c, projectId: _p, picture: _i, ...drawn } = made('a', { pts: [[99, 99]] });
    moveAnnotation('s', drawn);
    assert.deepEqual(annotationsOf('s'), [made('a', { pts: [[99, 99]] })]);
    pictureAnnotation('s', 'a', 'https://x.example/y.png');
    assert.equal(annotationsOf('s')[0].picture, undefined);
  });

  test('a reload keeps it: the list in localStorage, the pictures beside', async () => {
    const pictures: Record<string, Record<string, string>> = {};
    setCloseUpStore({ read: async (id) => pictures[id] ?? {}, write: async (id, p) => void (pictures[id] = p) });
    addAnnotation('s', made('a'));
    pictureAnnotation('s', 'a', PICTURE);
    assert.ok(!memory.get('lines.annotations.s')!.includes('base64'));
    resetAnnotationsForTests();
    assert.deepEqual(annotationsOf('s'), [made('a')]);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(annotationsOf('s'), [made('a', { picture: PICTURE })]);
    takeAnnotations('s');
    assert.ok(!memory.has('lines.annotations.s'));
    assert.deepEqual(pictures.s, {});
  });

  test('what came back unsent goes first, and once', () => {
    addAnnotation('s', made('new'));
    restoreAnnotations('s', [made('old'), made('new', { comment: 'as sent' })]);
    assert.deepEqual(annotationsOf('s').map((a) => [a.id, a.comment]), [['old', 'about old'], ['new', 'as sent']]);
  });

  test('canvas notes that waited become annotations, once', () => {
    const selection = { pageId: 'page-1', items: [{ id: 'h', name: 'Header', width: 100, height: 40 }] };
    memory.set('lines.kubiNotes.s', JSON.stringify([{ selection, note: 'wider' }, { nope: 1 }]));
    assert.deepEqual(annotatedSessionIds(), ['s']);
    assert.deepEqual(annotationsOf('s').map((a) => [a.kind, a.comment, a.layers[0].name]), [['layer', 'wider', 'Header']]);
    assert.ok(!memory.has('lines.kubiNotes.s'));
    resetAnnotationsForTests();
    assert.equal(annotationsOf('s').length, 1, 'and are kept');
  });

  test('a corrupt value reads as none; pruning forgets the named sessions only', () => {
    memory.set('lines.annotations.s', '{"nope":1}');
    assert.deepEqual(annotationsOf('s'), []);
    addAnnotation('a', made('a'));
    addAnnotation('b', made('b'));
    pruneAnnotations(new Set(['a']));
    assert.deepEqual([annotationsOf('a').length, annotationsOf('b').length], [0, 1]);
  });

  test('a glance at a sent message’s changes nothing of the list', () => {
    addAnnotation('s', made('a'));
    const before = memory.get('lines.annotations.s');
    peekAnnotations('s', { items: [made('sent')], hot: null });
    setLostAnnotations('s', ['a']);
    assert.deepEqual(annotationsOf('s').map((a) => a.id), ['a']);
    assert.equal(memory.get('lines.annotations.s'), before);
  });
});
