import type { Prisma, PrismaClient } from '@prisma/client';
import type { GenModel } from '../../../shared/genAi.ts';
import { CURATED, type CuratedModel } from './curated.ts';
import type { KeptSource, ProviderSource } from './provider.ts';
import type { GenProviders } from './providers.ts';

/**
 * The models on offer: curated.ts says which, and who runs each; that provider says what it
 * takes and costs. What was read from one is kept in memory and in `gen_models`, so a
 * provider being down does not empty the picker.
 */
export interface GenCatalog {
  /** Every model that can run, in the picker's order. */
  list(): Promise<GenModel[]>;
  /** One of them, retired ones included: what to say about it is the caller's. */
  get(slug: string): Promise<GenModel | null>;
}

const TTL_MS = 60 * 60_000;
/** After a refresh that failed: soon, and not on every call. */
const RETRY_MS = 60_000;
const AT_ONCE = 6;

export function createCatalog(deps: {
  prisma: Pick<PrismaClient, 'genModel'>;
  providers: GenProviders;
  curated?: CuratedModel[];
  now?: () => number;
}): GenCatalog {
  const { prisma, providers } = deps;
  // Nobody can run a model whose provider has no key here.
  const curated = (deps.curated ?? CURATED).filter((c) => providers[c.provider].configured);
  const now = deps.now ?? Date.now;
  let models: Map<string, GenModel> | null = null;
  let freshUntil = 0;
  let loading: Promise<void> | null = null;

  const build = (c: CuratedModel, source: ProviderSource, retiredAt?: number): GenModel | null => {
    try {
      const m = providers[c.provider].model(c, source);
      return retiredAt && !m.retiredAt ? { ...m, retiredAt } : m;
    } catch (err) {
      console.error(`[storage] gen model ${c.slug} could not be read:`, err);
      return null;
    }
  };

  /** Keeps what a provider said, for when it does not answer. */
  async function keep(c: CuratedModel, { schema, price }: KeptSource, model: GenModel | null): Promise<void> {
    const data = {
      editSlug: c.editSlug ?? null,
      type: c.kind,
      schema: schema as unknown as Prisma.InputJsonValue,
      price: price as unknown as Prisma.InputJsonValue,
      retiredAt: model?.retiredAt ? new Date(model.retiredAt) : null,
      updatedAt: new Date(now()),
    };
    await prisma.genModel.upsert({ where: { slug: c.slug }, create: { slug: c.slug, ...data }, update: data }).catch((err) => {
      console.warn(`[storage] could not keep gen model ${c.slug}:`, (err as Error).message);
    });
  }

  async function load(): Promise<void> {
    const rows = new Map((await prisma.genModel.findMany().catch(() => [])).map((r) => [r.slug, r]));
    const next = new Map<string, GenModel>();
    let failed = 0;
    const one = async (c: CuratedModel) => {
      const row = rows.get(c.slug);
      const kept = (): GenModel | null => {
        const { schema, price } = (row ?? {}) as unknown as Partial<KeptSource>;
        if (!row || !schema?.main || (c.editSlug && !schema.edit)) return null;
        return build(c, { schema, price: price ?? {} }, row.retiredAt?.getTime());
      };
      let model: GenModel | null = null;
      if (row && row.updatedAt.getTime() > now() - TTL_MS) model = kept();
      if (!model) {
        try {
          const source = await providers[c.provider].read(c);
          if (source) {
            model = build(c, source);
            if (source !== 'code') await keep(c, source, model);
          } else {
            // Its provider has dropped it. What is kept still explains a draft that names it.
            console.warn(`[storage] gen model ${c.slug} is gone from ${c.provider}`);
            const old = kept();
            model = old && { ...old, retiredAt: old.retiredAt ?? now() };
          }
        } catch (err) {
          failed++;
          console.warn(`[storage] gen model ${c.slug} not refreshed:`, (err as Error).message);
          model = kept() ?? models?.get(c.slug) ?? null;
        }
      }
      if (model) next.set(c.slug, model);
    };
    const queue = [...curated];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) await one(c);
    }));
    models = next;
    freshUntil = now() + (failed ? RETRY_MS : TTL_MS);
  }

  async function ready(): Promise<Map<string, GenModel>> {
    if (now() >= freshUntil) {
      loading ??= load().finally(() => (loading = null));
      // What is known serves while it is read anew.
      if (!models) await loading;
      else loading.catch((err) => console.warn('[storage] gen catalogue refresh failed:', err));
    }
    return models ?? new Map();
  }

  return {
    async list() {
      const known = await ready();
      return curated.flatMap((c) => {
        const m = known.get(c.slug);
        return m && !(m.retiredAt && m.retiredAt <= now()) ? [m] : [];
      });
    },
    async get(slug) {
      return (await ready()).get(slug) ?? null;
    },
  };
}
