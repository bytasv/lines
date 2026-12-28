/** What an asset's preview has to know of a file, found out here: storage works it out for the library's own. */
import type { AssetInfo } from '@lines/shared';
import { peaksOf } from './soundPeaks';

/** Larger sounds are played without their shape: all of one is decoded for it. */
const PEAKS_MAX_BYTES = 30 * 1024 * 1024;

const pictureSize = (url: string) =>
  new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('This picture cannot be shown here.'));
    img.src = url;
  });

const clipSize = (url: string) =>
  new Promise<{ width: number; height: number; seconds: number }>((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => resolve({ width: video.videoWidth, height: video.videoHeight, seconds: video.duration });
    video.onerror = () => reject(new Error('This file cannot be played here.'));
    video.src = url;
  });

/** Calls `show` once it can be shown, and for a sound again once its shape is known. */
export async function readMedia(file: { url: string; blob: Blob; name: string; kind: 'image' | 'video' | 'audio' }, show: (asset: AssetInfo) => void): Promise<void> {
  const { url, blob, name } = file;
  const base: AssetInfo = { id: url, name, kind: file.kind, folder: null, mime: blob.type, bytes: blob.size, starred: false, createdAt: 0, url };
  if (file.kind === 'image') return show({ ...base, ...(await pictureSize(url)) });
  // A sound too: one that cannot be played says so instead of standing there.
  const { width, height, seconds } = await clipSize(url);
  const asset = { ...base, ...(Number.isFinite(seconds) ? { seconds } : {}) };
  // A clip with nothing to see is a sound.
  if (width && height && file.kind === 'video') return show({ ...asset, width, height });
  const sound: AssetInfo = { ...asset, kind: 'audio' };
  show(sound);
  if (blob.size > PEAKS_MAX_BYTES) return;
  try {
    // As few samples as a browser goes down to: only its loudness is looked at.
    const decoded = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await blob.arrayBuffer());
    show({ ...sound, peaks: peaksOf(decoded.getChannelData(0)) });
  } catch {
    // It plays all the same, along a flat line.
  }
}
