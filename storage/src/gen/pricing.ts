import { costOf, type GenDraft, type GenModel } from '../../../shared/genAi.ts';
import type { ProviderTask } from './provider.ts';

/** How long a success waits for its charge to be booked before the list price stands in. */
export const CHARGE_GRACE_MS = 15_000;

/** What a run is expected to cost: the sum the button shows, worked out here again. */
export const estimateFor = (model: GenModel, draft: GenDraft): number => Math.max(0, costOf(model, draft).total);

/**
 * What a finished run cost. `undefined`: not booked yet, ask again. Only a success is
 * charged, so for the others the provider's word is taken when it gives one, and nothing is
 * claimed when it does not. `expectedUsd` is what the run was estimated at: it stands where
 * the provider never says.
 */
export function actualCost(task: ProviderTask, sinceEndMs: number, expectedUsd: number | null = null): number | null | undefined {
  if (task.chargedUsd !== null) return task.chargedUsd;
  if (task.cost) return task.cost === 'as-expected' ? expectedUsd : null;
  if (sinceEndMs < CHARGE_GRACE_MS) return undefined;
  return task.state === 'succeeded' ? task.totalUsd : null;
}

/** A job's cost from its runs': what is known of it, null when nothing is. */
export function jobCost(tasks: { actualUsd: number | null }[]): number | null {
  const known = tasks.flatMap((t) => (t.actualUsd === null ? [] : [t.actualUsd]));
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/** The first moment of the calendar month, in UTC: what the cap counts from. */
export const monthStart = (now: number): Date => {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};
