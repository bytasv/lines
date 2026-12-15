import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  anchorDelta,
  firstVisibleRow,
  idleGrowth,
  settleDelay,
} from '../../web/src/lib/transcriptWindow.ts';

/**
 * The transcript's tail-window rules, tested from the server's runner like
 * `pointer.test.ts`: the module is pure so node can load it without a DOM.
 */
describe('idleGrowth', () => {
  test('a phone never grows on its own', () => {
    assert.equal(idleGrowth({ hidden: 200, isPhone: true, now: 1000, scrollingUntil: 0 }), 'stop');
  });

  test('nothing hidden means nothing to grow', () => {
    assert.equal(idleGrowth({ hidden: 0, isPhone: false, now: 1000, scrollingUntil: 0 }), 'stop');
  });

  test('waits while the viewport is still moving', () => {
    assert.equal(idleGrowth({ hidden: 200, isPhone: false, now: 1000, scrollingUntil: 1100 }), 'wait');
  });

  test('grows on desktop once scrolling has settled', () => {
    assert.equal(idleGrowth({ hidden: 200, isPhone: false, now: 1100, scrollingUntil: 1100 }), 'grow');
  });
});

describe('settleDelay', () => {
  test('counts down to the deadline and never below zero', () => {
    assert.equal(settleDelay(1000, 1150), 150);
    assert.equal(settleDelay(1200, 1150), 0);
  });
});

describe('anchorDelta', () => {
  const anchor = { key: 'turn-7', top: 12, scrollHeight: 5000 };

  test('a prepend that pushed the row down is undone by the same distance', () => {
    assert.equal(anchorDelta(anchor, 812, 5800), 800);
  });

  test('a growth that also dropped the "Show earlier" button nets out', () => {
    // 1200px of rows mounted above, a 30px button removed above them.
    assert.equal(anchorDelta(anchor, 12 + 1200 - 30, 6170), 1170);
  });

  test('a row that did not move needs no correction', () => {
    assert.equal(anchorDelta(anchor, 12, 9000), 0);
  });

  test('a missing anchor row falls back to the content growth', () => {
    assert.equal(anchorDelta(anchor, null, 5600), 600);
  });

  test('no anchor, no correction', () => {
    assert.equal(anchorDelta(null, 300, 5600), 0);
  });
});

describe('firstVisibleRow', () => {
  // Bottom edges in viewport coordinates; the viewport top sits at 100.
  const bottoms = [-400, -50, 90, 150, 600, 1200];
  const at = (list: (number | null)[]) => (i: number) => list[i];

  test('finds the first row whose bottom is below the viewport top', () => {
    assert.equal(firstVisibleRow(bottoms.length, at(bottoms), 100), 3);
  });

  test('a row ending exactly at the top is not visible', () => {
    assert.equal(firstVisibleRow(3, at([50, 100, 140]), 100), 2);
  });

  test('skips rows that render nothing', () => {
    assert.equal(firstVisibleRow(6, at([-400, null, 90, null, null, 600]), 100), 5);
    assert.equal(firstVisibleRow(4, at([null, null, 300, null]), 100), 2);
  });

  test('-1 when every row is above the viewport or empty', () => {
    assert.equal(firstVisibleRow(3, at([10, null, 60]), 100), -1);
    assert.equal(firstVisibleRow(0, at([]), 100), -1);
  });
});
