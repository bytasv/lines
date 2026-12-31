import type { Request, Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { capFromEnv, createAccess, type ClerkUserLike } from './access.ts';
import { createLibrary } from './assets.ts';
import { createCatalog } from './catalog.ts';
import { createFal } from './fal.ts';
import { createR2Files } from './files.ts';
import { createJobs } from './jobs.ts';
import { genRoutes } from './routes.ts';
import { createProviders } from './providers.ts';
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
 * images are: without a provider's key or the assets bucket nothing can be generated, and the
 * rest of storage runs as ever.
 */
export function startGen(deps: {
  prisma: PrismaClient;
  getUser: (userId: string) => Promise<ClerkUserLike>;
  userIdOf: (req: Request) => string;
}): Router {
  const { prisma, userIdOf } = deps;
  const providers = createProviders({ wiro: createWiro({ apiKey: process.env.WIRO_API_KEY, apiSecret: process.env.WIRO_API_SECRET }), fal: createFal({ apiKey: process.env.FAL_KEY }) });
  const configured = Object.values(providers).some((p) => p.configured);
  const catalog = createCatalog({ prisma, providers });
  const files = createR2Files();
  const library = files && createLibrary({ prisma, files });
  const jobs = files && createJobs({ prisma, providers, catalog, files });
  const canRun = Boolean(jobs && configured);
  if (canRun) stopWithServer(jobs!.start());
  else console.warn(`[storage] Gen AI off: ${configured ? 'R2_ASSETS_BUCKET not set' : 'neither WIRO_API_KEY nor FAL_KEY set'}`);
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
