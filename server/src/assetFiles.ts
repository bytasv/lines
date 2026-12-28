/**
 * Copies of the user's assets on this machine, for an agent to open: a tool answers it in
 * words, and a picture is something it reads from a file. They are kept outside every
 * project (`AGENT_ASSETS`), and go once nobody has asked for them for a few days.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AssetInfo } from '@lines/shared';
import type { GenAi } from './genAi.ts';

const KEEP_MS = 3 * 24 * 60 * 60_000;
/** A larger one is not copied for a look: `saveTo` puts it where it is wanted. */
const COPY_MAX_BYTES = 200 * 1024 * 1024;

/** Written beside its place and moved into it, so nothing ever reads half a file. */
export async function writeWhole(target: string, write: (part: string) => Promise<unknown>): Promise<void> {
  const part = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID().slice(0, 8)}.part`);
  try {
    await write(part);
    await fs.promises.rename(part, target);
  } catch (err) {
    await fs.promises.rm(part, { force: true });
    throw err;
  }
}

/** What came over the network, as a file. */
export const saveBody = (body: Response['body'], file: string, opts: { mode?: number; signal?: AbortSignal } = {}): Promise<void> =>
  pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), fs.createWriteStream(file, { flags: 'wx', mode: opts.mode }), { signal: opts.signal });

async function sweep(dir: string): Promise<void> {
  for (const name of await fs.promises.readdir(dir)) {
    const file = path.join(dir, name);
    // Another call may have deleted it meanwhile.
    const used = (await fs.promises.stat(file).catch(() => null))?.mtimeMs ?? Date.now();
    if (Date.now() - used > KEEP_MS) await fs.promises.rm(file, { force: true });
  }
}

/** Copies on their way, by where they go: asked for twice at once, one is fetched. */
const coming = new Map<string, Promise<void>>();

/** The copy at `url`, fetched unless it is here already. */
async function copyOf(gen: Pick<GenAi, 'read'>, url: string, file: string): Promise<string> {
  const now = new Date();
  if (await fs.promises.utimes(file, now, now).then(() => true, () => false)) return file;
  if (!coming.has(file)) {
    const fetched = writeWhole(file, async (part) => saveBody((await gen.read(url)).body, part, { mode: 0o600 }));
    coming.set(file, fetched.finally(() => coming.delete(file)));
  }
  await coming.get(file);
  return file;
}

/** A file of the library by its address, as a copy in `dir` under this name. */
export async function copyInto(gen: Pick<GenAi, 'read'>, url: string, dir: string, name: string): Promise<string> {
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  return copyOf(gen, url, path.join(dir, name.replace(/[^\w.-]/g, '_')));
}

/**
 * An asset as an agent can take it in: `file`, the asset itself, and `look`, a picture of
 * it to open. Why one could not be had is said in its place: the other is of use without it.
 */
export async function openAsset(gen: Pick<GenAi, 'read' | 'derived'>, asset: AssetInfo, dir: string): Promise<Record<string, string>> {
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  await sweep(dir);
  const { name, ext } = path.parse(new URL(asset.url).pathname);
  // 3D by its file's own name: a scene has a new one with every change to it.
  const base = path.join(dir, asset.kind === '3d' ? name.replace(/[^\w.-]/g, '_') : asset.id.replace(/[^\w-]/g, '_'));
  const out: Record<string, string> = {};
  const get = async (name: string, make: () => Promise<string>) => {
    try {
      out[name] = await make();
    } catch (err) {
      out[`${name}Error`] = err instanceof Error ? err.message : String(err);
    }
  };
  const file = async () => {
    if (asset.bytes > COPY_MAX_BYTES) throw new Error(`Too large for a copy here (${Math.round(asset.bytes / 1024 / 1024)} MB): save it into the project.`);
    return copyOf(gen, asset.url, base + ext);
  };
  const frames = async () => {
    const { data, columns, at } = await gen.derived<{ data: string; columns: number; at: number[] }>(asset.id, 'frames');
    // Kubi's picture of a scene is a PNG.
    const sheet = `${base}.frames.${data.startsWith('iVBOR') ? 'png' : 'jpg'}`;
    await writeWhole(sheet, (part) => fs.promises.writeFile(part, data, { encoding: 'base64', mode: 0o600 }));
    out.lookShows =
      asset.kind === '3d'
        ? at.length ? `it from ${at.length} sides, once round it, in rows of ${columns}` : 'it from four sides, as they are called over them'
        : `${at.length} frames of the clip in rows of ${columns}, in order, at ${at.join(', ')} s`;
    return sheet;
  };
  await Promise.all([
    get('file', file),
    (asset.kind === 'video' || asset.kind === '3d') && get('look', frames),
    // No agent opens an AVIF; its small WebP it does.
    asset.mime === 'image/avif' && asset.thumb && get('look', () => copyOf(gen, asset.thumb!, `${base}.thumb.webp`)),
  ]);
  if (asset.kind === 'image' && out.file) out.look ??= out.file;
  return out;
}
