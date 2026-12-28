/**
 * Where the key frames of an MP4 are, read from its index alone: with that and one key
 * frame's bytes, `VideoDecoder` draws a still of a clip without loading the clip.
 *
 * The file is whatever an agent linked, so every number in it is a claim: each is bounded
 * before it is read by, and one that does not hold ends in null.
 *
 * Pure, so the server's runner can test it (server/src/mp4Frames.test.ts).
 */

export interface KeyFrame {
  seconds: number;
  offset: number;
  size: number;
}

export interface Mp4Index {
  /** For `VideoDecoder`: `avc1.640028`, `hvc1.1.6.L93.B0`. */
  codec: string;
  /** The decoder's own setup, `avcC` or `hvcC` as it stands in the file. */
  description: Uint8Array<ArrayBuffer>;
  /** As stored, before `rotation`. */
  width: number;
  height: number;
  /** Clockwise, to show it upright: phones store a portrait clip lying down. */
  rotation: 0 | 90 | 180 | 270;
  seconds: number;
  keys: KeyFrame[];
}

/** Up to `length` bytes from `offset`; fewer only where the file ends. */
export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

export const MAX_INDEX_BYTES = 8 * 1024 * 1024;
export const MAX_FRAME_BYTES = 4 * 1024 * 1024;
/** Boxes looked at on the way to the index. Real files have a handful. */
const MAX_TOP_BOXES = 64;
/** Two hours at 240 frames a second. */
const MAX_SAMPLES = 2_000_000;
/** Key frames kept, evenly spread: more than any preview goes through. */
const MAX_KEYS = 240;

interface Box {
  type: string;
  start: number;
  end: number;
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const typeAt = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
const uint64 = (v: DataView, at: number) => v.getUint32(at) * 2 ** 32 + v.getUint32(at + 4);

/** A box's body, from its header at `at`; `size` 0 means "to the end of the file". Null: not a header. */
function headerAt(v: DataView, at: number): { type: string; header: number; size: number } | null {
  if (at + 8 > v.byteLength) return null;
  const short = v.getUint32(at);
  const type = typeAt(v, at + 4);
  if (short !== 1) return short === 0 || short >= 8 ? { type, header: 8, size: short } : null;
  if (at + 16 > v.byteLength) return null;
  const size = uint64(v, at + 8);
  return size >= 16 && Number.isSafeInteger(size) ? { type, header: 16, size } : null;
}

/** The boxes directly inside `start`–`end`, as far as they make sense. */
function boxesIn(v: DataView, start: number, end: number): Box[] {
  const found: Box[] = [];
  for (let at = start; at + 8 <= end; ) {
    const head = headerAt(v, at);
    if (!head || !head.size || at + head.size > end) break;
    found.push({ type: head.type, start: at + head.header, end: at + head.size });
    at += head.size;
  }
  return found;
}

/** The box down `path`, one level a name. */
function boxAt(v: DataView, within: Box, ...path: string[]): Box | null {
  let box: Box | undefined = within;
  for (const type of path) {
    box = boxesIn(v, box.start, box.end).find((b) => b.type === type);
    if (!box) return null;
  }
  return box;
}

/** A table's rows: how many it says there are, if it has room for them. */
function rowsOf(v: DataView, box: Box, width: number, header = 8): { count: number; at: (row: number) => number } | null {
  if (box.start + header > box.end) return null;
  const count = v.getUint32(box.start + header - 4);
  return count * width <= box.end - box.start - header ? { count, at: (row) => box.start + header + row * width } : null;
}

const hex = (n: number, digits = 0) => n.toString(16).toUpperCase().padStart(digits, '0');

function avcCodec(d: Uint8Array): string | null {
  return d.length >= 7 ? `avc1.${hex(d[1], 2)}${hex(d[2], 2)}${hex(d[3], 2)}` : null;
}

function hevcCodec(d: Uint8Array): string | null {
  if (d.length < 23) return null;
  const space = ['', 'A', 'B', 'C'][d[1] >> 6];
  // The compatibility flags are written with their bits the other way round.
  let flags = 0;
  for (let bit = 0; bit < 32; bit++) if (d[2 + (bit >> 3)] & (0x80 >> (bit & 7))) flags += 2 ** bit;
  const limits = [...d.subarray(6, 12)];
  while (limits.length && !limits[limits.length - 1]) limits.pop();
  return ['hvc1', `${space}${d[1] & 31}`, hex(flags), `${d[1] & 32 ? 'H' : 'L'}${d[12]}`, ...limits.map((b) => hex(b))].join('.');
}

/** A track's codec and size, from the first way its samples are written that we can decode. */
function formatOf(v: DataView, stsd: Box): Pick<Mp4Index, 'codec' | 'description' | 'width' | 'height'> | null {
  for (const entry of boxesIn(v, stsd.start + 8, stsd.end)) {
    const hevc = entry.type === 'hvc1' || entry.type === 'hev1';
    if (!hevc && entry.type !== 'avc1' && entry.type !== 'avc3') continue;
    // 78 bytes of fixed fields stand before the boxes of a picture's entry.
    if (entry.start + 78 > entry.end) return null;
    const setup = boxesIn(v, entry.start + 78, entry.end).find((b) => b.type === (hevc ? 'hvcC' : 'avcC'));
    if (!setup) return null;
    const description = new Uint8Array(v.buffer as ArrayBuffer, v.byteOffset + setup.start, setup.end - setup.start).slice();
    const codec = hevc ? hevcCodec(description) : avcCodec(description);
    const width = v.getUint16(entry.start + 24);
    const height = v.getUint16(entry.start + 26);
    return codec && width && height ? { codec, description, width, height } : null;
  }
  return null;
}

function rotationOf(v: DataView, tkhd: Box): Mp4Index['rotation'] {
  const at = tkhd.start + (v.getUint8(tkhd.start) === 1 ? 52 : 40);
  if (at + 20 > tkhd.end) return 0;
  const [a, b, c, d] = [0, 4, 12, 16].map((by) => Math.sign(v.getInt32(at + by)));
  if (!a && !d) return b > 0 && c < 0 ? 90 : b < 0 && c > 0 ? 270 : 0;
  return a < 0 && d < 0 ? 180 : 0;
}

/** Which samples are key frames, evenly thinned out. Without a list of them, all are. */
function keySamples(v: DataView, stss: Box | null, samples: number): number[] | null {
  const rows = stss && rowsOf(v, stss, 4);
  if (stss && !rows) return null;
  const count = rows ? rows.count : samples;
  const step = Math.max(1, count / MAX_KEYS);
  const keys: number[] = [];
  for (let i = 0; i < count; i += step) {
    const row = Math.floor(i);
    const sample = rows ? v.getUint32(rows.at(row)) - 1 : row;
    if (sample < 0 || sample >= samples || sample <= (keys[keys.length - 1] ?? -1)) return null;
    keys.push(sample);
  }
  return keys;
}

function keyFrames(v: DataView, stbl: Box, timescale: number): { keys: KeyFrame[]; seconds: number } | null {
  const [stsz, stsc, stts, stss] = ['stsz', 'stsc', 'stts', 'stss'].map((type) => boxAt(v, stbl, type));
  const far = boxAt(v, stbl, 'co64');
  const offsets = far ?? boxAt(v, stbl, 'stco');
  if (!stsz || !stsc || !stts || !offsets || stsz.start + 12 > stsz.end) return null;

  // One size for all of them, or a table with each.
  const same = v.getUint32(stsz.start + 4);
  const sizes = same ? null : rowsOf(v, stsz, 4, 12);
  const samples = same ? v.getUint32(stsz.start + 8) : (sizes?.count ?? 0);
  const chunks = rowsOf(v, offsets, far ? 8 : 4);
  const runs = rowsOf(v, stsc, 12);
  const times = rowsOf(v, stts, 8);
  if (!samples || samples > MAX_SAMPLES || !chunks || !runs?.count || !times) return null;
  const sizeOf = (sample: number) => (sizes ? v.getUint32(sizes.at(sample)) : same);

  const wanted = keySamples(v, stss, samples);
  if (!wanted?.length) return null;

  // When each is shown: samples come in stretches of one length each.
  let stretch = 0;
  let before = 0;
  let clock = 0;
  const secondsAt = (sample: number) => {
    for (; stretch < times.count; stretch++) {
      const [count, each] = [v.getUint32(times.at(stretch)), v.getUint32(times.at(stretch) + 4)];
      if (sample < before + count) return (clock + (sample - before) * each) / timescale;
      before += count;
      clock += count * each;
    }
    return clock / timescale;
  };

  const keys: KeyFrame[] = [];
  let next = 0;
  let run = 0;
  let first = 0;
  for (let chunk = 0; chunk < chunks.count && next < wanted.length && first < samples; chunk++) {
    while (run + 1 < runs.count && v.getUint32(runs.at(run + 1)) <= chunk + 1) run++;
    const last = Math.min(samples, first + v.getUint32(runs.at(run) + 4));
    if (wanted[next] < last) {
      let at = far ? uint64(v, chunks.at(chunk)) : v.getUint32(chunks.at(chunk));
      for (let sample = first; sample < last && next < wanted.length; sample++) {
        const size = sizeOf(sample);
        if (sample === wanted[next]) {
          const seconds = secondsAt(sample);
          if (size > 0 && size <= MAX_FRAME_BYTES && Number.isSafeInteger(at + size)) keys.push({ seconds, offset: at, size });
          next++;
        }
        at += size;
      }
    }
    first = last;
  }
  return keys.length ? { keys, seconds: secondsAt(samples) } : null;
}

function trackOf(v: DataView, trak: Box): Mp4Index | null {
  const mdhd = boxAt(v, trak, 'mdia', 'mdhd');
  const hdlr = boxAt(v, trak, 'mdia', 'hdlr');
  const tkhd = boxAt(v, trak, 'tkhd');
  const stbl = boxAt(v, trak, 'mdia', 'minf', 'stbl');
  const stsd = stbl && boxAt(v, stbl, 'stsd');
  if (!mdhd || !hdlr || !tkhd || !stbl || !stsd || hdlr.start + 12 > hdlr.end || typeAt(v, hdlr.start + 8) !== 'vide') return null;
  const timescale = v.getUint32(mdhd.start + (v.getUint8(mdhd.start) === 1 ? 20 : 12));
  const format = timescale ? formatOf(v, stsd) : null;
  const frames = format && keyFrames(v, stbl, timescale);
  return frames && { ...format, ...frames, rotation: rotationOf(v, tkhd) };
}

/** The first track with pictures, from the body of a `moov` box. */
export function parseIndex(moov: Uint8Array): Mp4Index | null {
  const v = viewOf(moov);
  try {
    for (const trak of boxesIn(v, 0, v.byteLength)) {
      const track = trak.type === 'trak' ? trackOf(v, trak) : null;
      if (track) return track;
    }
  } catch (err) {
    // A field past the end of what is there.
    if (!(err instanceof RangeError)) throw err;
  }
  return null;
}

/**
 * Finds the index, at either end of the file, and reads it. Null for anything but an MP4 with
 * H.264 or HEVC in it. What `read` rejects with goes through.
 */
export async function readMp4Index(read: ReadBytes): Promise<Mp4Index | null> {
  let at = 0;
  for (let i = 0; i < MAX_TOP_BOXES; i++) {
    const bytes = await read(at, 16);
    const head = headerAt(viewOf(bytes), 0);
    if (!head || (i === 0 && head.type !== 'ftyp') || !head.size) return null;
    if (head.type === 'moov') {
      const length = head.size - head.header;
      if (length > MAX_INDEX_BYTES) return null;
      const moov = await read(at + head.header, length);
      return moov.length === length ? parseIndex(moov) : null;
    }
    at += head.size;
    if (!Number.isSafeInteger(at)) return null;
  }
  return null;
}

/** The key frame nearest to a moment. */
export const keyNear = (keys: KeyFrame[], seconds: number): KeyFrame =>
  keys.reduce((best, key) => (Math.abs(key.seconds - seconds) < Math.abs(best.seconds - seconds) ? key : best));

/** Up to `count` of them, evenly over the clip and each once. */
export function keysAcross(index: Mp4Index, count: number): KeyFrame[] {
  return [...new Set(Array.from({ length: count }, (_, i) => keyNear(index.keys, ((i + 0.5) / count) * index.seconds)))];
}
