/**
 * A session's assets on their own, in the pane beside its chat: what was made in it and
 * what was attached to its messages, by type, star and model, in an order. Pure, tested in
 * server/src/sessionAssets.test.ts. AssetsPane.tsx draws it.
 */
import type { AssetInfo, Attachment, TranscriptEvent } from '@lines/shared';
import { bySort, hasTags, KIND_FILTERS, type AssetSort, type KindFilter } from './assets.ts';

/** What was made elsewhere and only attached here goes by this in place of a model. */
export const BROUGHT_IN = 'upload';

export interface AssetsView {
  kind: KindFilter;
  /** Only the starred ones. */
  starred: boolean;
  /** Only what this model made; null is any. */
  model: string | null;
  /** Only what has all of these. */
  tags: string[];
}
export const EVERYTHING: AssetsView = { kind: 'all', starred: false, model: null, tags: [] };

/** The messages assets were attached to, as far as the chat is loaded: the first of each, by its event. */
export function attachedIn(events: readonly TranscriptEvent[] | undefined): Map<string, number> {
  const at = new Map<string, number>();
  for (const e of events ?? []) {
    if (e.kind !== 'user' && e.kind !== 'interject') continue;
    for (const a of (e.data as { attachments?: Attachment[] } | null)?.attachments ?? []) if (a.asset && !at.has(a.asset)) at.set(a.asset, e.seq);
  }
  return at;
}

export const ofSession = (assets: readonly AssetInfo[], sessionId: string, attached: ReadonlyMap<string, number>): AssetInfo[] =>
  assets.filter((a) => a.made?.session === sessionId || attached.has(a.id));

const modelOf = (a: AssetInfo): string => a.made?.draft.model ?? BROUGHT_IN;
const kept = (view: AssetsView, but: keyof AssetsView | null) => (a: AssetInfo): boolean =>
  (but === 'kind' || view.kind === 'all' || a.kind === view.kind) &&
  (but === 'starred' || !view.starred || a.starred) &&
  (but === 'model' || view.model === null || modelOf(a) === view.model) &&
  hasTags(a, view.tags);

export const shownIn = (all: readonly AssetInfo[], view: AssetsView, sort: AssetSort): AssetInfo[] => all.filter(kept(view, null)).sort(bySort(sort));

export interface Choice<V> {
  value: V;
  label: string;
  count: number;
}

/** The types there are, each with how many of it the other filters leave. */
export function kindsOf(all: readonly AssetInfo[], view: AssetsView): Choice<KindFilter>[] {
  const left = all.filter(kept(view, 'kind'));
  return KIND_FILTERS.filter(({ value }) => value === 'all' || all.some((a) => a.kind === value)).map(({ value, label }) => ({
    value,
    label,
    count: value === 'all' ? left.length : left.filter((a) => a.kind === value).length,
  }));
}

/** The models that made them, the busiest first. */
export function modelsOf(all: readonly AssetInfo[], view: AssetsView): (Choice<string> & { makerId?: string; maker?: string })[] {
  const left = all.filter(kept(view, 'model'));
  const models = new Map<string, AssetInfo>();
  for (const a of all) if (!models.has(modelOf(a))) models.set(modelOf(a), a);
  return [...models]
    .map(([value, { made }]) => ({
      value,
      label: made ? made.view.model : 'Uploaded',
      ...(made ? { makerId: made.view.makerId, maker: made.view.maker } : {}),
      count: left.filter((a) => modelOf(a) === value).length,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
