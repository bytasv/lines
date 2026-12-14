/**
 * Microphone capture for voice input, encoded the way the bridge's whisper.cpp
 * reads it: 16 kHz, mono, 16-bit PCM WAV, as raw base64.
 *
 * Encoded here rather than on the bridge so the bridge needs no ffmpeg. The
 * context runs at the device's own rate — Firefox refuses to connect a mic to an
 * AudioContext at any other — and the samples are downsampled once, at the end.
 */
import { extendVoiceLimit, VOICE_INITIAL_SECONDS } from '@lines/shared';

const TARGET_RATE = 16_000;
/** Shorter than this is not worth a whisper run (and its WAV would be empty). */
const MIN_CLIP_SECONDS = 0.25;
/** The frame the quietest-cut search compares loudness over. */
const CUT_FRAME_SECONDS = 0.2;

/** `getUserMedia` only exists on a secure context (https, or localhost). On a
 *  plain-http LAN address there is no way to ask, so the button is not offered. */
export function voiceInputSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof AudioContext !== 'undefined'
  );
}

export interface VoiceRecording {
  /**
   * Stop capture at once and resolve with the recording from `fromSample` on
   * (device-rate samples; may arrive later, e.g. once a pending commit settles)
   * as raw base64 WAV. Resolves `''` when that range is too short to be speech.
   */
  stop: (fromSample?: number | PromiseLike<number>) => Promise<string>;
  /** The capture's own sample rate; every sample index here is at this rate. */
  sampleRate: number;
  /** Samples captured so far, at {@link VoiceRecording.sampleRate}. */
  capturedSamples: () => number;
  /** Samples `[fromSample, toSample)` (default: up to now) as raw base64 WAV,
   *  `''` when too short. Capture keeps running. */
  snapshot: (fromSample: number, toSample?: number) => Promise<string>;
  /** Where to cut `[from, to)`: the middle of its quietest 200 ms frame. */
  quietestCut: (from: number, to: number) => number;
  /** Loudness of `[from, to)` in `bars` equal slices, each 0..1 on the same
   *  scale as the live waveform. */
  levels: (from: number, to: number, bars: number) => number[];
  /** Stop and throw the audio away. */
  cancel: () => void;
  /** Loudness right now, 0..1 — RMS of the latest analyser frame, for the
   *  waveform. Cheap enough to call every animation frame. */
  level: () => number;
  /** Push the limit out by one extend (capped at the ceiling) and return it in
   *  seconds. Does nothing once the limit has already stopped capture. */
  extend: () => number;
}

export interface VoiceRecordingOptions {
  onLimit: () => void;
  /**
   * Conversation mode: capture without a limit, keeping only the newest this
   * many seconds. Sample indices stay absolute; a range that has rolled out is
   * clipped to what is left.
   */
  rollingSeconds?: number;
  /** Each captured buffer's RMS (0..1, linear), its length in ms, and the
   *  sample index its end lands on — what the voice-activity detector reads. */
  onBuffer?: (rms: number, durationMs: number, endSample: number) => void;
  /** Each captured buffer's samples at the capture rate ({@link VoiceRecording.sampleRate}),
   *  for streaming them elsewhere. The array is the recorder's own: copy to keep. */
  onSamples?: (samples: Float32Array) => void;
  /** A mic stream already granted (conversation mode holds one for its whole
   *  life); its tracks are then left running on stop. */
  stream?: MediaStream;
}

/**
 * Start recording. Rejects when the mic is refused or absent. `onLimit` fires
 * once when the current limit is reached — {@link VOICE_INITIAL_SECONDS}, or
 * later after `extend()`; capture has stopped by then, and the caller is
 * expected to `stop()`. A `rollingSeconds` recording has no limit.
 */
export async function startVoiceRecording({
  onLimit,
  rollingSeconds,
  onBuffer,
  onSamples,
  stream: given,
}: VoiceRecordingOptions): Promise<VoiceRecording> {
  const stream = given ?? (await openMicStream());
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  // ScriptProcessorNode is deprecated but everywhere, and needs no worklet module
  // served beside the bundle. The buffer size only sets callback granularity.
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let limitSeconds = VOICE_INITIAL_SECONDS;
  let maxSamples = rollingSeconds ? Infinity : limitSeconds * ctx.sampleRate;
  let captured = 0;
  /** Samples dropped off the front of `chunks` (rolling capture only). */
  let dropped = 0;
  const keepSamples = rollingSeconds ? rollingSeconds * ctx.sampleRate : Infinity;
  let limited = false;

  processor.onaudioprocess = (e) => {
    if (limited) return;
    const input = e.inputBuffer.getChannelData(0);
    const take = Math.min(input.length, maxSamples - captured);
    const chunk = input.slice(0, take);
    chunks.push(chunk);
    captured += take;
    while (chunks.length > 1 && captured - dropped - chunks[0].length >= keepSamples) dropped += chunks.shift()!.length;
    if (onSamples && take > 0) onSamples(chunk);
    if (onBuffer && take > 0) {
      let sum = 0;
      for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
      onBuffer(Math.sqrt(sum / chunk.length), (take / ctx.sampleRate) * 1000, captured);
    }
    if (captured >= maxSamples) {
      limited = true;
      onLimit();
    }
  };
  // A second tap on the mic just for the waveform: the processor above hands
  // over 4096-sample blocks (~85 ms), too coarse to animate from.
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const frame = new Float32Array(analyser.fftSize);
  source.connect(analyser);
  source.connect(processor);
  // Some engines only run a processor that reaches the destination; its output
  // buffer is left silent, so nothing is played back.
  processor.connect(ctx.destination);

  const release = () => {
    processor.onaudioprocess = null;
    source.disconnect();
    analyser.disconnect();
    processor.disconnect();
    if (!given) for (const track of stream.getTracks()) track.stop();
    void ctx.close();
  };

  const snapshot = (fromSample: number, toSample = captured): Promise<string> => {
    const to = Math.min(toSample, captured);
    const from = Math.max(dropped, Math.min(fromSample, to));
    if (to - from < MIN_CLIP_SECONDS * ctx.sampleRate) return Promise.resolve('');
    const samples = downsample(sliceChunks(chunks, from - dropped, to - dropped), ctx.sampleRate, TARGET_RATE);
    return blobToBase64(encodeWav(samples, TARGET_RATE));
  };

  return {
    stop: async (fromSample = 0) => {
      release();
      // Capture is over, so `captured` is final even if `fromSample` is late.
      const end = captured;
      return snapshot(await fromSample, end);
    },
    sampleRate: ctx.sampleRate,
    capturedSamples: () => captured,
    snapshot,
    levels: (from, to, bars) => {
      const start = Math.max(dropped, Math.floor(from));
      const end = Math.min(Math.floor(to), captured);
      if (bars <= 0 || end <= start) return [];
      return barLevels(sliceChunks(chunks, start - dropped, end - dropped), bars);
    },
    quietestCut: (from, to) => {
      const start = Math.max(dropped, from);
      const end = Math.min(to, captured);
      if (end <= start) return Math.max(start, Math.min(to, captured));
      const frame = Math.round(CUT_FRAME_SECONDS * ctx.sampleRate);
      // The middle of the quietest frame: the gap, not its edge.
      return Math.min(
        end,
        start + quietestFrame(sliceChunks(chunks, start - dropped, end - dropped), frame) + Math.floor(frame / 2),
      );
    },
    cancel: release,
    level: () => {
      analyser.getFloatTimeDomainData(frame);
      let sum = 0;
      for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
      return Math.sqrt(sum / frame.length);
    },
    extend: () => {
      if (limited || rollingSeconds) return limitSeconds;
      limitSeconds = extendVoiceLimit(limitSeconds);
      maxSamples = limitSeconds * ctx.sampleRate;
      return limitSeconds;
    },
  };
}

/** The mic as dictation asks for it: mono, with the browser's echo cancelling
 *  (which also keeps conversation mode from hearing its own voice). */
export function openMicStream(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
}

/** Samples `[from, to)` of the captured chunks, copied into one array. */
function sliceChunks(chunks: Float32Array[], from: number, to: number): Float32Array {
  const out = new Float32Array(Math.max(0, to - from));
  let offset = 0;
  for (const chunk of chunks) {
    const end = offset + chunk.length;
    if (end > from && offset < to) {
      const a = Math.max(from, offset) - offset;
      const b = Math.min(to, end) - offset;
      out.set(chunk.subarray(a, b), offset + a - from);
    }
    if (end >= to) break;
    offset = end;
  }
  return out;
}

/**
 * Offset of the quietest `frame`-sample window in `samples` (lowest RMS, frames
 * stepped by half a frame), for cutting a live recording where nobody is
 * mid-word. A range shorter than one frame cuts at its start.
 */
export function quietestFrame(samples: Float32Array, frame: number): number {
  if (frame <= 0 || samples.length <= frame) return 0;
  const step = Math.max(1, Math.floor(frame / 2));
  let best = 0;
  let bestEnergy = Infinity;
  for (let start = 0; start + frame <= samples.length; start += step) {
    let sum = 0;
    for (let i = start; i < start + frame; i++) sum += samples[i] * samples[i];
    if (sum < bestEnergy) {
      bestEnergy = sum;
      best = start;
    }
  }
  return best;
}

/** RMS of each of `bars` equal slices of `samples`, mapped the way the live
 *  waveform maps the analyser's RMS, so the two look alike. */
export function barLevels(samples: Float32Array, bars: number): number[] {
  const out: number[] = [];
  const size = samples.length / bars;
  for (let b = 0; b < bars; b++) {
    const start = Math.floor(b * size);
    const end = Math.max(start + 1, Math.floor((b + 1) * size));
    let sum = 0;
    for (let i = start; i < end && i < samples.length; i++) sum += samples[i] * samples[i];
    out.push(Math.min(1, Math.sqrt(Math.sqrt(sum / (end - start))) * 1.8));
  }
  return out;
}

/** A bar at or above this level (the {@link barLevels} scale) counts as speech. */
const SPEECH_LEVEL = 0.25;

/**
 * Loudness bars read as speech and pauses: each burst of speech as its
 * `[start, end)` range of bars, in order. Quiet stretches of `gapBars` or more
 * separate bursts; a shorter dip stays inside its burst, and leading and
 * trailing quiet are dropped.
 */
export function speechBursts(levels: number[], gapBars: number): [number, number][] {
  const bursts: [number, number][] = [];
  let start = -1;
  /** One past the burst's last loud bar. */
  let end = -1;
  levels.forEach((level, i) => {
    if (level < SPEECH_LEVEL) return;
    if (start < 0) start = i;
    else if (i - end >= gapBars) {
      bursts.push([start, end]);
      start = i;
    }
    end = i + 1;
  });
  if (start >= 0) bursts.push([start, end]);
  return bursts;
}

/** Box-filter downsample: each output sample averages the input span it covers,
 *  which is enough anti-aliasing for speech headed to a speech model. */
function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

function encodeWav(samples: Float32Array, rate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** Raw base64, no `data:` prefix — the wire format `transcribe` expects. */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
