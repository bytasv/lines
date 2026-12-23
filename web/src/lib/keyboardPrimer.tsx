import { useEffect, useRef } from 'react';
import { useStore } from '../store';

let field: HTMLInputElement | null = null;

/**
 * Raise the on-screen keyboard for a new session, from inside the tap that asks
 * for one. iOS raises it only for a focus() made in the tap itself, and the new
 * session's composer mounts a round trip later: it takes the focus over from this
 * field, and the keyboard stays.
 */
export function primeKeyboard(): void {
  // A stale error would drop the focus again on the spot.
  useStore.getState().setActionError(null);
  field?.focus();
}

/**
 * The hidden field `primeKeyboard` focuses. Mounted outside every phone layer: a
 * covered one is inert, and nothing in it can hold the focus. 16px so iOS does not
 * zoom in, and pinned in view so focusing it does not scroll anything.
 */
export function KeyboardPrimer() {
  const ref = useRef<HTMLInputElement>(null);
  const waiting = useStore((s) => s.pendingCreate || s.worktreePending || s.focusComposerFor !== null);
  const actionError = useStore((s) => s.actionError);

  useEffect(() => {
    field = ref.current;
    return () => {
      field = null;
    };
  }, []);

  useEffect(() => {
    const primer = ref.current;
    if (!primer || document.activeElement !== primer) return;
    // Still waiting: the create is in flight, or it landed and its composer is
    // about to take focus. Otherwise it failed or its intent expired, and nothing
    // will take the focus over.
    if (waiting && !actionError) return;
    primer.blur();
  }, [waiting, actionError]);

  return (
    <input
      ref={ref}
      aria-hidden
      tabIndex={-1}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: 1,
        height: 1,
        padding: 0,
        border: 0,
        opacity: 0,
        fontSize: 16,
        pointerEvents: 'none',
      }}
    />
  );
}
