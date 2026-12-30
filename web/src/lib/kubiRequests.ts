/**
 * Relayed `render_design` / `read_design` calls waiting for this tab's Design
 * pane (see server/src/kubiDesignRelay.ts).
 *
 * A request arrives on every owner tab. A tab that shows the session with the
 * pane available claims it; the bridge grants exactly one claim and tells every
 * tab who won, so only one tab ever draws a given design. Requests nobody claims
 * are cancelled by the bridge after its claim clock (20 s); a stale entry is also
 * dropped here after a while in case that cancel never arrived.
 *
 * A `preview` (pictures of the designs, for a phone) and a `looks` (how the live
 * components look, for a pane that cannot run them) come the same way, but only into
 * the queue of the desktop app's hidden Design worker on the session's own machine. Any
 * other window would open its Design pane for it, in front of the user, and take the
 * worker's work.
 */
import { useSyncExternalStore } from 'react';
import type { KubiDesignRequest } from '@lines/shared';

/** This page load's id for claims: random, so two tabs never share one. */
export const TAB_ID = (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`).replace(/[^A-Za-z0-9_-]/g, '');

/** Past this a request nobody started is dropped: the bridge gave up on it long before. */
const STALE_MS = 60_000;

export interface QueuedKubiRequest {
  sessionId: string;
  request: KubiDesignRequest;
  receivedAt: number;
  /** Set when this tab sent its claim; the bridge's `kubiDesignClaimed` decides. */
  claimed: boolean;
  /** The bridge granted this tab's claim: it is this tab's to run. */
  granted: boolean;
}

const queue = new Map<string, QueuedKubiRequest>();
const listeners = new Set<() => void>();
let snapshots = new Map<string, QueuedKubiRequest[]>();

function changed(): void {
  snapshots = new Map();
  for (const l of listeners) l();
}

function prune(now = Date.now()): void {
  for (const [id, q] of queue) if (!q.granted && now - q.receivedAt > STALE_MS) queue.delete(id);
}

/** Whether only the Design worker takes this call. */
export function isWorkerOp(op: KubiDesignRequest['op']): boolean {
  return op === 'preview' || op === 'looks';
}

/**
 * A request from the bridge (`kubiDesignRequest`, `kubiPreviewRequest`, `kubiLooksRequest`).
 * `worker`: this window is the Design worker of the machine that sent it.
 */
export function addKubiRequest(sessionId: string, request: KubiDesignRequest, worker: boolean): void {
  if (isWorkerOp(request.op) && !worker) return;
  prune();
  if (queue.has(request.requestId)) return;
  queue.set(request.requestId, { sessionId, request, receivedAt: Date.now(), claimed: false, granted: false });
  changed();
}

/** The bridge granted the claim to some tab: run it here if it was this tab, otherwise drop it. */
export function kubiRequestClaimed(requestId: string, tabId: string): void {
  const q = queue.get(requestId);
  if (!q) return;
  if (tabId === TAB_ID) queue.set(requestId, { ...q, granted: true });
  else queue.delete(requestId);
  changed();
}

/** The bridge stopped waiting (`kubiDesignCancel`), or this tab finished it. */
export function dropKubiRequest(requestId: string): void {
  if (queue.delete(requestId)) changed();
}

/** Mark a request as claimed by this tab, so the claim is sent once. */
export function markKubiClaimed(requestId: string): void {
  const q = queue.get(requestId);
  if (!q || q.claimed) return;
  queue.set(requestId, { ...q, claimed: true });
  changed();
}

function forSession(sessionId: string): QueuedKubiRequest[] {
  let list = snapshots.get(sessionId);
  if (!list) {
    list = [...queue.values()].filter((q) => q.sessionId === sessionId).sort((a, b) => a.receivedAt - b.receivedAt);
    snapshots.set(sessionId, list);
  }
  return list;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What the desktop shell was asked to photograph and has not answered yet, by id (`kubiPreviewShot`). */
const shots = new Map<string, (outcome: { ok: boolean; error?: string }) => void>();

/** Resolves once the shell is done with this shot, so the page can move on; rejects when it failed, or never says. */
export function kubiShotAnswered(shotId: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => kubiShotDone(shotId, false, 'The desktop app did not take the picture in time.'), ms);
    shots.set(shotId, ({ ok, error }) => {
      clearTimeout(timer);
      if (ok) resolve();
      else reject(new Error(error || 'The desktop app could not take the picture.'));
    });
  });
}

/** The bridge passed on the shell's answer (`kubiPreviewShotDone`). */
export function kubiShotDone(shotId: string, ok: boolean, error?: string): void {
  const settle = shots.get(shotId);
  shots.delete(shotId);
  settle?.({ ok, error });
}

let sessionIds: string[] = [];
function queuedSessionIds(): string[] {
  const next = [...new Set([...queue.values()].map((q) => q.sessionId))].sort();
  if (next.length !== sessionIds.length || next.some((id, i) => id !== sessionIds[i])) sessionIds = next;
  return sessionIds;
}

/** Sessions with a request queued in this tab (the desktop Design worker hosts their panes). */
export function useKubiRequestSessionIds(): string[] {
  return useSyncExternalStore(subscribe, queuedSessionIds, queuedSessionIds);
}

/** The session's queued requests, oldest first; a stable array between changes. */
export function useKubiRequests(sessionId: string): QueuedKubiRequest[] {
  return useSyncExternalStore(
    subscribe,
    () => forSession(sessionId),
    () => forSession(sessionId),
  );
}
