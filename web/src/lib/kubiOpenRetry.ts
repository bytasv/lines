/**
 * When the Design pane loads a linked document again by itself after Kubi could
 * not open it (`load-failed`: a slow or restarting Kubi API, say): after 2 and
 * 8 s, then the call fails with Kubi's reason. Signed out, no access and a
 * missing document are never retried: loading again does not change them.
 */
export const KUBI_OPEN_RETRY_MS = [2_000, 8_000] as const;

/** The wait before retry number `attempt` (0-based) of `problem`, or null when it is not retried (any more). */
export function openRetryDelay(problem: string | null, attempt: number): number | null {
  if (problem !== 'load-failed' || !Number.isInteger(attempt) || attempt < 0) return null;
  return KUBI_OPEN_RETRY_MS[attempt] ?? null;
}
