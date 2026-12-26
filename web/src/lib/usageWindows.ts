import type { ModelProvider, UsageSnapshot, UsageWindow } from '@lines/shared';

/**
 * Which plan limit matters, and when it deserves a colour. The rail's trigger, the
 * usage card and a phone's cards all read these, so they never disagree.
 */

/** Hue is for attention only: no tone means there is nothing to look at. */
export type UsageTone = 'yellow' | 'red';

/** Yellow above 75% used, red at 100%. */
export function percentTone(percent: number): UsageTone | null {
  return percent >= 100 ? 'red' : percent > 75 ? 'yellow' : null;
}

/** True when the window's `resetsAt` has passed: its reading predates the reset,
 *  so it must not pass for current. False when the reset time is unknown. */
export function windowElapsed(w: { resetsAt: string | null }): boolean {
  if (!w.resetsAt) return false;
  const ms = new Date(w.resetsAt).getTime() - Date.now();
  return Number.isFinite(ms) && ms <= 0;
}

/**
 * The windows that limit this account. A soft one has been seen past 100% without
 * stopping anything, so it never leads: with OpenAI's 5-hour window soft, the weekly
 * one does. An elapsed window is a pre-reset reading, so it steps aside the same way.
 * All of them, when that leaves none.
 */
export function bindingWindows(usage: UsageSnapshot): UsageWindow[] {
  const binding = usage.windows.filter((w) => !w.soft && !windowElapsed(w));
  return binding.length > 0 ? binding : usage.windows;
}

/**
 * Past 100% and not blocked: the window is not what limits this account. OpenAI
 * only: Claude's payload never says whether it is blocked, so an absent
 * `limitReached` there means "not told", not "allowed".
 */
export function overButAllowed(w: UsageWindow, provider: ModelProvider, usage: UsageSnapshot): boolean {
  return provider === 'openai' && w.utilization >= 100 && !usage.limitReached;
}

/** A window's colour. One that is elapsed, soft or over but still allowed stays neutral. */
export function windowTone(w: UsageWindow, provider: ModelProvider, usage: UsageSnapshot): UsageTone | null {
  if (w.soft || windowElapsed(w) || overButAllowed(w, provider, usage)) return null;
  return percentTone(w.utilization);
}

/**
 * The one window a single bar stands for: the 5-hour limit, unless a fuller one is
 * running out. Null without a reading.
 */
export function leadingWindow(
  usage: UsageSnapshot | null,
  provider: ModelProvider,
): { window: UsageWindow; tone: UsageTone | null } | null {
  if (!usage || usage.windows.length === 0) return null;
  const windows = bindingWindows(usage);
  // Anthropic's session window by name where it exists, else simply the first:
  // OpenAI's primary window is already first (see parseOpenaiUsage).
  let window = windows.find((w) => w.id === 'five_hour') ?? windows[0];
  for (const w of windows) {
    if (w.utilization > window.utilization && windowTone(w, provider, usage)) window = w;
  }
  return { window, tone: usage.limitReached ? 'red' : windowTone(window, provider, usage) };
}
