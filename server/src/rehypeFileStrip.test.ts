import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rehypeFilePaths } from '../../web/src/lib/rehypeFilePaths.ts';
import { mediaFilesIn, rehypeFileStrip } from '../../web/src/lib/rehypeFileStrip.ts';

type Node = Parameters<typeof mediaFilesIn>[0];
const el = (tagName: string, properties: Record<string, unknown>, ...children: (Node | string)[]): Node => ({
  type: 'element',
  tagName,
  properties,
  children: children.map((c) => (typeof c === 'string' ? ({ type: 'text', value: c } as Node) : c)),
});
const root = (...children: Node[]): Node => ({ type: 'root', children });
const link = (href: string, words = 'here') => el('a', { href }, words);
/** As the document goes through both plugins. */
const filesOf = (tree: Node) => {
  rehypeFilePaths()(tree as never);
  return mediaFilesIn(tree);
};

test('links, paths in the text and local images, in order and each once', () => {
  const tree = root(
    el('p', {}, 'Cut ', link('file:///tmp/a.mp4'), ' and web/out/b.png:3, sound in ', el('code', {}, './web/c.wav'), '.'),
    el('p', {}, el('img', { src: 'shots/my%20d.png' }), link('/tmp/a.mp4', 'again'), link('web/c.wav')),
  );
  assert.deepEqual(filesOf(tree), ['/tmp/a.mp4', 'web/out/b.png', 'web/c.wav', 'shots/my d.png']);
});

test('nothing from the web', () => {
  const tree = root(
    el('img', { src: 'https://evil.example/x.png?q=secret' }),
    el('img', { src: '//evil.example/x.png' }),
    el('img', { src: 'data:image/png;base64,AAAA' }),
    link('https://example.com/clip.mp4'),
    link('/session/abc.mp4'),
    el('p', {}, 'https://example.com/a/b.png'),
  );
  assert.deepEqual(filesOf(tree), []);
});

test('code blocks and other files are left out', () => {
  const tree = root(el('pre', {}, el('code', {}, 'ffmpeg -i in/a.mp4 out/b.mp4')), link('web/src/a.ts'), link('docs/a.pdf'), link('/tmp/'));
  assert.deepEqual(filesOf(tree), []);
});

test('one strip at the end, and none without files', () => {
  const tree = root(el('p', {}, link('a.mp4')));
  rehypeFileStrip()(tree);
  assert.deepEqual(tree.children?.at(-1)?.properties, { dataFiles: ['a.mp4'] });
  const plain = root(el('p', {}, 'Done.'));
  rehypeFileStrip()(plain);
  assert.equal(plain.children?.length, 1);
});

test('a path on its own in backticks is not a box in a box', () => {
  const tree = root(el('p', {}, el('code', {}, 'web/src/a.ts'), el('code', {}, 'cat web/src/a.ts')));
  filesOf(tree);
  assert.deepEqual(tree.children?.[0].children?.map((c) => c.tagName), ['a', 'code']);
});
