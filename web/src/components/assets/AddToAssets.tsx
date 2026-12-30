import { useState } from 'react';
import { ActionIcon, Loader, Tooltip } from '@mantine/core';
import { IconPhotoCheck, IconPhotoPlus } from '@tabler/icons-react';
import { AGENT_FILE_MODEL, assetFileKind, fileOfAsset, type AssetInfo } from '@lines/shared';
import { useIsGuestOnSession } from '../../lib/can';
import { library, useAssetsEnabled, useGenStore, viewAsset } from '../../lib/gen';
import { useStore } from '../../store';
import { assetRef, openLibraryTab } from './shared';

/**
 * Beside a picture, a clip, a sound or 3D that is a file on the machine: puts it in the
 * library, filed with the session on screen. Once it is there, it opens it. `path`:
 * absolute. `again`: also offers a file that is in already, which may have changed since.
 */
export function AddToAssets({ path, again }: { path: string; again?: boolean }) {
  const enabled = useAssetsEnabled();
  const session = useStore((s) => s.selectedSessionId);
  const guest = useIsGuestOnSession(session ?? '');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const there = useGenStore((s) => s.assets.find((a) => a.id === added || (!again && a.made?.draft.model === AGENT_FILE_MODEL && fileOfAsset(a) === path)));
  if (!enabled || guest || !assetFileKind(path)) return null;
  const add = async () => {
    setAdding(true);
    const done = await library.addFile(path);
    if (done) setAdded(done.asset.id);
    setAdding(false);
  };
  // Large over the chat it was named in. A file's own tab has no chat to be over.
  const open = (a: AssetInfo) => (again ? openLibraryTab(assetRef(a.id), 'keep') : viewAsset(a.id, [a.id]));
  const label = adding ? 'Adding…' : there ? 'In Assets: open it' : 'Add to Assets';
  return (
    <Tooltip label={label} openDelay={300}>
      <ActionIcon
        component="span"
        role="button"
        tabIndex={0}
        className="lines-add-asset"
        variant="subtle"
        color="gray"
        size={20}
        aria-label={label}
        data-in={!!there || undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!adding) there ? open(there) : void add();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.currentTarget.click();
        }}
      >
        {adding ? <Loader size={11} color="gray" /> : there ? <IconPhotoCheck size={14} /> : <IconPhotoPlus size={14} />}
      </ActionIcon>
    </Tooltip>
  );
}
