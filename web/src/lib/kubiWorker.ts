/**
 * The desktop app's Design worker: a hidden window of this same web app that
 * runs the Design pane (KubiPane's `KubiHosts`) when no window the user sees has
 * it open, so the agent can design while the user drives it from a phone.
 *
 * The shell opens it with `kubiWorker=1` in the hash when the bridge reports a
 * Kubi call nobody claimed (server/src/kubiDesignRelay.ts). It is a full client
 * of the bridge (same sign-in, same pairing), but it shows nothing, plays no
 * alerts, and claims a call only after a visible window had its chance
 * ({@link KUBI_WORKER_CLAIM_DELAY_MS}), so a pane the user is looking at always
 * does the work.
 */

const KEY = 'lines.kubiWorker';

function readFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (/(^|[#&])kubiWorker=1(&|$)/.test(window.location.hash)) {
      // The app rewrites the hash once it has read its own parameters: keep the flag for this window.
      sessionStorage.setItem(KEY, '1');
      return true;
    }
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** This window is the desktop app's hidden Design worker. */
export const KUBI_WORKER = readFlag();

/** How long the worker leaves a new call for a visible window to claim first. */
export const KUBI_WORKER_CLAIM_DELAY_MS = 1_500;
