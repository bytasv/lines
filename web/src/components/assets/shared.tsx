import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ActionIcon, Group, Menu, Stack, Text, Tooltip } from '@mantine/core';
import {
  IconArrowUpRight,
  IconBrowserPlus,
  IconCheck,
  IconCopy,
  IconCube,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconFolder,
  IconFolderPlus,
  IconFolderSymlink,
  IconHourglass,
  IconPencil,
  IconPhoto,
  IconPhotoPlus,
  IconPlayerPlayFilled,
  IconSparkles,
  IconStack2,
  IconStar,
  IconStarOff,
  IconTag,
  IconTextCaption,
  IconTrash,
  IconUpload,
  IconVolume,
  IconWand,
  IconX,
} from '@tabler/icons-react';
import { cleanTag, genEnded, genUsd, type AssetFolderInfo, type AssetInfo, type GenJobInfo, type TagInfo } from '@lines/shared';
import { byFolder, folderPath, foldersIn, GOING, inPlace, isAssetSort, isList, isPicture, KIND_FILTERS, placeName, placeOf, runOf, tagAt, type AssetSort, type KindFilter } from '../../lib/assets';
import { library, pickUpload, useGenStore, type AssetUse } from '../../lib/gen';
import { canUpload } from '../../lib/genApi';
import { ASSET_TAB_PREFIX, assetTabTarget, FOLDER_TAB_PREFIX, isAssetTab, type AssetTabHow } from '../../lib/sessionTabs';
import { useStore } from '../../store';
import { ConfirmModal } from '../ConfirmModal';
import { AssetFace } from '../gen/media';
import '../gen/gen.css';
import './assets.css';

/*
 * What the asset library's surfaces share: the browser in the sidebar, the folder and
 * asset tabs, a phone's layer, and the library shown while the machine is off.
 */

/** A folder's or an asset's tab, by its id (lib/sessionTabs.ts). */
export type LibraryRef = string;
export const folderRef = (place: string): LibraryRef => FOLDER_TAB_PREFIX + place;
export const assetRef = (id: string): LibraryRef => ASSET_TAB_PREFIX + id;

/** Opens a tab. `from`: the one it was opened from, which stays. */
export type OpenLibraryTab = (ref: LibraryRef, how?: AssetTabHow, from?: LibraryRef) => void;

/** What a surface does with an asset where there is a session to take it into; null where there is none. */
export type UseAsset = ((asset: AssetInfo, how: AssetUse) => void) | null;

/** The name a tab goes by; null once what it shows is gone. */
export function libraryName(ref: LibraryRef, assets: readonly AssetInfo[], folders: readonly AssetFolderInfo[], tags: readonly TagInfo[]): string | null {
  const id = assetTabTarget(ref);
  return ref.startsWith(FOLDER_TAB_PREFIX) ? placeName(id, folders, tags) : (assets.find((a) => a.id === id)?.name ?? null);
}

/** Opens in the app's own strip. */
export const openLibraryTab: OpenLibraryTab = (ref, how = 'preview', from) => {
  const { assets, folders, tags } = useGenStore.getState();
  const id = assetTabTarget(ref);
  const name = libraryName(ref, assets, folders, tags) ?? undefined;
  useStore.getState().openAssetTab(ref.startsWith(FOLDER_TAB_PREFIX) ? { folder: id } : { asset: id }, how, { name, from });
};

export const runningJobs = (jobs: Record<string, GenJobInfo>): GenJobInfo[] =>
  Object.values(jobs)
    .filter((j) => !genEnded(j.state))
    .sort((a, b) => b.createdAt - a.createdAt);

/** State this browser keeps: how the library was left is how it is found again. */
export function useKept<T>(key: string, initial: T, valid: (raw: unknown) => raw is T): [T, (next: T | ((now: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
      return valid(raw) ? raw : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, setValue];
}
export const isIds = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((x) => typeof x === 'string');
export const isSort = (raw: unknown): raw is AssetSort => isAssetSort(raw);
export const isKind = (raw: unknown): raw is KindFilter => KIND_FILTERS.some((o) => o.value === raw);

/** An asset small: in a row, in a tab. */
export function Thumb({ asset, width = 24, height = 24, picked, style }: { asset: AssetInfo; width?: number; height?: number; picked?: boolean; style?: CSSProperties }) {
  return (
    <span className="lines-gen-mini" style={{ width, height, ...style }} aria-hidden>
      {asset.kind === 'audio' ? <IconVolume size={Math.min(13, height)} /> : <AssetFace asset={asset} />}
      {asset.kind === 'video' && height > 16 && (
        <span className="lines-gen-mini-play">
          <IconPlayerPlayFilled size={8} />
        </span>
      )}
      {asset.kind === '3d' && height > 16 && (
        <span className="lines-gen-mini-play">
          <IconCube size={11} />
        </span>
      )}
      {picked && (
        <span className="lines-gen-mini-on">
          <IconCheck size={14} stroke={2.4} />
        </span>
      )}
    </span>
  );
}

/** The folders there are to choose from: the user's own first, then Generations' with the latest first. */
export function useFolderChoices(): { own: AssetFolderInfo[]; made: AssetFolderInfo[] } {
  const folders = useGenStore((s) => s.folders);
  const assets = useGenStore((s) => s.assets);
  return useMemo(() => {
    const held = byFolder(assets);
    const within = (parent: string | null): AssetFolderInfo[] => foldersIn(parent, folders, held).flatMap((f) => [f, ...within(f.id)]);
    const all = within(null);
    const top = all.find((f) => f.generations);
    const own = all.filter((f) => f !== top && !f.session && f.parent !== top?.id);
    return { own, made: all.filter((f) => f !== top && !own.includes(f)) };
  }, [folders, assets]);
}

/** Where assets can be moved to, in a menu: without a drag. */
function MoveItems({ assets, onMoved }: { assets: AssetInfo[]; onMoved?: (folder: string) => void }) {
  const folders = useGenStore((s) => s.folders);
  const choices = useFolderChoices();
  const [own, made] = [choices.own, choices.made].map((list) => list.filter((f) => assets.some((a) => a.folder !== f.id)));
  const out = assets.every((a) => a.folder && !a.made);
  const item = (folder: string | null, name: string) => (
    <Menu.Item
      key={name + folder}
      onClick={() => {
        void library.move(assets.map((a) => a.id), folder);
        if (folder) onMoved?.(folder);
      }}
    >
      {name}
    </Menu.Item>
  );
  return (
    <>
      {out && item(null, 'Uploads')}
      {own.map((f) => item(f.id, folderPath(folders, f.id)))}
      {made.length > 0 && <Menu.Label>Generations</Menu.Label>}
      {made.map((f) => item(f.id, f.name))}
      {!out && !own.length && !made.length && <Menu.Item disabled>No other folder</Menu.Item>}
    </>
  );
}
const MOVE_MENU = { mah: 340, maw: 280, style: { overflowY: 'auto' } } as const;
const MoveSub = (props: { assets: AssetInfo[]; onMoved?: (folder: string) => void }) => (
  <Menu.Sub>
    <Menu.Sub.Target>
      <Menu.Sub.Item leftSection={<IconFolderSymlink size={14} />}>Move to</Menu.Sub.Item>
    </Menu.Sub.Target>
    <Menu.Sub.Dropdown {...MOVE_MENU}>
      <MoveItems {...props} />
    </Menu.Sub.Dropdown>
  </Menu.Sub>
);

/** Asks before several are deleted; null asks nothing. */
export function DeletePicked({ ids, onClose }: { ids: string[] | null; onClose: () => void }) {
  return (
    <ConfirmModal
      opened={!!ids}
      title={`Delete ${ids?.length ?? 0} assets`}
      message="This removes them from Assets and from the sessions they were made in."
      confirmLabel="Delete"
      confirmColor="red"
      // Above the library shown while the machine is off (OfflineAssets).
      zIndex={280}
      onConfirm={() => {
        onClose();
        void library.remove(...ids!);
      }}
      onCancel={onClose}
    />
  );
}

const TagItem = ({ ids }: { ids: string[] }) => (
  <Menu.Item leftSection={<IconTag size={14} />} onClick={() => useGenStore.setState({ tagging: ids })}>
    Tags…
  </Menu.Item>
);

/** What a right click on one of several picked ones offers. */
export function PickedMenuItems({ picked, onDelete }: { picked: AssetInfo[]; onDelete: (ids: string[]) => void }) {
  const ids = picked.map((a) => a.id);
  const starred = picked.every((a) => a.starred);
  return (
    <>
      <Menu.Label>{ids.length} selected</Menu.Label>
      <Menu.Item leftSection={starred ? <IconStarOff size={14} /> : <IconStar size={14} />} onClick={() => void library.star(...ids)}>
        {starred ? 'Unstar' : 'Star'}
      </Menu.Item>
      <MoveSub assets={picked} />
      <TagItem ids={ids} />
      <Menu.Item leftSection={<IconDownload size={14} />} onClick={() => void library.downloadAll(ids)}>
        Download
      </Menu.Item>
      <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={() => onDelete(ids)}>
        Delete
      </Menu.Item>
    </>
  );
}

/** Opening something of the library, at the top of its right-click menu. */
export function OpenItems({ onOpen }: { onOpen: (how: AssetTabHow) => void }) {
  return (
    <>
      <Menu.Item leftSection={<IconArrowUpRight size={14} />} onClick={() => onOpen('preview')}>
        Open
      </Menu.Item>
      <Menu.Item leftSection={<IconBrowserPlus size={14} />} onClick={() => onOpen('background')}>
        Open in new tab
      </Menu.Item>
      <Menu.Divider />
    </>
  );
}

/** What can be done with the picked ones together, where a header has its own buttons otherwise. */
export function PickActions({ picked, onClear }: { picked: AssetInfo[]; onClear: () => void }) {
  const [asking, setAsking] = useState(false);
  const ids = picked.map((a) => a.id);
  const starred = picked.every((a) => a.starred);
  const button = (label: string, icon: ReactNode, onClick?: () => void) => (
    <Tooltip label={label} openDelay={300}>
      {/* Without one, it is the menu's to give. */}
      <ActionIcon variant="subtle" color="gray" size={28} aria-label={label} {...(onClick && { onClick })}>
        {icon}
      </ActionIcon>
    </Tooltip>
  );
  return (
    <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
      <Menu position="bottom-end" returnFocus={false}>
        <Menu.Target>{button('Move to', <IconFolderSymlink size={16} />)}</Menu.Target>
        <Menu.Dropdown {...MOVE_MENU}>
          <MoveItems assets={picked} />
        </Menu.Dropdown>
      </Menu>
      {button('Tags', <IconTag size={16} />, () => useGenStore.setState({ tagging: ids }))}
      {button(starred ? 'Unstar' : 'Star', starred ? <IconStarOff size={16} /> : <IconStar size={16} />, () => void library.star(...ids))}
      {button('Delete', <IconTrash size={16} />, () => (ids.length > 1 ? setAsking(true) : void library.remove(...ids)))}
      {button('Clear selection', <IconX size={16} />, onClear)}
      <DeletePicked ids={asking ? ids : null} onClose={() => setAsking(false)} />
    </Group>
  );
}

/**
 * What can be done with an asset: its row's ⋮, a right click on it or its tab, a phone's ⋯. One
 * menu, as a session has. `rest`: without what stands beside it as buttons.
 */
export function AssetMenuItems({
  asset: a,
  onUse,
  rest,
  onRename,
  onMoved,
}: {
  asset: AssetInfo;
  onUse: UseAsset;
  rest?: boolean;
  onRename: () => void;
  onMoved?: (folder: string) => void;
}) {
  const use = !rest ? onUse : null;
  const prompt = runOf(a)?.draft.prompt;
  return (
    <>
      {use && (a.kind !== '3d' || isPicture(a)) && (
        <>
          <Menu.Item leftSection={<IconPhoto size={14} />} onClick={() => use(a, 'reference')}>
            Use as reference
          </Menu.Item>
          {isPicture(a) && (
            <>
              <Menu.Item leftSection={<IconWand size={14} />} onClick={() => use(a, 'edit')}>
                Edit
              </Menu.Item>
              <Menu.Item leftSection={<IconPlayerPlayFilled size={12} style={{ margin: '0 1px' }} />} onClick={() => use(a, 'animate')}>
                Animate
              </Menu.Item>
            </>
          )}
          <Menu.Divider />
        </>
      )}
      {!rest && (
        <Menu.Item leftSection={a.starred ? <IconStarOff size={14} /> : <IconStar size={14} />} onClick={() => void library.star(a.id)}>
          {a.starred ? 'Unstar' : 'Star'}
        </Menu.Item>
      )}
      <MoveSub assets={[a]} onMoved={onMoved} />
      <TagItem ids={[a.id]} />
      <Menu.Item leftSection={<IconPencil size={14} />} onClick={onRename}>
        Rename
      </Menu.Item>
      {a.kind === 'image' && (
        <Menu.Item leftSection={<IconCopy size={14} />} onClick={() => void library.copyPicture(a.id)}>
          Copy image
        </Menu.Item>
      )}
      {prompt && (
        <Menu.Item leftSection={<IconTextCaption size={14} />} onClick={() => library.copyText(prompt)}>
          Copy prompt
        </Menu.Item>
      )}
      <Menu.Item leftSection={<IconDownload size={14} />} onClick={() => void library.download(a.id)}>
        Download
      </Menu.Item>
      <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={() => void library.remove(a.id)}>
        Delete
      </Menu.Item>
    </>
  );
}

/** To the whole library, to find what should have a tag: a bar over it holds the tag (ResultsBar). */
export function addToTag(tag: TagInfo, onOpen: OpenLibraryTab, from?: LibraryRef): void {
  useGenStore.setState({ adding: tag.id, picked: null });
  onOpen(folderRef('all'), 'preview', from);
}

/** The same for a tag. */
export function TagMenuItems({ tag, onOpen, onRename }: { tag: TagInfo; onOpen: OpenLibraryTab; onRename: () => void }) {
  return (
    <>
      <Menu.Item leftSection={<IconPhotoPlus size={14} />} onClick={() => addToTag(tag, onOpen)}>
        Add assets…
      </Menu.Item>
      <Menu.Item leftSection={<IconPencil size={14} />} onClick={onRename}>
        Rename
      </Menu.Item>
      <Menu.Item leftSection={tag.shown ? <IconEyeOff size={14} /> : <IconEye size={14} />} onClick={() => void library.showTag(tag.id, !tag.shown)}>
        {tag.shown ? 'Hide from sidebar' : 'Show in sidebar'}
      </Menu.Item>
      <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={() => void library.removeTag(tag)}>
        Delete tag
      </Menu.Item>
    </>
  );
}

/** The same for a folder. `onNewInside`: where a new one can be named on the spot. */
export function FolderMenuItems({ folder, onRename, onNewInside, onUploaded }: { folder: AssetFolderInfo; onRename: () => void; onNewInside?: () => void; onUploaded?: () => void }) {
  return (
    <>
      {canUpload() && (
        <Menu.Item leftSection={<IconUpload size={14} />} onClick={() => pickUpload(folder.id, undefined, onUploaded)}>
          Upload here
        </Menu.Item>
      )}
      {!folder.parent && onNewInside && (
        <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={onNewInside}>
          New folder inside
        </Menu.Item>
      )}
      <Menu.Item leftSection={<IconPencil size={14} />} onClick={onRename}>
        Rename
      </Menu.Item>
      {/* It would be back with the next result. */}
      {!folder.generations && (
        <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={() => void library.removeFolder(folder.id)}>
          Delete, keep its assets
        </Menu.Item>
      )}
    </>
  );
}

/** What a tab of the library shows: its icon, its second line, and the card on resting. */
export interface LibraryTabParts {
  name: string;
  meta: string;
  icon: ReactNode;
  card: ReactNode;
}

export function libraryTabParts(ref: LibraryRef, fallback: string | undefined, assets: readonly AssetInfo[], folders: readonly AssetFolderInfo[], tags: readonly TagInfo[], going = 0): LibraryTabParts {
  const id = assetTabTarget(ref);
  const asset = ref.startsWith(ASSET_TAB_PREFIX) ? assets.find((a) => a.id === id) : undefined;
  const name = libraryName(ref, assets, folders, tags) ?? fallback ?? 'Assets';
  const count = asset ? 0 : assets.filter(inPlace(id, folders, tags)).length;
  const holds = id === GOING ? (going ? `${going} generating` : 'Nothing right now') : `${count.toLocaleString('en')} asset${count === 1 ? '' : 's'}`;
  const isAsset = ref.startsWith(ASSET_TAB_PREFIX);
  const made = asset?.made;
  return {
    name,
    meta: asset ? [asset.folder && placeName(asset.folder, folders), made ? made.view.model : 'Upload'].filter(Boolean).join(' · ') : isAsset ? '' : holds,
    icon: asset ? (
      <Thumb asset={asset} width={16} height={16} />
    ) : isAsset ? (
      <IconPhoto size={14} />
    ) : id === GOING ? (
      <IconHourglass size={14} />
    ) : isList(id) ? (
      <IconStack2 size={14} />
    ) : tagAt(id, tags) ? (
      <IconTag size={14} />
    ) : folders.find((f) => f.id === id)?.generations ? (
      <IconSparkles size={14} />
    ) : (
      <IconFolder size={14} />
    ),
    card: (
      <Stack gap={3}>
        <Text size="sm" fw={600} lh={1.3} style={{ overflowWrap: 'anywhere' }}>
          {name}
        </Text>
        <Text size="xs" c="dimmed">
          {asset ? [asset.folder && folderPath(folders, asset.folder), !made && 'Upload'].filter(Boolean).join(' · ') : isAsset ? '' : holds}
        </Text>
        {made && (
          <Text size="xs" c="dimmed">
            {[made.view.model, made.view.brief, asset && runOf(asset) && genUsd(made.costUsd)].filter(Boolean).join(' · ')}
          </Text>
        )}
      </Stack>
    ),
  };
}

/** What a library tab's right click offers after "Close tab". */
export function LibraryTabMenuItems({ tabId, onUse, onRename, onOpen = openLibraryTab }: { tabId: LibraryRef; onUse: UseAsset; onRename: () => void; onOpen?: OpenLibraryTab }) {
  const id = assetTabTarget(tabId);
  const asset = useGenStore((s) => (tabId.startsWith(ASSET_TAB_PREFIX) ? s.assets.find((a) => a.id === id) : undefined));
  const folder = useGenStore((s) => (tabId.startsWith(FOLDER_TAB_PREFIX) ? s.folders.find((f) => f.id === id) : undefined));
  const tag = useGenStore((s) => (tabId.startsWith(FOLDER_TAB_PREFIX) ? tagAt(id, s.tags) : undefined));
  if (asset) return <AssetMenuItems asset={asset} onUse={onUse} onRename={onRename} />;
  if (tag) return <TagMenuItems tag={tag} onOpen={onOpen} onRename={onRename} />;
  return folder ? <FolderMenuItems folder={folder} onRename={onRename} /> : null;
}

/** A name being typed in a tab. Saved on leaving it, as a session's is. */
export function LibraryTabRename({ tabId, name, onDone }: { tabId: LibraryRef; name: string; onDone: () => void }) {
  const save = (value: string) => {
    const next = value.trim();
    onDone();
    if (!next || next === name || !isAssetTab({ id: tabId })) return;
    const id = assetTabTarget(tabId);
    const tag = tagAt(id, useGenStore.getState().tags);
    if (tag) return void (cleanTag(next) && cleanTag(next) !== tag.name && library.renameTag(tag, cleanTag(next)));
    void (tabId.startsWith(ASSET_TAB_PREFIX) ? library.rename(id, next) : library.renameFolder(id, next));
  };
  return (
    <input
      className="lines-tab-name lines-gen-tab-rename"
      autoFocus
      defaultValue={name}
      aria-label="Name"
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => save(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
        if (e.key === 'Escape') onDone();
      }}
    />
  );
}
