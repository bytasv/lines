/**
 * When the Design pane tries the live-components connect again by itself after
 * Kubi failed it (a transient Kubi API stall, say): after 5, 15 and 30 s, then
 * it stops and the error stands until the user presses Retry.
 */
export const KUBI_CONNECT_RETRY_MS = [5_000, 15_000, 30_000] as const;

/** The wait before retry number `attempt` (0-based), or null once the retries are used up. */
export function connectRetryDelay(attempt: number): number | null {
  if (!Number.isInteger(attempt) || attempt < 0) return null;
  return KUBI_CONNECT_RETRY_MS[attempt] ?? null;
}
