import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composerOutline, type ComposerShape } from '../../web/src/lib/composerOutline.ts';

/** One line around the composer's open tab and its card, for the light that runs along it. */

const FIRST: ComposerShape = { left: 0, tab: 72, up: 30, width: 640, height: 130, corner: 10 };
const SECOND: ComposerShape = { ...FIRST, left: 78, tab: 84 };

test('up around the first tab, and down around the card', () => {
  assert.equal(
    composerOutline(FIRST, 0),
    'M0 10 A10 10 0 0 1 10 0 H62 A10 10 0 0 1 72 10 V20 A10 10 0 0 0 82 30 H630 A10 10 0 0 1 640 40 V150 A10 10 0 0 1 630 160 H10 A10 10 0 0 1 0 150 Z',
  );
});

test('a tab further in is reached along the card’s top, by a curve on either side', () => {
  assert.ok(composerOutline(SECOND, 0).startsWith('M0 40 A10 10 0 0 1 10 30 H68 A10 10 0 0 0 78 20 V10 A10 10 0 0 1 88 0 H152 A10 10 0 0 1 162 10 V20 A10 10 0 0 0 172 30 H630'));
});

test('drawn outside, every edge is as far out: corners rounder, the curves tighter', () => {
  const out = composerOutline(SECOND, 2);
  // In a box 2px larger on every side, where the shape itself starts at 2,2.
  assert.ok(out.startsWith('M0 42 A12 12 0 0 1 12 30 H70 A8 8 0 0 0 78 22 V12 A12 12 0 0 1 90 0 H154 A12 12 0 0 1 166 12 V22 A8 8 0 0 0 174 30'), out);
  assert.ok(out.includes('644 42') && out.includes('632 164') && out.endsWith('0 152 Z'), out);
});
