import { diag } from './diag.ts';

const KEY = 'lines.chunkReloadAt';
export const LOOP_GUARD_MS = 30_000;

/**
 * Whether a missing chunk may reload the page by itself. Not when offline (the
 * reload would swap a working app for a load-error page), not over unsaved
 * edits, and not twice in a row, so a file that is really missing cannot loop.
 *
 * Pure and DOM-free, so server/src/chunkReload.test.ts can import it.
 */
export function shouldReload(state: { now: number; lastAt: number; online: boolean; dirty: boolean }): boolean {
  return state.online && !state.dirty && state.now - state.lastAt >= LOOP_GUARD_MS;
}

/**
 * A deploy replaces the hashed chunks, so a page loaded before it cannot fetch
 * the lazy ones (editor, diff viewer). A failed `import()` stays failed for the
 * life of the page; only a reload picks up the new build. When it does not
 * reload, the error reaches the nearest ErrorBoundary, which offers one.
 */
export function reloadOnMissingChunk(hasUnsaved: () => boolean): void {
  // Read off globalThis: server/src tests import this module with no DOM lib.
  const page = globalThis as unknown as {
    addEventListener: (type: string, listener: () => void) => void;
    navigator: { onLine: boolean };
    location: { reload: () => void };
  };
  page.addEventListener('vite:preloadError', () => {
    const now = Date.now();
    const lastAt = Number(sessionStorage.getItem(KEY));
    const online = page.navigator.onLine;
    const dirty = hasUnsaved();
    const reload = shouldReload({ now, lastAt, online, dirty });
    diag('chunk-missing', { reload, online, dirty, sinceLastMs: lastAt ? now - lastAt : null });
    if (!reload) return;
    sessionStorage.setItem(KEY, String(now));
    page.location.reload();
  });
}
