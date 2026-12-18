/**
 * Capture mode: this page is the hidden frame the Design pane loads to put
 * Lines' own UI into Kubi (`captureLinesPage`, lib/linesCapture.ts). It renders
 * exactly like the app, signed in through the tab it sits in, but it must not
 * act like it. The agent's capture steps click and type in it, and a click on a
 * real question card or Send button would otherwise answer, approve or send for
 * real. So, in this frame only:
 *
 * - nothing it sends reaches the bridge but reads (ws.ts `captureAllows`);
 * - nothing it saves reaches the tab's storage: localStorage, sessionStorage
 *   and IndexedDB writes are dropped in this frame's own realm, so the user's
 *   tabs, drafts and settings are untouched;
 * - the Design pane does not exist (KubiPane), so it never claims agent work.
 *
 * Imported first by main.tsx, so the patches are in place before any module
 * reads or writes storage. Active only when the URL asks for it (`lines-capture=1`)
 * AND the page is framed by a page of its own origin, so a link cannot put the
 * real app into it.
 */
function framedBySameOrigin(): boolean {
  try {
    return window.parent !== window && window.parent.location.origin === window.location.origin;
  } catch {
    return false;
  }
}

export const CAPTURE_MODE =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('lines-capture') === '1' &&
  framedBySameOrigin();

export { captureAllows } from './captureAllow.ts';

if (CAPTURE_MODE) {
  const noop = function () {};
  Storage.prototype.setItem = noop;
  Storage.prototype.removeItem = noop;
  Storage.prototype.clear = noop;
  const refuse = function (): never {
    throw new DOMException('Lines capture frames do not write to storage.', 'ReadOnlyError');
  };
  IDBObjectStore.prototype.put = refuse;
  IDBObjectStore.prototype.add = refuse;
  IDBObjectStore.prototype.delete = refuse;
  IDBObjectStore.prototype.clear = refuse;
  IDBFactory.prototype.deleteDatabase = refuse;
}
