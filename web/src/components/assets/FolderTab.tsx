import { useDeferredValue, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Button, Menu, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCheck, IconFolder, IconFolderPlus, IconHourglass, IconPhotoPlus, IconSearch, IconSelectAll, IconSparkles, IconStack2, IconStar, IconStarFilled, IconTag, IconUpload, IconX } from '@tabler/icons-react';
import { genUsd, type AssetInfo, type GenJobInfo } from '@lines/shared';
import { byFolder, bySort, folderAndInside, foldersIn, GOING, hasTags, inPlace, isList, KIND_FILTERS, matchesQuery, placeName, placeOfRun, runOf, tagAt, type AssetSort, type KindFilter } from '../../lib/assets';
import { assetDrag, useFolderDrop } from '../gen/AssetDrop';
import { library, pickUpload, useAsset, useGenStore } from '../../lib/gen';
import { canUpload } from '../../lib/genApi';
import { PillSwitch } from '../PillSwitch';
import { kindPills } from '../gen/KindGlyph';
import { MakerMark } from '../gen/MakerMark';
import { AssetFace, genProgress, KindBadge, MakingFace, useTicking, Waveform } from '../gen/media';
import { useScrub } from '../gen/useScrub';
import { LibraryWait } from './AssetBrowser';
import { RunGlyph, RunHover, RunMenuItems, runWords, showRunOf } from './GoingRun';
import { addToTag, AssetMenuItems, assetRef, FolderMenuItems, folderRef, LibraryTabRename, OpenItems, PickActions, PickedMenuItems, runningJobs, type OpenLibraryTab, type UseAsset } from './shared';
import { usePicks } from './usePicks';
import { ResultsBar, useAdding } from './ResultsBar';
import { SortMenu } from './SortMenu';
import { TagFilter } from './Tags';
import { useRightClick } from './useRightClick';

const sum = (a: AssetInfo) => (a.made ? [a.made.view.model, runOf(a) && genUsd(a.made.costUsd)].filter(Boolean).join(' · ') : 'Upload');

function Tile({
  asset: a,
  picks,
  lit,
  naming,
  onNamed,
  onMenu,
  onOpen,
}: {
  asset: AssetInfo;
  picks: ReturnType<typeof usePicks>;
  /** Its menu is open. */
  lit: boolean;
  naming: boolean;
  onNamed: () => void;
  onMenu: (e: MouseEvent) => void;
  onOpen: (how: 'preview' | 'keep' | 'background') => void;
}) {
  const picked = picks.has(a.id);
  const thumb = useRef<HTMLDivElement>(null);
  const { scrubbing, layer } = useScrub(a, () => [thumb.current]);
  return (
    <div
      className="lines-gen-asset"
      role="button"
      tabIndex={0}
      aria-label={a.name}
      data-asset={a.id}
      data-picked={picked || undefined}
      data-menu-open={lit || undefined}
      {...(naming ? {} : assetDrag(a, picks.picked))}
      onContextMenu={onMenu}
      onClick={(e) => !picks.click(a.id, e) && onOpen('preview')}
      onAuxClick={(e) => e.button === 1 && onOpen('background')}
      onDoubleClick={(e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && onOpen('keep')}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen('preview')}
    >
      <div ref={thumb} className="lines-gen-thumb lines-gen-tile" data-scrubbing={scrubbing}>
        {a.kind === 'audio' ? (
          <div className="lines-gen-thumb-sound">
            <Waveform peaks={a.peaks} bars={30} />
          </div>
        ) : (
          <AssetFace asset={a} />
        )}
        {layer}
        <KindBadge asset={a} />
        {a.starred && (
          <span className="lines-gen-tile-star">
            <IconStarFilled size={12} />
          </span>
        )}
        <div className="lines-gen-tile-shade">
          <div className="lines-gen-tile-top">
            <Tooltip label={a.starred ? 'Unstar' : 'Star'} openDelay={300}>
              <UnstyledButton
                className="lines-gen-chip"
                data-square
                aria-label={a.starred ? 'Unstar' : 'Star'}
                onClick={(e) => {
                  e.stopPropagation();
                  void library.star(a.id);
                }}
              >
                {a.starred ? <IconStarFilled size={12} /> : <IconStar size={13} />}
              </UnstyledButton>
            </Tooltip>
          </div>
        </div>
        <UnstyledButton
          className="lines-gen-check"
          role="checkbox"
          aria-checked={picked}
          aria-label={`Select ${a.name}`}
          onClick={(e) => {
            e.stopPropagation();
            picks.toggle(a.id, e);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {picked && <IconCheck size={13} stroke={2.6} />}
        </UnstyledButton>
      </div>
      <span className="lines-gen-asset-name">{naming ? <LibraryTabRename tabId={assetRef(a.id)} name={a.name} onDone={onNamed} /> : a.name}</span>
      <span className="lines-gen-asset-meta">
        {a.made && <MakerMark inline plain id={a.made.view.makerId} name={a.made.view.maker} size={11} />}
        {sum(a)}
      </span>
    </div>
  );
}

function MakingTile({ job, lit, onMenu, onShow }: { job: GenJobInfo; lit: boolean; onMenu: (e: MouseEvent) => void; onShow?: () => void }) {
  const from = useAsset(job.draft.refs[0]?.id);
  const progress = job.state === 'running' ? genProgress(job.startedAt ?? job.createdAt, job.view.seconds) : 0;
  return (
    <RunHover job={job} disabled={lit}>
    <div className="lines-gen-asset" aria-label="Generating" data-menu-open={lit || undefined} onContextMenu={onMenu} onClick={onShow}>
      <div className="lines-gen-thumb lines-gen-tile" style={{ cursor: onShow ? 'pointer' : 'default' }}>
        {job.view.kind === 'audio' ? (
          <div className="lines-gen-thumb-sound">
            <Waveform played={progress} bars={30} />
          </div>
        ) : (
          <MakingFace progress={progress} from={from} />
        )}
        <span className="lines-gen-tile-badge" data-stays>
          <RunGlyph job={job} size={11} />
          {runWords(job)}
        </span>
      </div>
      <span className="lines-gen-asset-name">{job.state === 'running' ? 'Generating…' : 'Queued'}</span>
      <span className="lines-gen-asset-meta">
        <MakerMark inline plain id={job.view.makerId} name={job.view.maker} size={11} />
        {job.view.model}
      </span>
    </div>
    </RunHover>
  );
}

/** A folder's tab, a list's or a tag's: what is in it, as a grid. */
export function FolderTab({ place, onOpen, onUse }: { place: string; onOpen: OpenLibraryTab; onUse: UseAsset }) {
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const allTags = useGenStore((s) => s.tags);
  const loaded = useGenStore((s) => s.libraryLoaded);
  const error = useGenStore((s) => s.libraryError);
  const jobs = useGenStore((s) => s.jobs);
  const [kind, setKind] = useState<KindFilter>('all');
  const [tags, setTags] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  // Typing goes ahead of a grid with thousands in it.
  const sought = useDeferredValue(query).trim();
  const [sort, setSort] = useState<AssetSort>('new');
  const here = folderRef(place);
  const folder = folders.find((f) => f.id === place);
  const parent = folders.find((f) => f.id === folder?.parent);
  const tag = tagAt(place, allTags);
  const adding = useAdding()?.id;
  // Come here for a tag: with all there is to look through.
  useEffect(() => {
    if (adding) setQuery('');
  }, [adding]);
  const held = useMemo(() => byFolder([...assets].sort(bySort(sort))), [assets, sort]);
  const inside = foldersIn(place, folders, held, sort);
  const running = useMemo(() => {
    const ids = folderAndInside(place, folders);
    // The first run of a session has no folder yet. That will be in Generations.
    const generations = folders.find((f) => f.generations)?.id ?? '';
    return runningJobs(jobs).filter((j) => place === 'all' || place === GOING || ids.has(placeOfRun(j, folders) ?? generations));
  }, [jobs, place, folders]);
  useTicking(running.length > 0);
  const all = useMemo(() => assets.filter(inPlace(place, folders, allTags)), [assets, place, folders, allTags]);
  const shown = useMemo(() => all.filter((a) => (kind === 'all' || a.kind === kind) && hasTags(a, tags) && matchesQuery(a, sought)).sort(bySort(sort)), [all, kind, tags, sought, sort]);
  const narrowed = kind !== 'all' || tags.length > 0 || !!sought;
  const name = placeName(place, folders, allTags) ?? 'Folder';
  const view = useRef<HTMLDivElement>(null);
  const picks = usePicks(place, view);
  const picking = picks.picked.length > 0;
  // Uploaded to a tag's tab, it has the tag.
  const upload = () => pickUpload(folder ? folder.id : null, undefined, tag && ((made) => made.length && void library.tag(made.map((a) => a.id), [tag.name])));
  const drop = useFolderDrop();
  const menu = useRightClick();
  /** An asset or a folder whose name is being typed. */
  const [naming, setNaming] = useState<string | null>(null);
  const assetMenu = (a: AssetInfo) => (e: MouseEvent) => {
    const these = picks.under(a.id);
    menu.open(
      e,
      a.id,
      these.length > 1 ? (
        <PickedMenuItems picked={these} onDelete={menu.remove} />
      ) : (
        <>
          <OpenItems onOpen={(how) => onOpen(assetRef(a.id), how, here)} />
          <AssetMenuItems asset={a} onUse={onUse} onRename={() => setNaming(a.id)} />
        </>
      ),
    );
  };
  const emptyMenu = (e: MouseEvent) =>
    menu.open(
      e,
      'here',
      <>
        {place !== 'starred' && canUpload() && (
          <Menu.Item leftSection={<IconUpload size={14} />} onClick={upload}>
            Upload here
          </Menu.Item>
        )}
        {folder && !folder.parent && (
          <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={() => void library.addFolder('New folder', folder.id).then((id) => id && setNaming(id))}>
            New folder
          </Menu.Item>
        )}
        <Menu.Item leftSection={<IconSelectAll size={14} />} disabled={!shown.length} onClick={picks.all}>
          Select all
        </Menu.Item>
      </>,
    );
  // Drawn again only for what shows on them: there may be thousands.
  const tiles = useMemo(
    () =>
      shown.map((a) => (
        <Tile
          key={a.id}
          asset={a}
          picks={picks}
          lit={menu.on === a.id}
          naming={naming === a.id}
          onNamed={() => setNaming(null)}
          onMenu={assetMenu(a)}
          onOpen={(how) => onOpen(assetRef(a.id), how, here)}
        />
      )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, assets, picks.picked, menu.on, naming, here, onOpen, onUse],
  );
  const Icon = place === GOING ? IconHourglass : isList(place) ? IconStack2 : tag ? IconTag : folder?.generations ? IconSparkles : IconFolder;
  return (
    <div className="lines-gen-view" data-testid="folder-tab" onKeyDown={picks.onKeyDown}>
      <div>
      <div className="lines-gen-view-head">
        <Icon size={15} color="var(--mantine-color-dimmed)" />
        {parent && (
          <>
            <UnstyledButton className="lines-gen-crumb" onClick={() => onOpen(folderRef(parent.id))}>
              {parent.name}
            </UnstyledButton>
            <Text size="xs" c="dimmed">
              ›
            </Text>
          </>
        )}
        <Text size="sm" fw={600} truncate>
          {name}
        </Text>
        {/* How many are found or picked, the bar under this says. */}
        <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
          {picking || narrowed || !loaded ? '' : (place === GOING ? running.length : all.length).toLocaleString('en')}
        </Text>
        <div style={{ flex: 1 }} />
        {place !== GOING && (
          <label className="lines-search-field lines-gen-view-search">
            <IconSearch size={13} style={{ flex: '0 0 auto' }} />
            <input value={query} placeholder="Search" aria-label={`Search ${name}`} spellCheck={false} onChange={(e) => setQuery(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Escape' && setQuery('')} />
            {query && (
              <UnstyledButton aria-label={`Clear search in ${name}`} onClick={() => setQuery('')} style={{ display: 'flex' }}>
                <IconX size={12} />
              </UnstyledButton>
            )}
          </label>
        )}
        {picking ? (
          <PickActions picked={picks.picked} onClear={picks.clear} />
        ) : place === GOING ? null : (
          <>
            <PillSwitch aria-label="Type" value={kind} onChange={setKind} items={kindPills(KIND_FILTERS)} />
            <TagFilter assets={all} value={tags} onChange={setTags} besides={tag?.name} />
            <SortMenu sort={sort} onChange={setSort} />
            {tag ? (
              <Button size="compact-xs" variant="default" aria-label="Add assets" leftSection={<IconPhotoPlus size={13} />} onClick={() => addToTag(tag, onOpen, here)}>
                Add assets
              </Button>
            ) : (
              place !== 'starred' && canUpload() && (
                <Button size="compact-xs" variant="default" aria-label="Upload" leftSection={<IconUpload size={13} />} onClick={upload}>
                  Upload
                </Button>
              )
            )}
          </>
        )}
      </div>
      {loaded && place !== GOING && <ResultsBar found={shown} picked={picks.picked} narrowed={narrowed || picking} onOpen={onOpen} adds={!tag} />}
      </div>
      <div className="lines-gen-scroll" ref={view} tabIndex={-1} data-picking={picking || undefined} onMouseDown={picks.onMouseDown} onContextMenu={loaded && place !== GOING ? emptyMenu : undefined}>
        {!loaded ? (
          <LibraryWait error={error} />
        ) : (
          <>
            {inside.length > 0 && !sought && (
              <div className="lines-gen-grid">
                {inside.map((f) => naming === f.id ? (
                  <div key={f.id} className="lines-gen-folder">
                    <IconFolder size={15} color="var(--mantine-color-dimmed)" />
                    <LibraryTabRename tabId={folderRef(f.id)} name={f.name} onDone={() => setNaming(null)} />
                  </div>
                ) : (
                  <UnstyledButton
                    key={f.id}
                    className="lines-gen-folder"
                    data-menu-open={menu.on === f.id || undefined}
                    onContextMenu={(e) =>
                      menu.open(
                        e,
                        f.id,
                        <>
                          <OpenItems onOpen={(how) => onOpen(folderRef(f.id), how, here)} />
                          <FolderMenuItems folder={f} onRename={() => setNaming(f.id)} />
                        </>,
                      )
                    }
                    onClick={(e) => onOpen(folderRef(f.id), e.metaKey || e.ctrlKey ? 'background' : 'preview', here)}
                    {...drop(f.id)}
                  >
                    <IconFolder size={15} color="var(--mantine-color-dimmed)" />
                    <span className="lines-gen-oneline" style={{ flex: 1, minWidth: 0 }}>
                      {f.name}
                    </span>
                    <Text span fz={11} c="dimmed">
                      {held.get(f.id)?.length ?? ''}
                    </Text>
                  </UnstyledButton>
                ))}
              </div>
            )}
            <div className="lines-gen-grid">
              {running
                // With no tags yet.
                .filter((j) => (kind === 'all' || j.view.kind === kind) && !tags.length && !sought)
                .flatMap((j) => Array.from({ length: j.view.count }, (_, i) => (
                  <MakingTile
                    key={`${j.id}-${i}`}
                    job={j}
                    lit={menu.on === `${j.id}-${i}`}
                    onMenu={(e) => menu.open(e, `${j.id}-${i}`, <RunMenuItems job={j} onShow={showRunOf(j)} />)}
                    onShow={showRunOf(j)}
                  />
                )))}
              {tiles}
              {shown.length === 0 && running.length === 0 && (
                <div style={{ gridColumn: '1 / -1', padding: '96px 0', textAlign: 'center' }}>
                  <Text size="sm" c="dimmed">
                    {place === GOING
                      ? 'Nothing is being made right now.'
                      : all.length
                      ? sought ? 'Nothing here matches.' : tags.length ? 'Nothing here has these tags.' : 'Nothing of this type here.'
                      : isList(place)
                        ? 'Nothing here yet.'
                        : tag
                        ? 'Nothing has this tag yet. Add assets, or drag one onto it in the sidebar.'
                        : `Nothing in ${name} yet. Drag an asset onto it in the sidebar, or save a generation to it.`}
                  </Text>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {menu.node}
    </div>
  );
}
