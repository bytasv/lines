import { createHash, randomUUID } from 'node:crypto';
import type { Asset, GenJob, Prisma, PrismaClient } from '@prisma/client';
import type { AssetFolderInfo, AssetInfo, AssetKind, GenDraft, GenKind, GenLibrary, GenRef, GenResult, GenValues, GenView, TagInfo } from '../../../shared/genAi.ts';
import { AGENT_FILE_MODEL } from '../../../shared/genAi.ts';
import type { AssetFiles } from './files.ts';
import { createFolders, FOLDER_NAME_MAX, folderInfo, folderInfos, isClash } from './folders.ts';
import { readMedia, scrubFor, sheetOf, speechOf, type Media } from './media.ts';
import { tidy } from './names.ts';
import { GenRefusal } from './refusal.ts';
import { createTags } from './tags.ts';

export { GenRefusal } from './refusal.ts';

/** The asset library. Every query names the owner: an id alone opens nothing. */

const LIST_MAX = 5000;
const NAME_MAX = 120;
/** Sessions named in one go. */
const SESSIONS_MAX = 500;
const gone = (what: string) => new GenRefusal(404, `That ${what} is gone`);

/** The draft a job ran, as it was sent: what "Reuse" loads back. */
export const draftOf = (job: Pick<GenJob, 'modelSlug' | 'prompt' | 'settings' | 'refs' | 'folderId'>): GenDraft => ({
  model: job.modelSlug,
  prompt: job.prompt,
  values: job.settings as unknown as GenValues,
  refs: job.refs as unknown as GenRef[],
  folder: job.folderId,
});

export function resultOf(a: Asset): GenResult {
  return {
    id: a.id,
    name: a.name,
    kind: a.kind as GenKind,
    ...(a.width ? { width: a.width } : {}),
    ...(a.height ? { height: a.height } : {}),
    ...(a.durationS !== null ? { seconds: a.durationS } : {}),
    ...(Array.isArray(a.peaks) ? { peaks: a.peaks as number[] } : {}),
  };
}

export type AssetRow = Asset & { job: GenJob | null };

/** Where a clip's small copy is: beside it. One kept before there were any has none until it is asked for (`makeScrub`). */
export const scrubKey = (r2Key: string) => r2Key.replace(/\.\w+$/, '.scrub.mp4');
/** 3D has one from when a browser has drawn it (scenes.ts), and its picture goes by this name then. */
export const DRAWN = '.drawn.webp';
const hasScrub = (a: Pick<Asset, 'kind' | 'posterKey'>): boolean => a.kind === 'video' || (a.kind === '3d' && !!a.posterKey?.endsWith(DRAWN));

export async function assetInfo(files: AssetFiles, a: AssetRow, tags?: string[]): Promise<AssetInfo> {
  const [url, thumb, scrub] = await Promise.all([files.url(a.r2Key), a.thumbKey ? files.url(a.thumbKey) : undefined, hasScrub(a) ? files.url(scrubKey(a.r2Key)) : undefined]);
  return {
    ...resultOf(a),
    kind: a.kind as AssetKind,
    folder: a.folderId,
    mime: a.mime,
    bytes: a.bytes,
    starred: a.starred,
    createdAt: a.createdAt.getTime(),
    url,
    ...(thumb ? { thumb } : {}),
    ...(scrub ? { scrub } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(a.job ? { made: { jobId: a.job.id, ...(a.job.sessionId ? { session: a.job.sessionId } : {}), draft: draftOf(a.job), view: a.job.view as unknown as GenView, costUsd: a.costUsd ?? 0 } } : {}),
  };
}

/** How many of a name the library has already, numbered or not; the job's own are left out. */
export async function takenNames(prisma: PrismaClient, userId: string, base: string, jobId: string): Promise<number> {
  const rows = await prisma.asset.findMany({
    where: { userId, deletedAt: null, name: { startsWith: base }, OR: [{ jobId: null }, { jobId: { not: jobId } }] },
    select: { name: true },
  });
  let top = 0;
  for (const { name } of rows) {
    const rest = name.slice(base.length);
    if (rest === '') top = Math.max(top, 1);
    else if (/^-\d{1,6}$/.test(rest)) top = Math.max(top, Number(rest.slice(1)));
  }
  return top;
}

/** Puts a file and what goes beside it in the bucket, and says how its row reads. */
export async function storeMedia(files: AssetFiles, userId: string, id: string, media: Media) {
  const base = `assets/${encodeURIComponent(userId)}/${id}`;
  const r2Key = `${base}.${media.ext}`;
  const thumbKey = media.thumb ? `${base}.thumb.webp` : null;
  const posterKey = media.poster ? `${base}.poster.webp` : null;
  await Promise.all([
    files.put(r2Key, media.body, media.mime),
    thumbKey && files.put(thumbKey, media.thumb!, 'image/webp'),
    posterKey && files.put(posterKey, media.poster!, 'image/webp'),
    media.scrub && files.put(scrubKey(r2Key), media.scrub, 'video/mp4'),
  ]);
  return {
    r2Key,
    thumbKey,
    posterKey,
    kind: media.kind,
    mime: media.mime,
    bytes: media.body.length,
    width: media.width ?? null,
    height: media.height ?? null,
    durationS: media.seconds ?? null,
    ...(media.peaks ? { peaks: media.peaks } : {}),
  };
}

function cleanName(raw: unknown, max = NAME_MAX): string {
  const name = tidy(raw, max);
  if (!name) throw new GenRefusal(400, 'It needs a name');
  return name;
}

/** What a chat message may take along; and 3D, which a browser has to have the file of to draw. */
const DATA_MAX = 20 * 1024 * 1024;
const DATA_3D_MAX = 100 * 1024 * 1024;
function fileName(a: { name: string; r2Key: string }): string {
  const ext = a.r2Key.split('.').at(-1)!;
  return a.name.toLowerCase().endsWith(`.${ext}`) ? a.name : `${a.name}.${ext}`;
}

export function createLibrary({ prisma, files }: { prisma: PrismaClient; files: AssetFiles }) {
  const auto = createFolders(prisma);
  const tags = createTags(prisma);
  const infoOf = async (userId: string, id: string) => assetInfo(files, await find(userId, id), (await tags.read(userId, [id])).of.get(id));
  /** Small copies being made, by asset: asked for twice, it is made once. */
  const making = new Map<string, Promise<void>>();
  const live = (userId: string, id: string) => ({ id, userId, deletedAt: null });
  const find = async (userId: string, id: string): Promise<AssetRow> => {
    const row = await prisma.asset.findFirst({ where: live(userId, id), include: { job: true } });
    if (!row) throw gone('asset');
    return row;
  };
  const ownFolder = async (userId: string, id: string) => {
    const row = await prisma.assetFolder.findFirst({ where: { id, userId } });
    if (!row) throw gone('folder');
    return row;
  };

  /** Makes a clip's small copy, for one kept before there were any. */
  async function makeScrub(userId: string, id: string): Promise<void> {
    const a = await find(userId, id);
    if (a.kind !== 'video') throw new GenRefusal(400, 'Only a clip has a small copy');
    const make = async () => {
      const small = await scrubFor(await files.get(a.r2Key));
      if (!small) throw new GenRefusal(422, 'No small copy could be made of it');
      await files.put(scrubKey(a.r2Key), small, 'video/mp4');
    };
    if (!making.has(id)) making.set(id, make().finally(() => making.delete(id)));
    await making.get(id);
  }

  return {
    row: find,

    async list(userId: string): Promise<GenLibrary> {
      const read = () =>
        Promise.all([
          prisma.asset.findMany({ where: { userId, deletedAt: null }, include: { job: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: LIST_MAX }),
          prisma.assetFolder.findMany({ where: { userId }, orderBy: { name: 'asc' } }),
        ]);
      let [rows, folders] = await read();
      // From before a session had a folder.
      if (rows.some((a) => a.job && !a.folderId)) {
        await auto.fileLoose(userId);
        [rows, folders] = await read();
      }
      const tagged = await tags.read(userId);
      return { assets: await Promise.all(rows.map((a) => assetInfo(files, a, tagged.of.get(a.id)))), folders: folderInfos(userId, folders, rows.map((a) => a.job)), tags: tagged.tags };
    },

    async get(userId: string, id: string): Promise<AssetInfo> {
      return infoOf(userId, id);
    },

    async download(userId: string, id: string): Promise<string> {
      const a = await find(userId, id);
      return files.url(a.r2Key, fileName(a));
    },

    /** The file itself: a page cannot read it from the bucket. */
    async data(userId: string, id: string): Promise<{ name: string; mime: string; data: string }> {
      const a = await find(userId, id);
      if (a.bytes > (a.kind === '3d' ? DATA_3D_MAX : DATA_MAX)) throw new GenRefusal(413, `${a.name} is too large ${a.kind === '3d' ? 'to show' : 'to attach to a message'}`);
      return { name: fileName(a), mime: a.mime, data: (await files.get(a.r2Key)).toString('base64') };
    },

    makeScrub,

    /** A clip's frames in one picture, base64, and the second each is from: of 3D, once round it. */
    async frames(userId: string, id: string): Promise<{ data: string; columns: number; at: number[] }> {
      const a = await find(userId, id);
      if (a.kind === '3d' && !hasScrub(a)) throw new GenRefusal(409, `Nobody has seen ${a.name} yet: it gets its pictures when Assets is open in Lines on a computer`);
      const { r2Key } = a;
      const small = () => files.get(scrubKey(r2Key));
      const sheet = await sheetOf(await small().catch(() => makeScrub(userId, id).then(small)));
      if (!sheet) throw new GenRefusal(422, 'Its frames could not be read');
      return { data: sheet.picture.toString('base64'), columns: sheet.columns, at: sheet.at };
    },

    /** What is heard in it, as a WAV for a speech model, base64. */
    async speech(userId: string, id: string): Promise<{ data: string }> {
      const a = await find(userId, id);
      if (a.kind === 'image' || a.kind === '3d') throw new GenRefusal(400, `${a.name} has no sound`);
      const wav = await speechOf(await files.get(a.r2Key));
      if (!wav) throw new GenRefusal(422, 'There is no sound in it');
      return { data: wav.toString('base64') };
    },

    async rename(userId: string, id: string, raw: { name?: unknown }): Promise<AssetInfo> {
      const { count } = await prisma.asset.updateMany({ where: live(userId, id), data: { name: cleanName(raw.name) } });
      if (!count) throw gone('asset');
      return infoOf(userId, id);
    },

    /** One or several, as they were picked: moved, starred, tagged, deleted. Those gone by now are left out. Answers with the library's tags where it changed any. */
    async change(userId: string, raw: { ids?: unknown; folder?: unknown; starred?: unknown; deleted?: unknown; addTags?: unknown; removeTags?: unknown }): Promise<{ tags?: TagInfo[] }> {
      const ids = Array.isArray(raw.ids) ? raw.ids.filter((id): id is string => typeof id === 'string').slice(0, LIST_MAX) : [];
      const data: Prisma.AssetUncheckedUpdateManyInput = {};
      if (raw.folder === null) data.folderId = null;
      else if (raw.folder !== undefined) data.folderId = (await ownFolder(userId, String(raw.folder))).id;
      if (raw.starred !== undefined) data.starred = raw.starred === true;
      if (raw.deleted === true) data.deletedAt = new Date();
      const now = raw.addTags !== undefined || raw.removeTags !== undefined ? await tags.change(userId, ids, { add: raw.addTags, remove: raw.removeTags }) : undefined;
      if (Object.keys(data).length) await prisma.asset.updateMany({ where: { id: { in: ids }, userId, deletedAt: null }, data });
      if (raw.folder === null) await auto.fileLoose(userId);
      return now ? { tags: now } : {};
    },

    addTag: tags.create,
    changeTag: tags.update,
    removeTag: tags.remove,

    async upload(userId: string, body: Buffer, raw: { name?: unknown; folder?: unknown }): Promise<AssetInfo> {
      const name = cleanName(raw.name || 'upload');
      const folderId = typeof raw.folder === 'string' && raw.folder ? (await ownFolder(userId, raw.folder)).id : null;
      const media = await readMedia(body, { convert: false });
      const id = randomUUID();
      const stored = await storeMedia(files, userId, id, media);
      await prisma.asset.create({ data: { id, userId, folderId, name, ...stored } });
      return infoOf(userId, id);
    },

    /**
     * A file an agent made in a session, from the machine it is on. It has a row among the
     * runs, which says what session it is from, as a 3D scene has. The same file of the same
     * session is one asset, however often it is added.
     */
    async addMade(userId: string, body: Buffer, raw: { name?: unknown; path?: unknown; session?: unknown; sessionName?: unknown; by?: unknown }): Promise<AssetInfo> {
      const name = cleanName(raw.name);
      const sessionId = typeof raw.session === 'string' && raw.session.length <= 200 ? raw.session : null;
      const id = `made-${createHash('sha256').update(`${userId}\n${sessionId}\n`).update(body).digest('hex').slice(0, 32)}`;
      const had = await prisma.asset.findFirst({ where: { id, userId } });
      if (had?.deletedAt) await prisma.asset.update({ where: { id }, data: { deletedAt: null } });
      if (had) return infoOf(userId, id);
      const media = await readMedia(body, { convert: false });
      const stored = await storeMedia(files, userId, id, media);
      const kind: GenKind = media.kind === '3d' ? 'image' : media.kind;
      const [model, makerId, maker] = raw.by === 'codex' ? ['Codex', 'openai', 'OpenAI'] : ['Claude', 'anthropic', 'Anthropic'];
      const session = tidy(raw.sessionName, NAME_MAX);
      const file = typeof raw.path === 'string' ? raw.path.slice(0, 1000) : '';
      const view: GenView = { title: name, kind, makes: kind === 'audio' ? 'sound' : kind, model, makerId, maker, brief: '', settings: file ? [['File', file]] : [], count: 1, ratio: null, seconds: 0, ...(session ? { session } : {}) };
      // Added twice at once, or cut off half way: whatever row is there already stands.
      await prisma.genJob.createMany({
        skipDuplicates: true,
        data: { id, userId, clientKey: id, sessionId, provider: 'agent', modelSlug: AGENT_FILE_MODEL, prompt: '', settings: {}, count: 1, refs: [], view: view as unknown as Prisma.InputJsonValue, status: 'succeeded', estimateUsd: 0, actualUsd: 0, finishedAt: new Date() },
      });
      const folderId = await auto.forJob({ userId, sessionId, folderId: null, prompt: name, view: view as unknown as Prisma.JsonObject });
      await prisma.asset.createMany({ skipDuplicates: true, data: { id, userId, folderId, jobId: id, name, costUsd: 0, ...stored } });
      return infoOf(userId, id);
    },

    async addFolder(userId: string, raw: { name?: unknown; parent?: unknown }): Promise<AssetFolderInfo> {
      const name = cleanName(raw.name, FOLDER_NAME_MAX);
      let parentId: string | null = null;
      if (typeof raw.parent === 'string' && raw.parent) {
        const parent = await ownFolder(userId, raw.parent);
        if (parent.parentId) throw new GenRefusal(400, 'A folder inside a folder is as deep as it goes');
        parentId = parent.id;
      }
      try {
        return folderInfo(await prisma.assetFolder.create({ data: { id: randomUUID(), userId, parentId, name } }));
      } catch (err) {
        throw isClash(err) ? new GenRefusal(409, `There is already a folder called ${name} here`) : err;
      }
    },

    async renameFolder(userId: string, id: string, raw: { name?: unknown }): Promise<AssetFolderInfo> {
      const name = cleanName(raw.name, FOLDER_NAME_MAX);
      await ownFolder(userId, id);
      try {
        return folderInfo(await prisma.assetFolder.update({ where: { id }, data: { name } }));
      } catch (err) {
        throw isClash(err) ? new GenRefusal(409, `There is already a folder called ${name} here`) : err;
      }
    },

    /** What was in it moves up to the folder around it. A folder whose name is taken there is numbered. */
    async removeFolder(userId: string, id: string): Promise<void> {
      const folder = await ownFolder(userId, id);
      const up = folder.parentId;
      await prisma.$transaction(async (tx) => {
        await tx.asset.updateMany({ where: { userId, folderId: id }, data: { folderId: up } });
        const inside = await tx.assetFolder.findMany({ where: { userId, parentId: id } });
        const there = new Set((await tx.assetFolder.findMany({ where: { userId, parentId: up, id: { not: id } } })).map((f) => f.name));
        for (const f of inside) {
          let name = f.name;
          for (let n = 2; there.has(name); n++) name = `${f.name} ${n}`;
          there.add(name);
          // Its own name is still in the way until it is gone, for a folder inside it called the same.
          await tx.assetFolder.update({ where: { id: f.id }, data: { name: name === folder.name ? `${name} ${randomUUID()}` : name, parentId: up } });
        }
        await tx.assetFolder.delete({ where: { id } });
        const same = inside.find((f) => f.name === folder.name);
        if (same && !(await tx.assetFolder.findFirst({ where: { userId, parentId: up, name: folder.name } })))
          await tx.assetFolder.update({ where: { id: same.id }, data: { name: folder.name } });
      });
      if (!up) await auto.fileLoose(userId);
    },

    /** What sessions are called now, by id: `{ [sessionId]: name }`. Answers with their folders. */
    async nameSessions(userId: string, raw: unknown): Promise<AssetFolderInfo[]> {
      const names = Object.entries(raw && typeof raw === 'object' ? raw : {}).map(([id, name]): [string, string] => [id, tidy(name, NAME_MAX)]);
      return auto.nameSessions(userId, names.filter(([, name]) => name).slice(0, SESSIONS_MAX));
    },
  };
}
export type AssetLibrary = ReturnType<typeof createLibrary>;
