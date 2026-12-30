import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconArrowUpRight, IconCube, IconFolder, IconFolderPlus, IconSearch, IconSparkles, IconStack2, IconStar, IconTag, IconUpload, IconX } from '@tabler/icons-react';
import { fileOfAsset, type AssetFolderInfo, type AssetInfo } from '@lines/shared';
import { assetAge, byFolder, bySort, countPlaces, folderRows, foldersIn, inPlace, isList, KIND_FILTERS, matchesQuery, NEW_FOLDER, tagAt, tagPlace, takesDrop, type KindFilter, type Place } from '../../lib/assets';
import { useGenStore } from '../../lib/gen';
import { dialogOpen } from '../../lib/platform';
import { useStore } from '../../store';
import { assetDrag } from '../gen/AssetDrop';
import { kindPills } from '../gen/KindGlyph';
import { AssetFace, KindBadge, Waveform } from '../gen/media';
import { TileStar } from '../gen/TileStar';
import { useScrub } from '../gen/useScrub';
import { PillSwitch } from '../PillSwitch';
import { LibraryWait } from './AssetBrowser';
import './assets.css';

/*
 * The library small, beside the rail's Assets button (RailAssets.tsx). The places on the left,
 * in the order and with the signs of the asset browser; what is in the chosen one on the right,
 * newest first, with the folders inside it on top. While something is dragged the same rows are
 * the places to let it go on, and a place is held open for it where it would be.
 */

/** What was just let go in it, for as long as it is open: where it is keeps its place in the page while it becomes what it is. */
export interface Landed {
  /** Those let go, the first in front. */
  ids: string[];
  /** A file: as it looks until the library has it, and the asset it is from then on. */
  file?: { as: AssetInfo; id: string | null };
  /** A folder made for it, shown as NEW_FOLDER: by the name it was given there, if any. */
  folder?: { id: string | null; name: string | null };
}

export interface MiniLibraryProps {
  /** The place that shows. */
  at: Place;
  onAt: (place: Place) => void;
  /** What is being dragged over it, to go to `at`. */
  drag?: AssetInfo[] | null;
  landed?: Landed | null;
  /** Something is dragged, whether or not a place has been chosen for it. */
  carried?: AssetInfo[] | null;
  /** A name for the folder just made. Null: there is no field for one. */
  onName?: ((name: string | null) => void) | null;
  onOpen?: (id: string, among: string[]) => void;
  /** To all of the library. */
  onAll?: () => void;
  onClose?: () => void;
  /** Words in the search field to begin with. */
  query?: string;
}

const NOTHING = () => {};
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const PILLS = () => kindPills(KIND_FILTERS);

const Tile = memo(function Tile({ asset: a, real, slot, star, onOpen }: { asset: AssetInfo; /** The library's own; none while it is still on its way there. */ real: AssetInfo | null; /** Held open for what is being dragged, which shows through. */ slot?: boolean; /** On its slot too. */ star?: boolean; onOpen: (id: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const { scrubbing, layer } = useScrub(real ?? a, () => [root.current], { off: slot || !real });
  const open = real && !slot ? () => onOpen(a.id) : undefined;
  return (
    <div
      ref={root}
      className="lines-gen-tile lines-mini-tile"
      role={open && 'button'}
      tabIndex={open && 0}
      aria-label={a.name}
      data-asset={a.id}
      data-slot={slot || undefined}
      data-scrubbing={scrubbing}
      {...(open ? assetDrag(real!) : {})}
      onClick={open}
      onKeyDown={open && ((e) => e.key === 'Enter' && e.target === e.currentTarget && open())}
    >
      {a.kind === 'audio' ? (
        <div className="lines-gen-thumb-sound">
          <Waveform peaks={a.peaks} bars={16} />
        </div>
      ) : a.kind === '3d' && !real ? (
        // Not in the library yet: there is nothing to draw it from.
        <span className="lines-gen-gone">
          <IconCube size={16} />
        </span>
      ) : (
        <AssetFace asset={a.kind === '3d' ? real! : a} />
      )}
      {slot ? (
        star && (
          <span className="lines-gen-tile-star" data-spot data-on>
            <IconStar size={12} />
          </span>
        )
      ) : (
        <>
          {layer}
          <KindBadge asset={a} />
          <div className="lines-gen-tile-shade">
            <div className="lines-gen-pane-name">
              <span>{a.name}</span>
              <span>{assetAge(a.createdAt)}</span>
            </div>
          </div>
          <TileStar asset={real ?? a} waits={!real} />
        </>
      )}
    </div>
  );
});

/** Squares move over for one that comes in, and close up after one that goes. */
function useRoom(grid: RefObject<HTMLDivElement | null>, order: string, slots: number) {
  const seen = useRef<Map<string, { x: number; y: number }> | null>(null);
  useLayoutEffect(() => {
    const tiles = [...(grid.current?.children ?? [])] as HTMLElement[];
    const now = new Map(tiles.map((t) => [t.dataset.asset!, { x: t.offsetLeft, y: t.offsetTop }]));
    const before = seen.current;
    seen.current = now;
    if (still()) return;
    tiles.forEach((tile, i) => {
      const id = tile.dataset.asset!;
      const to = now.get(id)!;
      // Come up with a place held open: from where they stood without it.
      const from = before ? before.get(id) : slots && i >= slots ? now.get(tiles[i - slots].dataset.asset!) : undefined;
      const same = !!from && from.x === to.x && from.y === to.y;
      if (i < slots && !same) {
        tile.animate([{ opacity: 0, transform: 'scale(0.55)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.34, 1.4, 0.64, 1)', fill: 'backwards' });
        return;
      }
      // Far down there is nobody to see it.
      if (!from || same || i > 40) return;
      const timing = { duration: 340, delay: Math.min(i, 9) * 14, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'backwards' as const };
      if (from.y === to.y) tile.animate([{ transform: `translateX(${from.x - to.x}px)` }, { transform: 'none' }], timing);
      // Over to another row: it comes in at that row's end, rather than across all the others.
      else tile.animate([{ opacity: 0, transform: `translateX(${to.y > from.y ? -26 : 26}px)` }, { opacity: 1, transform: 'none' }], timing);
    });
  }, [grid, order, slots]);
}

/** A folder inside the chosen one, its latest pictures looking out. */
function Pocket({ name, inside, onOpen }: { name: string; inside: readonly AssetInfo[]; onOpen: () => void }) {
  // The latest in front, so last.
  const prints = inside
    .filter((a) => a.kind !== 'audio' && (a.thumb || a.kind === 'image'))
    .slice(0, 3)
    .map((asset, i) => ({ asset, i }))
    .reverse();
  return (
    <UnstyledButton className="lines-mini-pocket" title={name} onClick={onOpen}>
      <span className="lines-mini-back" />
      {prints.map(({ asset, i }) => (
        <span key={asset.id} className="lines-mini-print" data-n={i}>
          <AssetFace asset={asset} />
        </span>
      ))}
      <span className="lines-mini-front">
        <span>{name}</span>
      </span>
    </UnstyledButton>
  );
}

/** Shown at first, and added each time the end of them comes near: a library can have thousands. */
const PAGE = 60;
const NEAR_END = 400;
/** Places held open at most: of many that are dragged, the first are shown. */
const SLOTS = 6;

/** What is in one place. `top`: it is the one that shows; the one before stays under it while it comes up. */
function Page({ top, place, folders, held, list, slots, realOf, narrowed, onAt, onOpen }: { top: boolean; place: Place; folders: AssetFolderInfo[]; held: Map<string, AssetInfo[]>; list: AssetInfo[]; slots: AssetInfo[]; realOf: (a: AssetInfo) => AssetInfo | null; narrowed: boolean; onAt: (place: Place) => void; onOpen: (id: string, among: string[]) => void }) {
  const view = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(PAGE);
  const slotted = new Set(slots.map((a) => a.id));
  const rest = slots.length ? list.filter((a) => !slotted.has(a.id)) : list;
  const tiles = [...slots, ...rest.slice(0, shown)];
  useRoom(grid, tiles.map((a) => a.id).join(' '), slots.length);
  // The place held open is the first there is.
  const holds = slots.length > 0;
  useLayoutEffect(() => {
    if (holds && view.current) view.current.scrollTop = 0;
  }, [holds]);
  // The newest of it, by one that stays the same: a tile is drawn again only for what is in it.
  const latest = useRef<(id: string) => void>(NOTHING);
  latest.current = (id) => onOpen(id, list.map((a) => a.id));
  const [open] = useState(() => (id: string) => latest.current(id));
  const pockets = folders.slice(0, shown);
  return (
    <div
      ref={view}
      className="lines-mini-page"
      data-top={top || undefined}
      inert={!top}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END && Math.max(rest.length, folders.length) > shown) setShown((n) => n + PAGE);
      }}
    >
      {pockets.length > 0 && (
        <div className="lines-mini-within">
          {pockets.map((f) => (
            <Pocket key={f.id} name={f.name} inside={held.get(f.id) ?? []} onOpen={() => onAt(f.id)} />
          ))}
        </div>
      )}
      {/* After all of the folders: there may be as many of those. */}
      {pockets.length < folders.length ? null : tiles.length > 0 ? (
        <div ref={grid} className="lines-mini-squares">
          {tiles.map((a, i) => (
            <Tile key={a.id} asset={a} real={realOf(a)} slot={i < slots.length} star={place === 'starred'} onOpen={open} />
          ))}
        </div>
      ) : (
        !pockets.length && <span className="lines-mini-none">{narrowed ? 'Nothing matches.' : 'Nothing in here yet.'}</span>
      )}
    </div>
  );
}

/** The one before, kept under the new one while that comes up. */
function useBefore<T>(now: T): T {
  const seen = useRef({ now, before: now });
  if (seen.current.now !== now) seen.current = { now, before: seen.current.now };
  return seen.current.before;
}

/** On its way to the pictures the pointer crosses other rows: one is meant once it rests there, or is let go on. */
const MEANT_MS = 90;
/** The list on the left scrolls while something is dragged this near to one of its ends. */
const EDGE = 26;
const STEP = 9;

/** The library with what was just let go in it, as that shows here. */
function withLanded(assets: AssetInfo[], folders: AssetFolderInfo[], landed: Landed | null): { assets: AssetInfo[]; folders: AssetFolderInfo[] } {
  if (!landed) return { assets, folders };
  let all = assets;
  let places = folders;
  if (landed.folder) {
    const { id, name } = landed.folder;
    const made = folders.find((f) => f.id === id);
    if (made || !id) places = [...folders.filter((f) => f !== made), { id: NEW_FOLDER, name: name ?? made?.name ?? 'New folder', parent: null }];
    if (id) all = all.map((a) => (a.folder === id ? { ...a, folder: NEW_FOLDER } : a));
  }
  if (landed.file) {
    const { as, id } = landed.file;
    const there = id !== null ? all.find((a) => a.id === id) : undefined;
    const path = fileOfAsset(as);
    // Under the name and with the picture it came with: drawn once, and the same all along.
    const shown = id === null ? as : there && { ...there, id: as.id, ...(as.thumb ? { thumb: as.thumb } : {}) };
    all = [...(shown ? [shown] : []), ...all.filter((a) => a.id !== id && (id !== null || fileOfAsset(a) !== path))];
  }
  return { assets: all, folders: places };
}

export function MiniLibrary({ at: wanted, onAt, drag = null, carried = drag, landed = null, onName = null, onOpen = NOTHING, onAll = NOTHING, onClose = NOTHING, query: words = '' }: MiniLibraryProps) {
  const library = useGenStore((s) => s.assets);
  const allFolders = useGenStore((s) => s.folders);
  const tags = useGenStore((s) => s.tags);
  const loaded = useGenStore((s) => s.libraryLoaded);
  const error = useGenStore((s) => s.libraryError);
  const session = useStore((s) => s.selectedSessionId);
  const [query, setQuery] = useState(words);
  const [kind, setKind] = useState<KindFilter>('all');
  const [types] = useState(PILLS);

  const { assets, folders } = useMemo(() => withLanded(library, allFolders, landed), [library, allFolders, landed]);
  // What was let go just now is first for as long as this is open: when a star was given is not known.
  const sorted = useMemo(() => {
    const front = new Map((landed?.ids ?? []).map((id, i) => [id, i]));
    const newest = bySort('new');
    return [...assets].sort((a, b) => (front.get(a.id) ?? front.size) - (front.get(b.id) ?? front.size) || newest(a, b));
  }, [assets, landed]);
  const known = isList(wanted) || (wanted === NEW_FOLDER && !!drag) || !!tagAt(wanted, tags) || folders.some((f) => f.id === wanted);
  const at = known ? wanted : 'starred';

  const named = !drag && !!query.trim();
  const narrowed = named || (!drag && kind !== 'all');
  const found = useMemo(() => (narrowed ? sorted.filter((a) => (kind === 'all' || a.kind === kind) && matchesQuery(a, query)) : sorted), [sorted, narrowed, kind, query]);
  const held = useMemo(() => byFolder(sorted), [sorted]);
  const counts = useMemo(() => countPlaces(found, folders, tags), [found, folders, tags]);
  const rows = useMemo(() => folderRows(folders, held, session, at), [folders, held, session, at]);
  const byId = useMemo(() => new Map(library.map((a) => [a.id, a])), [library]);
  const realId = (id: string) => (landed?.file?.as.id === id ? landed.file.id : id);
  const realOf = (a: AssetInfo): AssetInfo | null => byId.get(realId(a.id) ?? '') ?? null;

  const search = (next: string) => {
    // Words look through all of it, whatever was open; a place chosen after that narrows them.
    if (!query.trim() && next.trim()) onAt('all');
    setQuery(next);
  };

  // Esc ends one thing at a time. Caught before anybody else has it, or it would also discard a running dictation.
  const escape = useRef(NOTHING);
  escape.current = () => {
    if (onName) onName(null);
    else if (query) search('');
    else onClose();
  };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || dialogOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      escape.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);
  useEffect(() => {
    if (!carried) clearTimeout(rest.current);
  }, [carried]);
  const meant = (place: Place, ms: number) => {
    clearTimeout(rest.current);
    if (ms) rest.current = setTimeout(() => onAt(place), ms);
    else onAt(place);
  };

  const row = (place: Place, icon: ReactNode, name: string, deep?: boolean) => {
    const n = counts.get(place) ?? 0;
    const on = at === place;
    const takes = !!carried && takesDrop(place, carried, tags);
    const naming = place === NEW_FOLDER && !!onName;
    return (
      <div
        key={place}
        className="lines-mini-place"
        role="button"
        tabIndex={naming ? undefined : 0}
        aria-label={name}
        aria-current={on || undefined}
        data-place={place}
        data-on={on || undefined}
        data-deep={deep || undefined}
        data-off={(carried ? !takes : narrowed && !n) || undefined}
        onClick={() => onAt(place)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          onAt(place);
        }}
        // Let go where it cannot be put, it goes nowhere: not to the place chosen before.
        onDragEnter={(e) => {
          clearTimeout(rest.current);
          if (!takes) return e.stopPropagation();
          e.preventDefault();
          meant(place, MEANT_MS);
        }}
        onDragOver={(e) => (takes ? e.preventDefault() : carried && e.stopPropagation())}
        onDrop={(e) => {
          if (takes) meant(place, 0);
          else e.stopPropagation();
        }}
      >
        {icon}
        {naming ? <NewName name={name} onName={onName!} /> : <span>{name}</span>}
        {n > 0 && <em>{n.toLocaleString('en')}</em>}
      </div>
    );
  };

  const scroll = (e: DragEvent<HTMLElement>) => {
    if (!carried) return;
    const list = e.currentTarget;
    const { top, bottom } = list.getBoundingClientRect();
    if (e.clientY < top + EDGE) list.scrollTop -= STEP;
    else if (e.clientY > bottom - EDGE) list.scrollTop += STEP;
  };

  const shownTags = tags.filter((t) => t.shown);
  const slots = useMemo(() => (drag ?? []).slice(0, SLOTS), [drag]);
  const before = useBefore(at);
  const pages = before === at || !loaded ? [at] : [before, at];
  return (
    <div className="lines-mini-body" data-testid="mini-library" data-drag={!!carried || undefined} data-chosen={!!drag || undefined} data-named={named || undefined}>
      <div className="lines-mini-side">
        <div className="lines-mini-find" inert={!!carried}>
          <label className="lines-search-field">
            <IconSearch size={13} />
            <input value={query} placeholder="Search assets" aria-label="Search assets" spellCheck={false} onChange={(e) => search(e.currentTarget.value)} />
            {query && (
              <UnstyledButton className="lines-mini-clear" aria-label="Clear search" onClick={() => search('')}>
                <IconX size={12} />
              </UnstyledButton>
            )}
          </label>
          <PillSwitch fullWidth aria-label="Type" items={types} value={kind} onChange={setKind} />
        </div>
        <div className="lines-mini-places" onDragOver={scroll}>
          {row('all', <IconStack2 size={15} />, 'All assets')}
          {row('starred', <IconStar size={15} />, 'Starred')}
          {row('uploads', <IconUpload size={15} />, 'Uploads')}
          <div className="lines-mini-label">Folders</div>
          {/* One list: the row for a new folder is that folder's own once it is made. */}
          {[
            ...rows.map(({ folder: f, deep }) => row(f.id, deep ? null : f.generations ? <IconSparkles size={15} /> : <IconFolder size={15} />, f.name, deep)),
            carried && !landed?.folder && row(NEW_FOLDER, <IconFolderPlus size={15} />, 'New folder'),
          ]}
          {shownTags.length > 0 && <div className="lines-mini-label">Tags</div>}
          {shownTags.map((t) => row(tagPlace(t), <IconTag size={15} />, t.name))}
        </div>
        {/* Its room goes to the places while there is something to put in one. */}
        {!carried && (
          <UnstyledButton className="lines-mini-all" onClick={onAll}>
            Open Assets
            <IconArrowUpRight size={15} />
          </UnstyledButton>
        )}
      </div>
      <div className="lines-mini-pane" onDragEnter={() => clearTimeout(rest.current)}>
        {!loaded ? (
          <LibraryWait error={error} />
        ) : (
          pages.map((place) => {
            const top = place === at;
            return (
              <Page
                key={place}
                top={top}
                place={place}
                folders={drag || narrowed || isList(place) || tagAt(place, tags) ? NO_FOLDERS : foldersIn(place, folders, held)}
                held={held}
                list={place === NEW_FOLDER && drag ? NO_ASSETS : found.filter(inPlace(place, folders, tags))}
                slots={top ? slots : NO_ASSETS}
                realOf={realOf}
                narrowed={narrowed}
                onAt={onAt}
                onOpen={(id, among) => {
                  const real = realId(id);
                  if (real) onOpen(real, among.flatMap((x) => realId(x) ?? []));
                }}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
const NO_FOLDERS: AssetFolderInfo[] = [];
const NO_ASSETS: AssetInfo[] = [];

/** The name of a folder just made, right where it was let go on. */
function NewName({ name, onName }: { name: string; onName: (name: string | null) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    // Without scrolling to it: the dust is on its way there.
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  const save = () => {
    if (done.current) return;
    done.current = true;
    const next = field.current?.value.trim();
    onName(next && next !== name ? next : null);
  };
  return (
    <input
      ref={field}
      className="lines-mini-name"
      defaultValue={name}
      aria-label="Folder name"
      maxLength={60}
      spellCheck={false}
      onClick={(e) => e.stopPropagation()}
      onBlur={save}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) save();
      }}
    />
  );
}
