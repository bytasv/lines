import { createHash } from 'node:crypto';
import type { AssetFolder, GenJob, Prisma, PrismaClient } from '@prisma/client';
import type { AssetFolderInfo, GenView } from '../../../shared/genAi.ts';
import { nameFrom, tidy } from './names.ts';

/**
 * Where generations go when nobody says: a folder for each session, all of them in
 * "Generations". One is made for the first result, not the first run, so a run that fails
 * leaves none. Its id is worked out from whose it is and what for: made twice at once it
 * is one, and a session finds it whatever it is called by then.
 *
 * It goes by the session's name until the user gives it another. Sessions are on the
 * user's machines, so storage knows of their names what it was told, and keeps that with
 * the runs (`GenView.session`): a folder called anything else was named by hand.
 */
const GENERATIONS = 'Generations';
export const FOLDER_NAME_MAX = 60;

const generationsId = (userId: string) => `gen-${createHash('sha256').update(userId).digest('hex').slice(0, 24)}`;
const sessionFolderId = (userId: string, sessionId: string) => `${generationsId(userId)}-${sessionId}`;

const viewOf = (job: Pick<GenJob, 'view'>) => job.view as unknown as GenView;
const folderName = (name: string | undefined) => tidy(name, FOLDER_NAME_MAX);
/** Whether a folder has this name, numbered or not. */
const goesBy = (folder: string, name: string): boolean => folder === name || (folder.startsWith(`${name} `) && /^\d+$/.test(folder.slice(name.length + 1)));

export const isClash = (err: unknown) => (err as Prisma.PrismaClientKnownRequestError)?.code === 'P2002';
export const folderInfo = (f: AssetFolder): AssetFolderInfo => ({ id: f.id, name: f.name, parent: f.parentId });

/** Folders as the library shows them. `jobs`: its runs, the latest first. */
export function folderInfos(userId: string, rows: AssetFolder[], jobs: (GenJob | null)[]): AssetFolderInfo[] {
  const all = rows.find((f) => f.id === generationsId(userId)) ?? rows.find((f) => !f.parentId && f.name === GENERATIONS);
  const own = sessionFolderId(userId, '');
  const called = new Map<string, string>();
  for (const job of jobs) {
    const name = job && viewOf(job).session;
    if (name && job.sessionId && !called.has(job.sessionId)) called.set(job.sessionId, name);
  }
  return rows.map((f) => {
    const session = f.id.startsWith(own) ? f.id.slice(own.length) : null;
    return { ...folderInfo(f), ...(f === all ? { generations: true as const } : {}), ...(session ? { session: { id: session, name: called.get(session) ?? '' } } : {}) };
  });
}

export function createFolders(prisma: PrismaClient) {
  const find = (userId: string, id: string) => prisma.assetFolder.findFirst({ where: { id, userId } });

  /** Under its name, or the next number of it that is free. */
  async function numbered(name: string, write: (name: string) => Promise<AssetFolder>): Promise<AssetFolder> {
    for (let n = 1; ; n++) {
      try {
        return await write(n > 1 ? `${name} ${n}` : name);
      } catch (err) {
        if (!isClash(err)) throw err;
      }
    }
  }
  const make = (row: Pick<AssetFolder, 'id' | 'userId' | 'parentId' | 'name'>) =>
    numbered(row.name, (name) => prisma.assetFolder.upsert({ where: { id: row.id }, create: { ...row, name }, update: {} }));

  /** All of a session's runs know what it is called from now on. */
  const tell = (userId: string, sessionId: string, name: string) =>
    prisma.$executeRaw`UPDATE gen_jobs SET view = view || jsonb_build_object('session', ${name}::text) WHERE user_id = ${userId} AND session_id = ${sessionId}`;

  /** The folder a job's results go to: the one it was given, while that is there, or its session's. */
  async function forJob(job: Pick<GenJob, 'userId' | 'folderId' | 'sessionId' | 'prompt' | 'view'>): Promise<string> {
    const { userId, sessionId } = job;
    const id = sessionId && sessionFolderId(userId, sessionId);
    const there = (job.folderId && (await find(userId, job.folderId))) || (id && (await find(userId, id)));
    if (there) return there.id;
    const all =
      (await find(userId, generationsId(userId))) ??
      // One the user made by that name is as good.
      (await prisma.assetFolder.findFirst({ where: { userId, parentId: null, name: GENERATIONS } })) ??
      (await make({ id: generationsId(userId), userId, parentId: null, name: GENERATIONS }));
    if (!id) return all.id;
    // Until somebody says what the session is called: what it was asked for first.
    const words = nameFrom(job.prompt, '').replaceAll('-', ' ');
    const name = folderName(viewOf(job).session) || (words ? words[0].toUpperCase() + words.slice(1) : viewOf(job).model);
    await make({ id, userId, parentId: all.id, name });
    if (!viewOf(job).session) await tell(userId, sessionId, name);
    return id;
  }

  return {
    forJob,

    /** Files the results that are in no folder: from before there were these, or left by one that was deleted. */
    async fileLoose(userId: string): Promise<void> {
      const loose = { deletedAt: null, folderId: null };
      const jobs = await prisma.genJob.findMany({ where: { userId, assets: { some: loose } }, orderBy: { createdAt: 'asc' } });
      for (const sessionId of new Set(jobs.map((j) => j.sessionId))) {
        const own = jobs.filter((j) => j.sessionId === sessionId);
        // Its first run names the folder.
        const folderId = await forJob({ ...own[0], folderId: null });
        await prisma.asset.updateMany({ where: { ...loose, jobId: { in: own.map((j) => j.id) } }, data: { folderId } });
      }
    },

    /** What sessions are called now, by id. Answers with their folders. */
    async nameSessions(userId: string, names: [string, string][]): Promise<AssetFolderInfo[]> {
      const named: AssetFolderInfo[] = [];
      for (const [sessionId, name] of names) {
        const folder = await find(userId, sessionFolderId(userId, sessionId));
        if (!folder) continue;
        const jobs = await prisma.genJob.findMany({ where: { userId, sessionId }, select: { view: true } });
        const follows = jobs.some((j) => goesBy(folder.name, folderName(viewOf(j).session)));
        const next =
          follows && !goesBy(folder.name, folderName(name))
            ? await numbered(folderName(name), (to) => prisma.assetFolder.update({ where: { id: folder.id }, data: { name: to } }))
            : folder;
        await tell(userId, sessionId, name);
        named.push({ ...folderInfo(next), session: { id: sessionId, name } });
      }
      return named;
    },
  };
}
