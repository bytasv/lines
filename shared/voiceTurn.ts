/**
 * Conversation mode's end-of-turn rules, shared by the bridge's speech pipeline
 * (which decides) and the browser (which falls back to its own when the bridge
 * cannot). Pure.
 *
 * Measured on the user's own recordings (18 real pauses): Smart Turn alone was
 * right 16 times and never made anyone wait; overruled when a list has just been
 * announced ("let's do three things."), 17. A local LLM judge was slower and
 * kept people waiting on disfluent but finished sentences, so it is not used.
 */

/** Smart Turn's probability of "finished" at or above which the turn ends at once. */
export const SMART_TURN_THRESHOLD = 0.5;

/** Silence that closes a stretch of speech: what Silero must hear before the turn is judged. */
export const VOICE_PAUSE_PROBE_MS = 450;

/**
 * Extra silence a turn Smart Turn judged unfinished gets before it is sent
 * anyway: somebody who trailed off and stays quiet still means it.
 */
export const VOICE_UNFINISHED_EXTRA_MS = 1_500;

/**
 * The extra silence when Smart Turn is sure the speaker is mid-sentence
 * (below {@link VOICE_SURE_UNFINISHED}): long enough to think. A real recording's
 * "Add caching to the… [3.1 s] …session list endpoint" was split at 1.5 s.
 */
export const VOICE_UNFINISHED_SURE_EXTRA_MS = 3_000;
export const VOICE_SURE_UNFINISHED = 0.2;

/** How long past the pause an unfinished turn waits for more, given Smart Turn's verdict. */
export function unfinishedWaitMs(smartTurn: number): number {
  return smartTurn < VOICE_SURE_UNFINISHED ? VOICE_UNFINISHED_SURE_EXTRA_MS : VOICE_UNFINISHED_EXTRA_MS;
}

/**
 * The speaker has just said that more is coming — "three things", "a couple of
 * points", a trailing colon — and has not listed them yet. Ends with it: a list
 * that follows in the same breath is the rest of the turn.
 */
export function announcesList(text: string): boolean {
  const t = text.trim();
  if (/:\s*$/.test(t)) return true;
  return /\b(?:two|three|four|five|six|a few|a couple of|couple of|several|some|few)\s+(?:things|steps|changes|points|items|questions|issues|parts|ideas|requests)\b[.!]?\s*$/i.test(
    t,
  );
}

/** Is the turn over, given Smart Turn's verdict on the audio and the words so far? */
export function turnComplete(smartTurn: number, text: string): boolean {
  return smartTurn >= SMART_TURN_THRESHOLD && !announcesList(text);
}

/**
 * whisper-server's `verbose_json` names the language it detected in full
 * ("lithuanian"); the rest of the app speaks ISO 639-1. Covers the languages
 * Settings offers (VOICE_LANGUAGES) and a few more common ones.
 */
const WHISPER_LANGUAGE_NAMES: Record<string, string> = {
  english: 'en',
  lithuanian: 'lt',
  latvian: 'lv',
  estonian: 'et',
  polish: 'pl',
  german: 'de',
  french: 'fr',
  spanish: 'es',
  italian: 'it',
  portuguese: 'pt',
  dutch: 'nl',
  swedish: 'sv',
  danish: 'da',
  norwegian: 'no',
  finnish: 'fi',
  czech: 'cs',
  ukrainian: 'uk',
  russian: 'ru',
  turkish: 'tr',
  japanese: 'ja',
  korean: 'ko',
  chinese: 'zh',
  greek: 'el',
  hungarian: 'hu',
  romanian: 'ro',
  slovak: 'sk',
  slovenian: 'sl',
  croatian: 'hr',
  bulgarian: 'bg',
  arabic: 'ar',
  hebrew: 'he',
  hindi: 'hi',
};

/** A whisper language name or code as an ISO 639-1 code; undefined when unknown. */
export function whisperLanguageCode(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  if (/^[a-z]{2}$/.test(n)) return n;
  return WHISPER_LANGUAGE_NAMES[n];
}

/** English's commonest small words: plenty of them in any English sentence, few in another language. */
const ENGLISH_FUNCTION_WORDS = new Set(
  (
    'the a an to of and or but is are was were be been it its in on at for with from by as that this these those ' +
    'you i we they he she my your our their me us them can could would should will do does did not no yes what why ' +
    'how when where which who if then so just please there here about all some any also now let lets let\'s okay ok hey ' +
    'have has had get go want need make look check run'
  ).split(' '),
);

/** Letters English never uses but the other languages Lines hears often do (Lithuanian, Latvian, Polish, German…). */
const NON_ENGLISH_LETTERS = /[ąčęėįšųūžāēīķļņģłśźżćńäöüßéèêàâçñåøæõ]/giu;

/**
 * Does a transcript read as English? Used when the dictation language is
 * `auto` and English was detected before, so Parakeet took the clip: anything
 * that does not read as English goes back to whisper, which detects again.
 * Short texts are judged by their letters alone; longer ones also need some of
 * English's small words (Lithuanian without diacritics has none of them).
 */
export function looksEnglish(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  if (words.length === 0) return true;
  const foreign = (text.match(NON_ENGLISH_LETTERS) ?? []).length;
  const english = words.filter((w) => ENGLISH_FUNCTION_WORDS.has(w)).length;
  if (words.length <= 3) return foreign === 0;
  if (foreign >= 2 && english / words.length < 0.2) return false;
  return english / words.length >= 0.12;
}
