import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AssetInfo } from '@lines/shared';
import { openAsset } from './assetFiles.ts';

/** What an agent is given of an asset to open. */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-assets-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let made = 0;

function harness() {
  const dir = path.join(root, String(++made));
  const read: string[] = [];
  const gen = {
    read: async (url: string) => {
      read.push(url);
      if (url.includes('gone')) throw new Error('The file could not be read (404).');
      return new Response(`bytes of ${url}`);
    },
    derived: async <T>(id: string) => {
      if (id === 'broken') throw new Error('Its frames could not be read');
      return { data: Buffer.from('jpeg').toString('base64'), columns: 4, at: [0, 0.5, 1] } as T;
    },
  };
  const asset = (over: Partial<AssetInfo>): AssetInfo => ({
    id: 'a-1', name: 'desk', kind: 'image', folder: null, mime: 'image/webp', bytes: 10, starred: false, createdAt: 1, url: 'https://r2.test/u/a-1.webp?X-Sig=1', ...over,
  });
  return { dir, read, gen, open: (over: Partial<AssetInfo> = {}) => openAsset(gen, asset(over), dir) };
}

test('a picture is a file it can open, fetched once and for nobody else to read', async () => {
  const h = harness();
  const file = path.join(h.dir, 'a-1.webp');
  assert.deepEqual(await Promise.all([h.open(), h.open()]), [{ file, look: file }, { file, look: file }]);
  assert.deepEqual(await h.open({ url: 'https://r2.test/u/a-1.webp?X-Sig=2' }), { file, look: file });
  assert.equal(h.read.length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'bytes of https://r2.test/u/a-1.webp?X-Sig=1');
  assert.deepEqual([fs.statSync(file).mode & 0o777, fs.statSync(h.dir).mode & 0o777], [0o600, 0o700]);
  assert.deepEqual(fs.readdirSync(h.dir), ['a-1.webp'], 'nothing half-written is left');
});

test('of a clip it sees frames, and has the clip itself; a sound is a file alone', async () => {
  const h = harness();
  const got = await h.open({ kind: 'video', url: 'https://r2.test/u/a-1.mp4' });
  assert.deepEqual(got, { file: path.join(h.dir, 'a-1.mp4'), look: path.join(h.dir, 'a-1.frames.jpg'), lookShows: '3 frames of the clip in rows of 4, in order, at 0, 0.5, 1 s' });
  assert.equal(fs.readFileSync(got.look, 'utf8'), 'jpeg');
  assert.deepEqual(await h.open({ id: 'a-2', kind: 'audio', url: 'https://r2.test/u/a-2.mp3' }), { file: path.join(h.dir, 'a-2.mp3') });
});

test('an AVIF is opened by its small WebP', async () => {
  const h = harness();
  const got = await h.open({ mime: 'image/avif', url: 'https://r2.test/u/a-1.avif', thumb: 'https://r2.test/u/a-1.thumb.webp' });
  assert.deepEqual(got, { file: path.join(h.dir, 'a-1.avif'), look: path.join(h.dir, 'a-1.thumb.webp') });
});

test('what cannot be had is said, and the rest is there', async () => {
  const h = harness();
  assert.deepEqual(await h.open({ id: 'broken', kind: 'video', url: 'https://r2.test/u/b.mp4' }), { file: path.join(h.dir, 'broken.mp4'), lookError: 'Its frames could not be read' });
  const lost = await h.open({ kind: 'video', url: 'https://r2.test/gone.mp4' });
  assert.deepEqual([lost.fileError, lost.look], ['The file could not be read (404).', path.join(h.dir, 'a-1.frames.jpg')]);
  const large = await h.open({ bytes: 300 * 1024 * 1024 });
  assert.match(large.fileError, /300 MB/);
  assert.equal(h.read.length, 2, 'a large one is not fetched');
  assert.ok(!fs.readdirSync(h.dir).some((n) => n.endsWith('.part')));
});

test('an id leads to no other place', async () => {
  const h = harness();
  assert.equal((await h.open({ id: '../../x', url: 'https://r2.test/u/a.webp' })).file, path.join(h.dir, '______x.webp'));
});

test('one nobody has asked for in days is deleted, one asked for again stays', async () => {
  const h = harness();
  const old = await h.open({ id: 'old' });
  const used = await h.open({ id: 'used' });
  const age = (file: string, days: number) => fs.utimesSync(file, new Date(), new Date(Date.now() - days * 86_400_000));
  age(old.file, 2);
  age(used.file, 2);
  await h.open({ id: 'used' });
  age(old.file, 4);
  await h.open();
  assert.deepEqual(fs.readdirSync(h.dir).sort(), ['a-1.webp', 'used.webp']);
});
