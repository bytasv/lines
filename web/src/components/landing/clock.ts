/*
 * What the end of the landing page asks, by the reader's own clock. The story before it went by one
 * too, and opened with somebody saying "Hey Lines". No React here: server/src/landingClock.test.ts
 * runs it.
 */

export interface Hours {
  /** The hour it starts at. */
  from: number;
  asks: string;
  /** What one could say then, in grey where they would write it. */
  idea: string;
}

export const HOURS: Hours[] = [
  { from: 5, asks: 'What shall we work on today?', idea: 'what needs me first?' },
  { from: 11, asks: 'What shall we work on?', idea: 'draw three ideas for our settings page' },
  { from: 18, asks: 'One more thing before you go?', idea: 'fix the failing tests while I cook' },
  { from: 22, asks: 'Ask now, read it in the morning.', idea: 'start the big refactor, I’m off to bed' },
];

/** The small hours are still last night's. */
export const hoursOf = (now: Date): Hours =>
  HOURS.reduce((found, hours) => (now.getHours() >= hours.from ? hours : found), HOURS[HOURS.length - 1]);

/** Whether the reader's own clock has twelve hours. */
export const hasHalfDays = (locale?: string): boolean => new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 ?? false;

/** The time by the kind of clock they have, and in English as the page is: 08:15, or 8:15 AM. */
export function clockTime(now: Date, halfDays: boolean): string {
  return now
    .toLocaleTimeString(halfDays ? 'en-US' : 'en-GB', { hour: halfDays ? 'numeric' : '2-digit', minute: '2-digit' })
    .replace(/\s/g, ' ');
}

/** How long until the minute changes. */
export const untilNextMinute = (now: Date): number => 60_000 - (now.getTime() % 60_000);
