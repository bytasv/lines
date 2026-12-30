import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { ellipse, type PictureMark } from '../../../shared/annotations.ts';
import { drawFile, drawnKeys, marksSvg } from './marked.ts';

const circle: PictureMark = { id: 'a', kind: 'circle', pts: ellipse([0.5, 0.5], [0.8, 0.8]), comment: 'This one' };
const spot: PictureMark = { id: 'b', kind: 'number', pts: [[0.25, 0.5]], comment: '' };
const GREY = { r: 128, g: 128, b: 128 };
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: GREY } });

/** The colour at a place, 0 to 1 across and down. */
async function at(body: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(body).raw().toBuffer({ resolveWithObject: true });
  const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels;
  return [...data.subarray(i, i + info.channels)];
}

test('a copy has the annotations on it, where they were drawn', async () => {
  const file = (await drawFile(await picture(800, 600).jpeg().toBuffer(), [circle, spot], 'marked'))!;
  assert.equal(file.mime, 'image/webp');
  const { width, height } = await sharp(file.body).metadata();
  assert.deepEqual([width, height], [800, 600]);
  assert.ok((await at(file.body, 0.5, 0.65))[0] < 60, 'black on the circle');
  assert.ok(Math.abs((await at(file.body, 0.65, 0.65))[0] - 128) < 12, 'and the picture inside it');
  assert.ok((await at(file.body, 0.255, 0.49))[0] < 60, 'the number stands on its spot');
});

test('a sheet has nothing but the annotations', async () => {
  const file = (await drawFile(await picture(800, 600).png().toBuffer(), [circle], 'overlay'))!;
  assert.equal(file.mime, 'image/png');
  assert.equal((await at(file.body, 0.65, 0.65))[3], 0);
  assert.equal((await at(file.body, 0.5, 0.65))[3], 255);
});

test('a picture stored on its side is drawn on as it is seen, and sent upright', async () => {
  const lying = await picture(600, 400).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  for (const as of ['marked', 'overlay', 'clean'] as const) {
    const { width, height } = await sharp((await drawFile(lying, [circle], as))!.body).metadata();
    assert.deepEqual([width, height], [400, 600], as);
  }
  assert.equal(await drawFile(await picture(600, 400).jpeg().toBuffer(), [circle], 'clean'), null, 'an upright one goes as it is');
});

test('a very large picture is copied smaller', async () => {
  const { width, height } = await sharp((await drawFile(await picture(6000, 3000).jpeg().toBuffer(), [spot], 'marked'))!.body).metadata();
  assert.deepEqual([width, height], [4096, 2048]);
});

test('what is no picture is refused', async () => {
  await assert.rejects(drawFile(Buffer.from('nothing of the kind'), [spot], 'marked'), /could not be drawn/);
});

test('numbers are drawn without fonts, and only annotated pictures have files', () => {
  const svg = marksSvg(Array.from({ length: 12 }, () => spot), 800, 600);
  assert.ok(!svg.includes('<text'));
  assert.equal((svg.match(/fill="#111"/g) ?? []).length, 12);
  assert.deepEqual(drawnKeys('u', 'j', [{ id: 'x', name: 'x' }]), []);
  assert.ok(drawnKeys('u', 'j', [{ id: 'x', name: 'x' }, { id: 'y', name: 'y', marks: [spot] }]).includes('runs/u/j/1-marked.webp'));
});
