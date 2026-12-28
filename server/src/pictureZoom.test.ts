import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  fitSize,
  glide,
  isZoomed,
  keptIn,
  maxZoom,
  movesPicture,
  pinched,
  restPlace,
  restSize,
  settledAt,
  sliderAt,
  sliderZoom,
  tapZoom,
  toggled,
  turnOf,
  turnZoom,
  zoomedAt,
  type Place,
  type Scroll,
  type Turn,
} from '../../web/src/lib/pictureZoom.ts';

/** A design's picture full screen on a phone: its size at rest, a pinch, a drag and a double tap. An asset's under a pointer: its scrolls and its slider. */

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

  test('goes past the real size, but not far into pixels', () => {
    near(max, 2160 / 390);
    assert.equal(maxZoom(PHONE_DESIGN, restSize(PHONE_DESIGN, TURNED)), 2);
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

describe('under a pointer', () => {
  const STAGE = { width: 1000, height: 700 };
  const rest = fitSize({ width: 1024, height: 1024 }, { width: 968, height: 676 });
  const wide = fitSize({ width: 1600, height: 400 }, { width: 968, height: 676 });
  const IN: Place = { zoom: 2, x: 0, y: 0 };

  let clock = 0;
  const event = (deltaY: number, more: Partial<Scroll> = {}): Scroll => ({ deltaMode: 0, deltaX: 0, deltaY, ctrlKey: false, metaKey: false, timeStamp: (clock += 16), ...more });
  /** Two fingers on a Mac: whole px, three to one. */
  const fingers = (deltaX: number, deltaY: number, more: Partial<Scroll> = {}) => event(deltaY, { deltaX, wheelDeltaY: -3 * deltaY, ...more });
  const pause = () => void (clock += 1000);
  const scroll = (events: Scroll[], place: Place, size = rest): Turn => {
    pause();
    return events.reduce<Turn | null>((turn, e) => turnOf(turn, e, place, size, STAGE), null)!;
  };

  test('at rest it fills the room, a small one and a long one too', () => {
    assert.deepEqual(rest, { width: 676, height: 676 });
    assert.deepEqual(fitSize({ width: 64, height: 32 }, { width: 640, height: 640 }), { width: 640, height: 320 });
    assert.deepEqual(fitSize({ width: 100, height: 5000 }, { width: 640, height: 500 }), { width: 10, height: 500 });
  });

  test('a mouse’s wheel zooms, wherever the picture stands', () => {
    const macs = event(4.000244140625, { wheelDeltaY: -12 });
    const others = event(100, { wheelDeltaY: -120 });
    const zoomedPage = event(111.11, { wheelDeltaY: -120 });
    const firefox = event(3, { deltaMode: 1 });
    for (const e of [macs, others, zoomedPage, firefox])
      for (const place of [REST, IN]) {
        const turn = scroll([e], place);
        assert.deepEqual([turn.by, turn.zooms], ['wheel', true], JSON.stringify(e));
      }
    // Turned faster, a Mac's has whole px among them, as a trackpad does.
    assert.equal(scroll([event(4.000244140625, { wheelDeltaY: -12 }), event(40, { wheelDeltaY: -120 })], IN).by, 'wheel');
  });

  test('two fingers move it about, and zoom while there is nothing above or below', () => {
    assert.deepEqual([scroll([fingers(0, 40)], IN).by, scroll([fingers(0, 40)], IN).zooms], ['fingers', false], 'three to one is a trackpad, not a wheel');
    assert.equal(scroll([fingers(0, -3), fingers(0, -9)], REST).zooms, true);
    assert.equal(scroll([fingers(-9, -3)], REST).zooms, false, 'sideways there is nothing to do');
    // As wide as the stage is, there is still room above and below.
    assert.equal(scroll([fingers(1, -9)], IN, wide).zooms, true);
    assert.equal(scroll([fingers(9, -1)], IN, wide).zooms, false);
  });

  test('one scroll does one thing, told by the way it goes', () => {
    // Its first px stray.
    assert.equal(scroll([fingers(1, 0), fingers(0, -6), fingers(0, -9)], IN, wide).zooms, true);
    assert.equal(scroll([fingers(0, 1), fingers(6, 0), fingers(9, 1)], IN, wide).zooms, false);

    // It zoomed so far that there is something above: it goes on zooming, and the next one moves.
    pause();
    const closer = turnOf(turnOf(null, fingers(0, -20), REST, rest, STAGE), fingers(0, -20), IN, rest, STAGE);
    assert.equal(closer.zooms, true);
    pause();
    assert.equal(turnOf(closer, fingers(0, -20), IN, rest, STAGE).zooms, false);
  });

  test('a pinch zooms as far as the fingers go apart, and is over when they move together', () => {
    const e = fingers(0, -100 * Math.log(1.5), { ctrlKey: true });
    const turn = scroll([e], IN);
    assert.deepEqual([turn.by, turn.zooms], ['pinch', true]);
    near(turnZoom(turn, e), 1.5);
    assert.equal(turnOf(turn, fingers(0, 20), IN, rest, STAGE).zooms, false);
    // With ⌘ down, a scroll at its own pace.
    const held = fingers(0, -100, { metaKey: true });
    near(turnZoom(scroll([held], IN), held), Math.exp(0.2));
  });

  test('a step of a wheel is seen however slow, and no leap however fast', () => {
    const by = (deltaY: number, more: Partial<Scroll>) => {
      const e = event(deltaY, more);
      return turnZoom(scroll([e], REST), e);
    };
    near(by(-4.000244140625, {}), Math.exp(0.06));
    near(by(-960, { wheelDeltaY: 1200 }), Math.exp(0.16));
    near(by(3, { deltaMode: 1 }), Math.exp(-0.16));
  });

  test('the slider has the whole of it, and equal ways are equal zooms', () => {
    assert.equal(sliderAt(1, 6), 0);
    near(sliderAt(6, 6), 100);
    near(sliderZoom(50, 9), 3);
    near(sliderAt(sliderZoom(37, 6), 6), 37);
  });
});
