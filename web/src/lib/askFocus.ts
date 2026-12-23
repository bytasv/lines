import { isTyping } from './askKeys';

/**
 * Cards that already took the keyboard, by key. Module-level rather than a ref:
 * the transcript renders a window of items and backfills it, so a card can
 * genuinely remount, and must not re-steal focus from wherever the user has
 * moved on to.
 */
const claimed = new Set<string>();

/** Focus a card that just appeared, once, so a keyboard answer needs no click to start. */
export function claimFocus(key: string, target: () => HTMLElement | null | undefined): void {
  if (claimed.has(key)) return;
  const active = document.activeElement as HTMLElement | null;
  // Mid-sentence in the composer outranks a card that just appeared, and so
  // does work inside an embedded frame (the Kubi canvas).
  if (active && (active.tagName === 'IFRAME' || isTyping(active))) return;
  claimed.add(key);
  // No scroll: the card mounts at the bottom while the transcript's autoscroll
  // is still running, and a focus-driven scroll can unpin follow-the-stream.
  target()?.focus({ preventScroll: true });
}
