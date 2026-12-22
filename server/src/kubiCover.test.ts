import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kubiCover } from '../../web/src/lib/kubiCover.ts';

const base = { splashWanted: false, empty: null, problem: false, blankOpened: false } as const;

test('the splash covers the canvas while Kubi boots or the agent prepares', () => {
  assert.equal(kubiCover({ ...base, splashWanted: true }), 'splash');
  assert.equal(kubiCover({ ...base, splashWanted: true, empty: true }), 'splash');
});

test('an empty canvas gets the empty state once nothing is preparing', () => {
  // A plain open, a turn that ended without drawing, or Show canvas before any drawing.
  assert.equal(kubiCover({ ...base, empty: true }), 'empty');
});

test('a canvas with content, or an older Kubi that never reports, shows the canvas', () => {
  assert.equal(kubiCover({ ...base, empty: false }), 'none');
  assert.equal(kubiCover({ ...base, empty: null }), 'none');
});

test('Open blank canvas and a problem show the frame itself', () => {
  assert.equal(kubiCover({ ...base, empty: true, blankOpened: true }), 'none');
  assert.equal(kubiCover({ ...base, empty: true, problem: true }), 'none');
});
