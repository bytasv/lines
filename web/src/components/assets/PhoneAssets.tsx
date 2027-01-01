import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Center, Group, Menu, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconCircleCheck, IconDots, IconFolder, IconFolderPlus, IconPhoto, IconSearch, IconStarFilled, IconUpload, IconX } from '@tabler/icons-react';
import { genEnded, type AssetFolderInfo, type AssetInfo, type GenJobInfo } from '@lines/shared';
import { byFolder, bySort, folderPath, foldersIn, hasTags, inPlace, KIND_FILTERS, matchesQuery, type AssetSort, type KindFilter } from '../../lib/assets';
import { library, pickUpload, useAsset, useAssetsEnabled, useGenStore, viewAsset } from '../../lib/gen';
import { canUpload } from '../../lib/genApi';
import { useStore } from '../../store';
import { PHONE_PALETTE, PhoneBar, PhoneIconButton, PhoneNotice } from '../PhoneBar';
import { PillSwitch } from '../PillSwitch';
import { kindPills } from '../gen/KindGlyph';
import { AssetFace, genProgress, KindBadge, MakingFace, useTicking, Waveform } from '../gen/media';
import { LibraryWait, spendWords } from './AssetBrowser';
import { useSeenRuns } from './RailAssets';
import { FolderMenuItems, isIds, isKind, isSort, runningJobs, useKept } from './shared';
import { SortItems } from './SortMenu';
import { TagFilter } from './Tags';
import phone from '../Phone.module.css';

/*
 * Assets on a phone. The rail's icon is a row under the machines; what it opens stands on
 * the layer a machine's sessions stand on, as on a desktop it takes the sidebar. Folders
 * are sections, as projects are, and hold pictures instead of rows: that is what one is
 * found by. A tap opens one full screen (PhoneAssetViewer).
 */

/** Under the machines, as one of them stands. */
export function AssetsRow() {
  const enabled = useAssetsEnabled();
  const count = useGenStore((s) => s.assets.length);
  const running = useGenStore((s) => Object.values(s.jobs).filter((j) => !genEnded(j.state)).length);
  const selected = useStore((s) => s.assetsOpen);
  if (!enabled) return null;
  return (
    <UnstyledButton
      className={`${phone.row} ${phone.assetsRow}`}
      data-selected={selected || undefined}
      aria-current={selected || undefined}
      onClick={() => {
        const app = useStore.getState();
        app.setAssetsOpen(true);
        app.setPhoneView('sessions');
      }}
    >
      <span className={`lines-rail-button ${phone.chip}`}>
        <IconPhoto size={17} />
      </span>
      <span className={phone.rowText}>
        <span className={phone.rowName}>Assets</span>
        <span className={phone.rowMeta}>
          {running > 0 && `${running} generating · `}
          {count} asset{count === 1 ? '' : 's'}
        </span>
      </span>
    </UnstyledButton>
  );
}

function Tile({ asset, onOpen }: { asset: AssetInfo; onOpen: () => void }) {
  // Four of a run differ by their number alone: that is never what is cut off.
  const [, name, number] = /^(.*?)(-\d+)?$/.exec(asset.name) ?? [];
  return (
    <UnstyledButton className="lines-gen-pt" aria-label={asset.name} onClick={onOpen}>
      <span className="lines-gen-pt-face" data-sound={asset.kind === 'audio' || undefined}>
        {asset.kind === 'audio' ? <Waveform peaks={asset.peaks} bars={15} height={30} /> : <AssetFace asset={asset} />}
        <KindBadge asset={asset} />
        {asset.starred && (
          <span className="lines-gen-tile-star">
            <IconStarFilled size={12} />
          </span>
        )}
      </span>
      <span className="lines-gen-pt-name">
        <span>{name}</span>
        {number}
      </span>
    </UnstyledButton>
  );
}

/** Still being made, where it will be: a tap goes to the session it is made in. */
function MakingTile({ job }: { job: GenJobInfo }) {
  const from = useAsset(job.draft.refs[0]?.id);
  const progress = job.state === 'running' ? genProgress(job.startedAt ?? job.createdAt, job.view.seconds) : 0;
  const sound = job.view.kind === 'audio';
  return (
    <UnstyledButton className="lines-gen-pt" aria-label="Generating" onClick={() => job.sessionId && useStore.getState().showSession(job.sessionId, { asSession: true })}>
      <span className="lines-gen-pt-face" data-sound={sound || undefined}>
        {sound ? (
          <Waveform played={progress} bars={15} height={30} />
        ) : (
          <MakingFace kind={job.view.kind} progress={progress} from={from} />
        )}
      </span>
      <span className="lines-gen-pt-name">{job.state === 'running' ? `${Math.round(progress * 100)}%` : 'Queued'}</span>
    </UnstyledButton>
  );
}

type Shown = 'all' | 'starred' | 'uploads';
const SHOWN: { value: Shown; label: string }[] = [
  { value: 'all', label: 'All assets' },
  { value: 'starred', label: 'Starred' },
  { value: 'uploads', label: 'Uploads' },
];

/** The middle layer while Assets is what was picked under it. */
export function PhoneAssets({ alone }: { /** Without the app's layers around it: the machine is off. */ alone?: boolean }) {
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const access = useGenStore((s) => s.access);
  const loaded = useGenStore((s) => s.libraryLoaded);
  const error = useGenStore((s) => s.libraryError);
  const jobs = useGenStore((s) => s.jobs);
  const at = useStore((s) => s.assetsAt);
  const inFront = useStore((s) => alone || s.phoneView === 'sessions');
  const running = useMemo(() => runningJobs(jobs), [jobs]);
  useTicking(running.length > 0 && inFront);
  useSeenRuns(inFront);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useKept<KindFilter>('lines.assetKind', 'all', isKind);
  const [sort, setSort] = useKept<AssetSort>('lines.assetSort', 'new', isSort);
  const [shown, setShown] = useState<Shown>('all');
  const [tags, setTags] = useState<string[]>([]);
  const [foldedIds, setFoldedIds] = useKept<string[]>('lines.assetFolded', [], isIds);
  const folded = useMemo(() => new Set(foldedIds), [foldedIds]);
  const [menu, setMenu] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ id: string } | { inside: string | null } | null>(null);
  const list = useRef<HTMLDivElement>(null);

  // Come to a folder, from a run's card.
  useLayoutEffect(() => {
    if (!at?.folder) return;
    setQuery('');
    setKind('all');
    setShown('all');
    setTags([]);
    setFoldedIds((s) => s.filter((id) => id !== at.folder));
    const frame = requestAnimationFrame(() => {
      const view = list.current;
      const section = view?.querySelector<HTMLElement>(`[data-folder="${CSS.escape(at.folder!)}"]`);
      if (view && section) view.scrollTop = section.offsetTop - view.offsetTop - 8;
    });
    return () => cancelAnimationFrame(frame);
  }, [at?.seq, at?.folder]);

  const fold = (id: string) =>
    setFoldedIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const sorted = useMemo(() => [...assets].sort(bySort(sort)), [assets, sort]);
  const held = useMemo(() => byFolder(sorted), [sorted]);
  const filtering = !!query.trim() || kind !== 'all' || shown !== 'all' || tags.length > 0;
  const found = sorted.filter(inPlace(shown, folders)).filter((a) => (kind === 'all' || a.kind === kind) && hasTags(a, tags) && matchesQuery(a, query));

  const grid = (items: AssetInfo[]) => {
    const among = items.map((a) => a.id);
    return (
      <div className="lines-gen-pgrid">
        {items.map((a) => (
          <Tile key={a.id} asset={a} onOpen={() => viewAsset(a.id, among)} />
        ))}
      </div>
    );
  };
  const nameField = (initial: string, save: (name: string) => void) => (
    <input
      className="lines-gen-pname"
      autoFocus
      defaultValue={initial}
      placeholder="Folder name"
      aria-label="Folder name"
      enterKeyHint="done"
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        const name = e.currentTarget.value.trim();
        if (name && name !== initial) save(name);
        setNaming(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
    />
  );
  const newFolder = (inside: string | null) =>
    naming && 'inside' in naming && naming.inside === inside ? (
      <div className="lines-project" key={`new ${inside}`}>
        <div className="lines-project-header">
          <span className="lines-project-icon">
            <IconFolder size={14} />
          </span>
          {nameField('', (name) => void library.addFolder(name, inside))}
        </div>
      </div>
    ) : null;

  /** As a project stands among the sessions: a tap on its header folds it, its ⋯ is always there. */
  const section = (f: AssetFolderInfo): ReactNode => {
    const items = held.get(f.id) ?? [];
    const inside = foldersIn(f.id, folders, held, sort);
    const shut = folded.has(f.id);
    const parent = !f.session && folders.find((x) => x.id === f.parent);
    return [
      <div key={f.id} className="lines-project" data-folder={f.id}>
        <div className="lines-project-header" role="button" tabIndex={0} aria-expanded={!shut} aria-label={folderPath(folders, f.id)} onClick={() => fold(f.id)}>
          <span className="lines-project-icon">
            <IconFolder size={14} />
          </span>
          {naming && 'id' in naming && naming.id === f.id ? (
            nameField(f.name, (name) => void library.renameFolder(f.id, name))
          ) : (
            <Text fz={13} fw={600} truncate style={{ flex: 1, minWidth: 0 }}>
              {parent && (
                <Text span inherit fw={500} c="dimmed">
                  {parent.name} ›{' '}
                </Text>
              )}
              {f.name}
            </Text>
          )}
          {shut && items.length > 0 && (
            <Text fz={10} c="dimmed">
              {items.length}
            </Text>
          )}
          <Group className="lines-project-actions" data-open={menu === f.id || undefined} gap={2} wrap="nowrap" onClick={(e) => e.stopPropagation()}>
            <Menu position="bottom-end" width={210} returnFocus={false} opened={menu === f.id} onChange={(o) => setMenu(o ? f.id : null)}>
              <Menu.Target>
                <ActionIcon size={32} variant="subtle" color="gray" aria-label={`${f.name} actions`}>
                  <IconDots size={16} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <FolderMenuItems folder={f} onRename={() => setNaming({ id: f.id })} onNewInside={() => setNaming({ inside: f.id })} />
              </Menu.Dropdown>
            </Menu>
          </Group>
          <Center className="lines-project-chevron" w={20} c="dimmed" style={{ flex: '0 0 20px' }}>
            <IconChevronDown size={12} stroke={2.4} style={{ transform: shut ? 'rotate(-90deg)' : undefined, transition: 'transform 120ms' }} />
          </Center>
        </div>
        {!shut && (items.length > 0 ? grid(items) : !inside.length && <div className="lines-gen-pempty">Nothing here yet</div>)}
      </div>,
      newFolder(f.id),
      inside.map(section),
    ];
  };

  const top = foldersIn(null, folders, held, sort);
  const made = top.find((f) => f.generations);
  const bySession = made ? foldersIn(made.id, folders, held, sort) : [];
  const own = top.filter((f) => f !== made);
  const uploads = sorted.filter((a) => !a.folder);
  const check = (on: boolean) => (on ? <IconCircleCheck size={14} /> : undefined);
  return (
    <>
      {/* What a desktop has at the foot of the list. How many there are is said one layer down. */}
      <PhoneBar
        corner={!alone}
        up={alone ? undefined : { label: 'Assets. Back to the machines', go: () => useStore.getState().setPhoneView('machines') }}
        title="Assets"
        meta={access?.enabled ? `${spendWords(access.spentUsd, access.capUsd)} this month` : undefined}
      >
        {canUpload() && (
          <PhoneIconButton label="Upload" onClick={() => pickUpload(null)}>
            <IconUpload size={18} />
          </PhoneIconButton>
        )}
        <Menu position="bottom-end" width={200} returnFocus={false}>
          <Menu.Target>
            <PhoneIconButton label="Sort, filter and folders">
              <IconDots size={18} />
            </PhoneIconButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={() => (setQuery(''), setKind('all'), setShown('all'), setTags([]), setNaming({ inside: null }))}>
              New folder
            </Menu.Item>
            <Menu.Divider />
            <Menu.Label>Show</Menu.Label>
            {SHOWN.map((o) => (
              <Menu.Item key={o.value} rightSection={check(shown === o.value)} onClick={() => setShown(o.value)}>
                {o.label}
              </Menu.Item>
            ))}
            <Menu.Divider />
            <SortItems sort={sort} onChange={setSort} check={check} />
          </Menu.Dropdown>
        </Menu>
      </PhoneBar>
      <PhoneNotice />
      <div className={`${PHONE_PALETTE} lines-gen-pscopes`}>
        <PillSwitch fullWidth aria-label="Asset type" value={kind} onChange={setKind} items={kindPills(KIND_FILTERS)} />
      </div>
      <div ref={list} className={`${PHONE_PALETTE} ${phone.scroll} ${phone.sessions} ${phone.assets}`} data-testid="phone-assets">
        {!loaded ? (
          <LibraryWait error={error} />
        ) : filtering ? (
          <>
            <div className={phone.label}>
              {found.length} {shown === 'all' ? `asset${found.length === 1 ? '' : 's'}` : SHOWN.find((o) => o.value === shown)!.label.toLowerCase()}
            </div>
            {found.length > 0 ? grid(found) : <p className={phone.none}>Nothing matches</p>}
          </>
        ) : (
          <>
            {running.length > 0 && (
              <>
                <div className={phone.label}>Generating</div>
                <div className="lines-gen-pgrid">
                  {running.flatMap((j) => Array.from({ length: j.view.count }, (_, i) => <MakingTile key={`${j.id}-${i}`} job={j} />))}
                </div>
              </>
            )}
            {made && (bySession.length > 0 || held.has(made.id)) && (
              <>
                <div className={phone.label} data-folder={made.id}>
                  {made.name}
                </div>
                {held.has(made.id) && grid(held.get(made.id)!)}
                {bySession.map(section)}
              </>
            )}
            {own.length > 0 && <div className={phone.label}>Folders</div>}
            {newFolder(null)}
            {own.map(section)}
            {uploads.length > 0 && (
              <>
                <div className={phone.label}>Uploads</div>
                {grid(uploads)}
              </>
            )}
            {!assets.length && !folders.length && !running.length && <p className={phone.none}>Nothing here yet</p>}
          </>
        )}
      </div>
      <div className={`${PHONE_PALETTE} ${phone.dock}`}>
        <div className={phone.field}>
          <IconSearch size={16} style={{ flex: 'none' }} />
          <input
            className={phone.input}
            value={query}
            placeholder="Search assets"
            aria-label="Search assets"
            enterKeyHint="search"
            autoComplete="off"
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
          />
          {query && (
            <PhoneIconButton label="Clear search" onClick={() => setQuery('')}>
              <IconX size={16} />
            </PhoneIconButton>
          )}
          <TagFilter assets={assets} value={tags} onChange={setTags} size={32} />
        </div>
      </div>
    </>
  );
}
