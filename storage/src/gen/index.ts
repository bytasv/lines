import type { Request, Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { capFromEnv, createAccess, type ClerkUserLike } from './access.ts';
import { createLibrary } from './assets.ts';
import { createCatalog } from './catalog.ts';
import { createR2Files } from './files.ts';
import { createJobs } from './jobs.ts';
import { genRoutes } from './routes.ts';
import { createScenes } from './scenes.ts';
import { createWiro } from './wiro.ts';

/** A deploy ends this process with a signal. What it was working on is let go of first. */
function stopWithServer(stop: () => Promise<void>): void {
  let going = false;
  const go = (signal: NodeJS.Signals) => {
    if (going) return;
    going = true;
    void stop()
      .catch((err) => console.error('[storage] gen worker did not let go of its tasks:', err))
      .finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
  };
  process.on('SIGTERM', go);
  process.on('SIGINT', go);
}

/**
 * Gen AI on this server: its routes, and the worker behind them. Optional, as recipe
 * images are: without a wiro key or the assets bucket nothing can be generated, and the
 * rest of storage runs as ever.
 */
export function startGen(deps: {
  prisma: PrismaClient;
  getUser: (userId: string) => Promise<ClerkUserLike>;
  userIdOf: (req: Request) => string;
}): Router {
  const { prisma, userIdOf } = deps;
  const wiro = createWiro({ apiKey: process.env.WIRO_API_KEY, apiSecret: process.env.WIRO_API_SECRET });
  const catalog = createCatalog({ prisma, wiro });
  const files = createR2Files();
  const library = files && createLibrary({ prisma, files });
  const jobs = files && createJobs({ prisma, wiro, catalog, files });
  const canRun = Boolean(jobs && wiro.configured);
  if (canRun) stopWithServer(jobs!.start());
  else console.warn(`[storage] Gen AI off: ${wiro.configured ? 'R2_ASSETS_BUCKET' : 'WIRO_API_KEY'} not set`);
  return genRoutes({
    prisma,
    access: createAccess({ getUser: deps.getUser, defaultCapUsd: capFromEnv(process.env.GEN_MONTHLY_CAP_USD) }),
    catalog,
    library,
    scenes: library && createScenes({ prisma, files, library }),
    jobs,
    canRun,
    userIdOf,
  });
}
