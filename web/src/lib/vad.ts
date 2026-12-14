/**
 * Conversation mode's endpointing: an energy voice-activity detector over the
 * recorder's per-buffer RMS. It keeps an adaptive noise floor, calls speech
 * after a short run above it, and calls the end after a pause. No model, so it
 * runs on every buffer for free; whisper decides what was said.
 *
 * Pure and clock-free (the caller passes each buffer's duration), tested in
 * server/src/vad.test.ts.
 */

export interface VadOptions {
  /** Speech needs this much continuous energy before it counts (ms). */
  onsetMs?: number;
  /** Quiet this long ends the utterance (ms). */
  hangoverMs?: number;
  /** An utterance with less speech than this is dropped as a click or a cough (ms). */
  minSpeechMs?: number;
  /** Speech is this many times the noise floor... */
  ratio?: number;
  /** ...and at least this loud, so a silent room's tiny floor does not make every rustle speech. */
  minLevel?: number;
}

export type VadEvent =
  /** Speech began; `startMs` is where (on the caller's timeline) the first loud buffer started. */
  | { type: 'start'; startMs: number }
  /** The utterance ended at `endMs` (the end of its last loud buffer) with this much speech in it. */
  | { type: 'end'; startMs: number; endMs: number; speechMs: number }
  /** What `start` reported was too short to be speech; forget it. */
  | { type: 'cancel'; startMs: number };

export interface Vad {
  /** Feed one buffer: its RMS (0..1, linear) and duration. Returns what changed, if anything. */
  push: (rms: number, durationMs: number) => VadEvent | null;
  /** Speech is in progress (after `start`, before `end`/`cancel`). */
  speaking: () => boolean;
  /** The current noise floor, for a meter. */
  floor: () => number;
  /** Forget the current utterance (e.g. while the app is speaking and ignores the mic). */
  reset: () => void;
}

export function createVad(opts: VadOptions = {}): Vad {
  const onsetMs = opts.onsetMs ?? 200;
  const hangoverMs = opts.hangoverMs ?? 900;
  const minSpeechMs = opts.minSpeechMs ?? 300;
  const ratio = opts.ratio ?? 3;
  const minLevel = opts.minLevel ?? 0.015;

  let now = 0;
  /** Starts high-ish and settles within a second of quiet. */
  let floor = 0.01;
  let state: 'quiet' | 'onset' | 'speech' = 'quiet';
  let onsetStart = 0;
  let onsetMsSoFar = 0;
  let speechStart = 0;
  let speechMs = 0;
  let quietMs = 0;
  let lastLoudEnd = 0;

  const threshold = () => Math.max(minLevel, floor * ratio);

  return {
    push(rms, durationMs) {
      const start = now;
      now += durationMs;
      const loud = rms >= threshold();
      // The floor follows quiet quickly and loud only very slowly, so speech
      // does not raise the bar it is measured against.
      if (!loud) floor += (rms - floor) * Math.min(1, durationMs / 400);
      else floor += (rms - floor) * Math.min(1, durationMs / 20_000);
      floor = Math.max(0.0005, floor);

      switch (state) {
        case 'quiet':
          if (loud) {
            state = 'onset';
            onsetStart = start;
            onsetMsSoFar = durationMs;
            if (onsetMsSoFar >= onsetMs) {
              state = 'speech';
              speechStart = onsetStart;
              speechMs = onsetMsSoFar;
              quietMs = 0;
              lastLoudEnd = now;
              return { type: 'start', startMs: speechStart };
            }
          }
          return null;
        case 'onset':
          if (!loud) {
            state = 'quiet';
            return null;
          }
          onsetMsSoFar += durationMs;
          if (onsetMsSoFar >= onsetMs) {
            state = 'speech';
            speechStart = onsetStart;
            speechMs = onsetMsSoFar;
            quietMs = 0;
            lastLoudEnd = now;
            return { type: 'start', startMs: speechStart };
          }
          return null;
        case 'speech':
          if (loud) {
            speechMs += durationMs;
            quietMs = 0;
            lastLoudEnd = now;
            return null;
          }
          quietMs += durationMs;
          if (quietMs < hangoverMs) return null;
          state = 'quiet';
          if (speechMs < minSpeechMs) return { type: 'cancel', startMs: speechStart };
          return { type: 'end', startMs: speechStart, endMs: lastLoudEnd, speechMs };
      }
    },
    speaking: () => state === 'speech',
    floor: () => floor,
    reset: () => {
      state = 'quiet';
      quietMs = 0;
      speechMs = 0;
    },
  };
}
