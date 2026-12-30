import { useEffect, useRef } from 'react';
import { ActionIcon, Button, Group, Text, Tooltip } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconAppWindow, IconPhoto, IconPlayerPlayFilled, IconWand, IconX } from '@tabler/icons-react';
import { formatSeconds, genUsd } from '@lines/shared';
import { folderPath, isPicture, placeOf, runOf } from '../../lib/assets';
import { openGenTab, useAsset, useGenSession, useGenStore, type AssetUse } from '../../lib/gen';
import { MakerMark } from '../gen/MakerMark';
import composer from '../Composer.module.css';
import { useTakeAsset } from './LibraryPane';
import { assetRef, openLibraryTab } from './shared';
import { Stage } from './Stage';

const close = () => useGenStore.setState({ viewing: null });

/** A result clicked in the transcript: large, over the session, for a quick look. */
export function AssetLightbox() {
  const viewing = useGenStore((s) => s.viewing);
  const asset = useAsset(viewing?.id);
  const own = useGenStore((s) => s.assets.some((a) => a.id === viewing?.id));
  const folders = useGenStore((s) => s.folders);
  const session = useGenSession();
  const onUse = useTakeAsset();
  const root = useRef<HTMLDivElement>(null);
  // A step through the results it was made with goes with the arrow keys, as in its folder.
  const among = viewing?.among ?? [];
  const open = !!viewing && !!asset;
  // Looked at from a prompt being written, say: back to where it was opened.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    if (asset) root.current?.focus();
  }, [asset]);
  // Another session, and the look is over.
  useEffect(() => close, [session?.id]);
  if (!viewing || !asset) return null;
  const made = asset.made;
  const run = runOf(asset);
  const step = (by: number) => {
    const at = among.indexOf(asset.id);
    if (at >= 0 && among.length > 1) useGenStore.setState({ viewing: { id: among[(at + by + among.length) % among.length], among } });
  };
  const go = (how: AssetUse) => {
    close();
    onUse?.(asset, how);
  };
  return (
    <div
      ref={root}
      className={`${composer.palette} lines-gen-lightbox`}
      role="dialog"
      aria-label={asset.name}
      data-testid="asset-lightbox"
      tabIndex={-1}
      onKeyDown={(e) => {
        // The slider's own arrows (PictureStage).
        if (e.defaultPrevented) return;
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft') step(-1);
        else if (e.key === 'ArrowRight') step(1);
        else return;
        e.stopPropagation();
      }}
    >
      <div className="lines-gen-lightbox-stage" onClick={close}>
        <Stage key={asset.id} asset={asset} />
      </div>
      <Group justify="space-between" wrap="nowrap" px="md" py="sm" gap="md">
        <div style={{ minWidth: 0 }}>
          <Text size="sm" fw={600} truncate>
            {asset.name}
          </Text>
          <Text size="xs" c="dimmed" truncate>
            {made && <MakerMark inline plain id={made.view.makerId} name={made.view.maker} size={12} />}
            {[made?.view.model, asset.seconds && formatSeconds(asset.seconds), run && genUsd(run.costUsd), own && folderPath(folders, placeOf(asset))].filter(Boolean).join(' · ')}
          </Text>
        </div>
        <Group gap={6} wrap="nowrap">
          {own && onUse && (
            <>
              {(isPicture(asset) || asset.kind !== '3d') && (
                <Button size="xs" variant="default" leftSection={<IconPhoto size={13} />} onClick={() => go('reference')}>
                  Use as reference
                </Button>
              )}
              {isPicture(asset) && (
                <>
                  <Button size="xs" variant="default" leftSection={<IconWand size={13} />} onClick={() => go('edit')}>
                    Edit
                  </Button>
                  <Button size="xs" variant="default" leftSection={<IconPlayerPlayFilled size={11} />} onClick={() => go('animate')}>
                    Animate
                  </Button>
                </>
              )}
            </>
          )}
          {own && run && session && onUse && (
            <Button size="xs" variant="default" leftSection={<IconAdjustmentsHorizontal size={13} />} onClick={() => openGenTab(session.id, run.draft)}>
              Reuse settings
            </Button>
          )}
          {own && (
            <Tooltip label="Open in a tab">
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Open in a tab"
                onClick={() => {
                  close();
                  openLibraryTab(assetRef(asset.id), 'keep');
                }}
              >
                <IconAppWindow size={16} />
              </ActionIcon>
            </Tooltip>
          )}
          <ActionIcon variant="subtle" color="gray" aria-label="Close" onClick={close}>
            <IconX size={16} />
          </ActionIcon>
        </Group>
      </Group>
    </div>
  );
}
