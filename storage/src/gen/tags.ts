import { randomUUID } from 'node:crypto';
import type { PrismaClient, Tag } from '@prisma/client';
import { cleanTag, cleanTags, LIBRARY_TAGS_MAX, TAGS_MAX, type TagInfo } from '../../../shared/genAi.ts';
import { isClash } from './folders.ts';
import { GenRefusal } from './refusal.ts';

/**
 * The library's tags and what has them, in tables of their own. Where the database has not
 * been brought up to those yet, there are none, and adding one says why it cannot.
 */
const noTable = (err: unknown): boolean => (err as { code?: string })?.code === 'P2021';
let told = false;

/** Rows for one statement: a database takes only so many values at a time. */
const ROWS = 5000;
const inLots = <T>(all: T[]): T[][] => Array.from({ length: Math.ceil(all.length / ROWS) }, (_, i) => all.slice(i * ROWS, (i + 1) * ROWS));

const info = ({ id, name, shown }: Tag): TagInfo => ({ id, name, shown });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export interface Tagged {
  /** All of the user's. */
  tags: TagInfo[];
  /** Each asset's, by name. */
  of: Map<string, string[]>;
}

export function createTags(prisma: PrismaClient) {
  const change = async <T>(what: () => Promise<T>): Promise<T> => {
    try {
      return await what();
    } catch (err) {
      if (noTable(err)) throw new GenRefusal(503, 'Tags are not set up on this server yet');
      throw err;
    }
  };
  const all = async (userId: string): Promise<TagInfo[]> => (await prisma.tag.findMany({ where: { userId } })).map(info).sort(byName);
  const taken = (name: string) => new GenRefusal(409, `There is already a tag called ${name}`);
  const named = (raw: unknown): string => {
    const name = cleanTag(raw);
    if (!name) throw new GenRefusal(400, 'It needs a name');
    return name;
  };

  /** Of all of the user's assets without `ids`. */
  async function read(userId: string, ids?: string[]): Promise<Tagged> {
    const of: Tagged['of'] = new Map();
    try {
      const tags = await all(userId);
      const names = new Map(tags.map((t) => [t.id, t.name]));
      const rows = tags.length ? await prisma.assetTag.findMany({ where: { tagId: { in: [...names.keys()] }, ...(ids ? { assetId: { in: ids } } : {}) } }) : [];
      for (const { assetId, tagId } of rows) {
        const has = of.get(assetId);
        if (has) has.push(names.get(tagId)!);
        else of.set(assetId, [names.get(tagId)!]);
      }
      for (const has of of.values()) has.sort((a, b) => a.localeCompare(b));
      return { tags, of };
    } catch (err) {
      if (!noTable(err)) throw err;
      if (!told) console.warn('[storage] no tags table: run `prisma migrate deploy` to have tags');
      told = true;
      return { tags: [], of };
    }
  }

  return {
    read,

    /** Puts tags on the user's own among these, and takes others off. A name there is no tag of yet becomes one; an asset that is full takes no more. */
    change: (userId: string, ids: string[], raw: { add?: unknown; remove?: unknown }): Promise<TagInfo[]> =>
      change(async () => {
        const [add, remove] = [cleanTags(raw.add), cleanTags(raw.remove)];
        const own = (await prisma.asset.findMany({ where: { id: { in: ids }, userId, deletedAt: null }, select: { id: true } })).map((a) => a.id);
        if (remove.length) await prisma.assetTag.deleteMany({ where: { assetId: { in: own }, tag: { userId, name: { in: remove } } } });
        if (add.length && own.length) {
          const had = await read(userId, own);
          const known = new Set(had.tags.map((t) => t.name));
          const made = add.filter((name) => !known.has(name));
          if (known.size + made.length > LIBRARY_TAGS_MAX) throw new GenRefusal(400, `A library has ${LIBRARY_TAGS_MAX} tags at most: delete some first`);
          if (made.length) await prisma.tag.createMany({ skipDuplicates: true, data: made.map((name) => ({ id: randomUUID(), userId, name })) });
          const tags = await prisma.tag.findMany({ where: { userId, name: { in: add } } });
          const rows = own.flatMap((assetId) => {
            const has = had.of.get(assetId) ?? [];
            return tags.filter((t) => !has.includes(t.name)).slice(0, Math.max(0, TAGS_MAX - has.length)).map((t) => ({ assetId, tagId: t.id }));
          });
          for (const data of inLots(rows)) await prisma.assetTag.createMany({ skipDuplicates: true, data });
        }
        return all(userId);
      }),

    create: (userId: string, raw: { name?: unknown; shown?: unknown }): Promise<TagInfo> =>
      change(async () => {
        const name = named(raw.name);
        if ((await prisma.tag.count({ where: { userId } })) >= LIBRARY_TAGS_MAX) throw new GenRefusal(400, `A library has ${LIBRARY_TAGS_MAX} tags at most: delete some first`);
        try {
          return info(await prisma.tag.create({ data: { id: randomUUID(), userId, name, shown: raw.shown === true } }));
        } catch (err) {
          throw isClash(err) ? taken(name) : err;
        }
      }),

    /** Its name, on everything that has it, or whether the sidebar shows it. */
    update: (userId: string, id: string, raw: { name?: unknown; shown?: unknown }): Promise<TagInfo> =>
      change(async () => {
        const data = { ...(raw.name === undefined ? {} : { name: named(raw.name) }), ...(raw.shown === undefined ? {} : { shown: raw.shown === true }) };
        try {
          if (Object.keys(data).length) await prisma.tag.updateMany({ where: { id, userId }, data });
        } catch (err) {
          throw isClash(err) ? taken(data.name!) : err;
        }
        const tag = await prisma.tag.findFirst({ where: { id, userId } });
        if (!tag) throw new GenRefusal(404, 'That tag is gone');
        return info(tag);
      }),

    /** The assets that have it stay. */
    remove: (userId: string, id: string): Promise<void> => change(async () => void (await prisma.tag.deleteMany({ where: { id, userId } }))),
  };
}
