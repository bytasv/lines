import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseButton, UnstyledButton } from '@mantine/core';
import { useGenStore } from '../../lib/gen';
import { useStore } from '../../store';
import './assets.css';

const STAYS_MS = 8000;

/**
 * What was just done to the library, with a way back for a moment. And what went wrong, while
 * the library is on screen: the app says that in the sessions' sidebar, which it has taken the
 * place of. `always`: the library is all there is here.
 */
export function LibraryNote({ always }: { always?: boolean }) {
  const note = useGenStore((s) => s.note);
  const failed = useStore((s) => s.actionError);
  const inSight = useStore((s) => s.assetsOpen || !!s.activeAssetTab) || always;
  // One from before the library was opened has been said where it was.
  const [said, setSaid] = useState(failed);
  useEffect(() => {
    if (!inSight || !failed) setSaid(failed);
  }, [inSight, failed]);
  const error = inSight && failed !== said ? failed : null;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held || (!note && !error)) return;
    const t = setTimeout(() => (error ? useStore.getState().setActionError(null) : useGenStore.setState({ note: null })), STAYS_MS);
    return () => clearTimeout(t);
  }, [note, error, held]);
  if (!note && !error) return null;
  return createPortal(
    <div className="lines-gen-note" role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      {error ? (
        <>
          <span data-error>{error}</span>
          <CloseButton size="xs" aria-label="Dismiss" onClick={() => useStore.getState().setActionError(null)} />
        </>
      ) : (
        <>
          <span>{note!.words}</span>
          {note!.undo && (
            <UnstyledButton
              onClick={() => {
                useGenStore.setState({ note: null });
                setHeld(false);
                note!.undo!();
              }}
            >
              Undo
            </UnstyledButton>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
