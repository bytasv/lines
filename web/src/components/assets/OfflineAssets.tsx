import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, Button, CloseButton, Group, Menu, Text, Tooltip } from '@mantine/core';
import { IconPlugConnectedX, IconRefresh, IconX } from '@tabler/icons-react';
import type { SessionTabRef } from '@lines/shared';
import { placeOfRun } from '../../lib/assets';
import { useGenStore } from '../../lib/gen';
import { useIsPhone } from '../../lib/layout';
import { ASSET_TAB_PREFIX, assetTabRef, assetTabTarget, FOLDER_TAB_PREFIX, neighbourTab, pinSessionTab, withSessionTab } from '../../lib/sessionTabs';
import { BrandMark } from '../BrandMark';
import composer from '../Composer.module.css';
import { UserMenu } from '../UserMenu';
import { AssetBrowser } from './AssetBrowser';
import { AssetTab } from './AssetTab';
import { FolderTab } from './FolderTab';
import { PhoneAssetViewer } from './PhoneAssetViewer';
import { LibraryNote } from './LibraryNote';
import { ManageTags } from './ManageTags';
import { TagDialog } from './Tags';
import { PhoneAssets } from './PhoneAssets';
import { assetRef, folderRef, libraryName, LibraryTabMenuItems, LibraryTabRename, libraryTabParts, type LibraryRef, type OpenLibraryTab, runningJobs } from './shared';
import './assets.css';

const tabOf = (ref: LibraryRef): SessionTabRef => {
  const id = assetTabTarget(ref);
  return assetTabRef(ref.startsWith(FOLDER_TAB_PREFIX) ? { folder: id } : { asset: id });
};

/** The tabs of this screen alone, on the app's own rules: the strip kept for the machine's sessions is not touched. */
function useOwnTabs() {
  const [{ tabs, active }, set] = useState<{ tabs: SessionTabRef[]; active: string | null }>(() => ({ tabs: [tabOf(folderRef('all'))], active: folderRef('all') }));
  const open: OpenLibraryTab = (ref, how = 'preview', from) =>
    set((s) => ({
      tabs: withSessionTab(from ? pinSessionTab(s.tabs, from) : s.tabs, { ...tabOf(ref), ...(how === 'preview' ? { preview: true as const } : {}) }),
      active: how === 'background' ? s.active : ref,
    }));
  const close = (id: string) =>
    set((s) => ({ tabs: s.tabs.filter((t) => t.id !== id), active: s.active === id ? neighbourTab(s.tabs, id) : s.active }));
  return {
    tabs,
    active,
    open,
    close,
    show: (id: string) => set((s) => ({ ...s, active: id })),
    keep: (id: string) => set((s) => ({ ...s, tabs: pinSessionTab(s.tabs, id) })),
    turn: (from: string, to: string) =>
      set((s) => ({
        tabs: s.tabs.filter((t) => t.id !== to).map((t) => (t.id === from ? { ...tabOf(to), ...(t.preview ? { preview: true as const } : {}) } : t)),
        active: s.active === from ? to : s.active,
      })),
  };
}

/**
 * The library while the machine is off: jobs, files and folders are on the server, so it
 * is all there, and what was running goes on and lands here. What needs a session is left
 * out, since that needs the machine.
 */
export function OfflineAssets({ machine, away, onReconnect, onClose }: { machine: string; /** The relay said so; else it is only not reached yet. */ away: boolean; onReconnect: () => Promise<void>; onClose: () => void }) {
  const phone = useIsPhone();
  const [busy, setBusy] = useState(false);
  const tabs = useOwnTabs();
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const tags = useGenStore((s) => s.tags);
  const going = useGenStore((s) => runningJobs(s.jobs).length);
  const loaded = useGenStore((s) => s.libraryLoaded);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  // A tab closes with what it shows.
  useEffect(() => {
    if (!loaded) return;
    for (const t of tabs.tabs) if (libraryName(t.id, assets, folders, tags) === null) tabs.close(t.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets, folders, tags, loaded]);

  const words = `${machine} is ${away ? 'off' : 'not connected'}`;
  const reconnect = (
    <Button
      size="xs"
      variant="light"
      leftSection={<IconRefresh size={14} />}
      loading={busy}
      style={{ flexShrink: 0 }}
      onClick={() => {
        setBusy(true);
        void onReconnect().finally(() => setBusy(false));
      }}
    >
      {phone ? 'Reconnect' : 'Reconnect now'}
    </Button>
  );
  const head = (
    <>
      {/* The header of every screen shown instead of the app (GateShell). */}
      <Group h={56} px="md" justify="space-between" style={{ flexShrink: 0, borderBottom: '1px solid var(--lines-hairline)' }}>
        <BrandMark />
        <UserMenu />
      </Group>
      <div className="lines-gen-off">
        <IconPlugConnectedX size={16} color="var(--mantine-color-dimmed)" style={{ flexShrink: 0 }} />
        <Text fz={13} fw={600} truncate>
          {words}
        </Text>
        {!phone && (
          <Text fz={12.5} c="dimmed" truncate>
            What was running goes on, and lands here. Using one in a session waits for the machine.
          </Text>
        )}
        <div style={{ flex: 1 }} />
        {reconnect}
        <CloseButton size="sm" aria-label="Close Assets" onClick={onClose} />
      </div>
    </>
  );

  if (phone)
    return createPortal(
      <div className="lines-gen-offline lines-safe-top" data-phone data-testid="offline-assets">
        {head}
        <div className="lines-gen-offline-phone">
          <PhoneAssets alone />
        </div>
        <PhoneAssetViewer />
        <TagDialog />
      </div>,
      document.body,
    );

  const { active } = tabs;
  return createPortal(
    <div className="lines-gen-offline lines-safe-top" data-testid="offline-assets">
      {head}
      <TagDialog />
      <ManageTags onOpen={tabs.open} />
      <LibraryNote always />
      <div className="lines-gen-offline-body">
        <div className="lines-gen-offline-side">
          <AssetBrowser
            open={active}
            onOpen={tabs.open}
            onUse={null}
            // Its session is on the machine: to where it will land.
            onShowRun={(job) => tabs.open(folderRef(placeOfRun(job, folders) ?? 'all'))}
          />
        </div>
        <div className="lines-gen-offline-main">
          <div className="lines-gen-offline-strip">
            <div className="lines-tabs" role="tablist" aria-label="Open assets">
              {tabs.tabs.map((t, i) => {
                const parts = libraryTabParts(t.id, t.name, assets, folders, tags, going);
                return (
                  <Tooltip key={t.id} label={parts.card} multiline maw={340} position="bottom-start" openDelay={400} disabled={!!menu || renaming === t.id}>
                    <div
                      className="lines-tab"
                      role="tab"
                      aria-selected={t.id === active}
                      data-active={t.id === active || undefined}
                      data-first={i === 0 || undefined}
                      data-preview={t.preview || undefined}
                      onClick={() => tabs.show(t.id)}
                      onDoubleClick={() => tabs.keep(t.id)}
                      onAuxClick={(e) => e.button === 1 && tabs.close(t.id)}
                      onContextMenu={(e) => {
                        if (renaming === t.id) return;
                        e.preventDefault();
                        setMenu({ id: t.id, x: e.clientX, y: e.clientY });
                      }}
                    >
                      <span className="lines-gen-tab-icon">{parts.icon}</span>
                      <Box className="lines-tab-text">
                        {renaming === t.id ? <LibraryTabRename tabId={t.id} name={parts.name} onDone={() => setRenaming(null)} /> : <span className="lines-tab-name">{parts.name}</span>}
                        <span className="lines-tab-meta">{parts.meta}</span>
                      </Box>
                      <CloseButton
                        className="lines-tab-close"
                        size={16}
                        aria-label={`Close ${parts.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          tabs.close(t.id);
                        }}
                      />
                    </div>
                  </Tooltip>
                );
              })}
            </div>
          </div>
          <div className="lines-shell-card lines-gen-offline-card" data-first-tab-active={(!!active && tabs.tabs[0]?.id === active) || undefined}>
            <div className={composer.palette} style={{ height: '100%' }}>
              {active?.startsWith(FOLDER_TAB_PREFIX) && <FolderTab key={active} place={assetTabTarget(active)} onOpen={tabs.open} onUse={null} />}
              {active?.startsWith(ASSET_TAB_PREFIX) && (
                <AssetTab id={assetTabTarget(active)} session={null} onOpen={tabs.open} onTurn={(to) => tabs.turn(active, assetRef(to))} onUse={null} onReuse={null} />
              )}
            </div>
          </div>
        </div>
      </div>
      {menu && (
        <Menu opened onChange={(o) => !o && setMenu(null)} position="bottom-start" offset={2} returnFocus={false} width={230}>
          <Menu.Target>
            <div style={{ position: 'fixed', left: menu.x, top: menu.y, width: 0, height: 0 }} />
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconX size={15} />} onClick={() => tabs.close(menu.id)}>
              Close tab
            </Menu.Item>
            <LibraryTabMenuItems tabId={menu.id} onUse={null} onRename={() => setRenaming(menu.id)} onOpen={tabs.open} />
          </Menu.Dropdown>
        </Menu>
      )}
    </div>,
    document.body,
  );
}
