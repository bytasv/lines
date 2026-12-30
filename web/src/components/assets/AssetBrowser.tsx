import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ActionIcon, Box, Button, Group, HoverCard, Loader, Menu, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconArrowsSort, IconChevronRight, IconCircleCheck, IconDotsVertical, IconFolder, IconFolderOpen, IconFolderPlus, IconHourglass, IconSearch, IconSparkles, IconStack2, IconStar, IconTag, IconUpload, IconX } from '@tabler/icons-react';
import { formatSeconds, genUsd, type AssetFolderInfo, type AssetInfo, type GenJobInfo } from '@lines/shared';
import { assetAge, byFolder, bySort, folderPath, foldersIn, GOING, hasTags, inPlace, KIND_FILTERS, matchesQuery, placeOf, runOf, type AssetSort, type KindFilter, type Place } from '../../lib/assets';
import { library, loadGenLibrary, pickUpload, useGenStore } from '../../lib/gen';
import { canUpload } from '../../lib/genApi';
import { ASSET_TAB_PREFIX, assetTabTarget } from '../../lib/sessionTabs';
import { PillSwitch } from '../PillSwitch';
import { kindPills } from '../gen/KindGlyph';
import { assetDrag, useFolderDrop } from '../gen/AssetDrop';
import { MakerMark } from '../gen/MakerMark';
import { AssetFace, genProgress, useTicking, Waveform } from '../gen/media';
import { useScrub } from '../gen/useScrub';
import { AssetMenuItems, assetRef, FolderMenuItems, folderRef, isIds, isKind, isSort, OpenItems, PickActions, PickedMenuItems, runningJobs, Thumb, useKept, type LibraryRef, type OpenLibraryTab, type UseAsset } from './shared';
import { RunGlyph, RunHover, RunMenuItems, runWords, showRunOf } from './GoingRun';
import { usePicks } from './usePicks';
import { SortItems } from './SortMenu';
import { SidebarTags } from './SidebarTags';
import { TagPicker } from './TagPicker';
import { TagFilter } from './Tags';
import { useRightClick } from './useRightClick';

/*
 * The asset browser, in the sidebar where the sessions are. Same header, search field,
 * rows, hover card and ⋮ as the session list. A click opens a folder or an asset in a
 * tab, by the tabs' own rules: a plain click in the preview tab, a double click to keep
 * it, a middle click in the background. With ⌘ or Shift it picks assets instead, to be
 * dragged to a folder together, or handled with what the header has for them.
 */

/** What resting on an asset shows: the picture itself, and what made it. `row`: what is rested on. */
function AssetCard({ asset, row }: { asset: AssetInfo; row: () => HTMLElement | null | undefined }) {
  const folders = useGenStore((s) => s.folders);
  const made = asset.made;
  const sound = asset.kind === 'audio';
  const face = useRef<HTMLDivElement>(null);
  const { layer } = useScrub(asset, () => [face.current, row()], { here: true });
  return (
    <Stack gap={0}>
      <Box ref={face} className={sound ? undefined : 'lines-gen-hover-face'} style={{ position: 'relative', height: sound ? 72 : undefined, overflow: 'hidden', background: 'var(--lines-hover)', display: 'flex', alignItems: 'center', padding: sound ? '0 16px' : 0 }}>
        {sound ? <Waveform peaks={asset.peaks} bars={44} height={34} /> : <AssetFace asset={asset} />}
        {layer}
      </Box>
      <Stack gap={5} p="9px 12px 10px">
        <Text fz={13} fw={600} lh="18px" c="var(--mantine-color-text)" style={{ overflowWrap: 'anywhere' }}>
          {asset.name}
        </Text>
        <Text fz={11.5} lh="15px" c="dimmed">
          {made && <MakerMark inline plain id={made.view.makerId} name={made.view.maker} size={11} />}
          {[made ? made.view.model : 'Upload', made?.view.brief, made && runOf(asset) && genUsd(made.costUsd)].filter(Boolean).join(' · ')}
        </Text>
        {made?.draft.prompt && (
          <Text fz={11.5} lh="16px" c="dimmed" lineClamp={3}>
            {made.draft.prompt}
          </Text>
        )}
        <Text fz={11.5} lh="15px" c="dimmed">
          {folderPath(folders, placeOf(asset))}
          {asset.seconds !== undefined ? ` · ${formatSeconds(asset.seconds)}` : ''}
        </Text>
        {asset.tags && asset.tags.length > 0 && (
          <div className="lines-tags">
            {asset.tags.slice(0, 6).map((t) => (
              <span key={t} className="lines-tag" data-plain>
                {t}
              </span>
            ))}
          </div>
        )}
      </Stack>
    </Stack>
  );
}

const stop = (e: MouseEvent | KeyboardEvent) => e.stopPropagation();

/** The month's spend against its cap, for who may generate. */
function SpendRow() {
  const access = useGenStore((s) => s.access);
  if (!access?.enabled) return null;
  const part = access.capUsd > 0 ? Math.min(100, (access.spentUsd / access.capUsd) * 100) : 0;
  return (
    <Box className="lines-gen-browser-foot">
      <Group justify="space-between" gap={4}>
        <Text fz={11.5} lh="14px" c="dimmed">
          This month
        </Text>
        <Text fz={11.5} lh="14px" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {spendWords(access.spentUsd, access.capUsd)}
        </Text>
      </Group>
      <div className="lines-gen-spend">
        <div style={{ width: `${part}%` }} />
      </div>
    </Box>
  );
}
export const spendWords = (spent: number, cap: number): string => `$${spent.toFixed(2)} of $${Number.isInteger(cap) ? cap : cap.toFixed(2)}`;

/** The list's scroll when it was last left. */
let leftAt = 0;

export function AssetBrowser({
  open,
  onOpen,
  onShowRun,
  onUse,
}: {
  /** The tab that shows now: its row is lit, as the open session's is. */
  open: LibraryRef | null;
  onOpen: OpenLibraryTab;
  /** A generation still running: to the session it runs in. */
  onShowRun: (job: GenJobInfo) => void;
  onUse: UseAsset;
}) {
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const loaded = useGenStore((s) => s.libraryLoaded);
  const error = useGenStore((s) => s.libraryError);
  const jobs = useGenStore((s) => s.jobs);
  const running = useMemo(() => runningJobs(jobs), [jobs]);
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [kind, setKind] = useKept<KindFilter>('lines.assetKind', 'all', isKind);
  const [sort, setSort] = useKept<AssetSort>('lines.assetSort', 'new', isSort);
  /** The folders that are not as they start: Generations and what is in progress open, every other one shut. */
  const [turned, setTurned] = useKept<string[]>('lines.assetFolders', [], isIds);
  const isOpen = (id: string, now = turned) => now.includes(id) !== (id === GOING || folders.some((f) => f.id === id && f.generations));
  const [menu, setMenu] = useState<string | null>(null);
  /** A row being pressed or dragged: its card would be in the way of where it goes. */
  const [pressed, setPressed] = useState(false);
  const press = () => {
    setPressed(true);
    const over = () => {
      for (const type of ['mouseup', 'dragend', 'drop'] as const) window.removeEventListener(type, over, true);
      setPressed(false);
    };
    for (const type of ['mouseup', 'dragend', 'drop'] as const) window.addEventListener(type, over, true);
  };
  /** A name being typed: a folder or an asset renamed, or a new folder (inside another, or not). */
  const [naming, setNaming] = useState<{ id: string } | { inside: string | null } | null>(null);
  useTicking(running.length > 0);
  const list = useRef<HTMLDivElement>(null);
  const picks = usePicks('list', list, open?.startsWith(ASSET_TAB_PREFIX) ? assetTabTarget(open) : null);
  const picking = picks.picked.length > 0;
  const right = useRightClick();

  const toggle = (id: string, on?: boolean) =>
    setTurned((now) => {
      if (on === isOpen(id, now)) return now;
      return now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    });
  const drop = useFolderDrop((folder) => toggle(folder, true));
  // Where it was scrolled to, too: it is unmounted while the sessions show.
  useLayoutEffect(() => {
    const view = list.current;
    if (!view || !loaded) return;
    view.scrollTop = leftAt;
    return () => {
      leftAt = view.scrollTop;
    };
  }, [loaded]);

  // The open asset's row is in view, its folders open around it.
  useEffect(() => {
    if (!open || !loaded) return;
    const id = assetTabTarget(open);
    const inside = open === assetRef(id) ? assets.find((x) => x.id === id)?.folder : folders.find((f) => f.id === id)?.parent;
    if (inside) {
      toggle(inside, true);
      const up = folders.find((f) => f.id === inside)?.parent;
      if (up) toggle(up, true);
    }
    const t = setTimeout(() => list.current?.querySelector(`[data-ref="${CSS.escape(open)}"]`)?.scrollIntoView({ block: 'nearest' }), 60);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loaded]);

  const filtering = !!query.trim() || kind !== 'all' || tags.length > 0;
  const sorted = useMemo(() => [...assets].sort(bySort(sort)), [assets, sort]);
  const held = useMemo(() => byFolder(sorted), [sorted]);
  const found = sorted.filter((a) => (kind === 'all' || a.kind === kind) && hasTags(a, tags) && matchesQuery(a, query));

  const click = (ref: LibraryRef) => ({
    onClick: (e: MouseEvent) => onOpen(ref, e.metaKey || e.ctrlKey ? 'background' : 'preview'),
    onDoubleClick: () => onOpen(ref, 'keep'),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onOpen(ref, e.key === 'Enter' ? 'keep' : 'preview');
    },
  });
  const indent = (depth: number) => ({ paddingLeft: 6 + depth * 14 });

  const nameField = (initial: string, save: (name: string) => void) => (
    <input
      className="lines-gen-rename"
      autoFocus
      defaultValue={initial}
      placeholder="Folder name"
      aria-label="Name"
      onClick={stop}
      onDoubleClick={stop}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => setNaming(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') setNaming(null);
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        const name = e.currentTarget.value.trim();
        if (name && name !== initial) save(name);
        setNaming(null);
      }}
    />
  );

  const kebab = (id: string, name: string, items: ReactNode) => (
    <Box className="lines-row-kebab" onClick={stop} onDoubleClick={stop} onKeyDown={stop}>
      <Menu withinPortal position="bottom-end" returnFocus={false} width={190} opened={menu === id} onChange={(o) => setMenu(o ? id : null)}>
        <Menu.Target>
          <ActionIcon variant={menu === id ? 'light' : 'subtle'} color="gray" size="sm" aria-label={`Actions for ${name}`}>
            <IconDotsVertical size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>{items}</Menu.Dropdown>
      </Menu>
    </Box>
  );
  const isNaming = (id: string) => !!naming && 'id' in naming && naming.id === id;

  const assetItems = (a: AssetInfo) => <AssetMenuItems asset={a} onUse={onUse} onRename={() => setNaming({ id: a.id })} onMoved={(id) => toggle(id, true)} />;
  const folderItems = (f: AssetFolderInfo) => (
    <FolderMenuItems
      folder={f}
      onUploaded={() => toggle(f.id, true)}
      onNewInside={() => (toggle(f.id, true), setNaming({ inside: f.id }))}
      onRename={() => setNaming({ id: f.id })}
    />
  );
  const uploadItem = (
    <Menu.Item leftSection={<IconUpload size={14} />} onClick={() => pickUpload(null, undefined, (made) => made.length && onOpen(folderRef('uploads')))}>
      Upload
    </Menu.Item>
  );

  const assetRow = (a: AssetInfo, depth: number, where?: boolean) => {
    const ref = assetRef(a.id);
    return (
      <HoverCard
        key={a.id}
        position="right-start"
        offset={{ mainAxis: 14, crossAxis: -6 }}
        openDelay={300}
        closeDelay={60}
        withArrow
        arrowPosition="side"
        arrowOffset={15}
        arrowSize={10}
        width={248}
        shadow="md"
        // Nothing to add beside the asset's own open tab, and in the way while picking.
        disabled={pressed || picking || !!right.on || menu === a.id || isNaming(a.id) || open === ref}
        withinPortal
      >
        <HoverCard.Target>
          <div
            className="lines-row"
            data-ref={ref}
            data-asset={a.id}
            data-selected={open === ref || undefined}
            data-picked={picks.has(a.id) || undefined}
            data-menu-open={menu === a.id || right.on === a.id || undefined}
            role="button"
            tabIndex={0}
            aria-label={a.name}
            aria-pressed={picking ? picks.has(a.id) : undefined}
            style={indent(depth)}
            onMouseDown={press}
            {...(isNaming(a.id) ? {} : assetDrag(a, picks.picked))}
            onClick={(e) => !picks.click(a.id, e) && onOpen(ref)}
            onContextMenu={(e) => {
              const these = picks.under(a.id);
              right.open(
                e,
                a.id,
                these.length > 1 ? (
                  <PickedMenuItems picked={these} onDelete={right.remove} />
                ) : (
                  <>
                    <OpenItems onOpen={(how) => onOpen(ref, how)} />
                    {assetItems(a)}
                  </>
                ),
              );
            }}
            onAuxClick={(e) => e.button === 1 && onOpen(ref, 'background')}
            onDoubleClick={(e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && onOpen(ref, 'keep')}
            onKeyDown={click(ref).onKeyDown}
          >
            <Thumb asset={a} picked={picks.has(a.id)} />
            {isNaming(a.id) ? (
              nameField(a.name, (name) => void library.rename(a.id, name))
            ) : (
              <Box style={{ flex: 1, minWidth: 0 }}>
                <Text fz={13} lh="18px" fw={open === ref ? 500 : 400} truncate>
                  {a.name}
                </Text>
                {where && (
                  <Text fz={10.5} lh="13px" c="dimmed" truncate>
                    {folderPath(folders, placeOf(a))}
                  </Text>
                )}
              </Box>
            )}
            <Text className="lines-row-time" fz={10} c="dimmed" style={{ flex: '0 0 auto' }}>
              {assetAge(a.createdAt)}
            </Text>
            {!picking && kebab(a.id, a.name, assetItems(a))}
          </div>
        </HoverCard.Target>
        <HoverCard.Dropdown p={0} style={{ overflow: 'hidden' }} onClick={stop}>
          <AssetCard asset={a} row={() => list.current?.querySelector<HTMLElement>(`[data-asset="${CSS.escape(a.id)}"]`)} />
        </HoverCard.Dropdown>
      </HoverCard>
    );
  };

  const newFolder = (inside: string | null, depth: number) =>
    naming && 'inside' in naming && naming.inside === inside ? (
      <div className="lines-row" key="new" style={indent(depth)}>
        <span className="lines-gen-twist" />
        <IconFolder size={14} />
        {nameField('', (name) => void library.addFolder(name, inside).then((id) => id && onOpen(folderRef(id))))}
      </div>
    ) : null;

  /** Folds a row that holds others, without opening it. */
  const twist = (id: string, name: string) => (
    <span
      className="lines-gen-twist"
      role="button"
      aria-label={`${isOpen(id) ? 'Fold' : 'Unfold'} ${name}`}
      onClick={(e) => {
        stop(e);
        toggle(id);
      }}
      onDoubleClick={stop}
    >
      <IconChevronRight size={12} style={{ transform: isOpen(id) ? 'rotate(90deg)' : undefined, transition: 'transform 120ms' }} />
    </span>
  );

  const folderRow = (f: AssetFolderInfo, depth: number): ReactNode => {
    const ref = folderRef(f.id);
    const unfolded = isOpen(f.id);
    const inside = foldersIn(f.id, folders, held, sort);
    const count = [f, ...inside].reduce((sum, x) => sum + (held.get(x.id)?.length ?? 0), 0);
    const at = click(ref);
    return (
      <div key={f.id}>
        <div
          className="lines-row"
          data-ref={ref}
          data-selected={open === ref || undefined}
          data-menu-open={menu === f.id || right.on === f.id || undefined}
          onContextMenu={(e) =>
            right.open(
              e,
              f.id,
              <>
                <OpenItems onOpen={(how) => onOpen(ref, how)} />
                {folderItems(f)}
              </>,
            )
          }
          role="button"
          tabIndex={0}
          aria-label={f.name}
          aria-expanded={unfolded}
          style={indent(depth)}
          {...at}
          onClick={(e) => {
            // The folder already on screen: its row folds instead, unless this is a double click.
            if (open === ref && !e.metaKey && !e.ctrlKey) return e.detail > 1 ? undefined : toggle(f.id);
            at.onClick(e);
            toggle(f.id, true);
          }}
          onDoubleClick={() => {
            at.onDoubleClick();
            toggle(f.id, true);
          }}
          {...drop(f.id)}
        >
          {twist(f.id, f.name)}
          {f.generations ? <IconSparkles size={14} /> : unfolded ? <IconFolderOpen size={14} /> : <IconFolder size={14} />}
          {isNaming(f.id) ? (
            nameField(f.name, (name) => void library.renameFolder(f.id, name))
          ) : (
            <Text fz={13} lh="18px" fw={open === ref ? 500 : 400} truncate style={{ flex: 1, minWidth: 0 }}>
              {f.name}
            </Text>
          )}
          <Text className="lines-row-time" fz={10} c="dimmed">
            {(count || '').toLocaleString('en')}
          </Text>
          {kebab(f.id, f.name, folderItems(f))}
        </div>
        {unfolded && (
          <>
            {newFolder(f.id, depth + 1)}
            {inside.map((x) => folderRow(x, depth + 1))}
            {held.get(f.id)?.map((a) => assetRow(a, depth + 1.7))}
          </>
        )}
      </div>
    );
  };

  const listRow = (place: Place, icon: ReactNode, name: string, more?: object) => {
    const ref = folderRef(place);
    return (
      <div
        className="lines-row"
        data-ref={ref}
        data-selected={open === ref || undefined}
        role="button"
        tabIndex={0}
        aria-label={name}
        style={{ paddingLeft: 8 }}
        data-menu-open={right.on === place || undefined}
        onContextMenu={(e) =>
          right.open(
            e,
            place,
            <>
              <OpenItems onOpen={(how) => onOpen(ref, how)} />
              {canUpload() && place !== GOING && uploadItem}
            </>,
          )
        }
        {...click(ref)}
        {...more}
      >
        {icon}
        <Text fz={13} lh="18px" fw={open === ref ? 500 : 400} truncate style={{ flex: 1, minWidth: 0 }}>
          {name}
        </Text>
        <Text fz={10} c="dimmed">
          {((place === GOING ? running.length : assets.filter(inPlace(place, folders)).length) || '').toLocaleString('en')}
        </Text>
      </div>
    );
  };
  const runRow = (j: GenJobInfo) => (
    <RunHover key={j.id} job={j} disabled={!!right.on}>
      <div
        className="lines-row"
        data-run={j.id}
        data-menu-open={right.on === j.id || undefined}
        role="button"
        tabIndex={0}
        aria-label={`${j.view.title}, ${j.state === 'running' ? 'generating' : 'queued'}`}
        style={indent(1.7)}
        onClick={() => onShowRun(j)}
        onKeyDown={(e) => e.key === 'Enter' && onShowRun(j)}
        onContextMenu={(e) => right.open(e, j.id, <RunMenuItems job={j} onShow={showRunOf(j)} />)}
      >
        <span className="lines-gen-mini" style={{ width: 24, height: 24 }}>
          <RunGlyph job={j} />
        </span>
        <Text fz={13} lh="18px" truncate style={{ flex: 1, minWidth: 0 }}>
          {j.view.title}
        </Text>
        <Text fz={10} c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {runWords(j)}
        </Text>
      </div>
    </RunHover>
  );
  const label = (text: string, action?: ReactNode) => (
    <div className="lines-gen-browser-label">
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">
        {text}
      </Text>
      {action}
    </div>
  );

  return (
    <div className="lines-gen-browser" data-testid="asset-browser" onKeyDown={picks.onKeyDown}>
      <Group h={54} pl={14} pr={8} gap={2} wrap="nowrap" style={{ flex: '0 0 auto' }}>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text fz={15} fw={700} lh="18px" truncate>
            Assets
          </Text>
          <Text fz={11.5} lh="14px" c="dimmed">
            {picking ? `${picks.picked.length} selected` : loaded ? `${assets.length.toLocaleString('en')} asset${assets.length === 1 ? '' : 's'}` : ' '}
          </Text>
        </Box>
        {picking ? (
          <PickActions picked={picks.picked} onClear={picks.clear} />
        ) : (
          canUpload() && (
            <Tooltip label="Upload" withArrow fz="xs" openDelay={400}>
              <ActionIcon variant="light" color="gray" size="md" ml={4} aria-label="Upload" onClick={() => pickUpload(null, undefined, (made) => made.length && onOpen(folderRef('uploads')))}>
                <IconUpload size={16} />
              </ActionIcon>
            </Tooltip>
          )
        )}
      </Group>
      <Group gap={4} pl="sm" pr={8} pt={10} pb={6} wrap="nowrap" style={{ flex: '0 0 auto' }}>
        <label className="lines-search-field">
          <IconSearch size={13} style={{ flex: '0 0 auto' }} />
          <input
            value={query}
            placeholder="Search assets"
            aria-label="Search assets"
            spellCheck={false}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          />
          {query && (
            <UnstyledButton aria-label="Clear search" onClick={() => setQuery('')} style={{ display: 'flex' }}>
              <IconX size={12} />
            </UnstyledButton>
          )}
        </label>
        <TagFilter assets={assets} value={tags} onChange={setTags} size={28} />
        <Menu position="bottom-start" width={200}>
          <Menu.Target>
            <Tooltip label="Sort assets">
              <ActionIcon variant="subtle" color="gray" size={28} aria-label="Sort assets">
                <IconArrowsSort size={15} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            <SortItems sort={sort} onChange={setSort} check={(on) => on && <IconCircleCheck size={14} />} />
          </Menu.Dropdown>
        </Menu>
      </Group>
      <Box className="lines-gen-kinds" px="sm" pb={6} style={{ flex: '0 0 auto' }}>
        <PillSwitch fullWidth aria-label="Asset type" value={kind} onChange={setKind} items={kindPills(KIND_FILTERS)} />
      </Box>

      <div className="lines-gen-browser-list" ref={list} tabIndex={-1} onMouseDown={picks.onMouseDown}
        onContextMenu={(e) =>
          right.open(
            e,
            'here',
            <>
              {!filtering && (
                <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={() => setNaming({ inside: null })}>
                  New folder
                </Menu.Item>
              )}
              {canUpload() && uploadItem}
            </>,
          )
        }
      >
        {!loaded ? (
          <LibraryWait error={error} />
        ) : filtering ? (
          <>
            {label(
              found.length === 1 ? '1 asset' : `${found.length.toLocaleString('en')} assets`,
              found.length > 0 && (
                <TagPicker ids={found.map((a) => a.id)} position="right-start">
                  {(picking, choose) => (
                    <ActionIcon variant={picking ? 'light' : 'subtle'} color="gray" size="sm" aria-label={`Tag all ${found.length}`} title={found.length === 1 ? 'Tag it' : `Tag all ${found.length.toLocaleString('en')}`} onClick={choose}>
                      <IconTag size={14} />
                    </ActionIcon>
                  )}
                </TagPicker>
              ),
            )}
            {found.map((a) => assetRow(a, 0, true))}
            {found.length === 0 && (
              <Text size="xs" c="dimmed" ta="center" pt="lg">
                Nothing matches.
              </Text>
            )}
          </>
        ) : (
          <>
            {running.length > 0 && (
              <>
                {listRow(GOING, <>{twist(GOING, 'In progress')}<IconHourglass size={14} /></>, 'In progress', {
                  style: indent(0),
                  'aria-expanded': isOpen(GOING),
                  onClick: (e: MouseEvent) => {
                    // As a folder's: on screen already, it folds instead.
                    if (open === folderRef(GOING) && !e.metaKey && !e.ctrlKey) return e.detail > 1 ? undefined : toggle(GOING);
                    click(folderRef(GOING)).onClick(e);
                    toggle(GOING, true);
                  },
                })}
                {isOpen(GOING) && running.map(runRow)}
              </>
            )}
            {listRow('all', <IconStack2 size={14} />, 'All assets')}
            {listRow('starred', <IconStar size={14} />, 'Starred')}
            {listRow('uploads', <IconUpload size={14} />, 'Uploads', drop('uploads'))}
            {label(
              'Folders',
              <Tooltip label="New folder">
                <ActionIcon variant="subtle" color="gray" size="sm" aria-label="New folder" onClick={() => setNaming({ inside: null })}>
                  <IconFolderPlus size={15} />
                </ActionIcon>
              </Tooltip>,
            )}
            {newFolder(null, 0)}
            {foldersIn(null, folders, held, sort).map((f) => folderRow(f, 0))}
            <SidebarTags open={open} onOpen={onOpen} right={right} />
          </>
        )}
      </div>

      {/* The window's 68px bottom row, where the Sessions / Files switch stands: the same line over it, the same height. */}
      <SpendRow />
      {right.node}
    </div>
  );
}

/** While the library is read, or could not be. */
export function LibraryWait({ error }: { error: string | null }) {
  const [busy, setBusy] = useState(false);
  if (!error)
    return (
      <Group justify="center" pt="xl">
        <Loader size={16} color="gray" />
      </Group>
    );
  return (
    <Stack align="center" gap={8} pt="lg" px="sm">
      <Text size="xs" c="dimmed" ta="center">
        The assets could not be loaded: {error}
      </Text>
      <Button
        size="compact-xs"
        variant="default"
        loading={busy}
        onClick={() => {
          setBusy(true);
          void loadGenLibrary()
            .catch(() => {})
            .finally(() => setBusy(false));
        }}
      >
        Try again
      </Button>
    </Stack>
  );
}
