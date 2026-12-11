import { useState, type ReactNode } from 'react';

/** Must match the `lines-text-shimmer` animation's duration in index.css. */
const SHIMMER_PERIOD_MS = 2000;

/**
 * The `animation-delay` that pins a shimmer's phase to the wall clock, so every
 * shimmer on screen sweeps together and an element that replaces another picks
 * the sweep up where the old one was instead of restarting it.
 *
 * Taken once, at mount: changing it on a running animation would jump the sweep.
 */
export function useShimmerDelay(): string {
  const [delay] = useState(() => `-${Date.now() % SHIMMER_PERIOD_MS}ms`);
  return delay;
}

/**
 * Live status text with the sweeping highlight (`.lines-shimmer-text`), its
 * phase pinned to the wall clock (see {@link useShimmerDelay}): the activity
 * row's "Thinking…" giving way to a step's label, a label changing.
 */
export function ShimmerText({ children }: { children: ReactNode }) {
  const delay = useShimmerDelay();
  return (
    <span className="lines-shimmer-text" style={{ animationDelay: delay }}>
      {children}
    </span>
  );
}
