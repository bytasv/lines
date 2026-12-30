import type { NextFunction, Request, Response } from 'express';

/**
 * Who may generate. We pay for every run, so it is off unless a user's Clerk
 * `publicMetadata.genAi` is exactly `true`, set by hand. The asset library is not behind
 * this: everyone signed in has it. Users can read public metadata
 * and never change it; `unsafeMetadata` they can write, so nothing here reads it. A
 * lookup that fails means off. The web and the bridge hide what this refuses, but this is
 * the check that counts.
 */
export interface GenGrant {
  enabled: boolean;
  /** Monthly spend, in dollars. */
  capUsd: number;
  /** The `restricted` models (curated.ts) this user may use, by slug: `publicMetadata.genAiModels`. */
  models: string[];
}

export interface ClerkUserLike {
  publicMetadata?: Record<string, unknown> | null;
}

export interface GenAccessCheck {
  of(userId: string): Promise<GenGrant>;
}

const OFF: GenGrant = { enabled: false, capUsd: 0, models: [] };
const TTL_MS = 60_000;
export const DEFAULT_CAP_USD = 50;

export function grantOf(user: ClerkUserLike | null | undefined, defaultCapUsd: number): GenGrant {
  const meta = user?.publicMetadata;
  if (meta?.genAi !== true) return OFF;
  const own = meta.genAiCapUsd;
  return {
    enabled: true,
    capUsd: typeof own === 'number' && Number.isFinite(own) && own >= 0 ? own : defaultCapUsd,
    models: Array.isArray(meta.genAiModels) ? meta.genAiModels.filter((s): s is string => typeof s === 'string') : [],
  };
}

export function createAccess(deps: {
  getUser: (userId: string) => Promise<ClerkUserLike>;
  defaultCapUsd?: number;
  now?: () => number;
}): GenAccessCheck {
  const now = deps.now ?? Date.now;
  const known = new Map<string, { grant: GenGrant; until: number }>();
  return {
    async of(userId) {
      const hit = known.get(userId);
      if (hit && hit.until > now()) return hit.grant;
      try {
        const grant = grantOf(await deps.getUser(userId), deps.defaultCapUsd ?? DEFAULT_CAP_USD);
        if (known.size > 5000) known.clear();
        known.set(userId, { grant, until: now() + TTL_MS });
        return grant;
      } catch (err) {
        // Not remembered: the next call asks again.
        console.warn(`[storage] gen access lookup failed for ${userId}:`, (err as Error).message);
        return OFF;
      }
    },
  };
}

/** The gate in front of what makes something: 403 without the flag. */
export const requireGen =
  (access: GenAccessCheck, userIdOf: (req: Request) => string) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if ((await access.of(userIdOf(req))).enabled) next();
    else res.status(403).json({ error: 'Generating is not switched on for this account' });
  };

/** `GEN_MONTHLY_CAP_USD`, or the default for anything that is not an amount. */
export function capFromEnv(raw: string | undefined): number {
  const n = Number(raw);
  return raw?.trim() && Number.isFinite(n) && n >= 0 ? n : DEFAULT_CAP_USD;
}
