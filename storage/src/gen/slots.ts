import type { WiroError } from './wiro.ts';

/**
 * How many runs wiro takes from us at once. It goes by the balance of our account (one for
 * each full $10, none above $250), which nothing here can read: a refusal says it, in
 * words. So the first one teaches the number, and from then on what does not fit waits
 * here, as queued, instead of being sent to be refused.
 *
 * The balance moves. After a while one more than the last known number is tried: taken, the
 * number grows; refused, it is learnt anew, at the price of that one refusal.
 */
const KNOWN_FOR_MS = 10 * 60_000;
/** For a refusal that has nothing to do with how many run, such as a balance held for cancelled ones. */
const PAUSE_MS = 30_000;

/** wiro's code for "not now". Any other `busy` is one model's or its server's. */
export const ACCOUNT_FULL = 96;

export function createSlots(now: () => number = Date.now) {
  let limit: number | null = null;
  let learntAt = 0;
  let pausedUntil = 0;
  return {
    /** How many may be under way at once; null for as many as there are. */
    room(): number | null {
      if (now() < pausedUntil) return 0;
      if (limit === null) return null;
      return now() - learntAt > KNOWN_FOR_MS ? limit + 1 : limit;
    },
    /** One was taken, which made `under way` this many. */
    taken(underWay: number): void {
      if (limit !== null && underWay > limit) limit = underWay;
    },
    /** One was refused for the account's sake. */
    refused(err: WiroError): void {
      const said = Number(/up to (\d+) tasks?\b/i.exec(err.message)?.[1]);
      if (said >= 1) [limit, learntAt] = [said, now()];
      else pausedUntil = now() + PAUSE_MS;
    },
  };
}
