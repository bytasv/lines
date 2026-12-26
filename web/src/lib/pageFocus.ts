import { useCallback, useSyncExternalStore } from 'react';

/**
 * Whether somebody is looking at this window, rather than having it open behind
 * another one: what "seen" and the counts of what waits ask before they leave out
 * the session on screen.
 *
 * An iPhone says so only once the page has been touched. With one app on a phone's
 * screen at a time, what shows there is what is looked at.
 */
export function pageFocused(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.hasFocus()) return true;
  return document.visibilityState === 'visible' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

/** Calls back whenever `pageFocused` may have changed. */
export function onPageFocus(changed: () => void): () => void {
  window.addEventListener('focus', changed);
  window.addEventListener('blur', changed);
  document.addEventListener('visibilitychange', changed);
  return () => {
    window.removeEventListener('focus', changed);
    window.removeEventListener('blur', changed);
    document.removeEventListener('visibilitychange', changed);
  };
}

export function usePageFocused(): boolean {
  return useSyncExternalStore(onPageFocus, pageFocused);
}

/** Often enough that a design behind another app does not stay on screen long enough to count as seen. */
const FRAME_FOCUS_POLL_MS = 300;

/**
 * `usePageFocused` where the focus may be inside a cross-origin frame. The app going
 * behind another one is then an event in that frame only, which this window never
 * hears, so it is asked for as well. Only while `on`; false otherwise.
 */
export function useFrameFocused(on: boolean): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!on) return () => {};
      const stop = onPageFocus(changed);
      const timer = window.setInterval(changed, FRAME_FOCUS_POLL_MS);
      return () => {
        stop();
        window.clearInterval(timer);
      };
    },
    [on],
  );
  return useSyncExternalStore(subscribe, () => on && pageFocused());
}
