import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rehypeSourceSpans } from '../../web/src/lib/rehypeSourceSpans.ts';

type Node = Parameters<ReturnType<typeof rehypeSourceSpans>>[0];
const el = (tagName: string, start: number, end: number, ...children: Node[]): Node => ({
  type: 'element',
  tagName,
  children,
  position: { start: { offset: start }, end: { offset: end } },
});
const marked = (...children: Node[]): string[] => {
  const found: string[] = [];
  const walk = (node: Node) => {
    if (node.properties?.dataSrc) found.push(`${node.tagName} ${node.properties.dataSrc}`);
    node.children?.forEach(walk);
  };
  const tree: Node = { type: 'root', children };
  rehypeSourceSpans()(tree);
  walk(tree);
  return found;
};

test('code, quotes and tables, not headings, text and lists', () => {
  assert.deepEqual(
    marked(el('h2', 0, 5), el('p', 7, 20), el('ul', 22, 30, el('li', 22, 30)), el('pre', 32, 50), el('blockquote', 52, 60), el('table', 62, 90)),
    ['pre 32-50', 'blockquote 52-60', 'table 62-90'],
  );
});

test('one in a list too, and a quote as a whole', () => {
  assert.deepEqual(
    marked(el('ol', 0, 50, el('li', 0, 50, el('p', 3, 10), el('pre', 14, 50))), el('blockquote', 52, 90, el('pre', 54, 90))),
    ['pre 14-50', 'blockquote 52-90'],
  );
});
