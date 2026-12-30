/**
 * What the asset browser, its tabs and a phone's layer share: where an asset is, how a
 * list is filtered and sorted, and what is picked in it. Pure, tested in
 * server/src/assets.test.ts.
 */
import { AGENT_FILE_MODEL, ASSET_KINDS, assetFileKind, isModelRun, type AssetFolderInfo, type AssetInfo, type AssetKind, type GenJobInfo, type TagInfo } from '@lines/shared';

/** A folder's id, one of the lists every library has, or a tag (`tagPlace`). */
export type Place = string;

/** Where generations wait and are made, until what comes out goes to its folder. It holds runs, and no asset. */
export const GOING: Place = 'going';
const LISTS: Record<string, string> = { all: 'All assets', starred: 'Starred', uploads: 'Uploads', [GOING]: 'In progress' };
export const isList = (place: Place): boolean => Object.hasOwn(LISTS, place);
/** A tag as a place: what has it. By its id, so that it stays the same one under another name. */
const TAG_PLACE = 'tag:';
export const tagPlace = (tag: Pick<TagInfo, 'id'>): Place => TAG_PLACE + tag.id;
export const tagAt = (place: Place, tags: readonly TagInfo[]): TagInfo | undefined =>
  place.startsWith(TAG_PLACE) ? tags.find((t) => tagPlace(t) === place) : undefined;
/** Null for a folder or a tag that is gone. */
export const placeName = (place: Place, folders: readonly AssetFolderInfo[], tags: readonly TagInfo[] = []): string | null =>
  isList(place) ? LISTS[place] : (tagAt(place, tags)?.name ?? folders.find((f) => f.id === place)?.name ?? null);

/** Where an asset is found: its folder, else the list that has it. */
export const placeOf = (a: Pick<AssetInfo, 'folder' | 'made'>): Place => a.folder ?? (a.made ? 'all' : 'uploads');
/** Where a run's results go: the folder it was given, else its session's, which is there from its first result on. */
export const placeOfRun = (j: Pick<GenJobInfo, 'draft' | 'sessionId'>, folders: readonly AssetFolderInfo[]): Place | null =>
  j.draft.folder ?? folders.find((f) => f.session && f.session.id === j.sessionId)?.id ?? null;

/** A place's name, after the folder around it. A session's stands alone: they are all in Generations. */
export const folderPath = (folders: readonly AssetFolderInfo[], place: Place | null): string => {
  const f = folders.find((x) => x.id === place);
  if (!f) return LISTS[place && isList(place) ? place : 'all'];
  const parent = !f.session && folders.find((x) => x.id === f.parent);
  return parent ? `${parent.name} › ${f.name}` : f.name;
};

/** A folder and the ones inside it, by id. */
export const folderAndInside = (id: string, folders: readonly AssetFolderInfo[]): Set<string> =>
  new Set(folders.flatMap((f) => (f.id === id || f.parent === id ? [f.id] : [])));

/** Whether an asset shows in a place: in the folder itself, or in one inside it; on a tag's, where it has the tag. */
export function inPlace(place: Place, folders: readonly AssetFolderInfo[], tags: readonly TagInfo[] = []): (a: Pick<AssetInfo, 'folder' | 'starred' | 'made' | 'tags'>) => boolean {
  if (place === 'all') return () => true;
  if (place === 'starred') return (a) => a.starred;
  if (place === 'uploads') return (a) => !a.made;
  if (place === GOING) return () => false;
  const tag = tagAt(place, tags);
  if (tag) return (a) => !!a.tags?.includes(tag.name);
  const ids = folderAndInside(place, folders);
  return (a) => ids.has(a.folder ?? '');
}

/** Whether a move to a folder is one for it. `null`: out of its folder, which only an upload can be. */
export const moves = (a: Pick<AssetInfo, 'folder' | 'made'>, folder: string | null): boolean => a.folder !== folder && (folder !== null || !a.made);

/** Assets by the folder they are in, in the order they come. */
export function byFolder(assets: readonly AssetInfo[]): Map<string, AssetInfo[]> {
  const held = new Map<string, AssetInfo[]>();
  for (const a of assets) {
    const there = a.folder && held.get(a.folder);
    if (there) there.push(a);
    else if (a.folder) held.set(a.folder, [a]);
  }
  return held;
}

/**
 * The folders in one (null: at the top) as they are listed: Generations, the user's own by
 * name, then the sessions'. Those are there for what they hold, and stand as it is sorted.
 */
export function foldersIn(parent: string | null, folders: readonly AssetFolderInfo[], held: ReturnType<typeof byFolder>, sort: AssetSort = 'new'): AssetFolderInfo[] {
  const rank = (f: AssetFolderInfo) => (f.generations ? 0 : f.session ? 2 : 1);
  const first = (f: AssetFolderInfo) => held.get(f.id)![0];
  return folders
    .filter((f) => f.parent === parent && (!f.session || held.has(f.id)))
    .sort(
      (a, b) =>
        rank(a) - rank(b) || (a.session && !sort.startsWith('name') ? bySort(sort)(first(a), first(b)) : sort === 'name-desc' ? byName(b, a) : byName(a, b)),
    );
}

/**
 * Folders by what their sessions are called now, and the names storage has yet to hear of.
 * One the user has named themselves goes by that.
 */
export function afterSessions(folders: AssetFolderInfo[], sessions: Record<string, { name: string }>): { folders: AssetFolderInfo[]; names: Record<string, string> } {
  const names: Record<string, string> = {};
  const next = folders.map((f) => {
    const name = f.session && sessions[f.session.id]?.name;
    if (!f.session || !name || name === f.session.name) return f;
    names[f.session.id] = name;
    return { ...f, name: f.name === f.session.name ? name : f.name, session: { ...f.session, name } };
  });
  return { folders: Object.keys(names).length ? next : folders, names };
}

/** The run an asset came out of, with its settings and its price. 3D was built in Kubi: nothing of the kind. */
export const runOf = (a: Pick<AssetInfo, 'made'>): AssetInfo['made'] => (a.made && isModelRun(a.made.draft.model) ? a.made : undefined);

/** Whether a model can be given it as a picture: 3D once it has one. */
export const isPicture = (a: Pick<AssetInfo, 'kind' | 'thumb'>): boolean => a.kind === 'image' || (a.kind === '3d' && !!a.thumb);

export type KindFilter = 'all' | AssetKind;
const KIND_WORDS: Record<AssetKind, string> = { image: 'Images', video: 'Video', audio: 'Audio', '3d': '3D' };
export const KIND_FILTERS: { value: KindFilter; label: string }[] = [{ value: 'all', label: 'All' }, ...ASSET_KINDS.map((value) => ({ value, label: KIND_WORDS[value] }))];

export type AssetSort = 'new' | 'old' | 'name' | 'name-desc' | 'cost' | 'cost-asc';
export interface SortField {
  id: 'date' | 'name' | 'cost';
  label: string;
  asc: AssetSort;
  desc: AssetSort;
  /** The way it starts. */
  first: 'asc' | 'desc';
  words: { asc: string; desc: string };
}
export const SORT_FIELDS: SortField[] = [
  { id: 'date', label: 'Date', asc: 'old', desc: 'new', first: 'desc', words: { asc: 'Oldest first', desc: 'Newest first' } },
  { id: 'name', label: 'Name', asc: 'name', desc: 'name-desc', first: 'asc', words: { asc: 'A to Z', desc: 'Z to A' } },
  { id: 'cost', label: 'Cost', asc: 'cost-asc', desc: 'cost', first: 'desc', words: { asc: 'Cheapest first', desc: 'Most expensive first' } },
];
export const isAssetSort = (raw: unknown): raw is AssetSort => SORT_FIELDS.some((f) => f.asc === raw || f.desc === raw);
export const sortFieldOf = (sort: AssetSort): SortField => SORT_FIELDS.find((f) => f.asc === sort || f.desc === sort)!;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });
export const bySort =
  (sort: AssetSort) =>
  (a: AssetInfo, b: AssetInfo): number => {
    const newer = b.createdAt - a.createdAt;
    if (sort === 'old') return -newer;
    if (sort === 'name' || sort === 'name-desc') return (sort === 'name' ? byName(a, b) : byName(b, a)) || newer;
    if (sort === 'new') return newer;
    // What cost nothing has no price to go by: last, either way.
    const [x, y] = [a, b].map((each) => each.made?.costUsd || null);
    if (x === null || y === null) return Number(x === null) - Number(y === null) || newer;
    return (sort === 'cost' ? y - x : x - y) || newer;
  };

/** The tags on these, the most used first, and on how many. */
export function tagsOn(assets: readonly Pick<AssetInfo, 'tags'>[]): { tag: string; count: number }[] {
  const uses = new Map<string, number>();
  for (const { tags } of assets) for (const tag of tags ?? []) uses.set(tag, (uses.get(tag) ?? 0) + 1);
  return [...uses].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
/** Whether it has all of them. */
export const hasTags = (a: Pick<AssetInfo, 'tags'>, tags: readonly string[]): boolean => tags.every((t) => a.tags?.includes(t));

/** Every word in the name, the prompt, the model or a tag. */
export function matchesQuery(a: AssetInfo, query: string): boolean {
  const text = `${a.name} ${a.made?.draft.prompt ?? ''} ${a.made ? a.made.view.model : 'upload'} ${(a.tags ?? []).join(' ')}`.toLowerCase();
  return query
    .toLowerCase()
    .replace(/#/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => text.includes(w));
}

/** As the session list writes it: "now", "12m", "3h", "2d". */
export function assetAge(ts: number, now = Date.now()): string {
  const minutes = Math.round((now - ts) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** Width over height; a square where it is not known, and nothing on a sound. */
export const assetRatio = (a: Pick<AssetInfo, 'width' | 'height'>): number => (a.width && a.height ? a.width / a.height : 1);

/** Assets picked to be handled together, and the one a range starts from. */
export interface Picks {
  ids: string[];
  from: string | null;
}

/**
 * What is picked after a click with ⌘ or Shift held, as in any list: ⌘ adds it or takes it
 * out, Shift picks all from the last one clicked, and both add those. `order` is what is
 * shown. `lit` is the open one: picked too, when it was the click before that opened it.
 */
export function picksAfter(now: Picks, id: string, order: readonly string[], keys: { cmd: boolean; shift: boolean }, lit: string | null = null): Picks {
  const open = lit !== null && order.includes(lit) ? lit : null;
  const before = now.ids.length || open === null || open !== now.from || open === id ? now.ids : [open];
  if (!keys.shift) return { ids: before.includes(id) ? before.filter((x) => x !== id) : [...before, id], from: id };
  const from = now.from !== null && order.includes(now.from) ? now.from : (open ?? id);
  const [a, b] = [order.indexOf(from), order.indexOf(id)].sort((x, y) => x - y);
  const range = order.slice(a, b + 1);
  return { ids: keys.cmd ? [...new Set([...before, ...range])] : range, from };
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// ---------------------------------------------------------------------------
// The mini library (MiniLibrary.tsx), and what is dropped into it

/** A folder that is still to be made, or was just made there. */
export const NEW_FOLDER: Place = 'new';

/** Whether there is something for a place to do with what is let go on it. A star is given again without harm. */
export function takesDrop(place: Place, assets: readonly Pick<AssetInfo, 'folder' | 'made' | 'tags'>[], tags: readonly TagInfo[]): boolean {
  if (place === 'starred' || place === NEW_FOLDER) return true;
  if (place === 'all' || place === GOING) return false;
  const tag = tagAt(place, tags);
  return assets.some((a) => (tag ? !a.tags?.includes(tag.name) : moves(a, place === 'uploads' ? null : place)));
}

/** The latest of the sessions' folders that are listed: there may be hundreds. */
const SESSIONS_SHOWN = 3;
export interface FolderRow {
  folder: AssetFolderInfo;
  /** Inside the one above. */
  deep: boolean;
}
/**
 * The folders on the left: every one of the user's with the ones inside it, and in Generations
 * the latest sessions', `session`'s first and always the chosen one (`at`). One just made there
 * stays at the end, where it was dropped on.
 */
export function folderRows(folders: readonly AssetFolderInfo[], held: ReturnType<typeof byFolder>, session: string | null, at: Place): FolderRow[] {
  const inside = (parent: AssetFolderInfo): AssetFolderInfo[] => {
    const all = foldersIn(parent.id, folders, held);
    const made = all.filter((f) => f.session);
    const latest = [...made.filter((f) => f.session!.id === session), ...made.filter((f) => f.session!.id !== session)].slice(0, SESSIONS_SHOWN);
    return [...all.filter((f) => !f.session), ...latest, ...made.filter((f) => f.id === at && !latest.includes(f))];
  };
  const top = foldersIn(null, folders, held);
  return [...top.filter((f) => f.id !== NEW_FOLDER), ...top.filter((f) => f.id === NEW_FOLDER)].flatMap((folder) => [
    { folder, deep: false },
    ...inside(folder).map((f) => ({ folder: f, deep: true })),
  ]);
}

/** How many each place holds. */
export function countPlaces(assets: readonly AssetInfo[], folders: readonly AssetFolderInfo[], tags: readonly TagInfo[]): Map<Place, number> {
  const counts = new Map<Place, number>();
  const add = (place: Place | null | undefined) => place && counts.set(place, (counts.get(place) ?? 0) + 1);
  const around = new Map(folders.map((f) => [f.id, f.parent]));
  const byName = new Map(tags.map((t) => [t.name, tagPlace(t)]));
  for (const a of assets) {
    add('all');
    if (a.starred) add('starred');
    if (!a.made) add('uploads');
    add(a.folder);
    if (a.folder) add(around.get(a.folder));
    for (const tag of a.tags ?? []) add(byName.get(tag));
  }
  return counts;
}

/** A name nothing beside it has: its own, or the next number of it. */
export function freeName(name: string, taken: readonly string[]): string {
  let free = name;
  for (let n = 2; taken.includes(free); n++) free = `${name} ${n}`;
  return free;
}

/** What was just done with what was dropped. `changed`: how many of them were not there already. `added`: it was a file until then. */
export function dropWords(assets: readonly Pick<AssetInfo, 'name'>[], to: { starred: true } | { tag: string } | { folder: string }, changed: number, added = false): string {
  const one = assets.length === 1;
  const those = (n: number) => (one ? assets[0].name : `${n.toLocaleString('en')} asset${n === 1 ? '' : 's'}`);
  const is = one ? 'is' : 'are';
  if ('tag' in to) return added ? `${those(1)} added and tagged “${to.tag}”` : changed ? `${those(changed)} tagged “${to.tag}”` : `${those(assets.length)} ${is} tagged “${to.tag}” already`;
  if ('starred' in to) return added ? `${those(1)} added and starred` : changed ? `${those(changed)} starred` : `${those(assets.length)} ${is} starred already`;
  if (added) return `${those(1)} added to ${to.folder}`;
  return changed ? `${those(changed)} moved to ${to.folder}` : `${those(assets.length)} ${is} in ${to.folder} already`;
}

/**
 * A file on the machine as the asset it would be, for as long as it is on its way to the
 * library. It has no address of its own: `thumb` is a picture of it that the page has already.
 */
export function fileAsAsset(path: string, seen: { url?: string; width?: number; height?: number; seconds?: number; peaks?: number[] } = {}): AssetInfo | null {
  const kind = assetFileKind(path);
  if (!kind) return null;
  const name = path.split('/').at(-1) || path;
  const { url: thumb, ...rest } = seen;
  // As storage has it: 3D goes for a picture there.
  const as = kind === '3d' ? 'image' : kind;
  return {
    id: `file:${path}`,
    name,
    kind,
    folder: null,
    mime: '',
    bytes: 0,
    starred: false,
    createdAt: Date.now(),
    url: '',
    ...(thumb ? { thumb } : {}),
    ...rest,
    made: {
      jobId: '',
      draft: { model: AGENT_FILE_MODEL, values: {}, prompt: '', refs: [], folder: null },
      view: { title: name, kind: as, makes: as === 'audio' ? 'sound' : as, model: 'Agent', makerId: '', maker: '', brief: '', settings: [['File', path]], count: 1, ratio: null, seconds: 0 },
      costUsd: 0,
    },
  };
}
