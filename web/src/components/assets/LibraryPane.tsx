import { useStore } from '../../store';
import { openGenTab, takeAsset, useGenSession } from '../../lib/gen';
import { ASSET_TAB_PREFIX, assetTabTarget } from '../../lib/sessionTabs';
import { useGenStore } from '../../lib/gen';
import composer from '../Composer.module.css';
import { AssetTab } from './AssetTab';
import { FolderTab } from './FolderTab';
import { openLibraryTab, type UseAsset } from './shared';

/** What takes an asset into the session on screen, or behind the asset's tab; null without one. */
export function useTakeAsset(): UseAsset {
  const session = useGenSession();
  return session && ((asset, how) => takeAsset(session.id, asset, how));
}

/** The card while a folder's or an asset's tab is the active one. */
export function LibraryPane({ tabId }: { tabId: string }) {
  const session = useGenSession();
  const onUse = useTakeAsset();
  const id = assetTabTarget(tabId);
  return (
    <div className={composer.palette} style={{ height: '100%' }}>
      {tabId.startsWith(ASSET_TAB_PREFIX) ? (
        <AssetTab
          id={id}
          session={session?.name ?? null}
          onOpen={openLibraryTab}
          onTurn={(to) => useStore.getState().turnAssetTab(tabId, to, useGenStore.getState().assets.find((a) => a.id === to)?.name)}
          onUse={onUse}
          onReuse={session && ((draft) => openGenTab(session.id, draft))}
        />
      ) : (
        <FolderTab key={id} place={id} onOpen={openLibraryTab} onUse={onUse} />
      )}
    </div>
  );
}
