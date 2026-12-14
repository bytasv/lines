/**
 * Conversation mode's speaker. Lines go to the session machine's Kokoro helper
 * (`speak`), and its sentence chunks are scheduled back to back on a Web Audio
 * context, so the first sentence plays while the rest are still being made.
 * When the bridge cannot speak (no helper, no model, an older bridge, a
 * non-English conversation) the browser's own `speechSynthesis` reads the line.
 *
 * Pause / resume / flush exist for barge-in: the user starting to talk hushes
 * the speaker at once, and either it carries on (it was noise) or everything
 * queued is dropped (the text is on screen anyway).
 */
import { cancelSpeech, SPEECH_CONNECTION_LOST, speakOnMachine, type SpeechChunk } from '../ws';

export interface TtsPlayerOptions {
  /** The machine whose helper speaks. */
  deviceId: () => string | undefined;
  /** Use the bridge (its helper is ready and the language is English); else the browser. */
  useBridge: () => boolean;
  voice: () => string | undefined;
  speed: () => number;
  /** BCP 47 language for the browser fallback. */
  lang: () => string;
  /** Speaking started or stopped; `text` is the line now being read, if any. */
  onChange: (speaking: boolean, text: string | null) => void;
}

export interface TtsPlayer {
  say: (text: string) => void;
  /**
   * Have these short lines ready to play at once (the acknowledgements):
   * synthesized on the bridge once per voice and speed, and kept decoded.
   * Cheap to call often; only what is missing is asked for.
   */
  prefetch: (texts: readonly string[], opts?: { transient?: boolean }) => void;
  /**
   * Play a line now — from the prefetched audio when it is ready, else as
   * usual. Not reported through `onChange` unless `caption` (an acknowledgement
   * is not; a checklist line is, so it can be marked where it is on screen).
   */
  sayNow: (text: string, opts?: { caption?: boolean }) => void;
  pause: () => void;
  resume: () => void;
  /** Stop and drop everything queued. */
  flush: () => void;
  speaking: () => boolean;
  /** Output loudness 0..1 for the orb. */
  level: () => number;
  dispose: () => void;
}

interface Line {
  id: string;
  text: string;
  /** Chunks have stopped coming for it (last one seen, or it moved to the browser). */
  received: boolean;
  /** Any audio of it was scheduled. */
  audible: boolean;
}

let counter = 0;
/** One-off prefetched lines kept at once (the acknowledgements are kept apart, always). */
const TRANSIENT_KEEP = 8;
/**
 * A prefetched line with no answer by then is taken as lost (a helper that hung)
 * and forgotten, so asking for it again fetches it again. Longer than a cold
 * start of the voice helper.
 */
const PREFETCH_TIMEOUT_MS = 20_000;

function pcmToFloat(base64: string): Float32Array<ArrayBuffer> {
  const bin = atob(base64);
  const out = new Float32Array(bin.length >> 1);
  for (let i = 0; i < out.length; i++) {
    let v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v / 0x8000;
  }
  return out;
}

/**
 * Must be called inside a user gesture (the Conversation button's click): the
 * audio context it opens is only allowed to play because of it.
 */
export function createTtsPlayer(opts: TtsPlayerOptions): TtsPlayer {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ctx = Ctx ? new Ctx() : null;
  void ctx?.resume();
  const analyser = ctx?.createAnalyser() ?? null;
  if (ctx && analyser) {
    analyser.fftSize = 512;
    analyser.connect(ctx.destination);
  }
  const frame = new Float32Array(512);
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;

  const lines: Line[] = [];
  const sources = new Set<AudioBufferSourceNode>();
  /** Where the next chunk starts, on the context's clock. */
  let nextStart = 0;
  /** Browser utterances waiting or speaking. */
  let utterances = 0;
  let paused = false;
  let wasSpeaking = false;
  let current: string | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  /** The bridge failed this conversation: stop asking it. */
  let bridgeFailed = false;

  /** Prefetched lines' audio for `cacheKey` (voice and speed); `cachedReady` once complete. */
  const cached = new Map<string, AudioBuffer[]>();
  const cachedReady = new Set<string>();
  /** Lines asked to play before their audio was in, with whether to report them: played the moment it is. */
  const playWhenReady = new Map<string, boolean>();
  /** One-off lines (checklist progress), oldest first, evicted past {@link TRANSIENT_KEEP}. */
  const transient: string[] = [];
  let cacheKey = '';

  const isSpeaking = () => sources.size > 0 || utterances > 0 || lines.length > 0;
  const notify = () => {
    const now = isSpeaking();
    if (now !== wasSpeaking || (now && current)) opts.onChange(now, now ? current : null);
    wasSpeaking = now;
    // Quiet again: the next sound (an acknowledgement, say) must not bring back the old caption.
    if (!now) current = null;
  };

  /** Decoded PCM of one chunk, ready to schedule. */
  const toBuffer = (chunk: SpeechChunk): AudioBuffer | null => {
    if (!ctx || !chunk.audio) return null;
    const samples = pcmToFloat(chunk.audio);
    const buffer = ctx.createBuffer(1, samples.length, chunk.sampleRate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  };

  /** Queue a buffer after whatever is already scheduled; `onAudible` once it starts sounding. */
  const schedule = (buffer: AudioBuffer, onAudible?: () => void) => {
    if (!ctx || !analyser) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(analyser);
    const at = Math.max(ctx.currentTime + 0.02, nextStart);
    src.start(at);
    nextStart = at + buffer.duration;
    sources.add(src);
    if (onAudible) {
      setTimeout(() => {
        if (sources.has(src)) onAudible();
      }, Math.max(0, (at - ctx.currentTime) * 1000));
    }
    src.onended = () => {
      sources.delete(src);
      notify();
    };
  };

  const browserSay = (text: string, caption = true) => {
    if (!synth) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = opts.lang();
    u.rate = opts.speed();
    utterances++;
    const done = () => {
      utterances = Math.max(0, utterances - 1);
      notify();
    };
    u.onend = done;
    u.onerror = done;
    u.onstart = () => {
      if (caption) current = text;
      notify();
    };
    synth.speak(u);
    notify();
  };

  /** For `schedule`: make `text` the line being read once its audio starts sounding. */
  const reportWhenAudible = (text: string) => () => {
    current = text;
    notify();
  };

  /** Speak `text` in the browser once the scheduled audio has played out. */
  const browserAfterAudio = (text: string, caption = true) => {
    const wait = ctx ? Math.max(0, nextStart - ctx.currentTime) * 1000 : 0;
    utterances++;
    const go = () => {
      fallbackTimer = null;
      utterances--;
      browserSay(text, caption);
    };
    if (wait < 20) go();
    else fallbackTimer = setTimeout(go, wait);
  };

  const finishLine = (line: Line) => {
    line.received = true;
    // Lines leave the queue in order, once their chunks are all in.
    while (lines.length && lines[0].received) lines.shift();
    notify();
  };

  const onChunk = (line: Line, chunk: SpeechChunk) => {
    if (!lines.includes(line)) return;
    if (chunk.error || !ctx || !analyser) {
      // A dropped link is not a broken helper: the next line asks the bridge again.
      if (chunk.error !== SPEECH_CONNECTION_LOST) bridgeFailed = true;
      // Whatever this line did not say, the browser says.
      if (!line.audible) browserAfterAudio(line.text);
      finishLine(line);
      return;
    }
    const buffer = toBuffer(chunk);
    if (buffer) {
      const first = !line.audible;
      line.audible = true;
      schedule(
        buffer,
        first
          ? () => {
              current = line.text;
              notify();
            }
          : undefined,
      );
    }
    if (chunk.last) finishLine(line);
  };

  return {
    say: (text) => {
      if (!text.trim()) return;
      if (bridgeFailed || !opts.useBridge() || !ctx) {
        if (sources.size || lines.length) browserAfterAudio(text);
        else browserSay(text);
        return;
      }
      const line: Line = { id: `sp${Date.now().toString(36)}${++counter}`, text, received: false, audible: false };
      lines.push(line);
      const ok = speakOnMachine(opts.deviceId(), { id: line.id, text, voice: opts.voice(), speed: opts.speed() }, (c) =>
        onChunk(line, c),
      );
      if (!ok) onChunk(line, { seq: 0, audio: '', sampleRate: 0, last: true, error: 'Not connected.' });
      notify();
    },
    prefetch: (texts, prefetchOpts) => {
      if (!ctx || bridgeFailed || !opts.useBridge()) return;
      const key = `${opts.voice() ?? ''}|${opts.speed()}`;
      if (key !== cacheKey) {
        cached.clear();
        cachedReady.clear();
        playWhenReady.clear();
        transient.length = 0;
        cacheKey = key;
      }
      for (const text of texts) {
        if (cached.has(text)) continue;
        const parts: AudioBuffer[] = [];
        cached.set(text, parts);
        if (prefetchOpts?.transient) {
          transient.push(text);
          while (transient.length > TRANSIENT_KEEP) {
            const old = transient.shift()!;
            cached.delete(old);
            cachedReady.delete(old);
            playWhenReady.delete(old);
          }
        }
        /**
         * No audio after all: forget it, so a later ask fetches it again. A line
         * already asked to play is said by the browser if the failure is news
         * now, and dropped if it is stale (the timeout).
         */
        const failed = (sayParked: boolean) => {
          clearTimeout(timer);
          if (cached.get(text) !== parts) return;
          cached.delete(text);
          const caption = playWhenReady.get(text) === true;
          if (playWhenReady.delete(text) && sayParked) browserAfterAudio(text, caption);
        };
        const timer = setTimeout(() => failed(false), PREFETCH_TIMEOUT_MS);
        const id = `pf${Date.now().toString(36)}${++counter}`;
        const ok = speakOnMachine(opts.deviceId(), { id, text, voice: opts.voice(), speed: opts.speed() }, (chunk) => {
          if (cacheKey !== key) return;
          if (chunk.error) {
            failed(true);
            return;
          }
          const buffer = toBuffer(chunk);
          if (buffer) parts.push(buffer);
          if (!chunk.last) return;
          if (!parts.length) {
            failed(true);
            return;
          }
          clearTimeout(timer);
          cachedReady.add(text);
          const caption = playWhenReady.get(text) === true;
          if (playWhenReady.delete(text)) {
            parts.forEach((b, i) => schedule(b, i === 0 && caption ? reportWhenAudible(text) : undefined));
            notify();
          }
        });
        if (!ok) failed(false);
      }
    },
    sayNow: (text, sayOpts) => {
      const caption = sayOpts?.caption === true;
      // Still being made: play it the moment it is, rather than asking for it twice.
      if (cached.has(text) && !cachedReady.has(text) && ctx) {
        playWhenReady.set(text, caption);
        return;
      }
      const parts = cachedReady.has(text) ? cached.get(text) : undefined;
      if (parts?.length && ctx) {
        if (paused) {
          paused = false;
          void ctx.resume();
          synth?.resume();
        }
        parts.forEach((b, i) => schedule(b, i === 0 && caption ? reportWhenAudible(text) : undefined));
        notify();
        return;
      }
      if (sources.size || lines.length) browserAfterAudio(text, caption);
      else browserSay(text, caption);
    },
    pause: () => {
      if (paused) return;
      paused = true;
      void ctx?.suspend();
      synth?.pause();
    },
    resume: () => {
      if (!paused) return;
      paused = false;
      void ctx?.resume();
      synth?.resume();
    },
    flush: () => {
      playWhenReady.clear();
      for (const line of lines) cancelSpeech(opts.deviceId(), line.id);
      lines.length = 0;
      for (const src of sources) {
        src.onended = null;
        try {
          src.stop();
        } catch {
          // never started
        }
      }
      sources.clear();
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = null;
      synth?.cancel();
      utterances = 0;
      nextStart = 0;
      current = null;
      if (paused) {
        paused = false;
        void ctx?.resume();
        synth?.resume();
      }
      notify();
    },
    speaking: isSpeaking,
    level: () => {
      if (!analyser || sources.size === 0) return utterances > 0 && !paused ? 0.3 + 0.2 * Math.sin(Date.now() / 120) : 0;
      analyser.getFloatTimeDomainData(frame);
      let sum = 0;
      for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
      return Math.min(1, Math.sqrt(Math.sqrt(sum / frame.length)) * 1.8);
    },
    dispose: () => {
      for (const line of lines) cancelSpeech(opts.deviceId(), line.id);
      lines.length = 0;
      for (const src of sources) {
        src.onended = null;
        try {
          src.stop();
        } catch {
          // never started
        }
      }
      sources.clear();
      if (fallbackTimer) clearTimeout(fallbackTimer);
      synth?.cancel();
      void ctx?.close();
    },
  };
}
