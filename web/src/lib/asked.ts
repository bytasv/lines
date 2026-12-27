/**
 * What somebody asked Lines on the landing page, on its way into the app.
 *
 * The page cannot start anything itself: it opens the app's sign-in address with the
 * words in the fragment, which no server is ever sent. The app keeps them in this tab
 * across sign-in and pairing, then puts them into Lines' field.
 *
 * The page is served by the relay's host, which the app does not trust, and anybody can
 * write such a link. So these are words the user may never have seen, and the rules are
 * a matter of security, not of manners:
 *
 *  - They are never sent by themselves. Only the user's own Enter does that.
 *  - They are never put under something: with a dialog or a card in front, a key meant
 *    for that would send them or answer it ({@link mayHandOver}).
 *  - All of them can be read before they are sent: short, on one paragraph, without
 *    invisible characters ({@link cleanAsked}), in a field that shows every line.
 *  - They never start with "/", which could run as a command.
 *
 * No React and no `window` here: the server's node:test runner exercises it.
 */

/** The longest request that is carried over, in characters. */
export const ASKED_MAX = 500;
const PARAM = 'ask';
const STORAGE_KEY = 'lines.asked';
/** Installing the Mac app and pairing it can wait until after lunch. */
const KEPT_FOR_MS = 24 * 60 * 60_000;

/** `raw` as it may be handed over, or null when nothing is left of it. */
export function cleanAsked(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const visible = raw
    .replace(/\s+/g, ' ')
    // Control and format characters, lone surrogates, and whatever else draws nothing.
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replace(/^[\s/]+/, '');
  // By code point, so that no emoji is cut in half.
  return [...visible].slice(0, ASKED_MAX).join('').trim() || null;
}

/** The app's sign-in address, with what was asked. `app` is its origin, empty on the app's own page. */
export function signInHref(app: string, words?: string): string {
  const asked = cleanAsked(words);
  return `${app}/sign-in${asked ? `#${PARAM}=${encodeURIComponent(asked)}` : ''}`;
}

/**
 * What was asked, from a page's fragment, and the fragment without it: a pairing or
 * enrollment code beside it stays for whoever reads that. Null when there is no such
 * parameter at all.
 */
export function readAsked(hash: string): { words: string | null; rest: string } | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (!params.has(PARAM)) return null;
  const words = cleanAsked(params.get(PARAM));
  params.delete(PARAM);
  const rest = params.toString();
  return { words, rest: rest && `#${rest}` };
}

/** Keep the words in this tab: sign-in may leave the page, and pairing takes a while. */
export function keepAsked(words: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ words, at: Date.now() }));
  } catch {
    // No storage in this browser: they are typed again.
  }
}

/** What still waits to be handed over, or null. */
export function pendingAsked(): string | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as { words?: unknown; at?: unknown } | null;
    if (typeof kept?.at !== 'number' || Date.now() - kept.at >= KEPT_FOR_MS) return null;
    // Cleaned again: what is stored is no more trusted than the link was.
    return cleanAsked(kept.words);
  } catch {
    return null;
  }
}

export function dropAsked(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // As in keepAsked.
  }
}

/** What is over the app, and what it has open. */
export interface AskedSurroundings {
  /** The boot splash is up, or "What's new" in it. */
  splash: boolean;
  /** Any dialog: a sign-in, something to review, a file. */
  dialog: boolean;
  /** A design covers the display. */
  preview: boolean;
  /** A project is open, without which Lines has nowhere to start a session. */
  project: boolean;
  /** This computer has a Lines: an older desktop app has none, and nobody sees another person's. */
  lines: boolean;
  /** Lines waits for an answer, which is what Enter in its field would give. */
  card: boolean;
}

/** Whether the words may go into Lines' field now. */
export function mayHandOver(now: AskedSurroundings): boolean {
  return now.lines && now.project && !now.card && !now.splash && !now.dialog && !now.preview;
}

let handedOver: string | null = null;

/** The words went into Lines' field: gone from the tab, and known to {@link holdsAsked}. */
export function noteHandedOver(words: string): void {
  handedOver = words;
  dropAsked();
}

/** Whether `text` still has the words of a link in it, which have to be in sight whole. */
export function holdsAsked(text: string): boolean {
  return handedOver !== null && text.includes(handedOver);
}
