/**
 * Per-machine connect refusals, and how a refused link backs off.
 *
 * DOM-free, so the server's runner can test it (server/src/connectRefusal.test.ts).
 */

/**
 * Why each machine refused this browser's channel, keyed by deviceId.
 *
 * One slot per machine: the window links to several machines at once, and a
 * single shared slot let a guest machine's refusal (re-sent on every backoff
 * redial) overwrite the primary's enrollable one, leaving the window on the
 * loading splash instead of the enroll form.
 */
export type ConnectRefusals = Record<string, string>;

/**
 * The refusal reason that belongs to `deviceId`, or null.
 *
 * A refusal belongs to the machine that sent it. A secondary machine refusing
 * (a shared machine with no invite grant, say) must neither show on another
 * machine's connecting screen nor hide that machine's own refusal.
 */
export function refusalFor(refusals: ConnectRefusals, deviceId: string): string | null {
  return Object.prototype.hasOwnProperty.call(refusals, deviceId) ? refusals[deviceId] : null;
}

/** `refusals` with `deviceId`'s set to `reason`; the same object when nothing changes. */
export function setRefusalFor(refusals: ConnectRefusals, deviceId: string, reason: string): ConnectRefusals {
  return refusals[deviceId] === reason ? refusals : { ...refusals, [deviceId]: reason };
}

/**
 * The refusals left after clearing `deviceId`'s: other machines' stay put.
 * Returns the same object when `deviceId` had none, so callers can skip no-op sets.
 */
export function clearRefusalFor(refusals: ConnectRefusals, deviceId: string): ConnectRefusals {
  if (!Object.prototype.hasOwnProperty.call(refusals, deviceId)) return refusals;
  const next = { ...refusals };
  delete next[deviceId];
  return next;
}

/**
 * Stand-in refusal for a machine remembered (across a reload) as requiring an
 * enrolled key, before it has refused anything on this page. Worded like the
 * bridge's own refusal so the gate's checks treat it the same.
 */
export const ENROLL_REQUIRED_REASON = 'this machine requires an end-to-end encrypted channel';

export const REFUSED_RETRY_BASE_MS = 1_500;
export const REFUSED_RETRY_CAP_MS = 5 * 60_000;

/**
 * Re-dial delay for a link refused for a reason waiting cannot fix.
 *
 * `refusals` counts consecutive refusals (1 for the first). Doubles from the
 * ordinary reconnect delay up to five minutes, instead of retrying a refusal
 * every 1.5s forever.
 */
export function refusedReconnectDelay(refusals: number): number {
  const n = Math.max(1, Math.floor(refusals));
  return Math.min(REFUSED_RETRY_CAP_MS, REFUSED_RETRY_BASE_MS * 2 ** Math.min(n - 1, 20));
}

/**
 * Machines that refused this browser for want of an enrolled key, as a list of
 * deviceIds. Persisted so a reload or wake goes straight to the quiet enrollment
 * hold instead of re-learning the requirement from a refused plaintext frame.
 * Kept beside the pins (`lines.e2ee.pins`); pinning a key forgets the entry.
 */
const REQUIRES_KEY = 'lines.e2ee.requires';

function readRequires(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REQUIRES_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** True when `deviceId` has refused this browser for want of an enrolled key and none is pinned since. */
export function requiresEnrollment(deviceId: string): boolean {
  return readRequires().includes(deviceId);
}

/** Remember that `deviceId` refuses this browser until it enrols a key. */
export function rememberRequiresEnrollment(deviceId: string): void {
  const ids = readRequires();
  if (ids.includes(deviceId)) return;
  localStorage.setItem(REQUIRES_KEY, JSON.stringify([...ids, deviceId]));
}

/** Forget the requirement: enrolled, or the machine greeted this browser without one. */
export function forgetRequiresEnrollment(deviceId: string): void {
  const ids = readRequires();
  if (!ids.includes(deviceId)) return;
  const rest = ids.filter((id) => id !== deviceId);
  if (rest.length) localStorage.setItem(REQUIRES_KEY, JSON.stringify(rest));
  else localStorage.removeItem(REQUIRES_KEY);
}
