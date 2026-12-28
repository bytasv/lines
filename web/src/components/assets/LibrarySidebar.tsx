import { useStore } from '../../store';
import { AssetBrowser } from './AssetBrowser';
import { showRunOf } from './GoingRun';
import { useTakeAsset } from './LibraryPane';
import { openLibraryTab } from './shared';

/** The asset browser in the app's side panel, opening into the app's own tabs. */
export function LibrarySidebar() {
  const open = useStore((s) => s.activeAssetTab);
  const onUse = useTakeAsset();
  return (
    <AssetBrowser
      open={open}
      onOpen={openLibraryTab}
      onUse={onUse}
      onShowRun={(job) => showRunOf(job)?.()}
    />
  );
}
