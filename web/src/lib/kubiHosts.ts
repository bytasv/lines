/**
 * The Design panes kept alive (KubiPane's `KubiHosts`). A session's Kubi editor
 * (its iframe and the hook that drives it) lives at the app's root, not inside
 * the session view, so switching to another session or tab does not tear it down
 * mid-design: the agent's relayed calls keep running against it in the
 * background, and coming back shows the same canvas without a reload.
 *
 * The session view only shows a slot (`attachKubiSlot`); the host draws the
 * frame over it while it is attached, and keeps it loaded but hidden while it
 * is not. A host with no slot goes once it has nothing to do for a while, or at
 * once when the user closed the pane.
 */
import { useSyncExternalStore } from 'react';

export interface KubiHostEntry {
  sessionId: string;
  origin: string;
  /** Where the pane shows the frame; null while the session is not on screen. */
  slot: HTMLElement | null;
  /** The user closed the pane: go as soon as nothing is in flight. */
  closed: boolean;
}

const hosts = new Map<string, KubiHostEntry>();
const listeners = new Set<() => void>();
let ids: string[] = [];

/**
 * The hosts' `KubiDesign`s (typed in KubiPane), apart from the entries: a host
 * publishes on every render, and only the session view's header listens, so
 * publishing never re-renders a host.
 */
const designs = new Map<string, unknown>();
const designListeners = new Set<() => void>();

function changed(): void {
  const next = [...hosts.keys()];
  if (next.length !== ids.length || next.some((id, i) => id !== ids[i])) ids = next;
  for (const l of listeners) l();
}

function update(sessionId: string, patch: Partial<KubiHostEntry>): void {
  const prev = hosts.get(sessionId);
  if (!prev) return;
  hosts.set(sessionId, { ...prev, ...patch });
  changed();
}

/** The session view shows its pane (`slot`), or stopped showing it (null). */
export function attachKubiSlot(sessionId: string, origin: string, slot: HTMLElement | null): void {
  const prev = hosts.get(sessionId);
  if (!prev) {
    if (!slot) return;
    hosts.set(sessionId, { sessionId, origin, slot, closed: false });
    changed();
    return;
  }
  if (prev.origin !== origin && slot) {
    // Another Kubi (a setting changed): a fresh host.
    hosts.set(sessionId, { sessionId, origin, slot, closed: false });
    changed();
    return;
  }
  if (prev.slot === slot && (!slot || !prev.closed)) return;
  update(sessionId, { slot, closed: slot ? false : prev.closed });
}

/** The user closed the pane: the host goes once its work is done. */
export function closeKubiHost(sessionId: string): void {
  if (hosts.has(sessionId)) update(sessionId, { closed: true });
}

/** The host's latest design state, for the session view's header. */
export function publishKubiDesign(sessionId: string, design: unknown): void {
  if (!hosts.has(sessionId) || designs.get(sessionId) === design) return;
  designs.set(sessionId, design);
  for (const l of designListeners) l();
}

export function dropKubiHost(sessionId: string): void {
  if (!hosts.delete(sessionId)) return;
  if (designs.delete(sessionId)) for (const l of designListeners) l();
  changed();
}

function subscribeDesigns(listener: () => void): () => void {
  designListeners.add(listener);
  return () => designListeners.delete(listener);
}

/** The session's hosted design state, once its host has rendered. */
export function useKubiHostDesign(sessionId: string): unknown {
  return useSyncExternalStore(
    subscribeDesigns,
    () => designs.get(sessionId),
    () => designs.get(sessionId),
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Sessions with a live host, in the order they were opened. */
export function useKubiHostIds(): string[] {
  return useSyncExternalStore(subscribe, () => ids, () => ids);
}

export function useKubiHost(sessionId: string): KubiHostEntry | undefined {
  return useSyncExternalStore(
    subscribe,
    () => hosts.get(sessionId),
    () => hosts.get(sessionId),
  );
}

/** Tests only. */
export function resetKubiHostsForTests(): void {
  hosts.clear();
  designs.clear();
  changed();
}
