import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { clockMs, CORNER, dropDust, grainAt, middleOf, pressDust, STAR, SWELL, within, type Box, type Dust, type Point } from '../../web/src/lib/starDust.ts';

/** The dust of a drop into the mini library, and of a star that is pressed. */

const PICTURE: Box = { x: 300, y: 100, w: 110, h: 62 };
const CORNER_AT: Point = { x: 392, y: 94 };
const at = (x: number, y: number, size = 19) => ({ x, y, size });
/** Whether a point is in a star of `size` around `middle`. */
const inStar = (p: Point, middle: Point, size: number) => STAR((p.x - middle.x) / size + 0.5, (p.y - middle.y) / size + 0.5);
const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
const FAR = [at(380, 100), at(34, 600), at(900, 60), at(3000, 2000)];

const flows = (dust: Dust) => {
  for (const g of dust.grains) {
    const first = grainAt(dust.bend, g, 0);
    assert.equal(!!first && near(first.now, g.from) && near(first.before, g.from), true, 'still where it leaves from');
    const last = grainAt(dust.bend, g, g.at + g.life);
    assert.equal(!!last && near(last.now, g.to), true, 'where it goes to');
  }
};

describe('a drop on a star', () => {
  test('starts as the star it was let go on, and forms the one in the corner', () => {
    for (const from of FAR) {
      const dust = dropDust(from, PICTURE, CORNER_AT);
      flows(dust);
      assert.equal(dust.grains.every((g) => inStar(g.from, from, from.size)), true, 'all of it leaves the star');
      const [stays, goes] = [dust.grains.filter((g) => g.stays), dust.grains.filter((g) => !g.stays)];
      assert.equal(stays.length > 90 && goes.length > 90, true, `${stays.length} form the star, ${goes.length} go into the picture`);
      assert.equal(stays.every((g) => inStar(g.to, CORNER_AT, CORNER * SWELL)), true, 'on the star');
      assert.equal(goes.every((g) => within(PICTURE, g.to)), true, 'in the picture');
    }
  });

  test('is whole within 0.62 s however far it is, and not before 0.45', () => {
    for (const from of FAR) {
      const { grains, whole, comes } = dropDust(from, PICTURE, CORNER_AT);
      assert.equal(clockMs(whole) <= 620 && clockMs(whole) >= 450, true, `${clockMs(whole)} ms`);
      assert.equal(comes < whole, true);
      assert.equal(Math.max(...grains.map((g) => g.at + g.life)) <= whole, true, 'nothing comes after that');
    }
  });

  test('what went into the picture is gone, and the star stands', () => {
    const { grains, bend, whole } = dropDust(FAR[1], PICTURE, CORNER_AT);
    for (const g of grains) assert.equal(grainAt(bend, g, whole + 200)?.opacity ?? null, g.stays ? 1 : null);
  });

  test('is the same every time', () => {
    assert.deepEqual(dropDust(FAR[1], PICTURE, CORNER_AT), dropDust(FAR[1], PICTURE, CORNER_AT));
  });
});

test('a drop in a folder: all of it goes into the picture, and no star is formed', () => {
  const from = at(40, 300, 16);
  const dust = dropDust(from, PICTURE, null);
  flows(dust);
  assert.equal(dust.grains.length > 120, true);
  assert.equal(dust.grains.every((g) => !g.stays && within(PICTURE, g.to) && Math.hypot(g.from.x - from.x, g.from.y - from.y) <= 16 / 3 + 1e-9), true);
  assert.deepEqual(dust.bend[3], middleOf(PICTURE));
});

test('a star that is pressed: up, and down onto the one it flies to', () => {
  for (const to of FAR) {
    const from = { x: 700, y: 500 };
    const dust = pressDust(from, to, 90);
    flows(dust);
    assert.equal(dust.grains.every((g) => g.stays && inStar(g.from, from, 13) && inStar(g.to, to, to.size)), true);
    assert.equal(clockMs(dust.whole) <= 620, true);
    assert.equal(Math.max(...dust.grains.map((g) => g.at + g.life)) <= dust.whole, true);
    assert.equal(dust.bend[1].y < from.y || to.y > from.y + 400, true, 'it rises first');
  }
});
