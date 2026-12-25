import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { KubiPreviewShot } from '@lines/shared';
import {
  KubiCamera,
  pictureDensity,
  withProfile,
  type CameraImage,
  type CameraWindow,
} from '../../desktop/src/kubiCamera.ts';

/**
 * The desktop shell's camera on the hidden Design worker: the page is laid out at
 * the size asked for whatever the display is, a design taller than it comes out in
 * one piece, and its colours survive the joining.
 */

/** A PNG's worth of chunks: enough for what the camera reads of one. */
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const chunk = (type: string, data: string) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, Buffer.from(data), Buffer.alloc(4)]);
};
const png = (...chunks: [string, string][]) => Buffer.concat([SIGNATURE, ...chunks.map(([t, d]) => chunk(t, d))]);

type Rect = { x: number; y: number; width: number; height: number };

/** An image that remembers how it was made. `profiled`: it came off the screen, so it knows its colours. */
function image(label: string, size: { width: number; height: number }, profiled: boolean, made: string[] = []): CameraImage {
  return {
    isEmpty: () => size.width === 0,
    getSize: () => size,
    toBitmap: () => Buffer.from(label),
    toPNG: () => png(['IHDR', `${size.width}x${size.height}`], ...((profiled ? [['iCCP', 'P3']] : []) as [string, string][]), ['IDAT', label], ['IEND', '']),
    crop: (r) => image(`${label}[${r.width}x${r.height}]`, { width: r.width, height: r.height }, profiled, made),
    resize: (o) => {
      made.push(`resize ${o.width}`);
      return image(`${label}~${o.width}`, { width: o.width!, height: Math.round((size.height * o.width!) / size.width) }, profiled, made);
    },
  };
}

/** A window on a display of `ratio` px per px, zoomed by the user to `zoom`. `looks` is what each capture shows. */
function fakeWindow({ ratio = 2, zoom = 1, looks = [] as string[] } = {}) {
  const captured: Rect[] = [];
  const state = { size: [0, 0], scale: 1, view: { width: 0, height: 0 }, options: [] as object[] };
  const w: CameraWindow = {
    setContentSize: (width, height) => void (state.size = [width, height]),
    webContents: {
      getZoomFactor: () => zoom,
      executeJavaScript: async (code) => (code === 'devicePixelRatio' ? ratio * zoom : true),
      enableDeviceEmulation: (p) => {
        state.scale = p.scale;
        state.view = p.viewSize;
      },
      disableDeviceEmulation: () => void (state.scale = 1),
      capturePage: async (rect, options) => {
        captured.push(rect);
        state.options.push(options);
        const label = looks.length ? looks[Math.min(captured.length - 1, looks.length - 1)] : `at ${rect.height};`;
        return image(label, label ? { width: rect.width * ratio, height: rect.height * ratio } : { width: 0, height: 0 }, true);
      },
    },
  };
  return { w, state, captured };
}

const VIEW = { width: 1440, height: 900 };
const take = (over: Partial<NonNullable<KubiPreviewShot['take']>> = {}): KubiPreviewShot => ({
  view: VIEW,
  take: { frame: { id: 'a', name: 'A', width: 1280, height: 900 }, index: 0, total: 1, top: 0, rect: { x: 0, y: 0, width: 1280, height: 900 }, ...over },
});
const camera = (w: CameraWindow | null) => {
  const joined: { bitmap: string; size: object }[] = [];
  const c = new KubiCamera(
    () => w,
    (bitmap, size) => {
      joined.push({ bitmap: bitmap.toString(), size });
      return image('joined', size, false);
    },
  );
  return { c, joined };
};

describe('pictureDensity', () => {
  test('as many px as the phone it is seen on has, for any design but a very big one', () => {
    assert.equal(pictureDensity({ width: 390, height: 844 }), 3);
    assert.equal(pictureDensity({ width: 1440, height: 2400 }), 3);
    const long = pictureDensity({ width: 1440, height: 9000 });
    assert.ok(long < 2 && 1440 * long * 9000 * long <= 32_000_001);
  });
});

describe('KubiCamera', () => {
  test('lays the page out at the size asked for, and takes just the design', async () => {
    const { w, state, captured } = fakeWindow();
    const { c, joined } = camera(w);
    const got = await c.take(take());
    assert.ok(got);
    assert.deepEqual(state.size, [2160, 1350], 'this display has two px per px: the window makes up the third');
    assert.equal(state.scale, 1.5);
    assert.deepEqual(state.view, VIEW, 'the page sees no difference');
    assert.deepEqual(captured[0], { x: 0, y: 0, width: 1920, height: 1350 });
    assert.deepEqual(state.options[0], { stayHidden: true });
    assert.equal(joined.length, 0);
    assert.ok(got.png.includes('3840x2700'));
    assert.ok(got.thumb.includes('IDAT') && got.thumb.length > 0);
  });

  test('gives the same picture on any display and at any zoom: only the window grows', async () => {
    for (const { ratio, zoom, size } of [
      { ratio: 1, zoom: 1, size: [4320, 2700] },
      { ratio: 2, zoom: 1, size: [2160, 1350] },
      { ratio: 2, zoom: 1.25, size: [2160, 1350] },
    ]) {
      const { w, state, captured } = fakeWindow({ ratio, zoom });
      const got = await camera(w).c.take(take());
      assert.deepEqual(state.size, size, `${ratio}x at ${zoom}`);
      assert.deepEqual([captured[0].width * ratio, captured[0].height * ratio], [3840, 2700], `${ratio}x at ${zoom}`);
      assert.ok(got!.png.includes('3840x2700'));
      if (state.scale !== 1) assert.deepEqual(state.view, { width: 1440 * zoom, height: 900 * zoom }, 'the page sees no difference');
    }
  });

  test('joins the parts of a design taller than the page, top first, in its own colours', async () => {
    const { w, captured } = fakeWindow();
    const { c, joined } = camera(w);
    const frame = { id: 'a', name: 'A', width: 1280, height: 2100 };
    const part = (top: number, height: number) => take({ frame, top, rect: { x: 0, y: 0, width: 1280, height } });
    assert.equal(await c.take(part(0, 900)), null);
    assert.equal(await c.take(part(900, 900)), null);
    const got = await c.take(part(1800, 300));
    assert.ok(got);
    assert.deepEqual(joined, [{ bitmap: 'at 1350;at 1350;at 450;', size: { width: 3840, height: 6300 } }]);
    assert.ok(captured.every((r) => r.y === 0), 'the page moves, not the camera');
    assert.ok(got.png.includes('iCCP') && got.thumb.includes('iCCP'), 'whose colours they are');
  });

  test('a part out of turn, or of another design, is no picture', async () => {
    const { c } = camera(fakeWindow().w);
    const frame = { id: 'a', name: 'A', width: 1280, height: 2100 };
    await assert.rejects(c.take(take({ frame, top: 900 })), /part of the design is missing/);
    await c.take(take({ frame }));
    await assert.rejects(c.take(take({ frame: { ...frame, id: 'b' }, top: 900 })), /missing/);
    await assert.rejects(c.take(take({ frame, top: 1000 })), /missing/);
    // Sizing the window for the next design ends this one.
    await c.take(take({ frame }));
    assert.equal(await c.take({ view: VIEW }), null);
    await assert.rejects(c.take(take({ frame, top: 900 })), /missing/);
  });

  test('waits until two looks agree, and takes what never rests as it is', async () => {
    const settling = fakeWindow({ looks: ['', 'half drawn', 'drawn', 'drawn'] });
    const got = await camera(settling.w).c.take(take());
    assert.equal(settling.captured.length, 4);
    assert.ok(got!.png.includes('drawn'));

    const restless = fakeWindow({ looks: Array.from({ length: 20 }, (_, i) => `frame ${i}`) });
    assert.ok(await camera(restless.w).c.take(take()));
    assert.equal(restless.captured.length, 8);

    await assert.rejects(camera(fakeWindow({ looks: [''] }).w).c.take(take()), /nothing to photograph/);
  });

  test('has nothing to photograph without the worker, and goes on after a failure', async () => {
    await assert.rejects(camera(null).c.take(take()), /not open/);
    const { w } = fakeWindow();
    const { c } = camera(w);
    await assert.rejects(c.take(take({ top: 5 })), /missing/);
    assert.ok(await c.take(take()));
  });
});

describe('withProfile', () => {
  const bare = png(['IHDR', 'x'], ['IDAT', 'y'], ['IEND', '']);
  const screen = png(['IHDR', 'z'], ['iCCP', 'P3'], ['IDAT', 'w'], ['IEND', '']);
  test('puts the profile where a PNG wants it, once, and only when there is one', () => {
    assert.ok(withProfile(bare, screen).equals(png(['IHDR', 'x'], ['iCCP', 'P3'], ['IDAT', 'y'], ['IEND', ''])));
    assert.ok(withProfile(screen, screen).equals(screen));
    assert.ok(withProfile(bare, bare).equals(bare));
  });
});
