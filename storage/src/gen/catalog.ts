import type { Prisma, PrismaClient } from '@prisma/client';
import type { GenModel } from '../../../shared/genAi.ts';
import { modelFromWiro, type CuratedModel, type WiroTool } from '../../../shared/genWiro.ts';
import { CURATED } from './curated.ts';
import type { WiroClient } from './wiro.ts';

/**
 * The models on offer: curated.ts says which, wiro says what each takes and costs. Read
 * from wiro at runtime rather than copied, since both change. A model is kept in memory
 * and in `gen_models`, so wiro being down does not empty the picker.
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

/** The part of wiro's answer Lines reads. The rest (samples, a long readme) is not kept. */
const trim = (t: WiroTool) => ({ parameters: t.parameters ?? [], retiretime: t.retiretime ?? null });

interface Halves {
  main: WiroTool;
  edit?: WiroTool;
}

export function createCatalog(deps: {
  prisma: Pick<PrismaClient, 'genModel'>;
  wiro: Pick<WiroClient, 'detail'>;
  curated?: CuratedModel[];
  now?: () => number;
}): GenCatalog {
  const { prisma, wiro } = deps;
  const curated = deps.curated ?? CURATED;
  const now = deps.now ?? Date.now;
  let models: Map<string, GenModel> | null = null;
  let freshUntil = 0;
  let loading: Promise<void> | null = null;

  const build = (c: CuratedModel, halves: Halves, retiredAt?: number): GenModel | null => {
    try {
      const m = modelFromWiro(c, halves.main, halves.edit);
      return retiredAt && !m.retiredAt ? { ...m, retiredAt } : m;
    } catch (err) {
      console.error(`[storage] gen model ${c.slug} could not be read:`, err);
      return null;
    }
  };

  async function fetchHalves(c: CuratedModel): Promise<Halves | null> {
    const [main, edit] = await Promise.all([wiro.detail(c.slug), c.editSlug ? wiro.detail(c.editSlug) : null]);
    if (!main || (c.editSlug && !edit)) return null;
    return { main, ...(edit ? { edit } : {}) };
  }

  async function load(): Promise<void> {
    const rows = new Map((await prisma.genModel.findMany().catch(() => [])).map((r) => [r.slug, r]));
    const next = new Map<string, GenModel>();
    let failed = 0;
    const one = async (c: CuratedModel) => {
      const row = rows.get(c.slug);
      const kept = (): GenModel | null => {
        const schema = row?.schema as unknown as { main?: object; edit?: object } | undefined;
        const price = row?.price as unknown as { main?: WiroTool['dynamicprice']; edit?: WiroTool['dynamicprice'] } | undefined;
        if (!row || !schema?.main || (c.editSlug && !schema.edit)) return null;
        const half = (slug: string, s: object, p: WiroTool['dynamicprice']): WiroTool => {
          const [slugowner, slugproject] = slug.split('/');
          return { slugowner, slugproject, ...s, dynamicprice: p };
        };
        return build(
          c,
          { main: half(c.slug, schema.main, price?.main), ...(c.editSlug ? { edit: half(c.editSlug, schema.edit!, price?.edit) } : {}) },
          row.retiredAt?.getTime(),
        );
      };
      let model: GenModel | null = null;
      if (row && row.updatedAt.getTime() > now() - TTL_MS) model = kept();
      if (!model) {
        try {
          const halves = await fetchHalves(c);
          if (halves) {
            model = build(c, halves);
            const data = {
              editSlug: c.editSlug ?? null,
              type: c.kind,
              schema: { main: trim(halves.main), ...(halves.edit ? { edit: trim(halves.edit) } : {}) } as unknown as Prisma.InputJsonValue,
              price: { main: halves.main.dynamicprice ?? [], ...(halves.edit ? { edit: halves.edit.dynamicprice ?? [] } : {}) } as unknown as Prisma.InputJsonValue,
              featured: Boolean(c.featured),
              retiredAt: model?.retiredAt ? new Date(model.retiredAt) : null,
              updatedAt: new Date(now()),
            };
            await prisma.genModel.upsert({ where: { slug: c.slug }, create: { slug: c.slug, ...data }, update: data }).catch((err) => {
              console.warn(`[storage] could not keep gen model ${c.slug}:`, (err as Error).message);
            });
          } else {
            // wiro has dropped it. What is kept still explains a draft that names it.
            console.warn(`[storage] gen model ${c.slug} is gone from wiro`);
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
