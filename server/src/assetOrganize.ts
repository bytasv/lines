/**
 * Tidying the user's asset library, for an agent: folders made, renamed and removed, assets
 * moved, renamed, starred and deleted. Everything but deleting can be put back, and asks
 * nobody; deleting has a card that shows what goes.
 */
import { ASSET_DELETE_TOOL, cleanTags, type AssetFolderInfo, type GenLibrary } from '@lines/shared';
import type { McpToolSpec } from './workerProtocol.ts';

export const ASSET_ORGANIZE = 'asset_organize';
export const ASSET_DELETE = ASSET_DELETE_TOOL.replace('mcp__lines__', '');

const STEPS_MAX = 300;
/** Assets one card is about, at most: more is nothing to look through. */
const DELETE_MAX = 200;

const DO = ['make_folder', 'move', 'rename', 'star', 'unstar', 'tag', 'untag', 'remove_folder'] as const;

export const ORGANIZE_SPEC: McpToolSpec = {
  name: ASSET_ORGANIZE,
  description:
    "Tidies the user's asset library, all of it in one call: makes, renames and removes folders, moves assets into them, renames, stars and tags assets. " +
    'The steps are done in order, and the user is not asked: nothing here is lost, and a folder that is removed leaves its assets in the one around it. ' +
    'Read asset_list first. Keep the folders and the names the user has given, and do no more than they asked for. Then say in a sentence or two what went where.',
  noCard: true,
  inputSchema: {
    type: 'object',
    required: ['steps'],
    properties: {
      steps: {
        type: 'array',
        items: {
          type: 'object',
          required: ['do'],
          properties: {
            do: { type: 'string', enum: [...DO] },
            assets: { type: 'array', items: { type: 'string' }, description: 'Asset ids. make_folder: what goes into it at once. move, star, unstar, tag, untag: which ones. rename: the one to rename, alone.' },
            folder: {
              type: 'string',
              description:
                'A folder id from asset_list, or the name of one made earlier in this call. make_folder: the folder it goes inside, one level deep; left out, at the top. ' +
                'move: where to, or "uploads" for an upload that should be in no folder. rename, remove_folder: which one.',
            },
            tags: { type: 'array', items: { type: 'string' }, description: 'tag, untag: one or two plain words each. Use the ones in use (`tagsInUse` in asset_list) where they fit.' },
            name: { type: 'string', description: 'make_folder, rename: what it is called from now on.' },
          },
        },
      },
    },
  },
};

export const DELETE_SPEC: McpToolSpec = {
  name: ASSET_DELETE,
  description:
    "Deletes assets from the user's library, for good: they are gone from Assets and from the sessions they were made in. " +
    'The user gets one card with a picture of each and says yes or no, so call this once with all of them instead of asking first. ' +
    'Only what they asked to have cleaned up: never a starred one, or one a design or a run still works from, unless they named it.',
  inputSchema: {
    type: 'object',
    required: ['assetIds'],
    properties: {
      assetIds: { type: 'array', items: { type: 'string' }, description: `Asset ids, at most ${DELETE_MAX}.` },
      why: { type: 'string', description: 'For the card, in a few words: what these are, e.g. "Earlier takes of the desert road".' },
    },
  },
};

/** What this needs of GenAi. */
export interface LibraryDoor {
  library(): Promise<GenLibrary>;
  change<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map(str).filter(Boolean))] : []);
const many = (n: number, of = 'asset') => `${n} ${of}${n === 1 ? '' : 's'}`;
const at = encodeURIComponent;

/** Does the steps one after another, up to the first that cannot be done. */
export async function organize(door: LibraryDoor, raw: unknown): Promise<{ done: string[]; stopped?: string; folders: AssetFolderInfo[] }> {
  if (!Array.isArray(raw) || !raw.length || raw.length > STEPS_MAX) throw new Error(`\`steps\` must be a list of 1 to ${STEPS_MAX} things to do.`);
  const { assets, folders } = await door.library();
  const byId = new Map(assets.map((a) => [a.id, a]));
  /** Folders made here, by the name they were given. */
  const made = new Map<string, string>();
  const folderOf = (v: unknown): AssetFolderInfo => {
    const ref = str(v);
    const found = folders.find((f) => f.id === (made.get(ref) ?? ref));
    if (!found) throw new Error(ref ? `there is no folder "${ref}": take an id from asset_list` : '`folder` is missing');
    return found;
  };
  const assetsOf = (v: unknown) => {
    const ids = list(v);
    if (!ids.length) throw new Error('`assets` must list asset ids');
    const unknown = ids.filter((id) => !byId.has(id));
    if (unknown.length) throw new Error(`there ${unknown.length > 1 ? 'are no assets' : 'is no asset'} ${unknown.slice(0, 5).join(', ')}`);
    return ids.map((id) => byId.get(id)!);
  };
  const change = (of: { id: string }[], to: Record<string, unknown>) => door.change('PATCH', '/assets', { ids: of.map((a) => a.id), ...to });
  const move = async (of: ReturnType<typeof assetsOf>, folder: string | null) => {
    await change(of, { folder });
    for (const a of of) a.folder = folder;
  };

  const step = async (s: Record<string, unknown>): Promise<string> => {
    const name = str(s.name);
    switch (s.do) {
      case 'make_folder': {
        if (!name) throw new Error('`name` is missing');
        const inside = s.folder === undefined ? null : folderOf(s.folder);
        const into = list(s.assets).length ? assetsOf(s.assets) : [];
        const { folder } = await door.change<{ folder: AssetFolderInfo }>('POST', '/asset-folders', { name, ...(inside ? { parent: inside.id } : {}) });
        folders.push(folder);
        made.set(name, folder.id);
        if (into.length) await move(into, folder.id);
        return `Made "${folder.name}" (${folder.id})${inside ? ` in "${inside.name}"` : ''}${into.length ? ` with ${many(into.length)}` : ''}.`;
      }
      case 'move': {
        const of = assetsOf(s.assets);
        const out = str(s.folder) === 'uploads';
        const kept = out && of.find((a) => a.made);
        if (kept) throw new Error(`${kept.name} was generated, so it is always in a folder: give one`);
        const to = out ? null : folderOf(s.folder);
        await move(of, to?.id ?? null);
        return `Moved ${many(of.length)} to ${to ? `"${to.name}"` : 'Uploads'}.`;
      }
      case 'rename': {
        if (!name) throw new Error('`name` is missing');
        if (list(s.assets).length) {
          const of = assetsOf(s.assets);
          if (of.length > 1) throw new Error('one asset is renamed at a time');
          await door.change('PATCH', `/assets/${at(of[0].id)}`, { name });
          const before = of[0].name;
          of[0].name = name;
          return `Renamed ${before} to ${name}.`;
        }
        const f = folderOf(s.folder);
        const { folder } = await door.change<{ folder: AssetFolderInfo }>('PATCH', `/asset-folders/${at(f.id)}`, { name });
        const before = f.name;
        f.name = folder.name;
        return `Renamed the folder "${before}" to "${folder.name}".`;
      }
      case 'star':
      case 'unstar': {
        const of = assetsOf(s.assets);
        await change(of, { starred: s.do === 'star' });
        return `${s.do === 'star' ? 'Starred' : 'Unstarred'} ${many(of.length)}.`;
      }
      case 'tag':
      case 'untag': {
        const of = assetsOf(s.assets);
        const tags = cleanTags(s.tags);
        if (!tags.length) throw new Error('`tags` must list the tags');
        await change(of, s.do === 'tag' ? { addTags: tags } : { removeTags: tags });
        return `${s.do === 'tag' ? 'Tagged' : 'Took from'} ${many(of.length)}: ${tags.join(', ')}.`;
      }
      case 'remove_folder': {
        const f = folderOf(s.folder);
        if (f.generations) throw new Error('Generations is always there');
        const held = assets.filter((a) => a.folder === f.id);
        await door.change('DELETE', `/asset-folders/${at(f.id)}`);
        folders.splice(folders.indexOf(f), 1);
        for (const a of held) a.folder = f.parent;
        for (const inner of folders) if (inner.parent === f.id) inner.parent = f.parent;
        return `Removed the folder "${f.name}"${held.length ? `; its ${many(held.length)} stay in the library` : ''}.`;
      }
      default:
        throw new Error(`\`do\` must be one of ${DO.join(', ')}`);
    }
  };

  const done: string[] = [];
  for (const [i, s] of raw.entries()) {
    try {
      done.push(await step((s ?? {}) as Record<string, unknown>));
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return { done, stopped: `Step ${i + 1} was not done, and none after it: ${why.replace(/\.$/, '')}.`, folders };
    }
  }
  return { done, folders };
}

/**
 * An agent's `asset_delete` call as its card shows it: each asset by its name, whoever is
 * looking. One that is not there is the agent's to put right, and nobody is asked.
 */
export async function deletionFor(door: Pick<LibraryDoor, 'library'>, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const ids = list(input.assetIds);
  if (!ids.length || ids.length > DELETE_MAX) throw new Error(`\`assetIds\` must list 1 to ${DELETE_MAX} asset ids.`);
  const { assets } = await door.library();
  const found = ids.flatMap((id) => assets.find((a) => a.id === id) ?? []);
  const missing = ids.filter((id) => !found.some((a) => a.id === id));
  if (missing.length) throw new Error(`Not in the library: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}. Read asset_list again.`);
  const why = str(input.why).slice(0, 200);
  return { assetIds: ids, ...(why ? { why } : {}), assets: found.map(({ id, name, kind, starred }) => ({ id, name, kind, ...(starred ? { starred } : {}) })) };
}

export async function deleteAssets(door: LibraryDoor, input: Record<string, unknown>): Promise<string> {
  const ids = list(input.assetIds);
  if (!ids.length || ids.length > DELETE_MAX) throw new Error(`\`assetIds\` must list 1 to ${DELETE_MAX} asset ids.`);
  await door.change('PATCH', '/assets', { ids, deleted: true });
  return `Deleted ${many(ids.length)}.`;
}
