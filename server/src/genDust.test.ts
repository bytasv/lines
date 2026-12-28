import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CRUMBLE_AT, crumbledAt, dustFrom, DUST_MS, grainAt, liftAt, riseOf, RISE_MS } from '../../web/src/lib/genDust.ts';

/** The dust a Gen AI amount turns to when a press costs money. */

const [W, H] = [40, 18];
/** Ink on every third column of a few rows, at `density` pixels to the CSS pixel. */
function inkOf(density = 1): Uint8ClampedArray {
  const ink = new Uint8ClampedArray(W * density * H * density * 4);
  for (let y = 0; y < H * density; y += 1)
    for (let x = 0; x < W * density; x += 1) if (isInked(Math.floor(x / density), Math.floor(y / density))) ink[(y * W * density + x) * 4 + 3] = 255;
  return ink;
}
const isInked = (x: number, y: number) => x % 3 === 0 && y >= 5 && y < 13;

describe('dustFrom', () => {
  test('one grain on every inked pixel, and none elsewhere', () => {
    for (const density of [1, 2]) {
      const grains = dustFrom(inkOf(density), W, H, density);
      assert.equal(grains.length, Math.ceil(W / 3) * 8);
      assert.ok(grains.every((g) => isInked(g.x, g.y)));
    }
  });

  test('every grain starts exactly on its ink', () => {
    for (const g of dustFrom(inkOf(), W, H)) assert.deepEqual(grainAt(g, g.at), { x: g.x, y: g.y, scale: 1, opacity: 1 });
  });

  test('grains leave left to right, as the digits crumble', () => {
    const grains = dustFrom(inkOf(), W, H);
    const mean = (of: typeof grains) => of.reduce((sum, g) => sum + g.at, 0) / of.length;
    const thirds = [0, 1, 2].map((i) => mean(grains.filter((g) => Math.floor((g.x / W) * 3) === i)));
    assert.ok(thirds[0] < thirds[1] && thirds[1] < thirds[2], String(thirds));
    // Never before the edge that eats the digits has reached it.
    for (const g of grains) assert.ok(crumbledAt(g.at) >= g.x / W - 1e-9);
  });

  test('none is there before it leaves, nor at the end', () => {
    for (const g of dustFrom(inkOf(), W, H)) {
      assert.ok(g.at >= CRUMBLE_AT);
      assert.equal(grainAt(g, g.at - 1), null);
      assert.equal(grainAt(g, DUST_MS), null);
    }
  });

  test('a grain goes up and to the right, fading', () => {
    const [g] = dustFrom(inkOf(), W, H);
    const [early, late] = [0.2, 0.8].map((t) => grainAt(g, g.at + g.life * t)!);
    assert.ok(late.x > early.x && late.y < early.y && late.opacity < early.opacity && late.scale < early.scale);
  });

  test('the same amount gives the same dust', () => {
    assert.deepEqual(dustFrom(inkOf(), W, H), dustFrom(inkOf(), W, H));
  });
});

describe('the rise', () => {
  test('to just over a near edge, no further than 72px, and never down', () => {
    assert.equal(riseOf({ top: 740 }, 700), 44);
    assert.equal(riseOf({ top: 740 }, 300), 72);
    assert.equal(riseOf({ top: 740 }, 760), 0);
  });

  test('starts at the button and ends at the top', () => {
    assert.equal(Math.abs(liftAt(44, 0)), 0);
    assert.equal(liftAt(44, RISE_MS), -44);
    assert.equal(liftAt(44, DUST_MS), -44);
  });
});
