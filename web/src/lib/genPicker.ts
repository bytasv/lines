/**
 * What the Gen AI model picker lists, and in which groups. DOM-free: the server workspace runs its spec.
 */
import { GEN_KIND_LABEL, GEN_KINDS, photorealFirst, type AssetInfo, type GenKind, type GenModel, type TranscriptEvent } from '@lines/shared';
import { isRenderRequest } from './renderView.ts';

export interface PickerSection {
  title: string;
  /** Set while searching, when each section is a type. */
  kind?: GenKind;
  models: GenModel[];
}

/** Whether a model also changes a picture it is given. */
export const edits = (m: GenModel) => m.kind === 'image' && !!m.references;

const matches = (m: GenModel, query: string) => {
  const text = `${m.name} ${m.maker} ${m.blurb} ${GEN_KIND_LABEL[m.kind]} ${m.makes} ${m.sound ? 'sound audio' : ''} ${edits(m) ? 'edit' : ''} ${m.kind === 'video' && m.references ? 'omni reference references' : ''}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

/**
 * The list as the picker shows it. Without a search, each model is in the first group that has it:
 * the starred ones, those for what the session is about, the last used, then the rest in Lines' order.
 */
export function sectionsFor(o: {
  models: GenModel[];
  kind: GenKind;
  query: string;
  recent: string[];
  starred: string[];
  /** The agent's other picks, on its card. */
  suggested: string[];
  /** The session has a 3D drawing (`has3dDrawing`). */
  renders: boolean;
}): PickerSection[] {
  const { models, kind, query, recent, starred, suggested, renders } = o;
  const q = query.trim();
  if (q) {
    const found = models.filter((m) => matches(m, q));
    return [kind, ...GEN_KINDS.filter((k) => k !== kind)]
      .map((k) => ({ title: GEN_KIND_LABEL[k], kind: k, models: found.filter((m) => m.kind === k) }))
      .filter((s) => s.models.length);
  }
  const all = models.filter((m) => m.kind === kind);
  const seen = new Set<string>();
  // Only what a group shows is taken from the ones below it.
  const take = (list: (GenModel | undefined)[], most = Infinity) => {
    const taken: GenModel[] = [];
    for (const m of list) {
      if (!m || m.kind !== kind || seen.has(m.slug) || taken.length >= most) continue;
      seen.add(m.slug);
      taken.push(m);
    }
    return taken;
  };
  const named = (slugs: string[]) => slugs.map((slug) => models.find((m) => m.slug === slug));
  return [
    { title: 'Starred', models: take(named(starred)) },
    { title: 'Best for realistic renders', models: take(renders ? photorealFirst(all) : []) },
    { title: 'Also good for this', models: take(named(suggested)) },
    { title: 'Recent', models: take(named(recent), 3) },
    { title: '', models: take(all) },
  ]
    .filter((s) => s.models.length)
    .map((s, i) => (s.title ? s : { ...s, title: i ? `More ${GEN_KIND_LABEL[kind].toLowerCase()} models` : `${GEN_KIND_LABEL[kind]} models` }));
}

/**
 * Whether a session has a 3D drawing, as far as Lines can tell: a scene its agent built, which the library
 * keeps, or a view the user had sent with Render.
 */
export const has3dDrawing = (sessionId: string, assets: readonly AssetInfo[], events: readonly TranscriptEvent[] = []): boolean =>
  assets.some((a) => a.kind === '3d' && a.made?.session === sessionId) ||
  events.some((e) => e.kind === 'user' && isRenderRequest(String((e.data as { text?: unknown }).text ?? '')));
