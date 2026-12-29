import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { useStore } from '../store';
import { createPreviewCache, createRequestQueue, Disconnected, type Settled, type Wait } from './filePreviewCache';
import { MEDIA_CHUNK_BYTES, MediaError, readMediaChunk } from './files';
import { mediaKindFor } from './language';
import { readMedia } from './mediaFile';
import { keyNear, keysAcross, readMp4Index, type KeyFrame, type Mp4Index } from './mp4Frames';

/*
 * Small previews of files on the machine, for the chips and the strip of a reply. Read
 * through the bridge's `media` route, which serves any stretch of a file: of a clip only its
 * index and single key frames are read. Never of a web address (lib/markdownImage).
 */

const WIDTH = 480;
/** All of a long page's screenshot is drawn, only smaller. */
const MAX_HEIGHT = 960;
const STILLS = 8;
/** Where a clip's own still is from: its opening frame is often black. */
const STILL_AT = 0.1;

/** Read whole up to here; a clip only when its index cannot be read. */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
const MAX_CLIP_BYTES = 8 * 1024 * 1024;
const MAX_SOUND_BYTES = 2 * 1024 * 1024;
/** The first read of each kind: a clip's start or a small file whole. */
const HEAD_BYTES = { video: 32 * 1024, image: 256 * 1024, audio: 64 * 1024 };
/** A decoder or a player that says nothing by then will not. */
const DECODE_MS = 10_000;

export interface Still {
  seconds: number;
  url: string;
}

export interface FilePreview {
  kind: 'video' | 'image' | 'audio';
  /** Of the file. */
  bytes: number;
  /** A small picture of it. None for a sound, nor for a clip this browser cannot draw. */
  url?: string;
  /** Of the picture itself, upright. */
  width?: number;
  height?: number;
  seconds?: number;
  /** A sound's shape, 0 to 100. */
  peaks?: number[];
  index?: Mp4Index;
  /** Already drawn along with `url`, where the whole clip had to be loaded for it. */
  stills?: Still[];
}

const queued = createRequestQueue();

/** A file, read in stretches as they are asked for. The first one stays at hand. */
function openFile(deviceId: string, path: string, wait: Wait, head: number) {
  let start: { bytes: Uint8Array<ArrayBuffer>; size: number; mediaType: string } | undefined;

  const request = (offset: number, length: number) =>
    queued(wait, () =>
      readMediaChunk(path, offset, Math.min(length, MEDIA_CHUNK_BYTES), deviceId).catch((err) => {
        throw err instanceof MediaError ? err : new Disconnected();
      }),
    );
  const opened = async () => (start ??= await request(0, head));

  /** Fewer bytes than asked for only where the file ends. */
  const read = async (offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> => {
    const { bytes: first, size } = await opened();
    const end = Math.min(size, offset + length);
    if (offset >= end) return new Uint8Array();
    if (end <= first.length) return first.subarray(offset, end);
    const all = new Uint8Array(end - offset);
    let have = Math.max(0, first.length - offset);
    if (have) all.set(first.subarray(offset));
    while (have < all.length) {
      const { bytes } = await request(offset + have, all.length - have);
      if (!bytes.length) return all.subarray(0, have);
      all.set(bytes.subarray(0, all.length - have), have);
      have += bytes.length;
    }
    return all;
  };

  return {
    read,
    size: async () => (await opened()).size,
    whole: async () => {
      const { size, mediaType } = await opened();
      return new Blob([await read(0, size)], { type: mediaType });
    },
  };
}
type OpenedFile = ReturnType<typeof openFile>;

const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('It took too long to decode.')), DECODE_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

/** `source`, `width` × `height` as it lies, drawn small and upright. */
async function drawSmall(source: CanvasImageSource, width: number, height: number, type: 'image/jpeg' | 'image/webp', rotation: Mp4Index['rotation'] = 0): Promise<string> {
  const lying = rotation % 180 !== 0;
  const [w, h] = lying ? [height, width] : [width, height];
  const scale = Math.min(1, WIDTH / w, MAX_HEIGHT / h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Nothing to draw on.');
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(scale, scale);
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(source, -width / 2, -height / 2, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
  if (!blob) throw new Error('It could not be drawn.');
  return URL.createObjectURL(blob);
}

/** A picture of each key frame, in order. Null where this browser has no decoder for it. */
async function decodeStills(index: Mp4Index, keys: KeyFrame[], read: OpenedFile['read']): Promise<Still[] | null> {
  if (typeof VideoDecoder === 'undefined') return null;
  const config: VideoDecoderConfig = { codec: index.codec, description: index.description, codedWidth: index.width, codedHeight: index.height };
  if (!(await VideoDecoder.isConfigSupported(config).catch(() => null))?.supported) return null;
  // Read before the decoder is made: one left waiting is taken away by the browser.
  const frames: Uint8Array[] = [];
  for (const key of keys) frames.push(await read(key.offset, key.size));

  const drawing: Promise<string>[] = [];
  let decoder: VideoDecoder | undefined;
  try {
    await inTime(
      new Promise<void>((resolve, reject) => {
        decoder = new VideoDecoder({
          output: (frame) => {
            drawing.push(drawSmall(frame, frame.displayWidth, frame.displayHeight, 'image/jpeg', index.rotation));
            frame.close();
          },
          error: reject,
        });
        decoder.configure(config);
        frames.forEach((data, i) => decoder!.decode(new EncodedVideoChunk({ type: 'key', timestamp: i, data })));
        decoder.flush().then(resolve, reject);
      }),
    );
    if (drawing.length !== keys.length) throw new Error('Not every frame came out.');
    return (await Promise.all(drawing)).map((url, i) => ({ seconds: keys[i].seconds, url }));
  } catch {
    for (const url of await Promise.allSettled(drawing)) if (url.status === 'fulfilled') URL.revokeObjectURL(url.value);
    return null;
  } finally {
    if (decoder && decoder.state !== 'closed') decoder.close();
  }
}

/** The same through a player, for a clip that is loaded whole: its size, its length and its stills. */
async function playStills(blob: Blob): Promise<Pick<FilePreview, 'url' | 'width' | 'height' | 'seconds' | 'stills'> | null> {
  const src = URL.createObjectURL(blob);
  const video = document.createElement('video');
  const stills: Still[] = [];
  const heard = (event: 'loadeddata' | 'seeked') =>
    inTime(
      new Promise<void>((resolve, reject) => {
        video.addEventListener(event, () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error('This clip cannot be played here.')), { once: true });
      }),
    );
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = src;
    await heard('loadeddata');
    const { videoWidth: width, videoHeight: height } = video;
    if (!width || !height) return null;
    // One written live does not say how long it is, and cannot be gone through.
    const seconds = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
    for (const part of seconds ? [STILL_AT, ...Array.from({ length: STILLS }, (_, i) => (i + 0.5) / STILLS)] : [0]) {
      if (seconds) {
        const found = heard('seeked');
        video.currentTime = part * seconds;
        await found;
      }
      stills.push({ seconds: part * (seconds ?? 0), url: await drawSmall(video, width, height, 'image/jpeg') });
    }
    const [first, ...rest] = stills;
    return { url: first.url, width, height, seconds, stills: rest };
  } catch {
    for (const still of stills) URL.revokeObjectURL(still.url);
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(src);
  }
}

async function readClip(file: OpenedFile): Promise<FilePreview> {
  const index = await readMp4Index(file.read);
  const bytes = await file.size();
  if (index) {
    const [width, height] = index.rotation % 180 ? [index.height, index.width] : [index.width, index.height];
    const known: FilePreview = { kind: 'video', bytes, width, height, seconds: index.seconds };
    const still = await decodeStills(index, [keyNear(index.keys, index.seconds * STILL_AT)], file.read);
    if (still) return { ...known, index, url: still[0].url };
    return { ...known, ...(bytes <= MAX_CLIP_BYTES ? await playStills(await file.whole()) : null) };
  }
  return { kind: 'video', bytes, ...(bytes <= MAX_CLIP_BYTES ? await playStills(await file.whole()) : null) };
}

async function readPicture(file: OpenedFile): Promise<FilePreview> {
  const bytes = await file.size();
  if (bytes > MAX_PICTURE_BYTES) throw new Error('Too large for a preview.');
  const blob = await file.whole();
  const url = URL.createObjectURL(blob);
  let keep = false;
  try {
    const img = new Image();
    img.src = url;
    // Safari's `decode` turns some drawings down that it shows all the same.
    await inTime(new Promise((resolve, reject) => Object.assign(img, { onload: resolve, onerror: () => reject(new Error('Not a picture.')) })));
    const { naturalWidth: width, naturalHeight: height } = img;
    // A drawing stays one: only an <img> shows it, where its scripts and links are dead.
    keep = blob.type === 'image/svg+xml';
    if (keep) return { kind: 'image', bytes, url, ...(width && height ? { width, height } : {}) };
    return { kind: 'image', bytes, width, height, url: await drawSmall(img, width, height, 'image/webp') };
  } finally {
    if (!keep) URL.revokeObjectURL(url);
  }
}

async function readSound(file: OpenedFile, name: string): Promise<FilePreview> {
  const bytes = await file.size();
  if (bytes > MAX_SOUND_BYTES) return { kind: 'audio', bytes };
  return { kind: 'audio', bytes, ...(await soundShape(await file.whole(), name)) };
}

/** How long a sound is and its shape, as far as this browser can tell. */
export async function soundShape(blob: Blob, name: string): Promise<Pick<FilePreview, 'seconds' | 'peaks'>> {
  const url = URL.createObjectURL(blob);
  const shape: Pick<FilePreview, 'seconds' | 'peaks'> = {};
  try {
    await inTime(readMedia({ url, blob, name, kind: 'audio' }, ({ seconds, peaks }) => Object.assign(shape, { seconds, peaks })));
  } catch {
    // Named all the same, along a flat line.
  } finally {
    URL.revokeObjectURL(url);
  }
  return shape;
}

const keyOf = (deviceId: string, path: string) => `${deviceId}\n${path}`;
const partsOf = (key: string) => {
  const cut = key.indexOf('\n');
  return { deviceId: key.slice(0, cut), path: key.slice(cut + 1) };
};

const previews = createPreviewCache<FilePreview>({
  limit: 80,
  load: async (key, wait) => {
    const { deviceId, path } = partsOf(key);
    const kind = mediaKindFor(path);
    if (!kind || kind === 'pdf') throw new Error('Nothing to preview.');
    const file = openFile(deviceId, path, wait, HEAD_BYTES[kind]);
    return kind === 'video' ? readClip(file) : kind === 'image' ? readPicture(file) : readSound(file, path.split('/').pop()!);
  },
  dispose: ({ url, stills }) => [url, ...(stills ?? []).map((s) => s.url)].forEach((u) => u && URL.revokeObjectURL(u)),
});

/** Only of clips the pointer has been on, so far fewer are kept. */
const scrubs = createPreviewCache<Still[]>({
  limit: 20,
  load: async (key, wait) => {
    const { deviceId, path } = partsOf(key);
    const file = openFile(deviceId, path, wait, HEAD_BYTES.video);
    const known = previews.peek(key, '');
    const index = (known?.state === 'ready' && known.value.index) || (await readMp4Index(file.read));
    const stills = index && (await decodeStills(index, keysAcross(index, STILLS), file.read));
    if (!stills) throw new Error('This clip cannot be gone through.');
    return stills;
  },
  dispose: (stills) => stills.forEach((s) => URL.revokeObjectURL(s.url)),
});

type Cache<T> = Pick<ReturnType<typeof createPreviewCache<T>>, 'peek' | 'watch'>;

/** The machine a file named on screen is on, as `fileRequest` picks it. */
const machineOf = (s: ReturnType<typeof useStore.getState>) => (s.selectedSessionId && s.sessionMachine[s.selectedSessionId]) || s.primaryDeviceId || '';

function useCached<T>(cache: Cache<T>, path: string | undefined, by: string, urgent: boolean): Settled<T> | undefined {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const deviceId = useStore(machineOf);
  // Asked again once the machine is back: what it could not answer is not held against the file.
  const connected = useStore((s) => s.machines[machineOf(s)]?.connectionStatus === 'connected');
  const key = path && keyOf(deviceId, path);
  useEffect(() => (key ? cache.watch(key, by, changed, urgent) : undefined), [cache, key, by, urgent, connected]);
  return key ? cache.peek(key, by) : undefined;
}

/**
 * A media file's small preview: undefined while it loads, and without a `path`. `by` is the
 * reply that names it: one that failed for another reply is tried again, as an agent may
 * name a file before it has made it.
 */
export const useFilePreview = (path: string | undefined, by: string, urgent = false) => useCached(previews, path, by, urgent);
/** What is known of it at once, without loading it. */
export const loadedPreview = (path: string, by: string) => previews.peek(keyOf(machineOf(useStore.getState()), path), by);

/** Which of `paths` could not be shown in this reply, whoever in it found out. */
export function useFailedPreviews(paths: string[], by: string): ReadonlySet<string> {
  const failed = useSyncExternalStore(previews.listen, () => paths.filter((p) => loadedPreview(p, by)?.state === 'failed').join('\n'));
  return new Set(failed.split('\n'));
}

/** The stills a clip is gone through with. Give a `path` only once the pointer is on it. */
export const useScrubStills = (path: string | undefined) => useCached(scrubs, path, '', true);
