import type { ModelProvider, UsageSnapshot, UsageWindow } from '@lines/shared';

/**
 * Which plan limit matters, and when it deserves a colour. The rail's trigger, the
 * usage card and a phone's cards all read these, so they never disagree.
 */

/** Hue is for attention only: no tone means there is nothing to look at. */
export type UsageTone = 'yellow' | 'red';

/** Project a reading for all three displays without changing the saved account verdict. */
export function openaiDisplay(usage: UsageSnapshot | null) {
  if (!usage || usage.allowed === false) return { usage };
  const primary = usage.windows.find(w => w.id === 'openai_primary');
  const week = usage.windows.find(w => w.id === 'openai_secondary' && !windowElapsed(w));
  const full = primary && primary.utilization >= 100 && !windowElapsed(primary);
  const credits = usage.credits?.enabled && !usage.credits.exhausted;
  const overage = full && credits && week && week.utilization < 100;
  const continuing = usage.allowed === true || !usage.limitReached || overage;
  if (!continuing) return { usage };

  const notice = full && credits && usage.limitReached ? 'Using credits' : undefined;
  const current = usage.limitReached ? { ...usage, limitReached: false } : usage;
  if (!week || !primary || !(primary.soft || full)) return { usage: current, notice };
  const others = usage.windows.filter(w => w !== primary && w !== week);
  return {
    usage: { ...current, windows: [week, { ...primary, soft: true }, ...others] },
    notice,
  };
}

/** Yellow from 85% used, red at 100%. */
export function percentTone(percent: number): UsageTone | null {
  return percent >= 100 ? 'red' : percent >= 85 ? 'yellow' : null;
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

/** One fill of a plan's bar. Not `current`: a soft or elapsed reading, so nothing is drawn for it. */
export interface UsageBar {
  window: UsageWindow;
  tone: UsageTone | null;
  current: boolean;
}

/**
 * What a plan's bar shows, front to back: the 5-hour limit, then the week. The front one
 * never stands for another window; the one behind gives way to a fuller weekly limit that
 * is running out, and is left out when nothing else limits the account. Null without a
 * reading.
 */
export function barWindows(usage: UsageSnapshot | null, provider: ModelProvider): UsageBar[] | null {
  if (!usage || usage.windows.length === 0) return null;
  const binding = bindingWindows(usage);
  const bar = (window: UsageWindow): UsageBar => ({
    window,
    tone: windowTone(window, provider, usage),
    current: binding.includes(window),
  });
  // Anthropic's session window by name where it exists, else simply the first:
  // OpenAI's primary window is already first (see parseOpenaiUsage).
  const front = usage.windows.find((w) => w.id === 'five_hour') ?? usage.windows[0];
  const others = binding.filter((w) => w !== front);
  let behind = others.find((w) => w.id === 'seven_day') ?? others[0];
  for (const w of others) {
    if (w.utilization > behind.utilization && windowTone(w, provider, usage)) behind = w;
  }
  const bars = behind ? [bar(front), bar(behind)] : [bar(front)];
  if (usage.limitReached && !bars.some((b) => b.tone === 'red')) {
    const first = bars.find((b) => b.current);
    if (first) first.tone = 'red';
  }
  return bars;
}
