/**
 * The pictures of the library's 3D. Storage keeps the files and cannot see into this kind,
 * so the first browser to have one on screen draws it: how it stands at rest, and once
 * round it, for its thumbnail. three.js itself is read only then (lib/model3d.ts).
 */
import type { AssetInfo } from '@lines/shared';
import { noteAsset, useGenStore } from './gen';
import { UPLOADS_DIRECT, genApi } from './genApi';
import { isPhoneDevice } from './layout';

/** The file's own name, which a changed scene has a new one of. */
export const fileOf = (asset: AssetInfo): string => new URL(asset.url).pathname.split('/').at(-1)!;

/** Files read lately, by name: drawn, opened and opened again, one is read once. */
const read = new Map<string, Promise<ArrayBuffer>>();
const READ_MAX = 4;

async function fetched(id: string): Promise<ArrayBuffer> {
  const text = atob((await genApi.assetData(id)).data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}

export function modelBytes(asset: AssetInfo): Promise<ArrayBuffer> {
  const file = fileOf(asset);
  const bytes = read.get(file) ?? fetched(asset.id);
  read.delete(file);
  read.set(file, bytes);
  bytes.catch(() => read.delete(file));
  for (const old of read.keys()) if (read.size > READ_MAX) read.delete(old);
  return bytes;
}

/** Files drawn from here, or tried: once is enough. */
const tried = new Set<string>();
/** One after another, a moment after the page asked for them. */
let queue: Promise<unknown> = Promise.resolve();

async function draw(asset: AssetInfo, file: string): Promise<void> {
  // Changed or deleted while it waited.
  const now = useGenStore.getState().assets.find((a) => a.id === asset.id);
  if (!now || now.scrub || fileOf(now) !== file) return;
  const [{ photograph }, bytes] = await Promise.all([import('./model3d'), modelBytes(now)]);
  const { front, around, columns } = await photograph(bytes);
  // In this order: with its picture at rest, storage has all of it.
  await genApi.drawn(asset.id, around, { as: 'around', file, columns });
  noteAsset(await genApi.drawn(asset.id, front, { as: 'front', file }));
}

/** Has a 3D asset drawn that has no pictures of its own yet. A phone leaves that to a computer. */
export function drawSoon(asset: AssetInfo): void {
  const file = fileOf(asset);
  if (asset.scrub || tried.has(file) || !UPLOADS_DIRECT || isPhoneDevice()) return;
  tried.add(file);
  queue = queue
    .then(() => new Promise((resolve) => setTimeout(resolve, 300)))
    .then(() => draw(asset, file))
    .catch((err: unknown) => console.warn(`${asset.name} was not drawn:`, err));
}
