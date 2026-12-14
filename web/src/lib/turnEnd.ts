/**
 * Conversation mode: when has the user finished? Silence alone cuts people off
 * mid-thought ("I want to see if the… conversation"), so the engine keeps one
 * utterance open across pauses, transcribes it piece by piece as it goes, and
 * asks this module how long the silence must last given what was said so far.
 *
 * Pure, tested in server/src/turnEnd.test.ts.
 */
import { isNoise } from './voiceIntent.ts';

/** Extra quiet a sentence that trails off gets before it is sent. */
export const INCOMPLETE_EXTRA_MS = 1_500;

/** Words a finished thought rarely ends on: the speaker is still going. */
const CONTINUATIONS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'so',
  'to',
  'of',
  'if',
  'in',
  'on',
  'at',
  'for',
  'with',
  'from',
  'by',
  'about',
  'because',
  'that',
  'which',
  'who',
  'when',
  'where',
  'while',
  'then',
  'than',
  'like',
  'as',
  'is',
  'are',
  'was',
  'my',
  'your',
  'our',
  'their',
  'this',
  'these',
  'um',
  'uh',
  'also',
  'maybe',
  'i',
  "i'm",
  "it's",
  'we',
  'you',
]);

/** One transcribed piece, tidied: whisper's dialogue dash and silence output dropped. */
export function cleanSegment(text: string): string {
  const t = text.replace(/^\s*[-–—]\s*/, '').trim();
  return isNoise(t) ? '' : t;
}

/** The pieces of one utterance as one message. */
export function joinSegments(parts: readonly string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Does the text read as a finished thought? Whisper punctuates what it hears as
 * an ending; a trailing ellipsis, a comma, no punctuation at all, or a last word
 * that leads into more ("the", "and", "if") means the speaker is mid-sentence.
 */
export function looksComplete(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/(?:\.\.\.|…|[,;:–—-])["')\]]*$/.test(t)) return false;
  if (!/[.!?]["')\]]*$/.test(t)) return false;
  const last = t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .pop();
  return !(last && CONTINUATIONS.has(last));
}

/** How much quiet ends the turn, given what has been said. */
export function endOfTurnSilenceMs(text: string, pauseMs: number): number {
  return looksComplete(text) ? pauseMs : pauseMs + INCOMPLETE_EXTRA_MS;
}
