import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  addKubiNote,
  foldKubiNotes,
  kubiNotes,
  removeKubiNote,
  resetKubiNotesForTests,
  takeKubiNotes,
} from '../../web/src/lib/kubiNotes.ts';
import type { KubiSelection } from '../../web/src/lib/kubiSelection.ts';

/** Canvas notes: comments on Kubi layers collected one by one and sent as one message. */

const memory = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
};

const sel = (id: string, name: string, pageId = 'page-1'): KubiSelection => ({
  pageId,
  items: [{ id, name, width: 100, height: 40 }],
});

beforeEach(() => {
  memory.clear();
  resetKubiNotesForTests();
});

test('add, remove and take', () => {
  addKubiNote('s1', sel('a', 'Header'), '  make it wider ');
  addKubiNote('s1', sel('b', 'Footer'), 'darker');
  addKubiNote('s1', sel('c', 'Empty'), '   ');
  assert.deepEqual(
    kubiNotes('s1').map((n) => n.note),
    ['make it wider', 'darker'],
  );
  removeKubiNote('s1', 0);
  assert.deepEqual(
    kubiNotes('s1').map((n) => n.note),
    ['darker'],
  );
  assert.equal(takeKubiNotes('s1').length, 1);
  assert.deepEqual(kubiNotes('s1'), []);
  assert.equal(kubiNotes('s2').length, 0, 'per session');
});

test('notes survive a reload through localStorage', () => {
  addKubiNote('s1', sel('a', 'Header'), 'wider');
  assert.ok(memory.has('lines.kubiNotes.s1'));
  resetKubiNotesForTests();
  assert.deepEqual(kubiNotes('s1'), [{ selection: sel('a', 'Header'), note: 'wider' }]);
  takeKubiNotes('s1');
  assert.ok(!memory.has('lines.kubiNotes.s1'), 'sending clears the stored notes');
});

test('a corrupt stored value reads as no notes', () => {
  memory.set('lines.kubiNotes.s1', '{"nope":1}');
  assert.deepEqual(kubiNotes('s1'), []);
  resetKubiNotesForTests();
  memory.set('lines.kubiNotes.s1', JSON.stringify([{ note: 'x', selection: { pageId: 'p', items: [] } }]));
  assert.deepEqual(kubiNotes('s1'), []);
});

test('no notes: the send goes out as before', () => {
  assert.equal(foldKubiNotes([], 'hello', sel('a', 'Header')), null);
});

test('notes fold into a numbered list, then free text', () => {
  const notes = [
    { selection: sel('a', 'Header'), note: 'make it wider' },
    { selection: sel('b', 'Footer'), note: 'darker' },
  ];
  const folded = foldKubiNotes(notes, 'and keep the brand colour', null)!;
  assert.equal(folded.text, '1. Header: make it wider\n2. Footer: darker\n\nand keep the brand colour');
  assert.equal(folded.mentions.length, 2);
  assert.deepEqual(
    folded.mentions.map((m) => m.label),
    ['Kubi 1: Header', 'Kubi 2: Footer'],
  );
});

test('the attached selection with typed text becomes the last note', () => {
  const notes = [{ selection: sel('a', 'Header'), note: 'wider' }];
  const folded = foldKubiNotes(notes, 'rounder', sel('b', 'Button'))!;
  assert.equal(folded.text, '1. Header: wider\n2. Button: rounder');
  assert.equal(folded.mentions.length, 2);
});

test('the render_design line goes once, and two notes on one layer stay apart', () => {
  const notes = [
    { selection: sel('a', 'Header'), note: 'wider' },
    { selection: sel('a', 'Header'), note: 'and taller' },
  ];
  const folded = foldKubiNotes(notes, '', null)!;
  // As buildExpandedPrompt bakes them in (web/src/lib/mentions.ts, which pulls in assets).
  const prompt = folded.mentions.map((m) => m.expansion).join('\n\n');
  assert.equal(new Set(folded.mentions.map((m) => m.id)).size, 2);
  assert.equal(prompt.match(/mcp__lines__render_design/g)?.length, 1);
  assert.match(prompt, /Note 1, on the Kubi canvas/);
  assert.match(prompt, /Note 2, on the Kubi canvas/);
});
