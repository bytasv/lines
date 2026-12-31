import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { Asset, GenJob, GenTask, Prisma, PrismaClient } from '@prisma/client';
import {
  draftBlock,
  filesSent,
  genTaskCounts,
  genEnded,
  givenTo,
  halfOf,
  megapixels,
  AGENT_FILE_MODEL,
  KUBI_SCENE_MODEL,
  normalizeGenAnswer,
  viewOf,
  type AssetInfo,
  type GenError,
  type GenDraft,
  type GenJobInfo,
  type GenJobState,
  type GenKind,
  type GenModel,
  type GenProviderId,
  type GenRef,
  type GenView,
} from '../../../shared/genAi.ts';
import { GenRefusal, assetInfo, draftOf, resultOf, storeMedia, takenNames } from './assets.ts';
import type { GenCatalog } from './catalog.ts';
import type { AssetFiles } from './files.ts';
import { createFolders } from './folders.ts';
import { drawFile, drawnKey, drawnKeys } from './marked.ts';
import { MediaError, download, readMedia } from './media.ts';
import { nameFrom } from './names.ts';
import { actualCost, estimateFor, jobCost, monthStart } from './pricing.ts';
import { ProviderError, type GenProvider, type ProviderTask } from './provider.ts';
import type { GenProviders } from './providers.ts';

/**
 * Generations, from Generate to the finished asset. The rows are the queue: whatever
 * goes down, the next start takes up what they say.
 *
 * We pay for every run, so the one rule above the others: a task is marked `submitting`
 * before its provider is called, and from then on it is never sent again unless that said a
 * clear no. A crash or a dropped answer in between ends as `lost`, not as a second charge.
 */

const POLL_MS = 3_000;
/** Longer than any one step takes; a crash frees its tasks after this. */
const LEASE_MS = 6 * 60_000;
export const LOST_AFTER_MS = 10 * 60_000;
const MIN_TIMEOUT_MS = 10 * 60_000;
/** After asking for a run to be stopped, how long its last word is waited for. */
const STOP_GRACE_MS = 60_000;
/** How long a job waits for a busy model before it gives up. */
const BUSY_LIMIT_MS = 30 * 60_000;
/** And for its turn, while our own account has all it may have under way: that ends by itself. */
const TURN_LIMIT_MS = 24 * 60 * 60_000;
/** How often one that waits for its turn looks whether it has come. */
const TURN_MS = 2_000;
/** How long steps under way may still take when the server is told to go. Docker kills it after 10 s. */
const STOP_WAIT_MS = 6_000;
/** How long a finished result is fetched again when that fails. Every provider keeps it longer. */
export const SAVE_LIMIT_MS = 6 * 60 * 60_000;
const AT_ONCE = 8;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const json = (v: unknown) => v as Prisma.InputJsonValue;

type JobRow = GenJob & { tasks: GenTask[]; assets: Asset[] };
const WITH = {
  tasks: { orderBy: { index: 'asc' } },
  // Deleted ones too: the run made them, and its card says so.
  assets: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.GenJobInclude;

export interface JobDeps {
  prisma: PrismaClient;
  providers: GenProviders;
  catalog: GenCatalog;
  files: AssetFiles;
  fetch?: typeof fetch;
  now?: () => number;
  /** For tests, which have no media tools to count on. */
  read?: typeof readMedia;
}

export interface SubmitRequest {
  clientKey?: unknown;
  readKey?: unknown;
  draft?: unknown;
  sessionId?: unknown;
  workflowStep?: unknown;
  requestId?: unknown;
}

/** The file a model reads for an asset: itself, or its still where a clip or 3D is taken as a picture. */
const fileOf = (a: Pick<Asset, 'kind' | 'r2Key' | 'posterKey'>, as: GenKind): string | null =>
  a.kind === as ? a.r2Key : as === 'image' && (a.kind === 'video' || a.kind === '3d') ? a.posterKey : null;

const text = (v: unknown, max = 200): string | null => (typeof v === 'string' && v && v.length <= max ? v : null);

export function jobInfo(job: JobRow): GenJobInfo {
  const began = job.tasks.flatMap((t) => (t.status !== 'queued' && t.submittedAt ? [t.submittedAt.getTime()] : []));
  return {
    id: job.id,
    state: job.status as GenJobState,
    draft: draftOf(job),
    view: job.view as unknown as GenView,
    ...(job.sessionId ? { sessionId: job.sessionId } : {}),
    ...(job.requestId ? { requestId: job.requestId } : {}),
    ...(job.workflowStep !== null ? { workflowStep: job.workflowStep } : {}),
    estimateUsd: job.estimateUsd,
    actualUsd: job.actualUsd,
    ...(job.error ? { error: job.error as unknown as GenError } : {}),
    createdAt: job.createdAt.getTime(),
    ...(began.length ? { startedAt: Math.min(...began) } : {}),
    ...(job.finishedAt ? { finishedAt: job.finishedAt.getTime() } : {}),
    assets: job.assets.map(resultOf),
  };
}

/** What a job comes to, once every one of its runs has ended. */
export function jobEnd(tasks: { status: string; error: unknown }[]): { state: GenJobState; error?: GenError } | null {
  if (!tasks.length || tasks.some((t) => !genEnded(t.status as GenJobState))) return null;
  if (tasks.some((t) => t.status === 'succeeded')) return { state: 'succeeded' };
  const failed = tasks.find((t) => t.status === 'failed') ?? tasks.find((t) => t.status === 'lost');
  if (failed) return { state: failed.status as GenJobState, ...(failed.error ? { error: failed.error as GenError } : {}) };
  return { state: 'canceled' };
}

/** What this month's jobs count for: what they cost, or are expected to until that is known. */
export async function monthSpend(prisma: PrismaClient | Prisma.TransactionClient, userId: string, now: number): Promise<number> {
  const [row] = await prisma.$queryRaw<{ sum: number | null }[]>`
    SELECT SUM(CASE
      WHEN actual_usd IS NOT NULL AND finished_at IS NOT NULL THEN actual_usd
      WHEN status IN ('failed', 'canceled') THEN 0
      ELSE estimate_usd END)::float8 AS sum
    FROM gen_jobs WHERE user_id = ${userId} AND created_at >= ${monthStart(now)}`;
  return row?.sum ?? 0;
}

export function createJobs(deps: JobDeps) {
  const { prisma, providers, catalog, files } = deps;
  const now = deps.now ?? Date.now;
  const read = deps.read ?? readMedia;
  const folders = createFolders(prisma);
  let wake: () => void = () => {};

  /** Who runs a job: what was written on it when it was made, whatever its model says by now. */
  function providerOf(job: Pick<GenJob, 'id' | 'provider'>): GenProvider {
    const provider = providers[job.provider as GenProviderId];
    if (!provider) throw new Error(`gen job ${job.id} is at ${job.provider}, which this server does not know`);
    return provider;
  }

  const load = (where: Prisma.GenJobWhereInput): Promise<JobRow | null> => prisma.genJob.findFirst({ where, include: WITH });

  // --- submitting -----------------------------------------------------------

  /** A draft with its references as the user's library has them: live files, of the types they are. */
  async function withLiveRefs(userId: string, model: GenModel, draft: GenDraft): Promise<GenDraft> {
    if (!draft.refs.length) return draft;
    const rows = await prisma.asset.findMany({ where: { userId, deletedAt: null, id: { in: draft.refs.map((r) => r.id) } } });
    const rowOf = (ref: GenRef): Asset => {
      const row = rows.find((a) => a.id === ref.id);
      if (!row) throw new GenRefusal(400, `${ref.name || 'An image'} is no longer in Assets`);
      return row;
    };
    const live = {
      ...draft,
      refs: draft.refs.map((ref): GenRef => {
        const row = rowOf(ref);
        return {
          id: row.id,
          name: row.name,
          ...(row.kind === 'video' || row.kind === 'audio' ? { kind: row.kind } : {}),
          ...(row.width && row.height ? { ratio: row.width / row.height, mp: megapixels(row.width, row.height) } : {}),
          ...(row.durationS ? { seconds: row.durationS } : {}),
          ...(ref.marks?.length ? { marks: ref.marks } : {}),
        };
      }),
    };
    const given = givenTo(model, live).refs;
    for (const ref of live.refs) {
      const as = given.find((r) => r.ref.id === ref.id)?.kind;
      if (!as) throw new GenRefusal(400, `${model.name} cannot work from ${ref.name}`);
      if (!fileOf(rowOf(ref), as)) throw new GenRefusal(400, `${ref.name} has no picture to work from`);
    }
    return live;
  }

  /**
   * Draws what goes with the annotated pictures of a job (marked.ts): before anything is sent or
   * paid for, so that no run starts without its annotations.
   */
  async function drawMarks(userId: string, jobId: string, model: GenModel, draft: GenDraft): Promise<void> {
    const sent = filesSent(model, givenTo(model, draft));
    const drawn = new Set(sent.flatMap((f) => (f.as === 'clean' ? [] : [f.at])));
    if (!drawn.size) return;
    const rows = await prisma.asset.findMany({ where: { userId, id: { in: draft.refs.map((r) => r.id) } } });
    const pictures = new Map<number, Buffer>();
    for (const f of sent) {
      if (!drawn.has(f.at)) continue;
      const row = rows.find((a) => a.id === f.given.ref.id);
      const key = row && fileOf(row, f.given.kind);
      if (!key) throw new GenRefusal(400, `${f.given.ref.name} has no picture to work from`);
      if (!pictures.has(f.at)) pictures.set(f.at, await files.get(key));
      const file = await drawFile(pictures.get(f.at)!, f.given.ref.marks ?? [], f.as);
      if (file) await files.put(drawnKey(userId, jobId, f.at, f.as), file.body, file.mime);
    }
  }

  /** The drawn files of a job that has ended, or never began. Nothing waits for them to go. */
  async function dropDrawn(userId: string, jobId: string, refs: readonly GenRef[]): Promise<void> {
    const keys = drawnKeys(userId, jobId, refs);
    if (keys.length) await files.remove(keys).catch((err) => console.warn(`[storage] drawn files of gen job ${jobId} not removed:`, (err as Error).message));
  }

  async function submit(userId: string, capUsd: number, raw: SubmitRequest): Promise<GenJobInfo> {
    const clientKey = text(raw.clientKey);
    if (!clientKey) throw new GenRefusal(400, 'clientKey is required');
    const again = await load({ userId, clientKey });
    if (again) return jobInfo(again);

    const readKey = raw.readKey === undefined ? null : text(raw.readKey);
    if (raw.readKey !== undefined && (!readKey || readKey.length < 32)) throw new GenRefusal(400, 'readKey is too short');
    const slug = (raw.draft as { model?: unknown } | null)?.model;
    const model = typeof slug === 'string' ? await catalog.get(slug) : null;
    if (!model) throw new GenRefusal(400, 'That model is not on offer. Pick another one');
    if (model.retiredAt && model.retiredAt <= now()) throw new GenRefusal(409, `${model.name} is no longer offered. Pick another model`);
    const read = normalizeGenAnswer(model, raw.draft);
    if (!read) throw new GenRefusal(400, 'These settings could not be read');
    const draft = await withLiveRefs(userId, model, read);
    if (draft.folder && !(await prisma.assetFolder.findFirst({ where: { id: draft.folder, userId } }))) draft.folder = null;
    const block = draftBlock(model, draft);
    if (block) throw new GenRefusal(400, block);

    const id = randomUUID();
    const counts = genTaskCounts(model, draft);
    const estimateUsd = estimateFor(model, draft);
    const at = new Date(now());
    let kept = false;
    try {
      await drawMarks(userId, id, model, draft);
      await prisma.$transaction(async (tx) => {
        // One at a time per user, so two presses at once cannot both fit under the cap.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gen:${userId}`}, 0))`;
        if (await tx.genJob.findUnique({ where: { userId_clientKey: { userId, clientKey } }, select: { id: true } })) return;
        const spent = await monthSpend(tx, userId, now());
        if (spent + estimateUsd > capUsd + 1e-9) {
          throw new GenRefusal(402, `This would go over this month’s limit: $${spent.toFixed(2)} of $${capUsd.toFixed(2)} is used`);
        }
        await tx.genJob.create({
          data: {
            id,
            userId,
            clientKey,
            readKeyHash: readKey && sha256(readKey),
            sessionId: text(raw.sessionId),
            workflowStep: Number.isInteger(raw.workflowStep) ? (raw.workflowStep as number) : null,
            requestId: text(raw.requestId),
            modelSlug: model.slug,
            provider: model.provider,
            prompt: draft.prompt,
            settings: json(draft.values),
            count: counts.reduce((a, b) => a + b, 0),
            refs: json(draft.refs),
            folderId: draft.folder,
            view: json(viewOf(model, draft)),
            estimateUsd,
            createdAt: at,
            tasks: { create: counts.map((count, index) => ({ id: randomUUID(), index, count, nextAt: at })) },
          },
        });
      });
      kept = (await prisma.genJob.count({ where: { id } })) > 0;
    } catch (err) {
      if (err instanceof MediaError) throw new GenRefusal(400, err.message);
      // Pressed twice at once: the other one made it.
      if ((err as { code?: string }).code !== 'P2002') throw err;
    } finally {
      if (!kept) await dropDrawn(userId, id, draft.refs);
    }
    wake();
    const job = await load({ userId, clientKey });
    if (!job) throw new Error('the job was not kept');
    return jobInfo(job);
  }

  // --- one task, one step ---------------------------------------------------

  /** Lets go of a task, with what came of the step. */
  const settle = (task: GenTask, data: Prisma.GenTaskUpdateInput) =>
    prisma.genTask.update({ where: { id: task.id }, data: { ...data, claimedUntil: null } });

  async function end(task: GenTask, status: GenJobState, over: { actualUsd?: number | null; error?: GenError } = {}): Promise<void> {
    await settle(task, { status, actualUsd: over.actualUsd ?? null, ...(over.error ? { error: json(over.error) } : {}) });
  }

  const later = (ms: number) => new Date(now() + ms);

  /** How many a provider has of ours, one that may have arrived included. */
  const underWay = (tx: Prisma.TransactionClient | PrismaClient, provider: string) => tx.genTask.count({ where: { job: { provider }, OR: [{ status: 'submitting' }, { status: 'running', savedAt: null }] } });

  /** Whether there is room for this one at its provider, those that have waited longer going first. */
  async function hasTurn(tx: Prisma.TransactionClient | PrismaClient, task: GenTask, job: GenJob): Promise<boolean> {
    const room = providerOf(job).slots?.room() ?? null;
    if (room === null) return true;
    const free = room - (await underWay(tx, job.provider));
    if (free <= 0) return false;
    // One put off for a reason of its own keeps nobody waiting.
    const before = await tx.genTask.count({
      where: {
        status: 'queued',
        id: { not: task.id },
        nextAt: { lte: later(2 * TURN_MS) },
        job: { provider: job.provider },
        OR: [{ job: { createdAt: { lt: job.createdAt } } }, { job: { createdAt: job.createdAt, id: { lt: job.id } } }, { jobId: job.id, index: { lt: task.index } }],
      },
    });
    return before < free;
  }

  /** Back in the queue, to look again soon. */
  async function waitTurn(task: GenTask, job: GenJob): Promise<void> {
    if (now() - job.createdAt.getTime() > TURN_LIMIT_MS) return end(task, 'failed', { actualUsd: 0, error: { code: 'busy', message: 'Its turn never came' } });
    await settle(task, { status: 'queued', submitNonce: null, submittedAt: null, nextAt: later(TURN_MS) });
  }

  async function startTask(task: GenTask, job: GenJob): Promise<void> {
    if (job.cancelRequestedAt) return end(task, 'canceled', { actualUsd: 0 });
    const provider = providerOf(job);
    // Looked at first, as it is asked every moment while others run; what counts is below.
    if (!(await hasTurn(prisma, task, job))) return waitTurn(task, job);
    const model = await catalog.get(job.modelSlug);
    // One that has moved to another provider since is not the one that was asked for, nor paid the same.
    if (!model || model.provider !== job.provider) {
      // The catalogue may only be out of reach. Nothing has been sent, so waiting is free.
      if (now() - job.createdAt.getTime() < BUSY_LIMIT_MS) return void (await settle(task, { nextAt: later(15_000) }));
      return end(task, 'failed', { actualUsd: 0, error: { code: 'provider', message: 'The model is not available' } });
    }
    const draft = draftOf(job);
    const given = givenTo(model, draft);
    const rows = given.refs.length ? await prisma.asset.findMany({ where: { userId: job.userId, id: { in: given.refs.map((r) => r.ref.id) } } }) : [];
    const urls: string[] = [];
    const sent = filesSent(model, given);
    for (const f of sent) {
      const { ref, kind } = f.given;
      const row = rows.find((a) => a.id === ref.id);
      const key = row && fileOf(row, kind);
      if (!key) return end(task, 'failed', { actualUsd: 0, error: { code: 'input', message: `${ref.name} is gone` } });
      // Beside a drawn one, the picture itself may have been drawn too: turned upright (marked.ts).
      const drawn = drawnKey(job.userId, job.id, f.at, f.as);
      const own = f.as !== 'clean' || (sent.some((o) => o.at === f.at && o.as !== 'clean') && (await files.has(drawn)));
      urls.push(await files.url(own ? drawn : key));
    }
    const half = halfOf(model, given.way);
    const input = provider.input(model, draft, { files: urls, count: task.count, seed: randomInt(1, 9_999_999) });

    // From here on it may have been sent. Conditional, so a task taken twice is sent once.
    const marked = await prisma.$transaction(async (tx) => {
      // One at a time, so that two do not take the same place.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gen:slots:${job.provider}`}, 0))`;
      if (!(await hasTurn(tx, task, job))) return null;
      const { count } = await tx.genTask.updateMany({
        where: { id: task.id, status: 'queued', submitNonce: null },
        data: { status: 'submitting', submitNonce: randomUUID(), submittedAt: new Date(now()), nextAt: later(LOST_AFTER_MS) },
      });
      return { count, underWay: await underWay(tx, job.provider) };
    });
    if (!marked) return waitTurn(task, job);
    if (!marked.count) return;
    let taskId: string;
    try {
      taskId = await provider.submit(half.endpoint ?? half.slug, input);
    } catch (err) {
      const e = err instanceof ProviderError ? err : new ProviderError((err as Error).message, 'unknown');
      if (e.accountFull) {
        provider.slots?.refused(e);
        console.warn(`[storage] gen task ${task.id} waits for ${provider.id}: ${e.message}`);
        return waitTurn(task, job);
      }
      if (e.verdict === 'busy') {
        if (now() - job.createdAt.getTime() > BUSY_LIMIT_MS)
          return end(task, 'failed', { actualUsd: 0, error: { code: 'busy', message: 'The model stayed busy for too long' } });
        const wait = Math.min(60_000, 5_000 * 2 ** Math.min(task.attempts, 6));
        await settle(task, { status: 'queued', submitNonce: null, submittedAt: null, attempts: { increment: 1 }, nextAt: later(wait) });
        return;
      }
      if (e.verdict === 'refused') {
        console.error(`[storage] gen task ${task.id} (${model.slug}) refused by ${provider.id}, ${e.forLog}`);
        return end(task, 'failed', { actualUsd: 0, error: provider.submitError(e) });
      }
      // Not sent again, and not known to have failed: it waits as `submitting` until it is lost.
      console.error(`[storage] gen task ${task.id} (${model.slug}) MAY HAVE BEEN SUBMITTED to ${provider.id} with no id returned, ${e.forLog}`);
      await settle(task, {});
      return;
    }
    provider.slots?.taken(marked.underWay);
    try {
      await settle(task, { status: 'running', providerTaskId: taskId, attempts: 0, nextAt: later(POLL_MS) });
    } catch (err) {
      // Its id is only here now: say it, so it can be put back by hand.
      console.error(`[storage] gen task ${task.id} runs at ${provider.id} as ${taskId}, which could not be saved:`, err);
      throw err;
    }
  }

  /** One run's share of what the job was estimated at. */
  const expectedOf = (task: GenTask, job: GenJob): number => (job.estimateUsd * task.count) / job.count;

  /** Brings a finished run's results into the library. Safe to do twice: an asset's id comes from its task. */
  async function save(task: GenTask, job: GenJob, done: ProviderTask): Promise<void> {
    const view = job.view as unknown as GenView;
    const each = (deps.fetch ?? fetch) as typeof fetch;
    const made = [];
    let refused: MediaError | null = null;
    for (const [i, out] of done.outputs.entries()) {
      try {
        const media = await read(await download(out.url, each), { convert: true });
        if (media.kind !== view.kind) continue;
        const id = `${task.id}-${i}`;
        made.push({ id, ...(await storeMedia(files, job.userId, id, media)) });
      } catch (err) {
        if (!(err instanceof MediaError)) throw err;
        refused = err;
      }
    }
    if (!made.length) throw refused ?? new MediaError('The model sent nothing Lines can keep');
    const base = nameFrom(job.prompt, view.model.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    const taken = await takenNames(prisma, job.userId, base, job.id);
    const before = (await prisma.genTask.aggregate({ where: { jobId: job.id, index: { lt: task.index } }, _sum: { count: true } }))._sum.count ?? 0;
    const alone = job.count === 1 && made.length === 1 && !taken;
    const folderId = await folders.forJob(job);
    const cost = actualCost(done, Infinity, expectedOf(task, job)) ?? job.estimateUsd / job.count;
    await prisma.asset.createMany({
      skipDuplicates: true,
      data: made.map((m, i) => ({
        ...m,
        userId: job.userId,
        folderId,
        jobId: job.id,
        taskId: task.id,
        name: alone ? base : `${base}-${taken + before + i + 1}`,
        costUsd: cost / made.length,
        // In their own order, however the runs finish.
        createdAt: new Date(now() + before + i),
      })),
    });
  }

  async function pollTask(task: GenTask, job: GenJob): Promise<void> {
    const provider = providerOf(job);
    const id = task.providerTaskId!;
    const there = `${provider.id} ${id}`;
    const started = task.submittedAt?.getTime() ?? now();
    const expected = expectedOf(task, job);
    let seen: ProviderTask | null = null;
    try {
      seen = await provider.task(id);
    } catch (err) {
      console.warn(`[storage] gen task ${task.id} (${there}) not read:`, (err as Error).message);
    }

    if (seen?.state === 'succeeded') {
      // Paid for, so it is kept, even when Cancel was pressed a moment too late.
      let savedAt = task.savedAt;
      if (!savedAt) {
        try {
          await save(task, job, seen);
        } catch (err) {
          const over = err instanceof MediaError || now() - started > SAVE_LIMIT_MS;
          console.error(`[storage] gen task ${task.id} (${there}) ran, but its result was not saved:`, err);
          if (over) return end(task, 'failed', { actualUsd: actualCost(seen, Infinity, expected), error: { code: 'provider', message: 'The result could not be saved' } });
          await settle(task, { attempts: { increment: 1 }, nextAt: later(Math.min(10 * 60_000, 5_000 * 2 ** Math.min(task.attempts, 8))) });
          return;
        }
        savedAt = new Date(now());
        if (seen.chargedUsd === null && !seen.cost) seen = await provider.task(id).catch(() => seen!);
      }
      const cost = actualCost(seen, now() - savedAt.getTime(), expected);
      if (cost === undefined) return void (await settle(task, { savedAt, nextAt: later(POLL_MS) }));
      if (cost !== null) await prisma.$executeRaw`UPDATE assets SET cost_usd = ${cost} / (SELECT COUNT(*) FROM assets WHERE task_id = ${task.id}) WHERE task_id = ${task.id}`;
      await settle(task, { status: 'succeeded', savedAt, actualUsd: cost });
      return;
    }

    const timedOut: GenError = { code: 'timeout', message: 'It took too long and was stopped' };
    if (seen && seen.state !== 'waiting') {
      // `killedAt` also dates when the end was first seen, for the charge's short grace.
      const since = task.killedAt ? now() - task.killedAt.getTime() : 0;
      const cost = actualCost(seen, since, expected);
      if (cost === undefined) return void (await settle(task, { killedAt: task.killedAt ?? new Date(now()), nextAt: later(POLL_MS) }));
      if (job.cancelRequestedAt) return end(task, 'canceled', { actualUsd: cost });
      const over = now() - started > (await timeoutOf(job));
      if (seen.state === 'canceled') return end(task, 'failed', { actualUsd: cost, error: over ? timedOut : { code: 'provider', message: 'The run was stopped' } });
      return end(task, 'failed', { actualUsd: cost, error: over && task.killedAt ? timedOut : provider.taskError(seen.error) });
    }

    // Still going, or not to be read just now.
    const over = now() - started > (await timeoutOf(job));
    if (job.cancelRequestedAt || over) {
      if (task.killedAt && now() - task.killedAt.getTime() > STOP_GRACE_MS) {
        // It was asked to stop and never said it had: ended here, with nothing claimed about its cost.
        console.error(`[storage] gen task ${task.id} (${there}) was stopped, and that was never confirmed`);
        return job.cancelRequestedAt ? end(task, 'canceled') : end(task, 'failed', { error: timedOut });
      }
      await provider.stop(id).catch((err) => console.warn(`[storage] could not stop ${there}:`, (err as Error).message));
      return void (await settle(task, { killedAt: task.killedAt ?? new Date(now()), nextAt: later(1_500) }));
    }
    await settle(task, { nextAt: later(POLL_MS) });
  }

  const timeoutOf = async (job: GenJob): Promise<number> => {
    const { seconds } = job.view as unknown as GenView;
    return Math.max(MIN_TIMEOUT_MS, (Number(seconds) || 0) * 5_000);
  };

  /** Works out a job anew from its tasks. */
  async function refreshJob(jobId: string): Promise<void> {
    const ended = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM gen_jobs WHERE id = ${jobId} FOR UPDATE`;
      const job = await tx.genJob.findUnique({ where: { id: jobId }, include: { tasks: { orderBy: { index: 'asc' } } } });
      if (!job || job.finishedAt) return;
      const over = jobEnd(job.tasks);
      if (over) {
        await tx.genJob.update({
          where: { id: jobId },
          data: { status: over.state, actualUsd: jobCost(job.tasks), finishedAt: new Date(now()), ...(over.error ? { error: json(over.error) } : {}) },
        });
        return job;
      } else {
        const status = job.tasks.every((t) => t.status === 'queued') ? 'queued' : 'running';
        if (status !== job.status) await tx.genJob.update({ where: { id: jobId }, data: { status } });
      }
    });
    if (ended) await dropDrawn(ended.userId, ended.id, draftOf(ended).refs);
  }

  async function step(task: GenTask): Promise<void> {
    try {
      const job = await prisma.genJob.findUnique({ where: { id: task.jobId } });
      if (!job) return;
      if (task.status === 'queued') await startTask(task, job);
      else if (task.status === 'submitting') {
        // Only a submit that never said how it went is still here when it is due.
        console.error(`[storage] gen task ${task.id} of job ${job.id} (${job.modelSlug}) is LOST: it may have run and been charged. Check ${job.provider}'s own list around ${task.submittedAt?.toISOString()}`);
        await end(task, 'lost', { error: { code: 'lost', message: 'It never reported back' } });
      } else await pollTask(task, job);
    } catch (err) {
      console.error(`[storage] gen task ${task.id} failed a step:`, err);
      // Whatever it was, look again soon; a `submitting` one keeps the time it is due.
      await prisma.genTask
        .updateMany({ where: { id: task.id, status: { in: ['queued', 'running'] } }, data: { claimedUntil: null, nextAt: later(15_000) } })
        .catch(() => {});
    }
    await refreshJob(task.jobId).catch((err) => console.error(`[storage] gen job ${task.jobId} not updated:`, err));
  }

  /** Takes the tasks that are due, each for this process alone. */
  async function claim(limit: number): Promise<GenTask[]> {
    const at = new Date(now());
    const ids = await prisma.$queryRaw<{ id: string }[]>`
      UPDATE gen_tasks SET claimed_until = ${new Date(now() + LEASE_MS)}
      WHERE id IN (
        SELECT id FROM gen_tasks
        WHERE status IN ('queued', 'submitting', 'running') AND next_at <= ${at}
          AND (claimed_until IS NULL OR claimed_until < ${at})
        ORDER BY next_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
      ) RETURNING id`;
    if (!ids.length) return [];
    return prisma.genTask.findMany({ where: { id: { in: ids.map((r) => r.id) } } });
  }

  /** One round: every task that is due takes its next step. */
  async function tick(): Promise<number> {
    const tasks = await claim(AT_ONCE);
    await Promise.all(tasks.map(step));
    return tasks.length;
  }

  // --- reading and cancelling -----------------------------------------------

  async function withFiles(job: JobRow): Promise<{ job: GenJobInfo; files: AssetInfo[] }> {
    const mine = { ...job, tasks: undefined, assets: undefined } as unknown as GenJob;
    const live = job.assets.filter((a) => !a.deletedAt);
    return { job: jobInfo(job), files: await Promise.all(live.map((a) => assetInfo(files, { ...a, job: mine }))) };
  }

  return {
    submit,
    tick,
    withFiles,

    /** A job by its id, whoever asks: the caller decides whether they may. */
    find: (id: string) => load({ id }),
    /** The one job a read key opens. */
    byReadKey: (key: string) => load({ readKeyHash: sha256(key) }),

    async list(userId: string, options: { open?: boolean; sessionId?: string; limit?: number }): Promise<GenJobInfo[]> {
      const rows = await prisma.genJob.findMany({
        // A 3D scene and a file of the agent's have a row here too, and ran nowhere.
        where: { userId, modelSlug: { notIn: [KUBI_SCENE_MODEL, AGENT_FILE_MODEL] }, ...(options.open ? { finishedAt: null } : {}), ...(options.sessionId ? { sessionId: options.sessionId } : {}) },
        include: WITH,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: Math.min(200, Math.max(1, options.limit ?? 50)),
      });
      return rows.map(jobInfo);
    },

    /** Asks for it to stop. What has not been sent ends here; the rest ends when its provider says so. */
    async cancel(userId: string, id: string): Promise<GenJobInfo> {
      const job = await load({ id, userId });
      if (!job) throw new GenRefusal(404, 'That generation is gone');
      if (!job.finishedAt) {
        const at = new Date(now());
        await prisma.genJob.updateMany({ where: { id, cancelRequestedAt: null }, data: { cancelRequestedAt: at } });
        await prisma.genTask.updateMany({ where: { jobId: id, status: 'queued', submitNonce: null, claimedUntil: null }, data: { status: 'canceled', actualUsd: 0 } });
        await prisma.genTask.updateMany({ where: { jobId: id, status: 'running' }, data: { nextAt: at } });
        await refreshJob(id);
        wake();
      }
      return jobInfo((await load({ id, userId }))!);
    },

    /**
     * Works for as long as the server does. Returns what stops it: steps under way get
     * `graceMs` to end, and what they leave is let go of, for the next server to go on
     * with at once and not only when the lease is over.
     */
    start(): (graceMs?: number) => Promise<void> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const active = new Map<string, Promise<void>>();
      let claiming: Promise<GenTask[]> | null = null;
      let again = false;
      let stopped = false;
      // Steps run apart from each other: a slow submit or a large result holds up no other task.
      const run = async () => {
        if (stopped) return;
        if (claiming) {
          again = true;
          return;
        }
        clearTimeout(timer);
        again = false;
        if (active.size < AT_ONCE) {
          claiming = claim(AT_ONCE - active.size).catch((err) => {
            console.error('[storage] gen poller:', (err as Error).message);
            return [];
          });
          const tasks = await claiming;
          claiming = null;
          // Taken as the server was told to go: `stop` lets go of them.
          if (stopped) return;
          for (const task of tasks) {
            const over = step(task).finally(() => {
              active.delete(task.id);
              wake();
            });
            active.set(task.id, over);
          }
        }
        if (!stopped) timer = setTimeout(run, again ? 0 : 1_000);
      };
      wake = () => void run();
      void run();
      return async (graceMs = STOP_WAIT_MS) => {
        stopped = true;
        clearTimeout(timer);
        const taken = (await claiming) ?? [];
        let patience: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.all(active.values()), new Promise((done) => (patience = setTimeout(done, graceMs)))]);
        clearTimeout(patience);
        const ids = [...new Set([...taken.map((t) => t.id), ...active.keys()])];
        // Not one that is `submitting`: it may have arrived already, and is never sent twice.
        if (ids.length) await prisma.genTask.updateMany({ where: { id: { in: ids }, status: { in: ['queued', 'running'] } }, data: { claimedUntil: null } });
      };
    },
  };
}
export type GenJobs = ReturnType<typeof createJobs>;
