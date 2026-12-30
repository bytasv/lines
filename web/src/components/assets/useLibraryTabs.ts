import { useEffect } from 'react';
import { useAssetsEnabled, useGenStore } from '../../lib/gen';
import { FOLDER_TAB_PREFIX, ASSET_TAB_PREFIX } from '../../lib/sessionTabs';
import { useStore } from '../../store';
import { libraryName } from './shared';

/**
 * Keeps the strip's folder and asset tabs to what the library holds: named as it is now,
 * and closed once it is gone. Not before the library has been read, which says nothing
 * yet about what is in it, and not for somebody who has none.
 */
export function useLibraryTabs(): void {
  const enabled = useAssetsEnabled();
  const loaded = useGenStore((s) => s.libraryLoaded);
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const tags = useGenStore((s) => s.tags);
  const open = useStore((s) => s.sessionTabs);
  useEffect(() => {
    if (!enabled || !loaded) return;
    useStore
      .getState()
      .settleAssetTabs((tab) => libraryName(tab.folder ? FOLDER_TAB_PREFIX + tab.folder : ASSET_TAB_PREFIX + tab.asset, assets, folders, tags));
  }, [enabled, loaded, assets, folders, tags, open]);
}
