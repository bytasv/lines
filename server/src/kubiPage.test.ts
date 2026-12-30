import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { pageToReopen, readKubiPage, writeKubiPage } from '../../web/src/lib/kubiPage.ts';

/** The page the Design pane goes back to after a reload (web/src/lib/kubiPage.ts). */

const memory = new Map<string, string>();
const storage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
};
const use = (value: unknown) => {
  (globalThis as { localStorage?: unknown }).localStorage = value;
};

beforeEach(() => {
  memory.clear();
  use(storage);
});

const pages = [{ id: 'page-1' }, { id: 'page-2' }];

test('the remembered page is opened again', () => {
  assert.equal(pageToReopen({ opened: 'page-1', pages, remembered: 'page-2' }), 'page-2');
});

test('nothing is switched when that page is open, was deleted, or none is remembered', () => {
  assert.equal(pageToReopen({ opened: 'page-2', pages, remembered: 'page-2' }), null);
  assert.equal(pageToReopen({ opened: 'page-1', pages, remembered: 'page-9' }), null);
  assert.equal(pageToReopen({ opened: 'page-1', pages, remembered: null }), null);
});

test('each document has its own page', () => {
  writeKubiPage('doc-a', 'page-2');
  writeKubiPage('doc-b', 'page-1');
  assert.equal(readKubiPage('doc-a'), 'page-2');
  assert.equal(readKubiPage('doc-b'), 'page-1');
  assert.equal(readKubiPage('doc-c'), null);
});

test('a malformed page is neither read nor written', () => {
  writeKubiPage('doc-a', 'page-2');
  writeKubiPage('doc-a', 'not a page');
  assert.equal(readKubiPage('doc-a'), 'page-2');
  for (const key of [...memory.keys()]) memory.set(key, '{"nope":1}');
  assert.equal(readKubiPage('doc-a'), null);
});

test('without a working storage nothing is remembered, and nothing throws', () => {
  const refuse = () => {
    throw new Error('denied');
  };
  use({ getItem: refuse, setItem: refuse });
  writeKubiPage('doc-a', 'page-2');
  assert.equal(readKubiPage('doc-a'), null);
  use(undefined);
  writeKubiPage('doc-a', 'page-2');
  assert.equal(readKubiPage('doc-a'), null);
});
