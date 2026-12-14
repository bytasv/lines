/**
 * Conversation mode: what a transcribed utterance means. English only in v1 —
 * in any other language everything is a prompt and the panel's buttons do the
 * rest. Pure, tested in server/src/voiceIntent.test.ts.
 */

export type VoiceIntent =
  | { kind: 'stop' }
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'repeat' }
  | { kind: 'exit' }
  | { kind: 'noise' }
  | { kind: 'prompt'; text: string };

/**
 * What whisper writes for silence, breathing or room noise. Matched against the
 * whole utterance only, so a real sentence containing "thank you" still goes
 * through. Grows with real use.
 */
const HALLUCINATIONS = new Set([
  'thank you',
  'thanks',
  'thank you for watching',
  'thanks for watching',
  'thank you very much',
  'you',
  'bye',
  'okay',
  'ok',
  'hmm',
  'mm',
  'uh',
  'um',
  'oh',
  'so',
  'the end',
  'subtitles by the amaraorg community',
  'blank audio',
  'silence',
  'music',
  'applause',
  'laughter',
  'inaudible',
]);

/** Lower case, bracketed tags (`[BLANK_AUDIO]`, `(music)`) and punctuation dropped. */
export function normalizeUtterance(text: string): string {
  return text
    .toLowerCase()
    .replace(/[[(][^\])]*[\])]/g, ' ')
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Nothing but whisper's stock output for silence. */
export function isNoise(text: string): boolean {
  const n = normalizeUtterance(text);
  if (!n) return true;
  // "[BLANK_AUDIO]" etc. are dropped by the normalizer; also its word form.
  return HALLUCINATIONS.has(n) || HALLUCINATIONS.has(n.replace(/_/g, ' '));
}

function words(text: string): string[] {
  return normalizeUtterance(text).split(' ').filter(Boolean);
}

/**
 * Most of the utterance repeats what was just spoken aloud: the mic heard the
 * speaker. Compared as word sets, since whisper rarely gets an echo verbatim.
 */
export function isEcho(heard: string, spoken: readonly string[]): boolean {
  const said = words(heard);
  if (said.length === 0) return false;
  const recent = new Set(spoken.flatMap(words));
  if (recent.size === 0) return false;
  const hits = said.filter((w) => recent.has(w)).length;
  return said.length >= 3 ? hits / said.length >= 0.7 : hits === said.length;
}

const STOP = /^(?:(?:please|okay|ok|hey|no)\s+)*(?:stop|stop it|stop that|stop now|stop the agent|stop working|cancel|cancel that|abort|halt|hold on|wait stop)(?:\s+(?:please|now|it))*$/;
const YES = /^(?:yes|yeah|yep|yup|sure|confirm|confirmed|do it|stop it|yes stop|yes please|go ahead|correct|affirmative)(?:\s+(?:please|stop|stop it|do it))*$/;
const NO = /^(?:no|nope|nah|don't|do not|cancel|keep going|carry on|continue|go on|never mind|nevermind|no keep going|no thanks|no don't)(?:\s+(?:please|thanks|keep going))*$/;
const REPEAT = /^(?:(?:can you|could you|please)\s+)?(?:say (?:that|it) again|repeat(?: that| it)?|what did you say|come again|pardon|sorry what)(?:\s+please)?$/;
const EXIT = /^(?:(?:please|okay|ok)\s+)?(?:end|exit|leave|close|stop|quit) (?:the )?(?:conversation|conversation mode|voice mode|voice)(?:\s+please)?$/;

/**
 * Classify one utterance. `confirming` is true while the stop dialog waits for
 * an answer: only then do yes and no mean anything.
 */
export function classifyUtterance(text: string, opts: { confirming?: boolean; english?: boolean } = {}): VoiceIntent {
  if (isNoise(text)) return { kind: 'noise' };
  const trimmed = text.trim();
  if (opts.english === false) return { kind: 'prompt', text: trimmed };
  const n = normalizeUtterance(text);
  if (EXIT.test(n)) return { kind: 'exit' };
  if (opts.confirming) {
    if (YES.test(n)) return { kind: 'yes' };
    if (NO.test(n)) return { kind: 'no' };
  }
  if (STOP.test(n)) return { kind: 'stop' };
  if (REPEAT.test(n)) return { kind: 'repeat' };
  return { kind: 'prompt', text: trimmed };
}
