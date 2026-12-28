import { useState } from 'react';
import { ActionIcon, Loader, Tooltip } from '@mantine/core';
import { IconPhotoCheck, IconPhotoPlus } from '@tabler/icons-react';
import { AGENT_FILE_MODEL, assetFileKind, fileOfAsset, type AssetInfo } from '@lines/shared';
import { fileRequest } from '../../ws';
import { useIsGuestOnSession } from '../../lib/can';
import { genFailed, loadGenLibrary, useGenEnabled, useGenStore, viewAsset } from '../../lib/gen';
import { useStore } from '../../store';
import { assetRef, openLibraryTab } from './shared';

/**
 * Beside a picture, a clip, a sound or 3D that is a file on the machine: puts it in the
 * library, filed with the session on screen. Once it is there, it opens it. `path`:
 * absolute. `again`: also offers a file that is in already, which may have changed since.
 */
export function AddToAssets({ path, again }: { path: string; again?: boolean }) {
  const enabled = useGenEnabled();
  const session = useStore((s) => s.selectedSessionId);
  const guest = useIsGuestOnSession(session ?? '');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const there = useGenStore((s) => s.assets.find((a) => a.id === added || (!again && a.made?.draft.model === AGENT_FILE_MODEL && fileOfAsset(a) === path)));
  if (!enabled || guest || !assetFileKind(path)) return null;
  const add = async () => {
    setAdding(true);
    try {
      const { status, body } = await fileRequest('addAsset', { paths: [path], ...(session ? { sessionIds: [session] } : {}) });
      const { asset, error } = (body ?? {}) as { asset?: AssetInfo; error?: string };
      if (status !== 200 || !asset) throw new Error(error ?? (status === 400 ? 'This machine’s Lines is too old for it. Restart or update it.' : status === 404 ? 'The file is not there any more.' : `It answered ${status}.`));
      await loadGenLibrary();
      setAdded(asset.id);
    } catch (err) {
      genFailed('Could not add it to Assets', err);
    } finally {
      setAdding(false);
    }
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
