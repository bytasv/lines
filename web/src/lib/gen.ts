/**
 * Gen AI in this browser: whether the user has it, the models, the runs still going, the
 * asset library, and the drafts being written. One store beside the app's own, so nobody
 * without Gen AI carries any of it.
 *
 * Jobs and files belong to the storage server. This reads them, and polls only while
 * something is running. See docs/codebase/features/gen-ai.md.
 */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import {
  attach,
  costOf,
  detach,
  draftBlock,
  draftFor,
  GEN_WAY_PARAM,
  genEnded,
  givenTo,
  hasAssets,
  isChoice,
  keepShape,
  paramsFor,
  refKind,
  refOf,
  switchModel,
  takesBoth,
  viewOf,
  type AssetFolderInfo,
  type AssetInfo,
  type GenAccess,
  type GenCost,
  type GenDraft,
  type GenEventData,
  type GenGiven,
  type GenJobInfo,
  type GenKind,
  type GenModel,
  type GenParam,
  type GenRef,
  type PictureMark,
  type TagInfo,
  TAGS_MAX,
} from '@lines/shared';
import { useStore } from '../store';
import { fileRequest, libraryReaders, send, setGenDrafts, submitGen } from '../ws';
import { afterSessions, dropWords, freeName, moves, NEW_FOLDER, placeName, tagAt, type Picks, type Place } from './assets';
import type { GenPress } from './genCard';
import { canUpload, genApi } from './genApi';
import { DEVICE_PAIRING_ENABLED } from './storage';

export type ComposerTab = 'chat' | 'gen';

/** A draft and whether its shape was chosen, rather than left at the model's start: a chosen one stays when an image comes in. */
export interface HeldDraft {
  draft: GenDraft;
  ratioPicked: boolean;
}

interface GenState {
  /** Null until storage has answered. */
  access: GenAccess | null;
  models: GenModel[];
  assets: AssetInfo[];
  folders: AssetFolderInfo[];
  /** All there are, by name, whether or not anything has them. */
  tags: TagInfo[];
  libraryLoaded: boolean;
  /** When what is known of it was asked for: a file made since is not missing, only not read yet. */
  libraryAt: number;
  /** Why the library could not be read, while there is nothing to show instead. */
  libraryError: string | null;
  /** Runs still going, and the ones that ended while this window was open. */
  jobs: Record<string, GenJobInfo>;
  /** Files of runs in a session somebody else owns: in no library of ours. */
  files: Record<string, AssetInfo>;
  /** By session: which of the composer's tabs is on. */
  tabs: Record<string, ComposerTab>;
  /** `s:` + a session for its composer, `r:` + a request for the agent's card. */
  drafts: Record<string, HeldDraft>;
  /** Runs that ended while neither their session nor the library was in sight. */
  unseen: string[];
  /** The assets being dragged: the places that take one say so. */
  dragging: AssetInfo[] | null;
  /** A file of the machine being dragged, as the asset it would be: the library takes it, nothing else does. */
  draggingFile: AssetInfo | null;
  /** The assets picked to be handled together, and where: in the sidebar's list, or in a folder's grid. */
  picked: (Picks & { at: string }) | null;
  /** Assets whose tags are being edited, in the dialog (TagDialog). */
  tagging: string[] | null;
  /** The list of all tags is open (ManageTags). */
  managingTags: boolean;
  /** A tag, by its id, that is being given to what is found in the library (ResultsBar). */
  adding: string | null;
  /** What was just done to the library, to be taken back for a moment (LibraryNote). */
  note: { words: string; undo?: () => void } | null;
  /** Presses of Generate whose run is not in the transcript yet. */
  presses: GenPress[];
  /** A result shown large over the session, among the ones it was made with. */
  viewing: { id: string; among: string[] } | null;
}

const DRAFTS_KEY = 'lines.genDrafts';
/** Sessions whose Gen AI draft is kept: the last ones written in. */
const DRAFTS_MAX = 30;

function loadDrafts(): Record<string, HeldDraft> {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}') as Record<string, HeldDraft>;
    return Object.fromEntries(
      Object.entries(raw).filter(([, h]) => typeof h?.draft?.model === 'string' && Array.isArray(h.draft.refs) && !!h.draft.values),
    );
  } catch {
    return {};
  }
}

const ACCESS_KEY = 'lines.genAccess';
/**
 * What storage last said, until it says again: without it a session opens with its
 * generations missing for a moment. It only decides what is drawn: storage and the bridge
 * check every call themselves.
 */
function rememberedAccess(): GenAccess | null {
  try {
    const access = JSON.parse(localStorage.getItem(ACCESS_KEY) ?? 'null') as GenAccess | null;
    return access && hasAssets(access) && typeof access.spentUsd === 'number' && typeof access.capUsd === 'number' ? access : null;
  } catch {
    return null;
  }
}

export const useGenStore = create<GenState>(() => ({
  access: rememberedAccess(),
  models: [],
  assets: [],
  folders: [],
  tags: [],
  libraryLoaded: false,
  libraryAt: 0,
  libraryError: null,
  jobs: {},
  files: {},
  tabs: {},
  drafts: loadDrafts(),
  unseen: [],
  dragging: null,
  draggingFile: null,
  picked: null,
  tagging: null,
  managingTags: false,
  adding: null,
  note: null,
  presses: [],
  viewing: null,
}));

const get = useGenStore.getState;
const set = useGenStore.setState;

/** Whether the signed-in user may generate. Everything that makes something is drawn only then. */
export const useGenEnabled = (): boolean => useGenStore((s) => s.access?.enabled === true);
/** Whether they have the asset library: everyone does, where the server keeps files. */
export const useAssetsEnabled = (): boolean => useGenStore((s) => hasAssets(s.access));
export const assetsEnabledNow = (): boolean => hasAssets(get().access);

/** Whether pictures can be drawn on in a session's Gen AI: storage and the machine both have to pass it on. */
export const useGenMarks = (sessionId: string): boolean => {
  const storage = useGenStore((s) => s.access?.marks === true);
  return useStore((s) => s.machines[s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? '']?.bridge?.genMarks === true) && storage;
};

export const modelOf = (slug: string | undefined): GenModel | undefined => get().models.find((m) => m.slug === slug);
export const useGenModel = (slug: string | undefined): GenModel | undefined => useGenStore((s) => s.models.find((m) => m.slug === slug));

const say = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** A failure the user should hear of, as the app says any other. */
export const genFailed = (what: string, err: unknown): void => {
  useStore.getState().setActionError(`${what}: ${say(err)}`);
};

// ---------------------------------------------------------------------------
// Reading storage

export async function loadGenAccess(): Promise<void> {
  const access = await genApi.access();
  set({ access });
  if (hasAssets(access)) localStorage.setItem(ACCESS_KEY, JSON.stringify(access));
  else localStorage.removeItem(ACCESS_KEY);
}

/**
 * A session's folder goes by the session's name. That is known here and not to storage, so
 * it is told, and says what the folder is called then: a name may be taken, or too long.
 */
function byTheirSessions(now: AssetFolderInfo[]): AssetFolderInfo[] {
  const { folders, names } = afterSessions(now, useStore.getState().sessions);
  if (folders === now) return now;
  void genApi
    .nameSessions(names)
    .then((named) => set((s) => ({ folders: s.folders.map((f) => named.find((n) => n.id === f.id) ?? f) })))
    // Heard the next time the library is read.
    .catch(() => {});
  return folders;
}

/** Reads asked for, and the latest whose answer was taken. */
let asked = 0;
let taken = 0;
/** Goes up with every change made to the library from here, and again once storage has it. */
let changes = 0;
/** The ones storage has yet to answer. */
const changing = new Set<Promise<unknown>>();

/**
 * The library as storage has it. Reads overlap: a bridge tells of a new file before it
 * answers who asked for it. So an older answer never takes the place of a newer one, and one
 * from before or amid a change of ours is asked for again, or it would take that back.
 */
export async function loadGenLibrary(): Promise<void> {
  for (;;) {
    const read = ++asked;
    const before = changes;
    const libraryAt = Date.now();
    try {
      const { assets, folders, tags = [] } = await genApi.library();
      if (read < taken) return;
      if (changing.size || before !== changes) {
        await Promise.allSettled(changing);
        continue;
      }
      taken = read;
      set({ assets, folders: byTheirSessions(folders), tags, libraryLoaded: true, libraryAt, libraryError: null });
      return;
    } catch (err) {
      if (read > taken) set({ libraryError: say(err) });
      throw err;
    }
  }
}

const noteJob = (job: GenJobInfo) => set((s) => ({ jobs: { ...s.jobs, [job.id]: job } }));

// The submit response and the transcript card can ask for the same run at once.
// Share the read so a late queued response cannot undo a running one.
const jobReads = new Map<string, Promise<GenJobInfo>>();
export function loadGenJob(id: string): Promise<GenJobInfo> {
  const pending = jobReads.get(id);
  if (pending) return pending;
  const read = readGenJob(id).finally(() => jobReads.delete(id));
  jobReads.set(id, read);
  return read;
}

async function readGenJob(id: string): Promise<GenJobInfo> {
  const { job, files } = await genApi.job(id);
  noteJob(job);
  if (files.length) set((s) => ({ files: { ...s.files, ...Object.fromEntries(files.map((f) => [f.id, f])) } }));
  return job;
}

/** The runs still going; the ones that have ended since are read once more, for how. */
export async function pollGenJobs(): Promise<void> {
  const open = await genApi.openJobs();
  const now = new Set(open.map((j) => j.id));
  const ended = Object.values(get().jobs).filter((j) => !genEnded(j.state) && !now.has(j.id));
  set((s) => ({ jobs: { ...s.jobs, ...Object.fromEntries(open.map((j) => [j.id, j])) } }));
  if (!ended.length) return;
  await Promise.all(ended.map((j) => loadGenJob(j.id)));
  const app = useStore.getState();
  const inSight = (j: GenJobInfo) => app.assetsOpen || (!!j.sessionId && app.selectedSessionId === j.sessionId && !app.activeAssetTab && !app.activeFileTab);
  const away = ended.filter((j) => get().jobs[j.id]?.state === 'succeeded' && !inSight(j)).map((j) => j.id);
  if (away.length) set((s) => ({ unseen: [...new Set([...s.unseen, ...away])] }));
  // What they cost, and what they made.
  await Promise.all([loadGenLibrary(), loadGenAccess()]);
}

const POLL_MS = 3000;
/** The library's addresses run out: read again well before they do. */
const REFRESH_MS = 40 * 60_000;

/** Keeps all of it current. Mounted once, wherever the library or a session may show. */
export function useGenSync(ready: boolean): void {
  const enabled = useAssetsEnabled();
  const generates = useGenEnabled();
  const running = useGenStore((s) => Object.values(s.jobs).some((j) => !genEnded(j.state)));

  useEffect(() => {
    if (!ready) return;
    const read = () => void loadGenAccess().catch(() => {});
    read();
    // Switched on for them while the app was open: it is there when they are back.
    const onFocus = () => !document.hidden && read();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [ready]);

  useEffect(() => {
    if (!ready || !enabled) return;
    const read = () => {
      void loadGenLibrary().catch(() => {});
      if (!generates) return;
      if (!get().models.length) void genApi.models().then((models) => set({ models })).catch(() => {});
      void pollGenJobs().catch(() => {});
    };
    read();
    const timer = setInterval(read, REFRESH_MS);
    const onFocus = () => !document.hidden && read();
    document.addEventListener('visibilitychange', onFocus);
    const changed = () => void loadGenLibrary().catch(() => {});
    libraryReaders.add(changed);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocus);
      libraryReaders.delete(changed);
    };
  }, [ready, enabled, generates]);

  // A new session gets its name a moment after its first run.
  useEffect(() => {
    if (!enabled) return;
    const follow = () => {
      const now = get().folders;
      const folders = byTheirSessions(now);
      if (folders !== now) set({ folders });
    };
    return useStore.subscribe((s, was) => s.sessions !== was.sessions && follow());
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !running) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(async () => {
        await pollGenJobs().catch(() => {});
        if (!stopped) next();
      }, POLL_MS);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, running]);
}

/** Whether storage can be asked at all from here without a machine: the hosted app, not a local window. */
export const GEN_WITHOUT_MACHINE = DEVICE_PAIRING_ENABLED;

/** A finished run or its library came into sight. */
export const seeGenRuns = (): void => {
  if (get().unseen.length) set({ unseen: [] });
};

/** An asset as storage has it now. */
export const noteAsset = (asset: AssetInfo): void => set((s) => ({ assets: s.assets.map((a) => (a.id === asset.id ? asset : a)) }));

/** An asset by id, from the library or from a run in a session shared with us. */
export const useAsset = (id: string | null | undefined): AssetInfo | undefined =>
  useGenStore((s) => (id ? (s.assets.find((a) => a.id === id) ?? s.files[id]) : undefined));
export const assetOf = (id: string): AssetInfo | undefined => get().assets.find((a) => a.id === id) ?? get().files[id];
/** One of them large, over the session. */
export const viewAsset = (id: string, among = [id]): void => set({ viewing: { id, among } });

/** A run as storage has it; read once when this window has not heard of it. `live`: its session does not know how it ended. */
export function useGenJob(id: string, live: boolean): GenJobInfo | undefined {
  const job = useGenStore((s) => s.jobs[id]);
  const known = !!job;
  useEffect(() => {
    if (live && !known) void loadGenJob(id).catch(() => {});
  }, [id, live, known]);
  return job;
}

// ---------------------------------------------------------------------------
// The library

const patchLocal = (ids: string[], patch: Partial<AssetInfo>) =>
  set((s) => ({ assets: s.assets.map((a) => (ids.includes(a.id) ? { ...a, ...patch } : a)) }));

/** Do it here at once; read the library again if storage says no. Whether it was done. */
async function optimistic(what: string, here: () => void, there: () => Promise<unknown>): Promise<boolean> {
  here();
  changes++;
  const change = there();
  changing.add(change);
  const settled = () => {
    changing.delete(change);
    changes++;
  };
  try {
    await change;
    settled();
    return true;
  } catch (err) {
    settled();
    genFailed(what, err);
    await loadGenLibrary().catch(() => {});
    return false;
  }
}

const them = (ids: string[]) => (ids.length > 1 ? 'them' : 'it');
const onMany = (n: number) => `${n.toLocaleString('en')} asset${n === 1 ? '' : 's'}`;
const sortedTags = (tags: TagInfo[]) => [...tags].sort((a, b) => a.name.localeCompare(b.name));
/** As storage has them now; the same ones as before draw nothing anew. */
const takeTags = (tags: TagInfo[] | undefined) => tags && JSON.stringify(tags) !== JSON.stringify(get().tags) && set({ tags });
const patchTag = (id: string, patch: Partial<TagInfo>) => set((s) => ({ tags: sortedTags(s.tags.map((t) => (t.id === id ? { ...t, ...patch } : t))) }));

export const library = {
  /** Stars them, or takes it off where all of them have one. */
  star: (...ids: string[]) => library.setStar(ids, !ids.every((id) => assetOf(id)?.starred)),
  setStar: (ids: string[], starred: boolean) =>
    optimistic(`Could not star ${them(ids)}`, () => patchLocal(ids, { starred }), () => genApi.changeAssets(ids, { starred })),
  /** Puts tags on them, and takes others off. */
  tag: (ids: string[], add: string[], remove: string[] = []) => {
    const those = new Set(ids);
    return optimistic(
      `Could not tag ${them(ids)}`,
      () =>
        set((s) => ({
          assets: s.assets.map((a) => (those.has(a.id) ? { ...a, tags: [...new Set([...(a.tags ?? []).filter((t) => !remove.includes(t)), ...add])].sort((x, y) => x.localeCompare(y)).slice(0, TAGS_MAX) } : a)),
        })),
      // A name there was no tag of is one now.
      () => genApi.changeAssets(ids, { ...(add.length ? { addTags: add } : {}), ...(remove.length ? { removeTags: remove } : {}) }).then(({ tags }) => takeTags(tags)),
    );
  },
  /** One tag on all of these, or off them, however many: it says on how many, and can be taken back. Whether it was done. */
  tagAll: async (ids: string[], name: string, on: boolean): Promise<boolean> => {
    const those = new Set(ids);
    const without = get().assets.filter((a) => those.has(a.id) && !!a.tags?.includes(name) !== on);
    const full = on ? without.filter((a) => (a.tags?.length ?? 0) >= TAGS_MAX).length : 0;
    const done = without.filter((a) => !on || (a.tags?.length ?? 0) < TAGS_MAX).map((a) => a.id);
    if (done.length && !(await library.tag(done, on ? [name] : [], on ? [] : [name]))) return false;
    const words = [`“${name}” ${on ? 'put on' : 'taken off'} ${onMany(done.length)}`, ...(full ? [`${full} had ${TAGS_MAX} tags already`] : [])].join(', ');
    set({ note: { words, ...(done.length ? { undo: () => void library.tag(done, on ? [] : [name], on ? [name] : []) } : {}) } });
    return true;
  },
  /** Null when there is none: its name is taken, say. */
  addTag: async (name: string, shown: boolean): Promise<TagInfo | null> => {
    try {
      const tag = await genApi.addTag(name, shown);
      changes++;
      set((s) => ({ tags: sortedTags([...s.tags.filter((t) => t.id !== tag.id), tag]) }));
      return tag;
    } catch (err) {
      genFailed('Could not make the tag', err);
      return null;
    }
  },
  showTag: (id: string, shown: boolean) => optimistic('Could not change the tag', () => patchTag(id, { shown }), () => genApi.changeTag(id, { shown })),
  /** On everything that has it. */
  renameTag: async (tag: TagInfo, name: string, back?: boolean): Promise<void> => {
    const named = (from: string, to: string) => (a: AssetInfo): AssetInfo => (a.tags?.includes(from) ? { ...a, tags: a.tags.map((t) => (t === from ? to : t)).sort((x, y) => x.localeCompare(y)) } : a);
    const done = await optimistic(
      'Could not rename the tag',
      () => {
        patchTag(tag.id, { name });
        set((s) => ({ assets: s.assets.map(named(tag.name, name)) }));
      },
      () => genApi.changeTag(tag.id, { name }),
    );
    if (done && !back) set({ note: { words: `“${tag.name}” is now “${name}”`, undo: () => void library.renameTag({ ...tag, name }, tag.name, true) } });
  },
  /** The assets that have it stay. */
  removeTag: async (tag: TagInfo): Promise<void> => {
    const had = get().assets.filter((a) => a.tags?.includes(tag.name)).map((a) => a.id);
    const done = await optimistic(
      'Could not delete the tag',
      () =>
        set((s) => ({
          tags: s.tags.filter((t) => t.id !== tag.id),
          assets: s.assets.map((a) => (a.tags?.includes(tag.name) ? { ...a, tags: a.tags.filter((t) => t !== tag.name) } : a)),
          adding: s.adding === tag.id ? null : s.adding,
        })),
      () => genApi.deleteTag(tag.id),
    );
    const undo = async () => (await library.addTag(tag.name, tag.shown)) && had.length && library.tag(had, [tag.name]);
    if (done) set({ note: { words: `“${tag.name}” deleted${had.length ? `, off ${onMany(had.length)}` : ''}`, undo: () => void undo() } });
  },
  rename: (id: string, name: string) =>
    optimistic('Could not rename it', () => patchLocal([id], { name }), () => genApi.renameAsset(id, name)),
  /** To a folder; null takes an upload out of the one it is in. */
  move: (ids: string[], folder: string | null) =>
    optimistic(
      `Could not move ${them(ids)}`,
      () => {
        patchLocal(ids, { folder });
        set({ picked: null });
      },
      () => genApi.changeAssets(ids, { folder }),
    ),
  remove: (...ids: string[]) =>
    optimistic(
      `Could not delete ${them(ids)}`,
      () => set((s) => ({ assets: s.assets.filter((a) => !ids.includes(a.id)), picked: null })),
      () => genApi.changeAssets(ids, { deleted: true }),
    ),
  /** The new folder's id; null when there is none. */
  addFolder: async (name: string, parent: string | null = null): Promise<string | null> => {
    try {
      const folder = await genApi.addFolder(name, parent);
      changes++;
      set((s) => ({ folders: [folder, ...s.folders] }));
      return folder.id;
    } catch (err) {
      genFailed('Could not make the folder', err);
      return null;
    }
  },
  renameFolder: (id: string, name: string) =>
    optimistic(
      'Could not rename the folder',
      () => set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name } : f)) })),
      () => genApi.renameFolder(id, name),
    ),
  /** What was in it moves up to the folder around it. */
  removeFolder: async (id: string): Promise<boolean> => {
    const up = get().folders.find((f) => f.id === id)?.parent ?? null;
    const done = await optimistic(
      'Could not delete the folder',
      () =>
        set((s) => ({
          folders: s.folders.filter((f) => f.id !== id).map((f) => (f.parent === id ? { ...f, parent: up } : f)),
          assets: s.assets.map((a) => (a.folder === id ? { ...a, folder: up } : a)),
        })),
      () => genApi.deleteFolder(id),
    );
    // With none around it, what a session made is back in the session's.
    if (done && !up) await loadGenLibrary().catch(() => {});
    return done;
  },
  /**
   * A picture, a clip, a sound or 3D that is a file on the machine, into the library, filed
   * with the session on screen. The same file again is the same asset. `isNew`: the library
   * did not have it. Null when it could not be added.
   */
  addFile: async (path: string): Promise<{ asset: AssetInfo; isNew: boolean } | null> => {
    const session = useStore.getState().selectedSessionId;
    // From before it is asked for: an agent adds files itself, and this one may be there.
    const had = new Set(get().assets.map((a) => a.id));
    try {
      const { status, body } = await fileRequest('addAsset', { paths: [path], ...(session ? { sessionIds: [session] } : {}) });
      const { asset, error } = (body ?? {}) as { asset?: AssetInfo; error?: string };
      if (status !== 200 || !asset) throw new Error(error ?? (status === 400 ? 'This machine’s Lines is too old for it. Restart or update it.' : status === 404 ? 'The file is not there any more.' : `It answered ${status}.`));
      await loadGenLibrary();
      return { asset, isNew: !had.has(asset.id) };
    } catch (err) {
      genFailed('Could not add it to Assets', err);
      return null;
    }
  },
  /**
   * Puts what was dropped in a place: a star, a tag, a folder, or one made for it
   * (NEW_FOLDER). What is there already is left alone. It says what was done, and can be
   * taken back. A file is taken into the library first. `told.folder` hears of the folder
   * made, `told.there` of the file's asset once it shows in its place. Whether it was done.
   */
  put: async (what: AssetInfo[] | { file: string }, place: Place, told: { folder?: (id: string) => void; there?: (id: string) => void } = {}): Promise<boolean> => {
    const made = place === NEW_FOLDER ? await library.addFolder(freeName('New folder', get().folders.flatMap((f) => (f.parent ? [] : [f.name])))) : null;
    if (place === NEW_FOLDER && !made) return false;
    if (made) told.folder?.(made);
    const file = 'file' in what ? await library.addFile(what.file) : null;
    if (!Array.isArray(what) && !file) {
      if (made) void library.removeFolder(made);
      return false;
    }
    const assets = Array.isArray(what) ? what : [assetOf(file!.asset.id) ?? file!.asset];
    const added = !!file?.isNew;
    const tag = tagAt(place, get().tags)?.name;
    const folder = made ?? (place === 'uploads' ? null : place);
    const fresh = assets.filter((a) => (place === 'starred' ? !a.starred : tag ? !a.tags?.includes(tag) : moves(a, folder)));
    const ids = fresh.map((a) => a.id);
    const change = !ids.length ? true : tag ? library.tagAll(ids, tag, true) : place === 'starred' ? library.setStar(ids, true) : library.move(ids, folder);
    if (file) told.there?.(file.asset.id);
    if (!(await change)) return false;
    // It has said so itself, with its own way back.
    if (tag && ids.length && !added) return true;
    const undo = async () => {
      if (tag && ids.length) await library.tag(ids, [], [tag]);
      else if (place === 'starred' && ids.length) await library.setStar(ids, false);
      else if (ids.length) {
        const from = new Map<string | null, string[]>();
        for (const a of fresh) from.set(a.folder, [...(from.get(a.folder) ?? []), a.id]);
        for (const [to, those] of from) await library.move(those, to);
      }
      // After its star and its folder: added again, it is back as it was when it went.
      if (added) await library.remove(...assets.map((a) => a.id));
      if (made) await library.removeFolder(made);
    };
    const to = tag ? { tag } : place === 'starred' ? { starred: true as const } : { folder: placeName(folder ?? 'uploads', get().folders) ?? 'the folder' };
    set({ note: { words: dropWords(assets, to, fresh.length, added), ...(fresh.length || added ? { undo: () => void undo() } : {}) } });
    return true;
  },
  /** An asset as a file of the user's own, for a chat message. */
  file: async (id: string): Promise<File> => {
    const { name, mime, data } = await genApi.assetData(id);
    return new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: mime });
  },
  download: async (id: string) => {
    try {
      const url = await genApi.downloadUrl(id);
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      a.click();
    } catch (err) {
      genFailed('Could not download it', err);
    }
  },
  /** Several, a moment apart: a browser drops the ones asked for at once. */
  downloadAll: async (ids: string[]) => {
    for (const id of ids) {
      await library.download(id);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  },
  /** A picture on the clipboard, as the PNG every app takes. */
  copyPicture: async (id: string) => {
    const png = async (): Promise<Blob> => {
      const file = await library.file(id);
      if (file.type === 'image/png') return file;
      const picture = await createImageBitmap(file);
      const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
      canvas.getContext('2d')!.drawImage(picture, 0, 0);
      return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('It could not be read.'))), 'image/png'));
    };
    try {
      // Handed over still on its way: Safari allows it only within the click.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
    } catch (err) {
      genFailed('Could not copy it', err);
    }
  },
  copyText: (text: string) => void navigator.clipboard?.writeText(text).catch((err: unknown) => genFailed('Could not copy it', err)),
  /** Files of the user's own, one after another. The assets that made it in. */
  upload: async (files: Iterable<File>, folder: string | null): Promise<AssetInfo[]> => {
    const done: AssetInfo[] = [];
    for (const file of files) {
      try {
        const asset = await genApi.upload(file, folder);
        changes++;
        done.push(asset);
        set((s) => ({ assets: [asset, ...s.assets.filter((a) => a.id !== asset.id)] }));
      } catch (err) {
        genFailed(`Could not upload ${file.name}`, err);
      }
    }
    return done;
  },
};

/** Ask for files, then upload them. */
export function pickUpload(folder: string | null, accept = 'image/*,video/*,audio/*,.glb', then?: (assets: AssetInfo[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = accept;
  input.onchange = () => void library.upload([...(input.files ?? [])], folder).then((made) => then?.(made));
  input.click();
}

// ---------------------------------------------------------------------------
// Drafts

/** What an asset dragged from the library carries: its id. A type of its own, so no text dropped here is taken for one. */
export const ASSET_DRAG_TYPE = 'application/x-lines-asset';
/** The same of a file on the machine, which is no asset yet: its path. */
export const FILE_DRAG_TYPE = 'application/x-lines-file';

let saveTimer: ReturnType<typeof setTimeout> | undefined;
const saveDrafts = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // The agent's cards are the bridge's to keep; only the composers' drafts are ours.
    const own = Object.entries(get().drafts).filter(([key]) => key.startsWith('s:'));
    try {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(own.slice(-DRAFTS_MAX))));
    } catch {
      // Full or blocked: the draft lives as long as the page.
    }
  }, 400);
};

export function holdDraft(key: string, held: HeldDraft): void {
  set((s) => {
    // Last written, last in: the oldest are the ones that go.
    const { [key]: _old, ...rest } = s.drafts;
    return { drafts: { ...rest, [key]: held } };
  });
  if (key.startsWith('s:')) saveDrafts();
}

/** Whether a draft's shape is one somebody chose. */
export const picksRatio = (m: GenModel | undefined, draft: GenDraft): boolean => {
  const aspect = draft.values.aspect;
  return !!aspect && aspect !== 'auto' && aspect !== m?.params.find((p) => p.concept === 'aspect')?.initial;
};

/** The model a composer starts on: the last one used, else the first on the list. */
const startModel = (models: GenModel[]): GenModel | undefined => {
  const last = useStore.getState().genRecent[0];
  return models.find((m) => m.slug === last) ?? models[0];
};

export interface GenHandle {
  draft: GenDraft;
  model: GenModel;
  /** The model's settings as they stand, by what it is given. */
  params: GenParam[];
  /** What the model is given of what is attached, and as what. */
  given: GenGiven;
  cost: GenCost;
  blockReason: string | null;
  load: (draft: GenDraft) => void;
  setPrompt: (prompt: string) => void;
  setFolder: (folder: string | null) => void;
  setValue: (id: string, value: string) => void;
  chooseModel: (slug: string) => void;
  /** Whether there was a place for it. */
  addRef: (ref: GenRef) => boolean;
  removeRef: (id: string) => void;
  /** What is drawn on an attached picture, in place of what was. */
  setMarks: (id: string, marks: PictureMark[]) => void;
  /** A clip's pictures as its frames, or as references. */
  setWay: (way: 'frames' | 'references') => void;
}

/** A model that is no longer offered: its draft goes on with the first of its type. */
const standIn = (models: GenModel[], draft: GenDraft): GenDraft => {
  const next = startModel(models);
  return next ? draftFor(next, { prompt: draft.prompt, refs: draft.refs, folder: draft.folder }) : draft;
};

/** Change the draft at `key` outside any component (an asset taken on, a run loaded back). */
export function editDraft(key: string, change: (held: HeldDraft, model: GenModel) => HeldDraft, start?: GenDraft): void {
  const { models, drafts } = get();
  const first = startModel(models);
  if (!first) return;
  let held = drafts[key] ?? { draft: start ?? draftFor(first), ratioPicked: false };
  if (!modelOf(held.draft.model)) held = { draft: standIn(models, held.draft), ratioPicked: false };
  holdDraft(key, change(held, modelOf(held.draft.model)!));
}

/** The draft with one more attached; null when its model has no place for it. */
export const withRef = (held: HeldDraft, m: GenModel, ref: GenRef): HeldDraft | null => {
  const draft = attach(m, held.draft, ref);
  if (!draft) return null;
  // The ratio follows the first image, unless one was picked.
  const first = !givenTo(m, held.draft).refs.length && !held.ratioPicked;
  return { ...held, draft: first ? { ...draft, values: { ...draft.values, ...keepShape(m) } } : draft };
};

export const withoutRef = (held: HeldDraft, m: GenModel, id: string): HeldDraft => {
  const draft = detach(m, held.draft, id);
  // Without an image there is no shape to follow: back to the model's own start.
  const ratio = m.params.find((p) => p.concept === 'aspect');
  const reset = !draft.refs.length && draft.values.aspect === 'auto' && ratio;
  return { ...held, draft: reset ? { ...draft, values: { ...draft.values, aspect: ratio.initial } } : draft };
};

/** A draft as it is sent: only what its model takes of what is attached, and as what it is shown. */
export function asSent(m: GenModel, draft: GenDraft): GenDraft {
  const given = givenTo(m, draft);
  const way = takesBoth(m) && given.way !== 'none' ? { [GEN_WAY_PARAM.id]: given.way } : {};
  return { ...draft, refs: given.refs.map((r) => r.ref), values: { ...draft.values, ...way } };
}

/**
 * The draft at `key`, and what can be done to it. Null while the models are not here.
 * `start`: what it is before anybody has touched it.
 */
export function useGenDraft(key: string, start?: GenDraft): GenHandle | null {
  const models = useGenStore((s) => s.models);
  const stored = useGenStore((s) => s.drafts[key]);
  return useMemo(() => {
    const first = startModel(models);
    if (!first) return null;
    const known = (slug: string) => models.find((m) => m.slug === slug);
    const settled = (held: HeldDraft): HeldDraft => (known(held.draft.model) ? held : { draft: standIn(models, held.draft), ratioPicked: false });
    const held = settled(stored ?? { draft: start ?? draftFor(first), ratioPicked: start ? picksRatio(known(start.model), start) : false });
    const model = known(held.draft.model)!;
    const { draft } = held;
    const given = givenTo(model, draft);
    // On the draft as it is by then: naming one that is attached with it is two changes in one press.
    const change = (to: (held: HeldDraft, model: GenModel) => HeldDraft | null): boolean => {
      const now = settled(get().drafts[key] ?? held);
      const next = to(now, known(now.draft.model)!);
      if (next) holdDraft(key, next);
      return !!next;
    };
    const put = (next: Partial<GenDraft>) => change((h) => ({ ...h, draft: { ...h.draft, ...next } }));
    return {
      draft,
      model,
      // Effort has its place beside the model, and says its level where only one is left.
      params: paramsFor(model, given).filter((p) => isChoice(p) || p.concept === 'effort'),
      given,
      cost: costOf(model, draft),
      blockReason: draftBlock(model, draft),
      load: (next) => holdDraft(key, { draft: next, ratioPicked: picksRatio(modelOf(next.model), next) }),
      setPrompt: (prompt) => put({ prompt }),
      setFolder: (folder) => put({ folder }),
      setValue: (id, value) =>
        change((h) => ({ draft: { ...h.draft, values: { ...h.draft.values, [id]: value } }, ratioPicked: id === 'aspect' ? value !== 'auto' : h.ratioPicked })),
      chooseModel: (slug) => {
        const next = known(slug);
        if (next) change((h, now) => ({ ...h, draft: switchModel(h.draft, now, next, h.ratioPicked) }));
      },
      addRef: (ref) => change((h, m) => withRef(h, m, ref)),
      removeRef: (id) => change((h, m) => withoutRef(h, m, id)),
      setMarks: (id, marks) =>
        change((h) => ({
          ...h,
          draft: { ...h.draft, refs: h.draft.refs.map((ref) => (ref.id === id ? { ...ref, marks: marks.length ? marks : undefined } : ref)) },
        })),
      setWay: (way) => change((h) => ({ ...h, draft: { ...h.draft, values: { ...h.draft.values, [GEN_WAY_PARAM.id]: way } } })),
    };
  }, [key, models, stored, start]);
}

// ---------------------------------------------------------------------------
// Running, and taking results on

export const composerKey = (sessionId: string): string => `s:${sessionId}`;
export const cardKey = (requestId: string): string => `r:${requestId}`;

// A card answered from anywhere else is answered as it stands here.
setGenDrafts((requestId) => {
  const draft = get().drafts[cardKey(requestId)]?.draft;
  const model = modelOf(draft?.model);
  return draft && model ? asSent(model, draft) : undefined;
});

export const useComposerTab = (sessionId: string): ComposerTab => useGenStore((s) => (s.access?.enabled ? (s.tabs[sessionId] ?? 'chat') : 'chat'));
export const setComposerTab = (sessionId: string, tab: ComposerTab): void => set((s) => ({ tabs: { ...s.tabs, [sessionId]: tab } }));

/** The key of a press that has had no answer: the same draft pressed again is the same run. */
const pressKeys = new Map<string, string>();

/** Draw a run the moment it is asked for; pressed again, the same one starts over. */
function drawPress(key: string, sessionId: string, draft: GenDraft, requestId?: string): void {
  const model = modelOf(draft.model);
  if (!model) return;
  const press: GenPress = {
    key,
    sessionId,
    ...(requestId ? { requestId } : {}),
    run: {
      start: { phase: 'start', jobId: '', by: requestId ? 'agent' : 'user', draft, view: viewOf(model, draft), estimateUsd: costOf(model, draft).total },
      startedTs: Date.now(),
      sending: true,
    },
  };
  set((s) => ({ presses: [...s.presses.filter((p) => p.key !== key), press] }));
}
export const dropPress = (key: string): void => set((s) => ({ presses: s.presses.filter((p) => p.key !== key) }));
const refusePress = (key: string, refused: string) =>
  set((s) => ({
    presses: s.presses.map((p) => (p.key === key ? { ...p, run: { start: p.run.start, startedTs: p.run.startedTs, endedTs: Date.now(), refused } } : p)),
  }));

/** How long a press outlives its answer: transcript events come in batches, a moment after it. */
const PRESS_LINGER_MS = 30_000;
/** It runs. The press stays under its row until the transcript has the run (`withPresses`), or the card would blink. */
function settlePress(key: string, jobId: string): void {
  set((s) => ({
    presses: s.presses.map((p) => (p.key === key ? { ...p, run: { start: { ...p.run.start, jobId }, startedTs: p.run.startedTs } } : p)),
  }));
  setTimeout(() => {
    if (get().presses.some((p) => p.key === key && p.run.start.jobId === jobId)) dropPress(key);
  }, PRESS_LINGER_MS);
}

const NO_PRESSES: GenPress[] = [];
export function usePresses(sessionId: string): GenPress[] {
  const all = useGenStore((s) => s.presses);
  return useMemo(() => {
    const own = all.filter((p) => p.sessionId === sessionId);
    return own.length ? own : NO_PRESSES;
  }, [all, sessionId]);
}
/** Whether a session has something in the making, from the press on. */
export const useGenBusy = (sessionId: string): boolean =>
  useGenStore(
    (s) =>
      Object.values(s.jobs).some((j) => j.sessionId === sessionId && !genEnded(j.state)) ||
      // Pressed, and the run itself not read yet.
      s.presses.some((p) => p.sessionId === sessionId && (p.run.sending || (!!p.run.start.jobId && !s.jobs[p.run.start.jobId]))),
  );
/** The press on an agent's card, by its request. */
export const usePressOn = (requestId: string): GenPress | undefined => useGenStore((s) => s.presses.find((p) => p.requestId === requestId));

/**
 * Run a draft in a session: its card is in the transcript at once, and says so if it could
 * not be started. `requestId`: the agent's card it came from, answered with a message since.
 */
export async function runGen(sessionId: string, draft: GenDraft, requestId?: string): Promise<void> {
  const press = `${sessionId} ${JSON.stringify(draft)}`;
  const clientKey = requestId ?? pressKeys.get(press) ?? crypto.randomUUID();
  // Pressed twice: the first one is on its way.
  if (get().presses.some((p) => p.key === clientKey && p.run.sending)) return;
  if (!requestId) pressKeys.set(press, clientKey);
  drawPress(clientKey, sessionId, draft, requestId);
  try {
    const jobId = await submitGen(sessionId, clientKey, draft, requestId);
    pressKeys.delete(press);
    settlePress(clientKey, jobId);
    useStore.getState().noteGenModel(draft.model);
    void loadGenJob(jobId).catch(() => {});
  } catch (err) {
    if (requestId) {
      // The agent's card is still there to say what it was.
      dropPress(clientKey);
      genFailed('Could not generate', err);
    } else refusePress(clientKey, say(err));
  }
}

/** How long an agent's card shows its run before the bridge has said a word. */
const ANSWER_WAIT_MS = 20_000;
/** Yes on the agent's open card. Refused, the bridge says why and the card is back. */
export function acceptProposal(sessionId: string, requestId: string, draft: GenDraft): void {
  if (!send({ type: 'permissionResponse', sessionId, requestId, allow: true, answer: draft })) return;
  drawPress(requestId, sessionId, draft, requestId);
  useStore.getState().noteGenModel(draft.model);
  const done = () => {
    clearTimeout(timer);
    stop();
    dropPress(requestId);
  };
  const timer = setTimeout(done, ANSWER_WAIT_MS);
  const before = useStore.getState();
  const stop = useStore.subscribe((s) => {
    const refused = s.actionError !== before.actionError && !!s.actionError;
    const events = s.transcripts[sessionId];
    const started = events !== before.transcripts[sessionId] && !!events?.some((e) => e.kind === 'gen' && (e.data as GenEventData).requestId === requestId);
    if (refused || started) done();
  });
}

/** Ask for a run to stop. Whether it was asked: it ends when the provider says so. */
export async function cancelGen(jobId: string): Promise<boolean> {
  try {
    noteJob(await genApi.cancel(jobId));
    return true;
  } catch (err) {
    genFailed('Could not cancel it', err);
    return false;
  }
}

/** The session an asset is taken into: the one on screen, or behind the asset's tab. */
export const useGenSession = (): { id: string; name: string } | null => {
  const id = useStore((s) => s.selectedSessionId);
  const name = useStore((s) => (id ? s.sessions[id]?.name : undefined));
  return useMemo(() => (id && name !== undefined ? { id, name } : null), [id, name]);
};

/** The session's Gen AI tab, in front, on this draft if one is given. */
export function openGenTab(sessionId: string, draft?: GenDraft): void {
  if (draft) holdDraft(composerKey(sessionId), { draft, ratioPicked: picksRatio(modelOf(draft.model), draft) });
  setComposerTab(sessionId, 'gen');
  set({ viewing: null });
  const app = useStore.getState();
  if (app.phoneView !== null) app.showSession(sessionId, { asSession: true });
  else app.selectSession(sessionId);
}

export type AssetUse = 'reference' | 'edit' | 'animate';

/** The folder for what is made from an asset: the one it is in, but for a session's. What another session makes is that one's. */
const beside = (asset: AssetInfo): string | null => {
  const f = get().folders.find((x) => x.id === asset.folder);
  return f && !f.session && !f.generations ? f.id : null;
};

/** Whether a model has a use for assets of a type. A clip will do as a picture. */
export const canTake = (m: GenModel, kind: GenKind): boolean =>
  !!m.references?.takes[kind] || (kind !== 'audio' && (!!m.frames || !!m.references?.takes.image));

/** The 3D that is large on screen, and what is seen of it now. */
let stage: { id: string; picture: () => Promise<Blob> } | null = null;
export function showing(now: NonNullable<typeof stage>): () => void {
  stage = now;
  return () => {
    if (stage === now) stage = null;
  };
}

/** What is on screen of a 3D asset, kept as a picture beside it; null where it is on none, or cannot be kept. */
export async function pictureOf(asset: AssetInfo): Promise<AssetInfo | null> {
  if (stage?.id !== asset.id || !canUpload()) return null;
  // Asked for before anything is waited for: what asks may close it.
  const taken = await stage.picture();
  const [picture] = await library.upload([new File([taken], `${asset.name}-view.${taken.type.split('/')[1]}`, { type: taken.type })], asset.folder);
  return picture ?? null;
}

/**
 * Take an asset on in a session: into the draft as it is, on its own to be changed by the
 * model that made it, or as a clip's start frame. Where the draft's model has no use for
 * it, the draft goes to one that has.
 */
export function takeAsset(sessionId: string, asset: AssetInfo, how: AssetUse): void {
  // 3D goes as a picture: as it is turned right now, or as it stands at rest where nobody has it open.
  if (asset.kind === '3d') void pictureOf(asset).then((seen) => take(sessionId, seen ?? asset, how));
  else take(sessionId, asset, how);
}

/**
 * The user's own files into a session's draft: uploaded, then attached. Leaves the user
 * where they are, since an upload can take a while.
 */
export async function takeFiles(sessionId: string, files: Iterable<File>): Promise<void> {
  const folder = get().drafts[composerKey(sessionId)]?.draft.folder ?? null;
  for (const asset of await library.upload(files, folder)) addReference(sessionId, asset);
}

const recentModels = () => useStore.getState().genRecent.flatMap((slug) => modelOf(slug) ?? []);

/** The model to change a picture with: the one that made it, the draft's, or any that can. */
function editorFor(sessionId: string, asset: AssetInfo): GenModel | undefined {
  const { models, drafts } = get();
  const now = modelOf(drafts[composerKey(sessionId)]?.draft.model) ?? startModel(models);
  const edits = (m: GenModel | undefined): m is GenModel => !!m && m.kind === 'image' && !!m.references && !m.needsRef;
  return [modelOf(asset.made?.draft.model), now, ...models].find(edits);
}

/** Into the draft as it is, with a model that has a use for it. */
function addReference(sessionId: string, asset: AssetInfo): void {
  const kind = refKind(asset.kind);
  const ref = refOf(asset);
  editDraft(composerKey(sessionId), (held, model) => {
    if (canTake(model, kind)) return withRef(held, model, ref) ?? held;
    const other = kind === 'image' ? editorFor(sessionId, asset) : [...recentModels(), ...get().models].find((m) => !!m.references?.takes[kind]);
    return (other && withRef({ ...held, draft: switchModel(held.draft, model, other, held.ratioPicked) }, other, ref)) ?? held;
  });
}

function take(sessionId: string, asset: AssetInfo, how: AssetUse): void {
  const ref = refOf(asset);
  if (how === 'edit') {
    const editor = editorFor(sessionId, asset);
    if (editor) openGenTab(sessionId, draftFor(editor, { refs: [ref], folder: beside(asset) }));
    return;
  }
  if (how === 'animate') {
    const model = [...recentModels(), ...get().models].find((m) => m.kind === 'video' && canTake(m, 'image'));
    if (model) openGenTab(sessionId, draftFor(model, { refs: [ref], folder: beside(asset) }));
    return;
  }
  addReference(sessionId, asset);
  openGenTab(sessionId);
}
