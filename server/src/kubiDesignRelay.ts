/**
 * The relay behind `render_design` / `read_design`: the session's agent asks,
 * the owner's browser (the Design pane, which holds the signed-in Kubi editor)
 * does the work, and the answer comes back as the tool result.
 *
 * The bridge never talks to Kubi. Kubi's API needs the user's Kubi sign-in, which
 * lives only in their browser, and the editor's HTML-to-layers pipeline runs only
 * there. So a call is broadcast to the owner's tabs (`kubiDesignRequest`), every
 * tab that shows the session at desktop width claims it, the first claim wins
 * (`kubiDesignClaimed`, so two open tabs never draw the same design twice), and
 * only the winning tab's `kubiDesignResult` settles the call.
 *
 * Two clocks, so a call nobody can serve fails fast while a real one may take its
 * time: no claim within {@link KUBI_CLAIM_MS} answers "nobody has the pane up";
 * a claimed call gets {@link KUBI_DONE_MS} to finish (creating the document, the
 * frame loading, Kubi rendering). Either way the tabs are told to drop it.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  KUBI_TAB_ID,
  kubiErrorText,
  narrowDeleteResult,
  narrowIslandPropsResult,
  narrowRenderResult,
  narrowSceneResult,
  type KubiDesignRequest,
  type ServerMessage,
} from '@lines/shared';

export const KUBI_CLAIM_MS = 20_000;
export const KUBI_DONE_MS = 4 * 60_000;
/** Unclaimed this long, a call asks the desktop app for its hidden Design worker (`onUnclaimed`). */
export const KUBI_NUDGE_MS = 2_500;
/** The claim clock once the worker is on its way: a cold start loads the whole web app first. */
export const KUBI_WORKER_CLAIM_MS = 60_000;
/** An unclaimed call is offered again this often, so a window that connects late (the worker) hears it. */
export const KUBI_REOFFER_MS = 3_000;

export interface KubiRelayClocks {
  claimMs: number;
  doneMs: number;
  nudgeMs?: number;
  workerClaimMs?: number;
  reofferMs?: number;
}

/** What each call is broadcast as. One that only the Design worker takes has a name of its own: a tab from before that call, still open somewhere, would open its Design pane for it. */
const OFFERED_AS: Partial<Record<KubiDesignRequest['op'], 'kubiPreviewRequest' | 'kubiLooksRequest'>> = {
  preview: 'kubiPreviewRequest',
  looks: 'kubiLooksRequest',
};

export type KubiRelayOutcome = { ok: true; data: unknown } | { ok: false; error: string };

/** A relayed call without its id: the bridge mints that per request. */
export type KubiRelayOp = KubiDesignRequest extends infer R ? (R extends { requestId: string } ? Omit<R, 'requestId'> : never) : never;

/**
 * What a settled call did to the session's `unseenDesigns`: the layer it drew or
 * changed is new to the user, one it replaced or deleted is gone. Null for a call
 * that failed or only read.
 */
export function unseenChange(call: KubiRelayOp, outcome: KubiRelayOutcome): { add: string[]; remove: string[] } | null {
  if (!outcome.ok) return null;
  switch (call.op) {
    case 'render':
    case 'capture':
    case 'captureLines':
    case 'copyIsland': {
      const root = narrowRenderResult(outcome.data)?.rootId;
      if (!root) return null;
      const target = call.op === 'copyIsland' ? call.target : call.input.target;
      return { add: [root], remove: target?.mode === 'replace' && target.nodeId ? [target.nodeId] : [] };
    }
    case 'setIslandProps': {
      const node = narrowIslandPropsResult(outcome.data)?.nodeId;
      return node ? { add: [node], remove: [] } : null;
    }
    case 'scene': {
      const scene = narrowSceneResult(outcome.data);
      if (!scene) return null;
      if (!scene.made) return { add: [scene.nodeId], remove: [] };
      const { target } = call.input;
      return { add: [scene.rootId], remove: target.mode === 'replace' && target.nodeId ? [target.nodeId] : [] };
    }
    case 'delete': {
      const deleted = narrowDeleteResult(outcome.data)?.deleted;
      return deleted?.length ? { add: [], remove: deleted } : null;
    }
    default:
      return null;
  }
}

interface Pending {
  sessionId: string;
  op: KubiDesignRequest['op'];
  /** The tab the claim went to; null until one claims. */
  tabId: string | null;
  onClaimed?: () => void;
  /** The one way out: clears the clock, forgets the request, resolves the call. */
  finish: (outcome: KubiRelayOutcome, cancelTabs: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
  /** The nudge and re-offer clocks while nobody has claimed. */
  waiting: ReturnType<typeof setTimeout>[];
}

/** Said when no tab claimed in time: the agent relays it to the user. */
export const NO_PANE_ERROR =
  'No Lines window has this session open with the Design pane available, so nothing was drawn. ' +
  'Ask the user to open this session in Lines in a desktop browser (Kubi signed in), then call again.';

export class KubiDesignRelay {
  private pending = new Map<string, Pending>();

  constructor(
    /** Broadcast to the owner's sockets (mayReceive keeps these from guests). */
    private readonly broadcast: (msg: ServerMessage) => void,
    private readonly clocks: KubiRelayClocks = { claimMs: KUBI_CLAIM_MS, doneMs: KUBI_DONE_MS },
    /**
     * Nobody claimed a call for {@link KUBI_NUDGE_MS}: the desktop shell opens its hidden
     * Design worker (web/src/lib/kubiWorker.ts) and answers true, which lengthens the claim
     * clock while it starts. Absent, or false, outside the desktop app.
     */
    private readonly onUnclaimed?: (sessionId: string) => boolean,
  ) {}

  /** Relay one call and wait for the browser's answer, a timeout, or `signal`. `onClaimed`: a tab begins on it. */
  request(sessionId: string, call: KubiRelayOp, signal?: AbortSignal, onClaimed?: () => void): Promise<KubiRelayOutcome> {
    const requestId = randomUUID();
    const request = { requestId, ...call } as KubiDesignRequest;
    return new Promise<KubiRelayOutcome>((resolve) => {
      const finish = (outcome: KubiRelayOutcome, cancelTabs: boolean) => {
        const p = this.pending.get(requestId);
        if (!p) return;
        clearTimeout(p.timer);
        p.waiting.forEach(clearTimeout);
        this.pending.delete(requestId);
        if (cancelTabs) this.broadcast({ type: 'kubiDesignCancel', sessionId, requestId });
        resolve(outcome);
      };
      const noPane = () => finish({ ok: false, error: NO_PANE_ERROR }, true);
      const timer = setTimeout(noPane, this.clocks.claimMs);
      timer.unref?.();
      const offer = () => this.broadcast({ type: OFFERED_AS[call.op] ?? 'kubiDesignRequest', sessionId, request });
      const entry: Pending = { sessionId, op: request.op, tabId: null, onClaimed, finish, timer, waiting: [] };
      const nudge = setTimeout(() => {
        if (entry.tabId !== null || !this.pending.has(requestId) || !this.onUnclaimed?.(sessionId)) return;
        clearTimeout(entry.timer);
        entry.timer = setTimeout(noPane, this.clocks.workerClaimMs ?? KUBI_WORKER_CLAIM_MS);
        entry.timer.unref?.();
      }, this.clocks.nudgeMs ?? KUBI_NUDGE_MS);
      const reoffer = setInterval(() => {
        if (entry.tabId === null) offer();
      }, this.clocks.reofferMs ?? KUBI_REOFFER_MS);
      nudge.unref?.();
      reoffer.unref?.();
      entry.waiting.push(nudge, reoffer);
      this.pending.set(requestId, entry);
      signal?.addEventListener('abort', () => finish({ ok: false, error: 'Interrupted.' }, true), { once: true });
      offer();
    });
  }

  /**
   * A tab says it can run `requestId`. The first claim for a live request wins
   * and its clock switches to the long one; later claims are ignored (every tab
   * heard who won). Returns whether this claim was granted.
   */
  claim(sessionId: string, requestId: string, tabId: unknown): boolean {
    const p = this.pending.get(requestId);
    if (!p || p.sessionId !== sessionId || p.tabId !== null) return false;
    if (typeof tabId !== 'string' || !KUBI_TAB_ID.test(tabId)) return false;
    p.tabId = tabId;
    clearTimeout(p.timer);
    p.waiting.forEach(clearTimeout);
    const minutes = Math.max(1, Math.round(this.clocks.doneMs / 60_000));
    p.timer = setTimeout(
      () =>
        p.finish(
          {
            ok: false,
            error: `Kubi did not finish within ${minutes} minute${minutes === 1 ? '' : 's'}. Ask the user whether the Design pane shows a problem, then call again.`,
          },
          true,
        ),
      this.clocks.doneMs,
    );
    p.timer.unref?.();
    this.broadcast({ type: 'kubiDesignClaimed', sessionId, requestId, tabId });
    p.onClaimed?.();
    return true;
  }

  /** The granted tab's answer. Anything from another tab, or for no live request, is dropped. */
  result(sessionId: string, requestId: string, tabId: unknown, ok: unknown, data: unknown, error: unknown): boolean {
    const p = this.pending.get(requestId);
    if (!p || p.sessionId !== sessionId || p.tabId === null || p.tabId !== tabId) return false;
    p.finish(ok === true ? { ok: true, data } : { ok: false, error: kubiErrorText(error) }, false);
    return true;
  }

  /**
   * Whether this tab is running `requestId` right now and it is a `preview`: the
   * one request whose tab may have the desktop shell photograph its window.
   */
  runsPreview(sessionId: string, requestId: string, tabId: unknown): boolean {
    const p = this.pending.get(requestId);
    return !!p && p.op === 'preview' && p.sessionId === sessionId && p.tabId !== null && p.tabId === tabId;
  }

  /** Requests still waiting; for tests. */
  get size(): number {
    return this.pending.size;
  }
}

/**
 * Whether this bridge offers the Kubi design tools: on unless `LINES_KUBI_DESIGN=0`.
 * The web build decides whether a Design pane exists (`VITE_KUBI_URL`); a session
 * whose browser has none gets the bridge's "nobody has the pane up" answer.
 * `home` stays for callers that pass it; Kubi's dev stack no longer gates this.
 */
export function kubiDesignEnabled(env: NodeJS.ProcessEnv = process.env, _home: string = os.homedir()): boolean {
  return env.LINES_KUBI_DESIGN !== '0';
}
