import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import type { WiroCurated, WiroTool } from '../../../shared/genWiro.ts';
import { createCatalog } from './catalog.ts';
import { CURATED } from './curated.ts';
import type { ProviderTask } from './provider.ts';
import { createProviders } from './providers.ts';
import type { FalClient } from './fal.ts';
import type { AssetFiles } from './files.ts';
import type { Media } from './media.ts';
import type { WiroClient } from './wiro.ts';

/** What the gen specs share: wiro's own schemas as read on 2026-12-27, and stand-ins for what they talk to. */

export const TOOLS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/wiro-tools.json'), 'utf8')) as Record<string, WiroTool>;
export const CURATED_FIXTURES = CURATED.filter((c): c is WiroCurated => c.provider === 'wiro' && Boolean(TOOLS[c.slug]));

/** wiro, answering for its catalogue alone. */
export const wiroDetails = (detail: WiroClient['detail'] = async (slug) => TOOLS[slug] ?? null) => createProviders({ wiro: { configured: true, detail } as WiroClient, fal: { configured: false } as FalClient });

/** A catalogue on the fixtures, with no database and no wiro. */
export const fixtureCatalog = () =>
  createCatalog({
    prisma: { genModel: { findMany: async () => [], upsert: async () => ({}) } } as never,
    providers: wiroDetails(),
    curated: CURATED_FIXTURES,
  });

/** The same with fal's models, which are all in our own code. */
export const falCatalog = () =>
  createCatalog({
    prisma: { genModel: { findMany: async () => [], upsert: async () => assert.fail('there is nothing of fal’s to keep') } } as never,
    providers: createProviders({ wiro: { configured: false } as WiroClient, fal: fakeFal() }),
  });

/** Both of them. */
export const wholeCatalog = () => {
  const [wiro, fal] = [fixtureCatalog(), falCatalog()];
  return { list: async () => [...(await wiro.list()), ...(await fal.list())], get: async (slug: string) => (await wiro.get(slug)) ?? fal.get(slug) };
};

export function memoryFiles(): AssetFiles & { kept: Map<string, Buffer> } {
  const kept = new Map<string, Buffer>();
  return {
    kept,
    put: async (key, body) => void kept.set(key, body),
    get: async (key) => {
      const body = kept.get(key);
      if (!body) throw new Error(`no ${key}`);
      return body;
    },
    has: async (key) => kept.has(key),
    remove: async (keys) => keys.forEach((key) => kept.delete(key)),
    url: async (key, download) => `https://files.test/${key}${download ? `?as=${download}` : ''}`,
  };
}

export const WAITING: ProviderTask = { state: 'waiting', outputs: [], chargedUsd: null, totalUsd: null, error: '' };
export const DONE: ProviderTask = { state: 'succeeded', outputs: [{ url: 'https://cdn1.wiro.ai/x/0.png', mime: 'image/png' }], chargedUsd: 0.05, totalUsd: 0.06, error: '' };

export interface FakeWiro extends WiroClient {
  sent: { slug: string; input: Record<string, unknown> }[];
  stopped: string[];
  /** What a run answers; by default it is done at once. */
  tasks: Map<string, ProviderTask>;
  /** Takes the place of the next submits, one each. */
  refuse: (Error | null)[];
}

export function fakeWiro(): FakeWiro {
  const prefix = randomUUID();
  const w: FakeWiro = {
    configured: true,
    sent: [],
    stopped: [],
    tasks: new Map(),
    refuse: [],
    detail: async (slug) => TOOLS[slug] ?? null,
    async submit(slug, input) {
      w.sent.push({ slug, input });
      const err = w.refuse.shift();
      if (err) throw err;
      return `${prefix}-${w.sent.length}`;
    },
    task: async (id) => w.tasks.get(id.split('-').at(-1)!) ?? DONE,
    stop: async (id) => void w.stopped.push(id),
  };
  return w;
}

export interface FakeFal extends FalClient {
  sent: { endpoint: string; input: Record<string, unknown> }[];
  /** What a run answers; by default it is done at once. */
  tasks: Map<string, ProviderTask>;
}

/** fal, whose runs are done at once and never say what they cost. */
export function fakeFal(): FakeFal {
  const prefix = randomUUID();
  const f: FakeFal = {
    configured: true,
    sent: [],
    tasks: new Map(),
    async submit(endpoint, input) {
      f.sent.push({ endpoint, input });
      return `${endpoint}#${prefix}-${f.sent.length}`;
    },
    task: async (id) => f.tasks.get(id.split('-').at(-1)!) ?? { ...WAITING, state: 'succeeded', outputs: [{ url: 'https://v3b.fal.media/x/0.png', mime: 'image/png' }], cost: 'as-expected' },
    stop: async () => {},
  };
  return f;
}

export const PICTURE: Media = { kind: 'image', mime: 'image/webp', ext: 'webp', body: Buffer.from('picture'), width: 1600, height: 900, thumb: Buffer.from('small') };
export const okFetch = (async () => new Response('bytes')) as unknown as typeof fetch;

/** The database half is opt-in, as in ../shares.test.ts. */
dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });
const DB_URL = process.env.STORAGE_TEST_DATABASE_URL;
export const skipDb = DB_URL ? false : 'set STORAGE_TEST_DATABASE_URL to a scratch Postgres to run the gen database tests';
export const testPrisma = () => new PrismaClient({ datasources: { db: { url: DB_URL! } } });
export const newUser = () => `test-gen-${randomUUID()}`;
export async function forget(prisma: PrismaClient, users: string[]): Promise<void> {
  const where = { userId: { in: users } };
  await prisma.asset.deleteMany({ where });
  await prisma.genJob.deleteMany({ where });
  await prisma.assetFolder.deleteMany({ where });
}
