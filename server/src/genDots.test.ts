import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GEN_DOTS_INTRO_MS, makeGenDots } from '../../web/src/lib/genDots.ts';

describe('the dots on a picture being generated', () => {
  test('uses the shorter side and Kubi’s limits on the grid', () => {
    assert.equal(makeGenDots(30, 60, true).gap, 4.5);
    assert.equal(makeGenDots(120, 84, true).gap, 7);
    assert.equal(makeGenDots(220, 220, true).gap, 9);
  });

  test('the stationary pose matches the flat Kubi face at one second in both themes', () => {
    for (const dark of [true, false]) {
      const grid = makeGenDots(200, 200, dark);
      const still = structuredClone(grid.frame(null, 0));
      assert.equal(still.reveal, null);
      const { groups } = still;
      let visible = 0;
      for (const { points, radius } of groups) {
        for (let i = 0; i < points.length; i += 2) {
          if (points[i] >= -radius && points[i] <= 200 + radius && points[i + 1] >= -radius && points[i + 1] <= 200 + radius) visible++;
        }
      }
      assert.equal(visible, 576);
      assert.equal(groups[0].ink, dark ? 'rgba(255,255,255,0.180)' : 'rgba(196,199,204,0.500)');
      assert.deepEqual(grid.frame(1), still);
      assert.notDeepEqual(grid.frame(2), still);
      assert.deepEqual(grid.frame(null), still);
    }
  });

  test('spreads from the centre, then finishes the ripples while the wave continues', () => {
    const grid = makeGenDots(84, 84, false);
    assert.equal(grid.frame(1, 0).reveal, 0);
    assert.ok(grid.frame(1, 400).reveal! > 0);
    const ripples = structuredClone(grid.frame(1, 800));
    assert.equal(ripples.reveal, null);
    assert.notDeepEqual(ripples, grid.frame(1));
    const steady = structuredClone(grid.frame(1, GEN_DOTS_INTRO_MS));
    assert.deepEqual(steady, grid.frame(1));
  });
});
