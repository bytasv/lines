import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  glide,
  isZoomed,
  keptIn,
  maxZoom,
  movesPicture,
  pinched,
  restPlace,
  restSize,
  settledAt,
  tapZoom,
  toggled,
  zoomedAt,
  type Place,
} from '../../web/src/lib/pictureZoom.ts';

/** A design's picture full screen on a phone: its size at rest, a pinch, a drag and a double tap. */

const PHONE = { width: 390, height: 620 };
const TURNED = { width: 750, height: 320 };
const DESKTOP_DESIGN = { width: 1440, height: 900 };
const PHONE_DESIGN = { width: 390, height: 844 };
const LONG_DESIGN = { width: 1440, height: 5200 };
const REST: Place = { zoom: 1, x: 0, y: 0 };

/** Where a point of the picture, counted from its middle at rest, is on the stage. */
const seenAt = (p: Place, point: { x: number; y: number }) => ({ x: p.x + point.x * p.zoom, y: p.y + point.y * p.zoom });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

describe('at rest', () => {
  test('all of it is in sight, and never larger than life', () => {
    assert.deepEqual(restSize(DESKTOP_DESIGN, PHONE), { width: 390, height: 244 });
    assert.deepEqual(restSize(PHONE_DESIGN, PHONE), { width: 286, height: 620 });
    assert.deepEqual(restSize(DESKTOP_DESIGN, TURNED), { width: 512, height: 320 });
    assert.deepEqual(restSize({ width: 120, height: 40 }, PHONE), { width: 120, height: 40 });
    // A hairline is still something to see.
    assert.deepEqual(restSize({ width: 1440, height: 1 }, PHONE), { width: 390, height: 1 });
  });

  test('one that would be a sliver is as wide as fits, from its top', () => {
    const rest = restSize(LONG_DESIGN, PHONE);
    assert.deepEqual(rest, { width: 390, height: 1408 });
    assert.deepEqual(restPlace(rest, PHONE), { zoom: 1, x: 0, y: (1408 - 620) / 2 });
    // A phone's own design, with the phone turned: at its real size, not blown up to the width.
    assert.deepEqual(restSize(PHONE_DESIGN, TURNED), PHONE_DESIGN);
    assert.deepEqual(restPlace(restSize(DESKTOP_DESIGN, PHONE), PHONE), REST);
  });
});

describe('a pinch', () => {
  const rest = restSize(DESKTOP_DESIGN, PHONE);
  const max = maxZoom(DESKTOP_DESIGN, rest);
  const began = { from: REST, a: { x: -50, y: 40 }, b: { x: 50, y: 40 } };

  test('keeps what is between the fingers between them, wherever they go', () => {
    const now = pinched(began, { x: -80, y: 100 }, { x: 120, y: 100 }, max);
    near(now.zoom, 2);
    const held = seenAt(now, { x: 0, y: 40 });
    near(held.x, 20);
    near(held.y, 100);
  });

  test('goes far enough to see a wide design at twice its real size', () => {
    near(max, 2880 / 390);
    assert.equal(maxZoom(PHONE_DESIGN, restSize(PHONE_DESIGN, TURNED)), 3);
  });

  test('gives way past either end, and goes back to it once let go', () => {
    const small = pinched(began, { x: -10, y: 40 }, { x: 10, y: 40 }, max);
    assert.ok(small.zoom > 0.7 && small.zoom < 1, `${small.zoom}`);
    assert.deepEqual(settledAt(small, max, rest, PHONE, { x: 0, y: 40 }), REST);

    const large = pinched({ ...began, from: { ...REST, zoom: max } }, { x: -100, y: 40 }, { x: 100, y: 40 }, max);
    assert.ok(large.zoom > max && large.zoom < max * 2);
    near(settledAt(large, max, rest, PHONE, { x: 0, y: 40 }).zoom, max);
  });

  test('two fingers in one place are no pinch of infinite size', () => {
    const at = { x: 5, y: 5 };
    assert.ok(Number.isFinite(pinched({ from: REST, a: at, b: at }, at, { x: 90, y: 5 }, max).zoom));
  });
});

describe('a double tap', () => {
  const rest = restSize(DESKTOP_DESIGN, PHONE);
  test('goes to where it was, at the real size or near it, and back', () => {
    const at = { x: 100, y: -30 };
    const zoomed = toggled(REST, DESKTOP_DESIGN, rest, PHONE, at);
    near(zoomed.zoom, 1440 / 390);
    assert.ok(isZoomed(zoomed));
    // The point tapped has not moved: nothing had to be kept in.
    const held = seenAt(zoomed, at);
    near(held.x, at.x);
    assert.deepEqual(toggled(zoomed, DESKTOP_DESIGN, rest, PHONE, at), REST);
  });

  test('is always a zoom one can see, and never a leap', () => {
    assert.equal(tapZoom(PHONE_DESIGN, restSize(PHONE_DESIGN, PHONE)), 2);
    assert.equal(tapZoom({ width: 4096, height: 900 }, restSize({ width: 4096, height: 900 }, PHONE)), 4);
  });

  test('zooms a long page out where one was reading, not back to its top', () => {
    const page = restSize(LONG_DESIGN, PHONE);
    const reading = { zoom: 1, x: 0, y: -300 };
    const zoomed = toggled(reading, LONG_DESIGN, page, PHONE, { x: 0, y: 0 });
    near(toggled(zoomed, LONG_DESIGN, page, PHONE, { x: 0, y: 0 }).y, -300);
  });
});

describe('a drag', () => {
  const rest = restSize(DESKTOP_DESIGN, PHONE);
  const page = restSize(LONG_DESIGN, PHONE);

  test('moves a zoomed picture any way, a long page up and down, and leaves the rest to the strip', () => {
    const zoomed = { zoom: 2, x: 0, y: 0 };
    assert.equal(movesPicture(zoomed, rest, PHONE, 30, 2), true);
    assert.equal(movesPicture(REST, rest, PHONE, 30, 2), false);
    assert.equal(movesPicture(REST, rest, PHONE, 2, 30), false, 'nothing above or below it');
    assert.equal(movesPicture(REST, page, PHONE, 2, 30), true);
    assert.equal(movesPicture(REST, page, PHONE, 30, 2), false, 'sideways is the next design');
  });

  test('never takes an edge further than needed, and keeps in the middle what has room', () => {
    const x = (rest.width * 3 - PHONE.width) / 2;
    const y = (rest.height * 3 - PHONE.height) / 2;
    assert.deepEqual(keptIn({ zoom: 3, x: 900, y: -900 }, rest, PHONE), { zoom: 3, x, y: -y });
    assert.deepEqual(keptIn({ zoom: 1.5, x: 10, y: 80 }, rest, PHONE), { zoom: 1.5, x: 10, y: 0 });
    assert.deepEqual(keptIn(zoomedAt(REST, 1, { x: 9, y: 9 }), rest, PHONE), REST);
  });

  test('glides on at the speed it had, as far as there is', () => {
    const from = { zoom: 1, x: 0, y: 300 };
    const on = glide(from, { x: 0, y: -1 }, page, PHONE);
    assert.deepEqual(on, { place: { zoom: 1, x: 0, y: -50 }, ms: 1050 });
    // Stopped by the page's end, in as much less time.
    const short = glide({ zoom: 1, x: 0, y: -344 }, { x: 0, y: -1 }, page, PHONE);
    assert.deepEqual(short, { place: { zoom: 1, x: 0, y: -394 }, ms: 150 });
    assert.equal(glide(from, { x: 0, y: 0 }, page, PHONE).ms, 0);
    assert.equal(glide({ zoom: 1, x: 0, y: 394 }, { x: 0, y: 1 }, page, PHONE).ms, 0, 'at its top already');
  });
});
