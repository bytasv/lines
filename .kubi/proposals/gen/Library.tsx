import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActionIcon, Button, Group, Menu, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconAdjustmentsHorizontal,
  IconDots,
  IconDownload,
  IconFolder,
  IconFolderPlus,
  IconPhoto,
  IconPhotoEdit,
  IconPlayerPlayFilled,
  IconSearch,
  IconSparkles,
  IconStack2,
  IconStar,
  IconStarFilled,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-react';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import { Scene, Waveform } from './art';
import { describe, folderPath, formatDuration, modelById, usd, type Folder } from './catalog';
import { AudioRow, progressOf, useTicking, type Asset, type Run, type RunActions } from './RunCard';
import { QuietSelect } from './ui';

/*
 * Gen AI proposal (design only): the asset library, opened from the rail over
 * the session. Folders left, grid, detail right. A picture goes back to the
 * composer from here; tiles drag onto folders.
 */

export interface LibraryActions {
  move: (id: string, folder: string | null) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  addFolder: (name: string) => string;
  upload: () => void;
}

type Place = 'all' | 'generated' | 'uploads' | 'starred' | (string & {});

const LIBRARY_CSS = `
.gx-lib { display: grid; grid-template-rows: auto 1fr; height: 100%; }
.gx-lib-head { display: flex; align-items: center; gap: 10px; height: 49px; padding: 0 12px 0 16px; border-bottom: 1px solid var(--lines-hairline); }
.gx-lib-body { display: grid; grid-template-columns: 196px minmax(0, 1fr); min-height: 0; }
.gx-lib-body[data-detail] { grid-template-columns: 196px minmax(0, 1fr) 288px; }
.gx-lib-side { display: flex; flex-direction: column; gap: 1px; padding: 12px 8px; border-right: 1px solid var(--lines-hairline); min-height: 0; overflow-y: auto; }
.gx-lib-side .gx-place { display: flex; align-items: center; gap: 8px; width: 100%; height: 29px; padding: 0 8px; border-radius: 6px; font-size: 12.5px; line-height: 16px; color: var(--mantine-color-text); }
.gx-lib-side .gx-place svg { color: var(--mantine-color-dimmed); flex-shrink: 0; }
.gx-lib-side .gx-place:hover { background: var(--lines-hover); }
.gx-lib-side .gx-place[data-active] { background: var(--lines-selected); }
.gx-lib-side .gx-place[data-over] { box-shadow: inset 0 0 0 1px var(--mantine-color-dimmed); background: var(--lines-hover); }
.gx-lib-side .gx-place > span:nth-of-type(1) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gx-lib-side .gx-place > span:nth-of-type(2) { font-size: 11px; color: var(--mantine-color-dimmed); font-variant-numeric: tabular-nums; }
.gx-side-title { display: flex; align-items: center; justify-content: space-between; height: 26px; margin-top: 12px; padding: 0 4px 0 8px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.5px; text-transform: uppercase; color: var(--mantine-color-dimmed); }
.gx-lib-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.gx-lib-tools { display: flex; align-items: center; gap: 8px; padding: 12px 16px 10px; }
.gx-grid { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(158px, 1fr)); gap: 14px 12px; align-content: start; padding: 4px 16px 20px; }
.gx-asset { min-width: 0; border-radius: 8px; outline: none; }
.gx-thumb { position: relative; aspect-ratio: 4 / 3; border-radius: 8px; overflow: hidden; background: var(--mantine-color-dark-6); cursor: pointer; }
.gx-asset[data-selected] .gx-thumb { box-shadow: 0 0 0 2px var(--lines-card), 0 0 0 4px var(--mantine-color-text); }
.gx-asset:focus-visible .gx-thumb { box-shadow: 0 0 0 2px var(--lines-card), 0 0 0 4px var(--mantine-color-dimmed); }
.gx-asset-name { display: block; margin-top: 7px; font-size: 12px; line-height: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gx-asset-meta { display: block; margin-top: 1px; font-size: 11px; line-height: 14px; color: var(--mantine-color-dimmed); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
.gx-detail { display: flex; flex-direction: column; gap: 14px; padding: 14px; border-left: 1px solid var(--lines-hairline); min-height: 0; overflow-y: auto; }
.gx-facts { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; font-size: 12px; line-height: 16px; }
.gx-facts dt { color: var(--mantine-color-dimmed); }
.gx-facts dd { margin: 0; text-align: right; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.gx-name { border: 0; padding: 3px 6px; margin: -3px -6px; border-radius: 5px; background: transparent; color: var(--mantine-color-text); font: inherit; font-size: 13.5px; font-weight: 600; outline: none; flex: 1; min-width: 0; }
.gx-name:hover { background: var(--lines-hover); }
.gx-name:focus { background: var(--lines-selected); }
`;

const MONTH = { spent: 18.4, cap: 50 };

export function Library({
  assets,
  folders,
  runs,
  spent,
  selected,
  onSelect,
  onClose,
  actions,
  library,
}: {
  assets: Asset[];
  folders: Folder[];
  runs: Run[];
  /** Spent in this session, on top of the month so far. */
  spent: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
  actions: RunActions;
  library: LibraryActions;
}) {
  const [place, setPlace] = useState<Place>('all');
  const [kind, setKind] = useState<'all' | Asset['kind']>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('new');
  const [over, setOver] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const running = runs.filter((r) => r.state === 'running');
  useTicking(running.length > 0, 150);

  // Opened on an asset (from a result): show the folder it is in.
  useEffect(() => {
    const a = assets.find((x) => x.id === selected);
    if (a && !inPlace(a, place, folders)) setPlace(a.folder ?? 'all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return assets
      .filter((a) => inPlace(a, place, folders) && (kind === 'all' || a.kind === kind))
      .filter((a) => {
        const text = `${a.name} ${a.config?.prompt ?? ''} ${a.config ? modelById(a.config.modelId).name : 'upload'}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => (sort === 'cost' ? (b.cost ?? 0) - (a.cost ?? 0) : sort === 'old' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt));
  }, [assets, folders, place, kind, query, sort]);

  const detail = assets.find((a) => a.id === selected);
  const count = (p: Place) => assets.filter((a) => inPlace(a, p, folders)).length;
  const month = MONTH.spent + spent;

  /** Another place: the detail stays only for an asset that is in it too. */
  const go = (to: Place) => {
    setPlace(to);
    if (detail && !inPlace(detail, to, folders)) onSelect(null);
  };

  const row = (id: Place, icon: ReactNode, name: string, indent = 0, drop?: string | null) => (
    <UnstyledButton
      key={id}
      className="gx-place"
      data-active={place === id || undefined}
      data-over={over === id || undefined}
      style={{ paddingLeft: 8 + indent * 14 }}
      onClick={() => go(id)}
      onDragOver={drop === undefined ? undefined : (e) => (e.preventDefault(), over !== id && setOver(id))}
      onDragLeave={() => setOver((o) => (o === id ? null : o))}
      onDrop={
        drop === undefined
          ? undefined
          : (e) => {
              e.preventDefault();
              library.move(e.dataTransfer.getData('text/plain'), drop);
              setOver(null);
            }
      }
    >
      {icon}
      <span>{name}</span>
      <span>{count(id) || ''}</span>
    </UnstyledButton>
  );
  const nest = (parent?: string, depth = 0): ReactNode[] =>
    folders
      .filter((f) => f.parent === parent)
      .flatMap((f) => [row(f.id, <IconFolder size={14} />, f.name, depth, f.id), ...nest(f.id, depth + 1)]);

  const title =
    { all: 'All assets', generated: 'Generated', uploads: 'Uploads', starred: 'Starred' }[place as string] ?? folderPath(folders, place);

  return (
    <div className="gx-lib" data-testid="library">
      <style>{LIBRARY_CSS}</style>
      <div className="gx-lib-head">
        <Text size="sm" fw={600}>
          Assets
        </Text>
        <div style={{ flex: 1 }} />
        <Button size="compact-xs" variant="default" leftSection={<IconUpload size={13} />} onClick={library.upload}>
          Upload
        </Button>
        <Tooltip label="Back to the session">
          <ActionIcon variant="subtle" color="gray" aria-label="Close Assets" onClick={onClose}>
            <IconX size={16} />
          </ActionIcon>
        </Tooltip>
      </div>
      <div className="gx-lib-body" data-detail={detail ? true : undefined}>
        <div className="gx-lib-side">
          {row('all', <IconStack2 size={14} />, 'All assets', 0, null)}
          {row('generated', <IconSparkles size={14} />, 'Generated')}
          {row('uploads', <IconUpload size={14} />, 'Uploads')}
          {row('starred', <IconStar size={14} />, 'Starred')}
          <div className="gx-side-title">
            Folders
            <Tooltip label="New folder">
              <ActionIcon variant="subtle" color="gray" size={22} aria-label="New folder" onClick={() => setNaming('')}>
                <IconFolderPlus size={14} />
              </ActionIcon>
            </Tooltip>
          </div>
          {nest()}
          {naming !== null && (
            <TextInput
              size="xs"
              autoFocus
              value={naming}
              placeholder="Folder name"
              aria-label="Folder name"
              leftSection={<IconFolder size={14} />}
              onChange={(e) => setNaming(e.currentTarget.value)}
              onBlur={() => setNaming(null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setNaming(null);
                if (e.key !== 'Enter' || !naming.trim()) return;
                setPlace(library.addFolder(naming.trim()));
                onSelect(null);
                setNaming(null);
              }}
            />
          )}
          <div style={{ flex: 1 }} />
          <div style={{ padding: '12px 8px 2px' }}>
            <Group justify="space-between" gap={4}>
              <Text size="xs" c="dimmed">
                This month
              </Text>
              <Text size="xs" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {usd(month)} of ${MONTH.cap}
              </Text>
            </Group>
            <div style={{ height: 3, marginTop: 7, borderRadius: 2, background: 'var(--lines-selected)' }}>
              <div style={{ width: `${Math.min(100, (month / MONTH.cap) * 100)}%`, height: '100%', borderRadius: 2, background: 'var(--mantine-color-dimmed)', transition: 'width 300ms ease' }} />
            </div>
          </div>
        </div>

        <div className="gx-lib-main">
          <div className="gx-lib-tools">
            <TextInput
              size="xs"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              placeholder={`Search ${title.toLowerCase()}`}
              aria-label="Search assets"
              leftSection={<IconSearch size={14} />}
              style={{ flex: 1, minWidth: 90 }}
            />
            <PillSwitch
              aria-label="Asset type"
              value={kind}
              onChange={setKind}
              items={[
                { value: 'all', label: 'All' },
                { value: 'image', label: 'Images' },
                { value: 'video', label: 'Video' },
                { value: 'audio', label: 'Audio' },
              ]}
            />
            <QuietSelect
              title="Sort"
              value={sort}
              onChange={setSort}
              position="bottom-end"
              options={[
                { value: 'new', label: 'Newest' },
                { value: 'old', label: 'Oldest' },
                { value: 'cost', label: 'Most expensive' },
              ]}
            />
          </div>
          <div className="gx-grid" onClick={(e) => e.target === e.currentTarget && onSelect(null)}>
            {(place === 'all' || place === 'generated') &&
              kind === 'all' &&
              !query &&
              running.flatMap((r) =>
                r.arts.map((art, i) => {
                  const p = progressOf(r);
                  const audio = modelById(r.config.modelId).kind === 'audio';
                  return (
                    <div key={`${r.id}-${i}`} className="gx-asset">
                      <div className="gx-thumb" style={{ cursor: 'default' }}>
                        {audio ? (
                          <div style={{ padding: 16, height: '100%', display: 'flex', alignItems: 'center' }}>
                            <Waveform seed={art.seed} played={p} bars={26} />
                          </div>
                        ) : (
                          <div style={{ position: 'absolute', inset: -20, filter: `blur(${16 * (1 - p) + 3}px) saturate(0.6) brightness(0.7)` }}>
                            <Scene art={art} />
                          </div>
                        )}
                        <span className="gx-bar">
                          <span style={{ width: `${p * 100}%` }} />
                        </span>
                      </div>
                      <span className="gx-asset-name">Generating…</span>
                      <span className="gx-asset-meta">{modelById(r.config.modelId).name}</span>
                    </div>
                  );
                }),
              )}
            {shown.map((a) => (
              <div
                key={a.id}
                className="gx-asset"
                data-selected={a.id === selected || undefined}
                role="button"
                tabIndex={0}
                aria-label={a.name}
                draggable
                onDragStart={(e) => e.dataTransfer.setData('text/plain', a.id)}
                onClick={() => onSelect(a.id)}
                onDoubleClick={() => actions.view(a.id)}
                onKeyDown={(e) => e.key === 'Enter' && onSelect(a.id)}
              >
                <div className="gx-thumb">
                  {a.kind === 'audio' ? (
                    <div style={{ padding: 16, height: '100%', display: 'flex', alignItems: 'center' }}>
                      <Waveform seed={a.art.seed} bars={26} />
                    </div>
                  ) : (
                    <Scene art={a.art} />
                  )}
                  {a.seconds !== undefined && <span className="gx-tile-badge">{formatDuration(a.seconds)}</span>}
                  {a.starred && (
                    <span className="gx-tile-star">
                      <IconStarFilled size={12} />
                    </span>
                  )}
                </div>
                <span className="gx-asset-name">{a.name}</span>
                <span className="gx-asset-meta">{a.config ? `${modelById(a.config.modelId).name}${a.cost ? ` · ${usd(a.cost)}` : ''}` : 'Upload'}</span>
              </div>
            ))}
            {shown.length === 0 && running.length === 0 && (
              <div style={{ gridColumn: '1 / -1', padding: '72px 0', textAlign: 'center' }}>
                <Text size="sm" c="dimmed">
                  {query ? `Nothing here matches “${query}”.` : `Nothing in ${title} yet. Drag an asset onto the folder, or save a generation to it.`}
                </Text>
              </div>
            )}
          </div>
        </div>

        {detail && (
          <Detail key={detail.id} asset={detail} folders={folders} actions={actions} library={library} onClose={() => onSelect(null)} />
        )}
      </div>
    </div>
  );
}

function inPlace(a: Asset, place: Place, folders: Folder[]): boolean {
  if (place === 'all') return true;
  if (place === 'generated') return !!a.config;
  if (place === 'uploads') return !a.config;
  if (place === 'starred') return !!a.starred;
  return a.folder === place || folders.some((f) => f.parent === place && f.id === a.folder);
}

function Detail({ asset, folders, actions, library, onClose }: { asset: Asset; folders: Folder[]; actions: RunActions; library: LibraryActions; onClose: () => void }) {
  const [name, setName] = useState(asset.name);
  const model = asset.config && modelById(asset.config.modelId);
  const image = asset.kind === 'image';
  const save = () => (name.trim() ? library.rename(asset.id, name.trim()) : setName(asset.name));
  return (
    <div className="gx-detail" data-testid="asset-detail">
      {asset.kind === 'audio' ? (
        <div style={{ padding: '18px 0 6px' }}>
          <AudioRow seed={asset.art.seed} seconds={asset.seconds ?? 10} compact />
        </div>
      ) : (
        <UnstyledButton
          aria-label="Open large"
          onClick={() => actions.view(asset.id)}
          style={{ borderRadius: 8, overflow: 'hidden', aspectRatio: String(Math.max(asset.ratio, 0.8)), flexShrink: 0, cursor: 'zoom-in' }}
        >
          <Scene art={asset.art} />
        </UnstyledButton>
      )}
      <Group gap={2} wrap="nowrap">
        <input
          className="gx-name"
          value={name}
          aria-label="Asset name"
          spellCheck={false}
          onChange={(e) => setName(e.currentTarget.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <Tooltip label={asset.starred ? 'Unstar' : 'Star'}>
          <ActionIcon variant="subtle" color="gray" size="sm" aria-label={asset.starred ? 'Unstar' : 'Star'} onClick={() => actions.star(asset.id)}>
            {asset.starred ? <IconStarFilled size={14} /> : <IconStar size={14} />}
          </ActionIcon>
        </Tooltip>
        <Menu position="bottom-end" width={170}>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" size="sm" aria-label="More">
              <IconDots size={15} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconDownload size={14} />}>Download</Menu.Item>
            <Menu.Item
              leftSection={<IconTrash size={14} />}
              color="red"
              onClick={() => {
                onClose();
                library.remove(asset.id);
              }}
            >
              Delete
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>

      {image && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
          <Button size="xs" px={0} onClick={() => actions.use(asset, 'reference')} leftSection={<IconPhoto size={13} />}>
            Use
          </Button>
          <Button size="xs" px={0} variant="default" onClick={() => actions.use(asset, 'edit')} leftSection={<IconPhotoEdit size={13} />}>
            Edit
          </Button>
          <Button size="xs" px={0} variant="default" onClick={() => actions.use(asset, 'animate')} leftSection={<IconPlayerPlayFilled size={11} />}>
            Animate
          </Button>
        </div>
      )}
      {asset.config && (
        <Button size="xs" variant="default" onClick={() => actions.edit(asset.config!)} leftSection={<IconAdjustmentsHorizontal size={13} />}>
          Reuse prompt and settings
        </Button>
      )}

      {asset.config?.prompt && (
        <div>
          <Text size="xs" c="dimmed" mb={4}>
            Prompt
          </Text>
          <Text size="sm" style={{ lineHeight: 1.5 }}>
            {asset.config.prompt}
          </Text>
        </div>
      )}
      <dl className="gx-facts" style={{ margin: 0 }}>
        {model && (
          <>
            <dt>Model</dt>
            <dd>{model.name}</dd>
            {describe(model, { ...asset.config!.values, ...(asset.config!.values.count ? { count: '1' } : {}) }) && (
              <>
                <dt>Settings</dt>
                <dd>{describe(model, { ...asset.config!.values, ...(asset.config!.values.count ? { count: '1' } : {}) }).replace(/^1 image( · )?/, '')}</dd>
              </>
            )}
            <dt>Cost</dt>
            <dd style={{ fontVariantNumeric: 'tabular-nums' }}>{usd(asset.cost ?? 0)}</dd>
          </>
        )}
        <dt>Added</dt>
        <dd>{when(asset.createdAt)}</dd>
        <dt style={{ alignSelf: 'center' }}>Folder</dt>
        <dd style={{ display: 'flex', justifyContent: 'flex-end', marginRight: -8 }}>
          <QuietSelect
            title="Move to"
            value={asset.folder ?? ''}
            onChange={(v) => library.move(asset.id, v || null)}
            position="bottom-end"
            options={[{ value: '', label: 'No folder' }, ...folders.map((f) => ({ value: f.id, label: folderPath(folders, f.id) }))]}
          />
        </dd>
      </dl>
    </div>
  );
}

function when(ts: number) {
  const minutes = Math.round((Date.now() - ts) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}
