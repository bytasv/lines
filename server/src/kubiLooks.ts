/**
 * How the repo's live components look, saved for a Design pane that cannot run them:
 * a Full-access guest's, or the owner's own on another computer.
 *
 * Kubi draws them there as they last looked here. That is out of date for a document
 * drawn before Kubi kept looks, for code changed since, and for a value just changed
 * over there. So such a pane asks (`kubiLooks`) when Design opens, and when Kubi says
 * that something on the page has no look yet, as after such a change. The desktop app's
 * hidden Design worker then opens the page and has Kubi save them (kubiDesignRelay.ts,
 * web KubiPane's `runLooks`). The pane gets them from Kubi.
 *
 * Nobody is told how it went: without the desktop app, or when it fails, the looks
 * stay as old as they were.
 */
import { isKubiPageId } from '@lines/shared';
import type { KubiDesignRelay } from './kubiDesignRelay.ts';
import { WORKER_WINDOW } from './kubiPreview.ts';

/** Most pages that may wait for their turn, over all sessions. */
const WAITING_MAX = 20;

export interface KubiLooksDeps {
  relay: Pick<KubiDesignRelay, 'request'>;
  /** Open the desktop app's Design worker, or keep it open; false where there is none. */
  wakeWorker: (sessionId: string) => boolean;
  /** The document the session links now, or null. */
  projectOf: (sessionId: string) => string | null;
  /** The Design worker's window; a test has its own. */
  window?: typeof WORKER_WINDOW;
}

export class KubiLooks {
  /** Pages asked for that the worker has not begun on. One it is at can be asked for again: it changed meanwhile. */
  private readonly waiting = new Set<string>();

  constructor(private readonly deps: KubiLooksDeps) {}

  /** A pane that cannot run the components shows this page of the session's document. */
  request(sessionId: string, pageId: unknown): void {
    if (!isKubiPageId(pageId) || !this.deps.projectOf(sessionId)) return;
    const key = `${sessionId} ${pageId}`;
    if (this.waiting.has(key) || this.waiting.size >= WAITING_MAX) return;
    this.waiting.add(key);
    const window = this.deps.window ?? WORKER_WINDOW;
    let waits = true;
    /** Once: after that, the page may be waiting again. */
    const begun = () => {
      if (waits) this.waiting.delete(key);
      waits = false;
    };
    window.turn = window.turn
      .then(() => this.save(sessionId, pageId, begun))
      .catch((err: unknown) => console.error('[kubi] saving looks failed:', err))
      .then(begun);
  }

  private async save(sessionId: string, pageId: string, begun: () => void): Promise<void> {
    // Unlinked while it waited: the worker would have no document to open.
    if (!this.deps.projectOf(sessionId) || !this.deps.wakeWorker(sessionId)) return;
    const outcome = await this.deps.relay.request(sessionId, { op: 'looks', pageId }, undefined, begun);
    if (!outcome.ok) console.warn(`[kubi] looks not saved for session ${sessionId}: ${outcome.error}`);
  }
}
