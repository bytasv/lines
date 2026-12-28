import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SPEECH_MAX_S, type AssetKind } from '../../../shared/genAi.ts';
import { isGlb, readGlb } from './glb.ts';

/**
 * A file on its way into the library, from a model or from a user. What it claims to be
 * counts for nothing: its bytes say what it is, and a file that is none of the types
 * below is refused. Without ffmpeg a clip has no still and no small copy, and a sound no
 * waveform; both are assets all the same. So is 3D, which a browser has yet to draw.
 */
export interface Media {
  kind: AssetKind;
  mime: string;
  ext: string;
  body: Buffer;
  width?: number;
  height?: number;
  seconds?: number;
  /** Small WebP: the picture, or a clip's first frame. */
  thumb?: Buffer;
  /** A clip's first frame at full size, as WebP. */
  poster?: Buffer;
  /** A clip's small copy, for going through it on its thumbnail. */
  scrub?: Buffer;
  peaks?: number[];
}

export class MediaError extends Error {}

const THUMB_PX = 640;
/** A bomb unpacks to far more than any model makes (8K square is 67 MP). */
const MAX_PIXELS = 160_000_000;
export const PEAKS = 96;

interface Sniffed {
  kind: AssetKind;
  mime: string;
  ext: string;
}

/** What the first bytes say a file is; null for anything not kept here. */
export function sniff(b: Buffer): Sniffed | null {
  const at = (from: number, to: number) => b.subarray(from, to).toString('latin1');
  if (b.length < 12) return null;
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return { kind: 'image', mime: 'image/png', ext: 'png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  if (at(0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  if (at(0, 4) === 'II*\0' || at(0, 4) === 'MM\0*') return { kind: 'image', mime: 'image/tiff', ext: 'tiff' };
  if (at(4, 8) === 'ftyp') {
    const brand = at(8, 12);
    if (/^avi[fs]$/.test(brand)) return { kind: 'image', mime: 'image/avif', ext: 'avif' };
    if (/^(hei[cfsx]|hev[cx]|mif1|msf1)$/.test(brand)) return null;
    if (/^M4[AB] /.test(brand)) return { kind: 'audio', mime: 'audio/mp4', ext: 'm4a' };
    return brand === 'qt  ' ? { kind: 'video', mime: 'video/quicktime', ext: 'mov' } : { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav', ext: 'wav' };
  if (at(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' };
  if (at(0, 4) === 'fLaC') return { kind: 'audio', mime: 'audio/flac', ext: 'flac' };
  if (at(0, 4) === 'OggS') return { kind: 'audio', mime: 'audio/ogg', ext: 'ogg' };
  if (isGlb(b)) return { kind: '3d', mime: 'model/gltf-binary', ext: 'glb' };
  return null;
}

/** Null when the tool is missing or fails: what it would have told is left out. */
function tool(name: string, args: string[]): Promise<Buffer | null> {
  return new Promise((resolve) => {
    execFile(name, args, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 60_000 }, (err, stdout) => {
      if (err && (err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[storage] ${name} failed:`, err.message.split('\n')[0]);
      resolve(err ? null : stdout);
    });
  });
}
/** Only the file it was given: a playlist or an address inside one must not be followed. */
const LOCAL = ['-protocol_whitelist', 'file,pipe'];

/** The loudest sample of each stretch, against the loudest of all: 0 to 100. */
export function peaksOf(samples: Buffer, buckets = PEAKS): number[] | undefined {
  const n = Math.floor(samples.length / 2);
  if (n < buckets) return undefined;
  const loud = Array.from({ length: buckets }, (_, i) => {
    let max = 0;
    for (let j = Math.floor((i * n) / buckets); j < Math.floor(((i + 1) * n) / buckets); j++) max = Math.max(max, Math.abs(samples.readInt16LE(j * 2)));
    return max;
  });
  const top = Math.max(...loud);
  return loud.map((v) => (top ? Math.round((v / top) * 100) : 0));
}

/** Puts a file where the tools can read it, for as long as `use` takes. */
async function onDisk<T>(body: Buffer, ext: string, use: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'lines-gen-'));
  try {
    const file = path.join(dir, `in.${ext}`);
    await writeFile(file, body);
    return await use(file);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** The short side of a clip's small copy, at most: a thumbnail's own size on a sharp screen. */
const SCRUB_PX = 320;
const SCRUB_FPS = 15;
/** So many frames at most, however long the clip is. */
const SCRUB_FRAMES = 900;
/** From here on only the frames that stand by themselves are read: a long upload would take minutes. */
const SCRUB_LONG_S = 120;

/** A frame that stands by itself every sixth: any moment is there as fast as it is asked for, forwards and back. */
const SMALL = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-g', '6', '-bf', '0', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

/** What a clip's picture is like. */
async function clipOf(file: string): Promise<{ width?: number; height?: number; color_space?: string; seconds: number }> {
  const told = await tool('ffprobe', ['-v', 'error', ...LOCAL, '-select_streams', 'v:0', '-show_entries', 'stream=width,height,color_space:format=duration', '-of', 'json', file]);
  const { streams, format } = JSON.parse(told?.toString('utf8') || '{}') as { streams?: { width?: number; height?: number; color_space?: string }[]; format?: { duration?: string } };
  return { ...streams?.[0], seconds: Number(format?.duration) || 0 };
}

/** A clip small and silent. About 60 KB for a second. */
async function scrubOf(file: string): Promise<Buffer | undefined> {
  const { seconds, height = 0, color_space = 'unknown' } = await clipOf(file);
  const side = (of: string) => `trunc(min(${SCRUB_PX},${of})/2)*2`;
  const filters = [
    `fps=${Math.min(SCRUB_FPS, SCRUB_FRAMES / Math.max(1, seconds)).toFixed(3)}`,
    `scale='if(gte(iw,ih),-2,${side('iw')})':'if(gte(iw,ih),${side('ih')},-2)'`,
    // Colours nobody named are read by how large a clip is: the small one would change its own.
    ...(height >= 720 && color_space === 'unknown' ? ['setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709'] : []),
  ];
  const out = path.join(path.dirname(file), 'scrub.mp4');
  const made = await tool('ffmpeg', ['-v', 'error', ...(seconds > SCRUB_LONG_S ? ['-skip_frame', 'nokey'] : []), ...LOCAL, '-i', file, '-map', '0:v:0', '-an', '-vf', filters.join(','), ...SMALL, out]);
  return made ? readFile(out) : undefined;
}
/** The same for a clip that is in the library already. */
export const scrubFor = (body: Buffer): Promise<Buffer | undefined> => onDisk(body, sniff(body)?.ext ?? 'mp4', scrubOf);

/** Frames of a clip in one picture, in rows from its first to its last, for a reader who cannot play it. */
export interface Sheet {
  picture: Buffer;
  columns: number;
  /** The second each frame is from. */
  at: number[];
}
const SHEET_FRAMES = 12;
/** The long side of one: all of them together are about as large as a model looks at. */
const SHEET_PX = 400;

/** From a clip's small copy, which is quick to go through and says how long it is. */
export function sheetOf(small: Buffer): Promise<Sheet | undefined> {
  return onDisk(small, 'mp4', async (file) => {
    const { seconds, width = 0, height = 0 } = await clipOf(file);
    const step = Math.max(1 / SCRUB_FPS, seconds / SCRUB_FRAMES);
    const count = Math.min(SHEET_FRAMES, Math.floor(seconds / step));
    if (count < 2) return undefined;
    const every = (seconds - 1.5 * step) / (count - 1);
    const [columns, scale] = height > width ? [6, `-2:${SHEET_PX}`] : [4, `${SHEET_PX}:-2`];
    const filters = `select='gte(t,selected_n*${every})',scale=${scale},tile=${columns}x${SHEET_FRAMES / columns}:nb_frames=${count}:padding=4`;
    const picture = await tool('ffmpeg', ['-v', 'error', ...LOCAL, '-i', file, '-vf', filters, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '3', '-']);
    return picture?.length ? { picture, columns, at: Array.from({ length: count }, (_, i) => Math.round(i * every * 100) / 100) } : undefined;
  });
}

/** What is heard in a sound or a clip, as speech models read it: a WAV at 16 kHz, one channel. */
export function speechOf(body: Buffer): Promise<Buffer | undefined> {
  return onDisk(body, sniff(body)?.ext ?? 'mp3', async (file) => {
    const out = path.join(path.dirname(file), 'speech.wav');
    const made = await tool('ffmpeg', ['-v', 'error', ...LOCAL, '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-t', String(SPEECH_MAX_S), out]);
    return made ? readFile(out) : undefined;
  });
}

async function thumbOf(sharp: typeof import('sharp'), input: Buffer): Promise<Buffer> {
  return sharp(input, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize({ width: THUMB_PX, height: THUMB_PX, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}

/** What 3D is seen as wherever it cannot be turned. */
export interface Stills {
  poster: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}
/** From a picture of it. `corner`: only what is below and left of a point in it, both as shares of it. */
export async function stillsOf(picture: Buffer, cell?: { top: number; width: number; height: number }): Promise<Stills> {
  const { default: sharp } = await import('sharp');
  try {
    const whole = sharp(picture, { limitInputPixels: MAX_PIXELS });
    const { data, info } = await (cell ? whole.extract({ left: 0, ...cell }) : whole).webp({ quality: 92 }).toBuffer({ resolveWithObject: true });
    return { poster: data, thumb: await thumbOf(sharp, data), width: info.width, height: info.height };
  } catch (err) {
    throw new MediaError(`The picture could not be read: ${(err as Error).message}`);
  }
}

/** 3D once round, as a clip to go through on its thumbnail. `sheet`: its pictures in rows, `columns` across and as many down. */
export async function turnOf(sheet: Buffer, columns: number): Promise<Buffer | undefined> {
  const { default: sharp } = await import('sharp');
  // As plain RGB: a JPEG's own brightness would be taken for a clip's, and all of it come out too light.
  const plain = await sharp(sheet, { limitInputPixels: MAX_PIXELS }).removeAlpha().png({ compressionLevel: 1 }).toBuffer().catch(() => null);
  if (!plain) return undefined;
  return onDisk(plain, 'png', async (file) => {
    const out = path.join(path.dirname(file), 'turn.mp4');
    const filters = `untile=${columns}x${columns},setpts=N/${SCRUB_FPS}/TB,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
    const made = await tool('ffmpeg', ['-v', 'error', ...LOCAL, '-i', file, '-vf', filters, '-r', String(SCRUB_FPS), ...SMALL, out]);
    return made ? readFile(out) : undefined;
  });
}

/**
 * Reads a file, and makes what goes beside it. `convert`: a model's picture, kept as
 * WebP. A user's own file stays as it was sent, except a format browsers do not show.
 */
export async function readMedia(body: Buffer, options: { convert: boolean }): Promise<Media> {
  const what = sniff(body);
  if (!what) throw new MediaError('Not a picture, clip, sound or .glb model Lines can keep');

  if (what.kind === '3d') {
    try {
      readGlb(body);
    } catch (err) {
      throw new MediaError((err as Error).message);
    }
    return { ...what, body };
  }

  if (what.kind === 'image') {
    const { default: sharp } = await import('sharp');
    try {
      const convert = options.convert || what.ext === 'tiff';
      const animated = what.ext === 'gif';
      const picture = sharp(body, { limitInputPixels: MAX_PIXELS }).rotate();
      const { data, info } =
        convert && !animated ? await picture.webp({ quality: 92 }).toBuffer({ resolveWithObject: true }) : { data: null, info: null };
      // Turned the way its camera says, as every browser shows it.
      const size = info ?? (await picture.toBuffer({ resolveWithObject: true })).info;
      return {
        ...(data ? { kind: 'image' as const, mime: 'image/webp', ext: 'webp', body: data } : { ...what, body }),
        width: size.width,
        height: size.height,
        thumb: await thumbOf(sharp, body),
      };
    } catch (err) {
      throw new MediaError(`The picture could not be read: ${(err as Error).message}`);
    }
  }

  return onDisk(body, what.ext, async (file) => {
    const media: Media = { ...what, body };
    const probed = await tool('ffprobe', ['-v', 'error', ...LOCAL, '-show_entries', 'format=duration:stream=codec_type,width,height:stream_side_data=rotation', '-of', 'json', file]);
    if (probed) {
      const info = JSON.parse(probed.toString('utf8') || '{}') as {
        format?: { duration?: string };
        streams?: { codec_type?: string; width?: number; height?: number; side_data_list?: { rotation?: number }[] }[];
      };
      const seconds = Number(info.format?.duration);
      if (Number.isFinite(seconds) && seconds > 0) media.seconds = Math.round(seconds * 10) / 10;
      const video = info.streams?.find((s) => s.codec_type === 'video');
      if (media.kind === 'video' && !video) {
        // An mp4 or webm with sound alone.
        if (!info.streams?.some((s) => s.codec_type === 'audio')) throw new MediaError('The clip has no picture');
        Object.assign(media, { kind: 'audio', mime: what.ext === 'webm' ? 'audio/webm' : 'audio/mp4' });
      } else if (media.kind === 'video' && video?.width && video.height) {
        const turned = Math.abs(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
        [media.width, media.height] = turned ? [video.height, video.width] : [video.width, video.height];
      }
    }
    if (media.kind === 'video') {
      const frame = await tool('ffmpeg', ['-v', 'error', ...LOCAL, '-i', file, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']);
      if (frame?.length) {
        const { default: sharp } = await import('sharp');
        try {
          media.poster = await sharp(frame, { limitInputPixels: MAX_PIXELS }).webp({ quality: 92 }).toBuffer();
          media.thumb = await thumbOf(sharp, frame);
        } catch (err) {
          console.warn('[storage] no still from a clip:', (err as Error).message);
        }
      }
      media.scrub = await scrubOf(file);
    } else {
      const samples = await tool('ffmpeg', ['-v', 'error', ...LOCAL, '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
      media.peaks = samples ? peaksOf(samples) : undefined;
    }
    return media;
  });
}

const MAX_BYTES = 400 * 1024 * 1024;

/** An address a result may be read from: https, and a name on the open internet. */
export function outsideUrl(raw: string): URL {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || isIP(host) || !host.includes('.') || /\.(local|internal|localhost)$/i.test(host)) {
    throw new MediaError(`Refusing to read a result from ${url.origin}`);
  }
  return url;
}

/** Fetches one result. A failed fetch throws a plain Error (try again), a wrong one a MediaError. */
export async function download(raw: string, doFetch: typeof fetch = fetch, maxBytes = MAX_BYTES): Promise<Buffer> {
  let url = outsideUrl(raw);
  const signal = AbortSignal.timeout(180_000);
  for (let hop = 0; hop < 4; hop++) {
    const res = await doFetch(url, { redirect: 'manual', signal });
    const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (to) {
      await res.body?.cancel();
      url = outsideUrl(new URL(to, url).href);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`the result answered HTTP ${res.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body) {
      size += part.length;
      if (size > maxBytes) throw new MediaError('The result is too large to keep');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  throw new Error('too many redirects');
}
