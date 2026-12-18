/**
 * Kubi's runner (`kubi-connect`) per repo, as the bridge reports it
 * (`kubiRunnerStatus`, server/src/kubiRunner.ts). One runner serves every
 * session of its repo, so statuses are kept by repo root, and each session
 * learns its root from the status that answered it (`forSession`).
 */
import { useSyncExternalStore } from 'react';
import type { KubiRunnerStatus } from '@lines/shared';

const byRoot = new Map<string, KubiRunnerStatus>();
const rootBySession = new Map<string, string>();
/** Repo roots set up for Kubi (they have `.kubi/`), as the bridge said. */
const configuredRoots = new Set<string>();
const listeners = new Set<() => void>();

export function applyKubiRunnerStatus(status: KubiRunnerStatus, forSession?: string, configured?: boolean): void {
  byRoot.set(status.root, status);
  if (forSession) rootBySession.set(forSession, status.root);
  if (configured) configuredRoots.add(status.root);
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The runner status for the session's repo, once the bridge has said which repo that is. */
export function useKubiRunner(sessionId: string): KubiRunnerStatus | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      const root = rootBySession.get(sessionId);
      return (root && byRoot.get(root)) || null;
    },
    () => null,
  );
}

/** Whether the repo has a Kubi setup (`.kubi/`), so islands are how design works there. */
export function isKubiConfigured(root: string): boolean {
  return configuredRoots.has(root);
}
