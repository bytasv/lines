/**
 * The pane beside a session's chat: which of its views is open, the plan, its assets or
 * the Kubi design, and which plan is being read in it. Kept per session in this browser,
 * so a reload or a switch of sessions brings it back.
 *
 * A phone has no room beside the chat: there the plan lies over it (`phone`), which
 * is never kept, since nothing opens by itself on a phone.
 */
import { useSyncExternalStore } from 'react';
import { isPhoneNow } from './layout.ts';

export type PaneView = 'plan' | 'assets' | 'design';

/** The key the Design pane had when it was the only one ('1' while open): still its own. */
const VIEW_KEY = 'lines.designPane.';
/** 'closed' once the user has closed a plan in the session, else the last plan it showed. */
const PLAN_KEY = 'lines.planPane.';
const CLOSED = 'closed';

const listeners = new Set<() => void>();
const views = new Map<string, PaneView | null>();
/** The older plan being read; none is the latest. */
const reading = new Map<string, string>();
/** Settled from the open Design pane: the plan that comes of it takes the pane. */
const expected = new Set<string>();
/** The session whose plan lies over the chat on a phone. */
let phone: string | null = null;

function changed(): void {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* not kept: the pane is closed after a reload */
  }
}

export function paneView(sessionId: string): PaneView | null {
  let view = views.get(sessionId);
  if (view === undefined) {
    const kept = read(VIEW_KEY + sessionId);
    view = kept === '1' ? 'design' : kept === 'plan' || kept === 'assets' ? kept : null;
    views.set(sessionId, view);
  }
  return view;
}

export function setPaneView(sessionId: string, view: PaneView | null): void {
  if (view !== 'plan') reading.delete(sessionId);
  views.set(sessionId, view);
  write(VIEW_KEY + sessionId, view === 'design' ? '1' : view);
  changed();
}

export function usePaneView(sessionId: string): PaneView | null {
  return useSyncExternalStore(subscribe, () => paneView(sessionId));
}

/** Opens a plan where this screen shows one; no `requestId` is the latest. */
export function openPlan(sessionId: string, requestId: string | null = null): void {
  if (requestId) reading.set(sessionId, requestId);
  else reading.delete(sessionId);
  if (isPhoneNow()) {
    phone = sessionId;
    changed();
  } else {
    setPaneView(sessionId, 'plan');
  }
}

/** Reads another of the session's plans in the open pane; null is the latest. */
export function readPlan(sessionId: string, requestId: string | null): void {
  if (requestId) reading.set(sessionId, requestId);
  else reading.delete(sessionId);
  changed();
}

export function usePlanReading(sessionId: string): string | null {
  return useSyncExternalStore(subscribe, () => reading.get(sessionId) ?? null);
}

export function closePhonePlan(): void {
  if (phone === null) return;
  reading.delete(phone);
  phone = null;
  changed();
}

export function usePhonePlanOpen(sessionId: string): boolean {
  return useSyncExternalStore(subscribe, () => phone === sessionId);
}

// ── Whether a plan may open by itself (planFocus.ts) ─────────────────────────

/** The user closed a plan: from now on none opens by itself in this session. */
export function notePlanClosed(sessionId: string): void {
  write(PLAN_KEY + sessionId, CLOSED);
}

/** This plan has been on screen: it does not open by itself again. */
export function notePlanShown(sessionId: string, requestId: string): void {
  if (!planClosed(sessionId)) write(PLAN_KEY + sessionId, requestId);
}

export function planClosed(sessionId: string): boolean {
  return read(PLAN_KEY + sessionId) === CLOSED;
}

export function planShown(sessionId: string, requestId: string): boolean {
  return read(PLAN_KEY + sessionId) === requestId;
}

export function expectPlan(sessionId: string): void {
  expected.add(sessionId);
}

/** Whether the pane is still on the design a plan was asked for. Asked once per plan. */
export function takeExpectedPlan(sessionId: string): boolean {
  return expected.delete(sessionId) && paneView(sessionId) === 'design';
}

// ── Pruning, with the session's drafts (store.ts) ────────────────────────────

/** The sessions something is kept for. */
export function paneSessionIds(): string[] {
  try {
    return Object.keys(localStorage).flatMap((key) =>
      [VIEW_KEY, PLAN_KEY].filter((prefix) => key.startsWith(prefix)).map((prefix) => key.slice(prefix.length)),
    );
  } catch {
    return [];
  }
}

export function prunePanes(doomed: Iterable<string>): void {
  for (const id of doomed) {
    views.delete(id);
    reading.delete(id);
    write(VIEW_KEY + id, null);
    write(PLAN_KEY + id, null);
  }
}
