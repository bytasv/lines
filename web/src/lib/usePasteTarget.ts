import { useEffect, useRef, useState } from 'react';
import { shouldTakePaste } from './fileDrag';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** The key held to paste, as `KeyboardEvent.key` names it. */
const PASTE_MODIFIER = IS_MAC ? 'Meta' : 'Control';

export function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, [role="textbox"]'))
  );
}

/**
 * Files pasted anywhere in reach of a target, which needs no focus of its own.
 * Returns true while the paste modifier is held where a paste would land, so the
 * target can highlight. The browser does not reveal the clipboard before the
 * paste, so that says nothing about what is on it.
 */
export function usePasteTarget(opts: {
  /** The target can take files now. */
  active: boolean;
  /** Would a paste made at `target` belong here? */
  inReach: (target: EventTarget | null) => boolean;
  onFiles: (files: FileList) => void;
}): boolean {
  const [ready, setReady] = useState(false);
  const latest = useRef(opts);
  latest.current = opts;
  const { active } = opts;

  useEffect(() => {
    if (!active) return;
    const clear = () => setReady(false);
    const onPaste = (e: ClipboardEvent) => {
      clear();
      const data = e.clipboardData;
      if (!data) return;
      const take = shouldTakePaste({
        defaultPrevented: e.defaultPrevented,
        inReach: latest.current.inReach(e.target),
        inTextField: isTextField(e.target),
        hasFiles: data.files.length > 0,
        hasText: data.getData('text/plain') !== '',
      });
      if (!take) return;
      e.preventDefault();
      latest.current.onFiles(data.files);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === PASTE_MODIFIER && !e.repeat && latest.current.inReach(e.target)) setReady(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === PASTE_MODIFIER) clear();
    };
    // A system shortcut can swallow the keyup.
    const onPointerMove = (e: PointerEvent) => {
      if (!e.getModifierState(PASTE_MODIFIER)) clear();
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('pointermove', onPointerMove);
    window.addEventListener('blur', clear);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('blur', clear);
      clear();
    };
  }, [active]);

  return ready;
}
