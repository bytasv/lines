import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Button, Center, Group, Menu, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconChevronLeft, IconChevronRight, IconDots, IconDownload, IconPhoto, IconPlayerPlayFilled, IconStar, IconStarFilled, IconTrash, IconWand } from '@tabler/icons-react';
import { AGENT_FILE_MODEL, genUsd, type GenDraft } from '@lines/shared';
import { assetAge, bySort, folderPath, isPicture, placeOf, runOf } from '../../lib/assets';
import { library, useGenStore, type AssetUse } from '../../lib/gen';
import { overlayOpen } from '../../lib/platform';
import { QuietMenu } from '../QuietMenu';
import { MakerMark } from '../gen/MakerMark';
import { LibraryWait } from './AssetBrowser';
import { folderRef, useFolderChoices, type OpenLibraryTab, type UseAsset } from './shared';
import { Stage } from './Stage';
import { TagEditor } from './Tags';

/** An asset's tab: the thing itself, what made it, and what it can become. */
export function AssetTab({
  id,
  session,
  onOpen,
  onTurn,
  onUse,
  onReuse,
}: {
  id: string;
  /** The session its actions go back to. */
  session: string | null;
  onOpen: OpenLibraryTab;
  onTurn: (asset: string) => void;
  onUse: UseAsset;
  onReuse: ((draft: GenDraft) => void) | null;
}) {
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const choices = useFolderChoices();
  const loaded = useGenStore((s) => s.libraryLoaded);
  const error = useGenStore((s) => s.libraryError);
  const asset = assets.find((a) => a.id === id);
  const [name, setName] = useState(asset?.name ?? '');
  useEffect(() => setName(asset?.name ?? ''), [asset?.name]);
  // The others in its folder, in the browser's order.
  const near = asset ? assets.filter((a) => a.folder === asset.folder).sort(bySort('new')) : [];
  const at = near.findIndex((a) => a.id === id);
  const step = (by: number) => near.length > 1 && onTurn(near[(at + by + near.length) % near.length].id);
  const turn = useRef(step);
  turn.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || overlayOpen()) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable || /^(slider|radio)$/.test(target.getAttribute('role') ?? '')) return;
      // The row clicked to get here lets go, or it would keep a focus ring beside the new one's highlight.
      if (target !== document.body) target.blur?.();
      turn.current(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!asset)
    return (
      <Center h="100%">
        <LibraryWait error={loaded ? null : error} />
      </Center>
    );
  const made = asset.made;
  const run = runOf(asset);
  const solid = asset.kind === '3d';
  const save = () => {
    const next = name.trim();
    if (next && next !== asset.name) void library.rename(asset.id, next);
    else setName(asset.name);
  };
  const act = (label: string, icon: ReactNode, how: AssetUse, main?: boolean) =>
    onUse && (
      <Tooltip label={`In “${session}”`} openDelay={400}>
        <Button size="xs" px={0} variant={main ? 'filled' : 'default'} leftSection={icon} onClick={() => onUse(asset, how)}>
          {label}
        </Button>
      </Tooltip>
    );
  const age = assetAge(asset.createdAt);
  return (
    <div className="lines-gen-view" data-testid="asset-tab">
      <div className="lines-gen-view-head">
        <input
          className="lines-gen-name"
          value={name}
          aria-label="Asset name"
          spellCheck={false}
          onChange={(e) => setName(e.currentTarget.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
          }}
        />
        <UnstyledButton className="lines-gen-crumb" style={{ marginLeft: 6 }} onClick={() => onOpen(folderRef(placeOf(asset)))}>
          {folderPath(folders, placeOf(asset))}
        </UnstyledButton>
        <div style={{ flex: 1 }} />
        {near.length > 1 && (
          <Group gap={0} wrap="nowrap" mr={4}>
            <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Previous asset" onClick={() => step(-1)}>
              <IconChevronLeft size={15} />
            </ActionIcon>
            <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums', minWidth: 40, textAlign: 'center', whiteSpace: 'nowrap' }}>
              {at + 1} of {near.length}
            </Text>
            <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Next asset" onClick={() => step(1)}>
              <IconChevronRight size={15} />
            </ActionIcon>
          </Group>
        )}
        <Tooltip label={asset.starred ? 'Unstar' : 'Star'}>
          <ActionIcon variant="subtle" color="gray" aria-label={asset.starred ? 'Unstar' : 'Star'} onClick={() => void library.star(asset.id)}>
            {asset.starred ? <IconStarFilled size={15} /> : <IconStar size={15} />}
          </ActionIcon>
        </Tooltip>
        <Tooltip label="Download">
          <ActionIcon variant="subtle" color="gray" aria-label="Download" onClick={() => void library.download(asset.id)}>
            <IconDownload size={15} />
          </ActionIcon>
        </Tooltip>
        <Menu position="bottom-end" width={150}>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label="More">
              <IconDots size={16} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={() => void library.remove(asset.id)}>
              Delete
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </div>
      <div className="lines-gen-view-body">
        <div className="lines-gen-stage">
          <Stage key={asset.id} asset={asset} />
        </div>
        <div className="lines-gen-side" data-testid="asset-detail">
          {isPicture(asset) && onUse && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
              {act('Use', <IconPhoto size={13} />, 'reference', true)}
              {act('Edit', <IconWand size={13} />, 'edit')}
              {act('Animate', <IconPlayerPlayFilled size={11} />, 'animate')}
              {solid && (
                <Text size="xs" c="dimmed" style={{ gridColumn: '1 / -1' }}>
                  Taken as you have turned it
                </Text>
              )}
            </div>
          )}
          {asset.kind !== 'image' && !solid && act('Use as reference', <IconPhoto size={13} />, 'reference', true)}
          {run && onReuse && (
            <Button size="xs" variant="default" onClick={() => onReuse(run.draft)} leftSection={<IconAdjustmentsHorizontal size={13} />}>
              Reuse prompt and settings
            </Button>
          )}
          {made?.draft.prompt && (
            <div>
              <Text size="xs" c="dimmed" mb={4}>
                Prompt
              </Text>
              <Text size="sm" style={{ lineHeight: 1.5, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
                {made.draft.prompt}
              </Text>
            </div>
          )}
          <dl className="lines-gen-facts">
            {made && (
              <>
                <dt>{run ? 'Model' : made.draft.model === AGENT_FILE_MODEL ? 'Made by' : 'Made in'}</dt>
                <dd>
                  <MakerMark inline plain id={made.view.makerId} name={made.view.maker} size={12} />
                  {made.view.model}
                </dd>
                {made.view.brief && (
                  <>
                    <dt>Settings</dt>
                    <dd>{made.view.brief}</dd>
                  </>
                )}
                {run && (
                  <>
                    <dt>Cost</dt>
                    <dd style={{ fontVariantNumeric: 'tabular-nums' }}>{genUsd(run.costUsd)}</dd>
                  </>
                )}
              </>
            )}
            {asset.width && asset.height && !solid && (
              <>
                <dt>Size</dt>
                <dd style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {asset.width} × {asset.height}
                </dd>
              </>
            )}
            <dt>Added</dt>
            <dd>{age === 'now' ? 'Just now' : `${age} ago`}</dd>
            <dt style={{ alignSelf: 'center' }}>Folder</dt>
            <dd style={{ display: 'flex', justifyContent: 'flex-end', marginRight: -8 }}>
              <QuietMenu
                title="Move to"
                value={placeOf(asset)}
                onChange={(v) => void library.move([asset.id], v === 'uploads' ? null : v)}
                position="bottom-end"
                display={folderPath(folders, placeOf(asset))}
                options={[...(made ? [] : [{ value: 'uploads', label: 'Uploads' }]), ...[...choices.own, ...choices.made].map((f) => ({ value: f.id, label: folderPath(folders, f.id) }))]}
              />
            </dd>
          </dl>
          <div>
            <Text size="xs" c="dimmed" mb={6}>
              Tags
            </Text>
            <TagEditor assets={[asset]} />
          </div>
        </div>
      </div>
    </div>
  );
}
