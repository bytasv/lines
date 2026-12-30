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

test('drawn inside, every edge is as far in: corners tighter, the curves rounder', () => {
  const inside = composerOutline(SECOND, 1);
  // In the same box as the shape itself, so the two bound a band.
  assert.ok(inside.startsWith('M1 40 A9 9 0 0 1 10 31 H68 A11 11 0 0 0 79 20 V10 A9 9 0 0 1 88 1 H152 A9 9 0 0 1 161 10 V20 A11 11 0 0 0 172 31 H630'), inside);
  assert.ok(inside.endsWith('A9 9 0 0 1 639 40 V150 A9 9 0 0 1 630 159 H10 A9 9 0 0 1 1 150 Z'), inside);
});

test('a negative inset goes outside, corners rounder and the curves tighter', () => {
  const out = composerOutline(SECOND, -2);
  assert.ok(out.startsWith('M-2 40 A12 12 0 0 1 10 28 H68 A8 8 0 0 0 76 20 V10 A12 12 0 0 1 88 -2'), out);
  assert.ok(out.endsWith('H10 A12 12 0 0 1 -2 150 Z'), out);
});

test('without a tab it is the rounded card alone', () => {
  assert.equal(
    composerOutline({ ...FIRST, tab: 0, up: 0 }),
    'M0 10 A10 10 0 0 1 10 0 H630 A10 10 0 0 1 640 10 V120 A10 10 0 0 1 630 130 H10 A10 10 0 0 1 0 120 Z',
  );
});
