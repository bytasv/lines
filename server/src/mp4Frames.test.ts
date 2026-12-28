import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { keyNear, keysAcross, MAX_FRAME_BYTES, MAX_INDEX_BYTES, parseIndex, readMp4Index, type ReadBytes } from '../../web/src/lib/mp4Frames.ts';

const u32 = (...values: number[]) => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4));
  return b;
};
const u64 = (value: number) => u32(Math.floor(value / 2 ** 32), value % 2 ** 32);
const box = (type: string, ...body: Buffer[]) => {
  const all = Buffer.concat(body);
  return Buffer.concat([u32(all.length + 8), Buffer.from(type, 'latin1'), all]);
};
/** The same with its size in 64 bits. */
const longBox = (type: string, ...body: Buffer[]) => {
  const all = Buffer.concat(body);
  return Buffer.concat([u32(1), Buffer.from(type, 'latin1'), u64(all.length + 16), all]);
};

const AVCC = Buffer.from([1, 0x64, 0x00, 0x28, 0xff, 0xe0, 0]);
const HVCC = Buffer.from([1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93, ...Array(10).fill(0)]);
const UPRIGHT = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
const TURNED = [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000];

interface Clip {
  handler?: string;
  entry?: string;
  setup?: Buffer;
  matrix?: number[];
  far?: boolean;
  stsz?: Buffer;
  stss?: Buffer | null;
  stco?: Buffer;
  sizes?: number[];
  chunks?: number[];
}

/** Six samples of half a second, two to a chunk; the first, third and sixth are key frames. */
function moovBody({ handler = 'vide', entry = 'avc1', setup = box('avcC', AVCC), matrix = UPRIGHT, far, stsz, stss, stco, sizes = [100, 10, 200, 20, 30, 300], chunks = [1000, 2000, 3000] }: Clip = {}) {
  const format = Buffer.alloc(78);
  format.writeUInt16BE(1920, 24);
  format.writeUInt16BE(1080, 26);
  const stbl = box(
    'stbl',
    box('stsd', u32(0, 1), box(entry, format, setup)),
    box('stts', u32(0, 1, 6, 500)),
    ...(stss === null ? [] : [stss ?? box('stss', u32(0, 3, 1, 3, 6))]),
    box('stsc', u32(0, 1, 1, 2, 1)),
    stsz ?? box('stsz', u32(0, 0, sizes.length, ...sizes)),
    stco ?? (far ? box('co64', u32(0, chunks.length), ...chunks.map(u64)) : box('stco', u32(0, chunks.length, ...chunks))),
  );
  return box(
    'trak',
    box('tkhd', u32(0, 0, 0, 1, 0, 3000, 0, 0, 0, 0, ...matrix, 0, 0)),
    box('mdia', box('mdhd', u32(0, 0, 0, 1000, 3000, 0)), box('hdlr', u32(0, 0), Buffer.from(handler), u32(0, 0, 0)), box('minf', stbl)),
  );
}

const FTYP = box('ftyp', Buffer.from('isom0000'));
const reader = (file: Buffer, asked: [number, number][] = []): ReadBytes => async (offset, length) => {
  asked.push([offset, length]);
  return file.subarray(offset, offset + length);
};

describe('readMp4Index', () => {
  test('finds the index at the start and at the end of a file, without its pictures', async () => {
    const moov = box('moov', moovBody());
    const mdat = box('mdat', Buffer.alloc(50_000));
    for (const file of [Buffer.concat([FTYP, moov, mdat]), Buffer.concat([FTYP, mdat, moov])]) {
      const asked: [number, number][] = [];
      const index = await readMp4Index(reader(file, asked));
      assert.equal(index?.codec, 'avc1.640028');
      assert.deepEqual([index.width, index.height, index.rotation, index.seconds], [1920, 1080, 0, 3]);
      assert.deepEqual(index.keys, [
        { seconds: 0, offset: 1000, size: 100 },
        { seconds: 1, offset: 2000, size: 200 },
        { seconds: 2.5, offset: 3030, size: 300 },
      ]);
      assert.ok(asked.reduce((sum, [, length]) => sum + length, 0) < 2000);
    }
  });

  test('64-bit sizes and offsets, past 4 GB', async () => {
    const far = 5 * 2 ** 32;
    const file = Buffer.concat([FTYP, longBox('mdat', Buffer.alloc(64)), longBox('moov', moovBody({ far: true, chunks: [far, far + 1000, far + 2000] }))]);
    const index = await readMp4Index(reader(file));
    assert.deepEqual(index?.keys.map((k) => k.offset), [far, far + 1000, far + 2030]);
  });

  test('what is no MP4, or stops short, is null', async () => {
    const moov = box('moov', moovBody());
    assert.equal(await readMp4Index(reader(Buffer.alloc(0))), null);
    assert.equal(await readMp4Index(reader(Buffer.from('RIFF....WEBPVP8 ........'))), null);
    assert.equal(await readMp4Index(reader(Buffer.concat([FTYP, moov.subarray(0, -40)]))), null);
    assert.equal(await readMp4Index(reader(FTYP)), null);
  });

  test('an index said to be huge is not read', async () => {
    const asked: [number, number][] = [];
    const file = Buffer.concat([FTYP, u32(MAX_INDEX_BYTES + 100), Buffer.from('moov'), Buffer.alloc(64)]);
    assert.equal(await readMp4Index(reader(file, asked)), null);
    assert.ok(asked.every(([, length]) => length === 16));
  });

  test('a file of empty boxes ends', async () => {
    const asked: [number, number][] = [];
    assert.equal(await readMp4Index(reader(Buffer.concat([FTYP, ...Array(1000).fill(box('free'))]), asked)), null);
    assert.ok(asked.length <= 64);
  });

  test('a failed read is not swallowed', async () => {
    await assert.rejects(readMp4Index(() => Promise.reject(new Error('Connection lost.'))), /Connection lost/);
  });
});

describe('parseIndex', () => {
  test('HEVC, and a clip stored lying down', () => {
    const index = parseIndex(moovBody({ entry: 'hvc1', setup: box('hvcC', HVCC), matrix: TURNED }));
    assert.equal(index?.codec, 'hvc1.1.6.L93.90');
    assert.equal(index.rotation, 90);
  });

  test('no pictures in it, or none we can decode', () => {
    assert.equal(parseIndex(moovBody({ handler: 'soun' })), null);
    assert.equal(parseIndex(moovBody({ entry: 'av01' })), null);
    // The sound may come first.
    assert.ok(parseIndex(Buffer.concat([moovBody({ handler: 'soun' }), moovBody()])));
  });

  test('without a list of key frames, all are', () => {
    assert.equal(parseIndex(moovBody({ stss: null }))?.keys.length, 6);
  });

  test('a frame too large to load is left out', () => {
    const keys = parseIndex(moovBody({ sizes: [100, 10, MAX_FRAME_BYTES + 1, 20, 30, 300] }))?.keys;
    assert.deepEqual(keys?.map((k) => k.seconds), [0, 2.5]);
  });

  test('tables that claim more than they hold are refused at once', () => {
    const many = 0xffffffff;
    const began = Date.now();
    assert.equal(parseIndex(moovBody({ stsz: box('stsz', u32(0, 0, many)) })), null);
    // One size for all of four billion samples needs no table to say so.
    assert.equal(parseIndex(moovBody({ stsz: box('stsz', u32(0, 10, many)), stss: null })), null);
    assert.equal(parseIndex(moovBody({ stss: box('stss', u32(0, many, 1)) })), null);
    assert.equal(parseIndex(moovBody({ stco: box('stco', u32(0, many, 1)) })), null);
    // Key frames that are not there, or out of order.
    assert.equal(parseIndex(moovBody({ stss: box('stss', u32(0, 2, 1, 99)) })), null);
    assert.equal(parseIndex(moovBody({ stss: box('stss', u32(0, 2, 3, 1)) })), null);
    assert.ok(Date.now() - began < 1000);
  });

  test('no cut-off or garbled index throws', () => {
    const whole = moovBody();
    for (let length = 0; length < whole.length; length += 3) assert.equal(parseIndex(whole.subarray(0, length)), null);
    for (let at = 0; at < whole.length; at++) {
      const garbled = Buffer.from(whole);
      garbled[at] = 0xff;
      assert.doesNotThrow(() => parseIndex(garbled));
    }
  });
});

test('the key frame nearest a moment, and several across a clip', () => {
  const index = parseIndex(moovBody())!;
  assert.equal(keyNear(index.keys, 0.3).seconds, 0);
  assert.equal(keyNear(index.keys, 2).seconds, 2.5);
  assert.deepEqual(keysAcross(index, 8).map((k) => k.seconds), [0, 1, 2.5]);
});
