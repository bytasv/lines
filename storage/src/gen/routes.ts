import express, { Router, type NextFunction, type Request, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { GenAccess } from '../../../shared/genAi.ts';
import { requireGen, type GenAccessCheck } from './access.ts';
import { GenRefusal, type AssetLibrary } from './assets.ts';
import type { GenCatalog } from './catalog.ts';
import { mayUse } from './curated.ts';
import { guestSeesSession } from './guests.ts';
import { monthSpend, type GenJobs } from './jobs.ts';
import { MediaError } from './media.ts';
import type { Scenes } from './scenes.ts';

/** Answers without a sign-in: it takes a job's own read key instead. */
export const GEN_KEY_PATH = '/gen/job';
const UPLOAD_LIMIT = '100mb';
const PICTURE_LIMIT = '20mb';

export interface GenRouteDeps {
  prisma: PrismaClient;
  access: GenAccessCheck;
  catalog: GenCatalog;
  /** Null without the assets bucket. */
  library: AssetLibrary | null;
  scenes: Scenes | null;
  jobs: GenJobs | null;
  /** Whether a run can be started here at all: a provider's key, and somewhere to keep the results. */
  canRun: boolean;
  userIdOf: (req: Request) => string;
}

type Handler = (req: Request, res: Response) => Promise<void>;

export function genRoutes(deps: GenRouteDeps): Router {
  const { prisma, access, catalog, userIdOf } = deps;
  const router = Router();
  const gate = requireGen(access, userIdOf);
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

  /** Refusals are answers in words for the user; anything else is the server's own error. */
  const answer =
    (handle: Handler) =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        // Signed addresses and prompts: nothing in between keeps them.
        res.setHeader('Cache-Control', 'private, no-store');
        await handle(req, res);
      } catch (err) {
        if (err instanceof GenRefusal) res.status(err.status).json({ error: err.message });
        else if (err instanceof MediaError) res.status(415).json({ error: err.message });
        else next(err);
      }
    };
  const library = (): AssetLibrary => {
    if (!deps.library) throw new GenRefusal(503, 'Assets are not set up on this server');
    return deps.library;
  };
  const scenes = (): Scenes => {
    if (!deps.scenes) throw new GenRefusal(503, 'Assets are not set up on this server');
    return deps.scenes;
  };
  const jobs = (): GenJobs => {
    if (!deps.jobs) throw new GenRefusal(503, 'Generation is not set up on this server');
    return deps.jobs;
  };
  const notFound = new GenRefusal(404, 'That generation is gone');

  router.get(
    '/gen/access',
    answer(async (req, res) => {
      const userId = userIdOf(req);
      const grant = await access.of(userId);
      const body: GenAccess = grant.enabled
        ? { enabled: true, marks: true, assets: !!deps.library, capUsd: grant.capUsd, spentUsd: await monthSpend(prisma, userId, Date.now()) }
        : { enabled: false, assets: !!deps.library, spentUsd: 0, capUsd: 0 };
      res.json(body);
    }),
  );

  // Without a sign-in: it reads the one job its key was made for, and nothing else.
  router.get(
    GEN_KEY_PATH,
    answer(async (req, res) => {
      const key = req.header('x-gen-key');
      const job = key && key.length <= 200 ? await jobs().byReadKey(key) : null;
      if (!job) throw notFound;
      res.json(await jobs().withFiles(job));
    }),
  );

  // What makes something is for whom it is switched on. The library, and the runs one has had, are everyone's own.
  router.use('/gen/models', gate);
  router.post('/gen/jobs', gate);

  router.get(
    '/gen/models',
    answer(async (req, res) => {
      const { models } = await access.of(userIdOf(req));
      res.json({ models: (await catalog.list()).filter((m) => mayUse(m.slug, models)) });
    }),
  );
  router.get(
    '/gen/models/:owner/:project',
    answer(async (req, res) => {
      const slug = `${req.params.owner}/${req.params.project}`;
      const { models } = await access.of(userIdOf(req));
      const model = mayUse(slug, models) ? await catalog.get(slug) : null;
      if (!model) throw new GenRefusal(404, 'That model is not on offer');
      res.json({ model });
    }),
  );

  router.post(
    '/gen/jobs',
    answer(async (req, res) => {
      if (!deps.canRun) throw new GenRefusal(503, 'Generation is not set up on this server');
      const userId = userIdOf(req);
      const { capUsd, models } = await access.of(userId);
      const body = (req.body ?? {}) as { draft?: { model?: unknown } | null };
      const slug = body.draft?.model;
      // Hidden from the list is not enough: a run can be asked for by name.
      if (typeof slug === 'string' && !mayUse(slug, models)) throw new GenRefusal(400, 'That model is not on offer. Pick another one');
      res.json({ job: await jobs().submit(userId, capUsd, body) });
    }),
  );
  router.get(
    '/gen/jobs',
    answer(async (req, res) => {
      const limit = Number(str(req.query.limit));
      res.json({
        jobs: await jobs().list(userIdOf(req), {
          open: req.query.open === '1',
          sessionId: str(req.query.session),
          ...(Number.isInteger(limit) ? { limit } : {}),
        }),
      });
    }),
  );
  router.get(
    '/gen/jobs/:id',
    answer(async (req, res) => {
      const userId = userIdOf(req);
      const job = await jobs().find(String(req.params.id));
      const may = job && (job.userId === userId || (job.sessionId && (await guestSeesSession(prisma, job.userId, job.sessionId, userId))));
      if (!job || !may) throw notFound;
      res.json(await jobs().withFiles(job));
    }),
  );
  router.delete('/gen/jobs/:id', answer(async (req, res) => void res.json({ job: await jobs().cancel(userIdOf(req), String(req.params.id)) })));

  // Sessions are on the user's machines: whoever knows what one is called now says so, and its folder goes by it.
  router.patch('/gen/sessions', answer(async (req, res) => void res.json({ folders: await library().nameSessions(userIdOf(req), (req.body as { names?: unknown } | undefined)?.names) })));

  router.get('/assets', answer(async (req, res) => void res.json(await library().list(userIdOf(req)))));
  router.patch(
    '/assets',
    answer(async (req, res) => void res.json({ ok: true, ...(await library().change(userIdOf(req), (req.body ?? {}) as object)) })),
  );
  router.post(
    '/assets/upload',
    express.raw({ type: () => true, limit: UPLOAD_LIMIT }),
    answer(async (req, res) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new GenRefusal(400, 'The file is empty');
      res.json({ asset: await library().upload(userIdOf(req), req.body, { name: str(req.query.name), folder: str(req.query.folder) }) });
    }),
  );
  // One an agent made on the user's machine: the bridge sends it, with the session it is from.
  router.post(
    '/assets/made',
    express.raw({ type: () => true, limit: UPLOAD_LIMIT }),
    answer(async (req, res) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new GenRefusal(400, 'The file is empty');
      res.json({ asset: await library().addMade(userIdOf(req), req.body, req.query) });
    }),
  );
  // A 3D scene as the agent has built it so far, and what a browser drew of any 3D.
  router.post('/assets/scenes', answer(async (req, res) => void res.json({ id: await scenes().keep(userIdOf(req), (req.body ?? {}) as object) })));
  router.get('/assets/:id/scene', answer(async (req, res) => void res.json(await scenes().parts(userIdOf(req), String(req.params.id)))));
  router.post(
    '/assets/:id/pictures',
    express.raw({ type: () => true, limit: PICTURE_LIMIT }),
    answer(async (req, res) => {
      const [userId, id] = [userIdOf(req), String(req.params.id)];
      await scenes().drawn(userId, id, req.body as Buffer, { as: str(req.query.as), file: str(req.query.file), columns: str(req.query.columns) });
      res.json({ asset: await library().get(userId, id) });
    }),
  );
  router.get('/assets/:id', answer(async (req, res) => void res.json({ asset: await library().get(userIdOf(req), String(req.params.id)) })));
  router.get('/assets/:id/download', answer(async (req, res) => void res.json({ url: await library().download(userIdOf(req), String(req.params.id)) })));
  router.get('/assets/:id/data', answer(async (req, res) => void res.json(await library().data(userIdOf(req), String(req.params.id)))));
  router.get(
    '/assets/:id/frames',
    answer(async (req, res) => {
      const [userId, id] = [userIdOf(req), String(req.params.id)];
      const sides = await scenes().sides(userId, id);
      res.json(sides ? { data: sides.toString('base64'), columns: 2, at: [] } : await library().frames(userId, id));
    }),
  );
  router.get('/assets/:id/speech', answer(async (req, res) => void res.json(await library().speech(userIdOf(req), String(req.params.id)))));
  router.post(
    '/assets/:id/scrub',
    answer(async (req, res) => {
      await library().makeScrub(userIdOf(req), String(req.params.id));
      res.json({ ok: true });
    }),
  );
  router.patch(
    '/assets/:id',
    answer(async (req, res) => void res.json({ asset: await library().rename(userIdOf(req), String(req.params.id), (req.body ?? {}) as object) })),
  );

  router.post('/asset-folders', answer(async (req, res) => void res.json({ folder: await library().addFolder(userIdOf(req), (req.body ?? {}) as object) })));
  router.patch(
    '/asset-folders/:id',
    answer(async (req, res) => void res.json({ folder: await library().renameFolder(userIdOf(req), String(req.params.id), (req.body ?? {}) as object) })),
  );
  router.delete(
    '/asset-folders/:id',
    answer(async (req, res) => {
      await library().removeFolder(userIdOf(req), String(req.params.id));
      res.json({ ok: true });
    }),
  );

  router.post('/asset-tags', answer(async (req, res) => void res.json({ tag: await library().addTag(userIdOf(req), (req.body ?? {}) as object) })));
  router.patch('/asset-tags/:id', answer(async (req, res) => void res.json({ tag: await library().changeTag(userIdOf(req), String(req.params.id), (req.body ?? {}) as object) })));
  router.delete(
    '/asset-tags/:id',
    answer(async (req, res) => {
      await library().removeTag(userIdOf(req), String(req.params.id));
      res.json({ ok: true });
    }),
  );
  return router;
}
