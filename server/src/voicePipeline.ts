// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * Conversation mode's local speech pipeline. The browser streams its mic (16 kHz
 * PCM) and this turns it into finished turns:
 *
 *  - Silero VAD finds speech and the pauses in it, at any recording level
 *    (the browser's loudness detector missed most pauses at Voice Memos levels);
 *  - each stretch of speech is transcribed as soon as it ends — by Parakeet when
 *    the conversation is in English (0.08–0.28 s per clip on the user's M1 Pro),
 *    by the kept-loaded whisper otherwise (Parakeet's Lithuanian was poor);
 *  - Smart Turn judges from the audio whether the speaker is done, overruled
 *    when a list was just announced (shared/voiceTurn.ts). Done: the turn is sent
 *    at the 0.45 s pause. Not done: it waits, and speech that resumes joins it.
 *
 * The models run in one long-lived helper process, so a 300 ms decode never
 * stalls the bridge's event loop; it speaks line-delimited JSON (see
 * {@link HelperRequest}). Its Node packages (sherpa-onnx-node for Silero and
 * Parakeet; onnxruntime-node and transformers.js, which Kokoro already brings,
 * for Smart Turn) are looked for in `<app root>/tts`, beside Kokoro; the models
 * download into `<app root>/models/voice`. When either is missing the status
 * says so and the browser keeps its own path.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  looksEnglish,
  turnComplete,
  unfinishedWaitMs,
  VOICE_PAUSE_PROBE_MS,
  VOICE_STREAM_MAX_CHUNK_BYTES,
  VOICE_STREAM_RATE,
} from '@lines/shared';
import type { VoicePipelineStatus } from '@lines/shared';
import { APP_ROOT } from './workerProtocol.ts';

const SR = VOICE_STREAM_RATE;
/** Audio kept before the detected start of speech, so the first syllable is not cut. */
const PRE_ROLL_SAMPLES = Math.round(0.3 * SR);
/** Audio after a pause's start that Smart Turn hears (it was trained on ~200 ms of trailing quiet). */
const TURN_TAIL_SAMPLES = Math.round(0.2 * SR);
/** A caption of the utterance so far, at most this often (Parakeet only). */
const PARTIAL_EVERY_MS = 600;
/** No stream for this long: the helper is stopped and its models leave memory. */
export const VOICE_IDLE_MS = 5 * 60_000;
/** Open streams allowed per link and in all; a runaway tab cannot hog the host. */
const MAX_STREAMS_PER_OWNER = 2;
const MAX_STREAMS = 8;
const MODEL_MARKER = '.lines-complete';
const PROGRESS_EVERY_MS = 500;

/**
 * Hugging Face files are fetched at a pinned revision, not `main`: the sizes below are
 * checked on download, and an upstream re-upload (the Parakeet encoder grew on
 * 2026-12-14) otherwise failed every install as "arrived incomplete".
 */
const PARAKEET =
  'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/ed5d745623472f97cfc2e6c2916ee248798fc5a8';
const SMART_TURN = 'https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93';
/** What the pipeline downloads, from their one known URL each, with the sizes they are known to have. */
export const VOICE_MODEL_FILES = [
  { file: 'parakeet/encoder.int8.onnx', url: `${PARAKEET}/encoder.int8.onnx`, bytes: 652_282_294 },
  { file: 'parakeet/decoder.int8.onnx', url: `${PARAKEET}/decoder.int8.onnx`, bytes: 11_845_274 },
  { file: 'parakeet/joiner.int8.onnx', url: `${PARAKEET}/joiner.int8.onnx`, bytes: 6_355_277 },
  { file: 'parakeet/tokens.txt', url: `${PARAKEET}/tokens.txt`, bytes: 93_939 },
  {
    file: 'silero_vad.onnx',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
    bytes: 643_854,
  },
  {
    file: 'smart-turn-v3.2-cpu.onnx',
    url: `${SMART_TURN}/smart-turn-v3.2-cpu.onnx`,
    bytes: 8_679_182,
  },
] as const;

export function voiceModelDir(appRoot = APP_ROOT): string {
  return path.join(appRoot, 'models', 'voice');
}

/** The runtime's `package.json` (in `<app root>/tts`), when every package the helper needs resolves from it. */
export function resolveVoiceRuntime(appRoot = APP_ROOT): string | null {
  const anchor = path.join(appRoot, 'tts', 'package.json');
  try {
    const req = createRequire(anchor);
    for (const name of ['sherpa-onnx-node', 'onnxruntime-node', '@huggingface/transformers']) req.resolve(name);
    return anchor;
  } catch {
    return null;
  }
}

/** One line the bridge writes to the helper. Sample indices count from the stream's open. */
export type HelperRequest =
  | { op: 'load'; dir: string; pauseProbeMs: number }
  | { op: 'open'; stream: string }
  | { op: 'audio'; stream: string; pcm: string }
  | { op: 'asr' | 'turn' | 'clip'; id: number; stream: string; from: number; to: number }
  | { op: 'close'; stream: string }
  /** A whole dictated WAV (16 kHz mono 16-bit), transcribed by Parakeet. */
  | { op: 'asrWav'; id: number; wav: string }
  /** Such a WAV on this machine, by its path: what is said in it, and when. */
  | { op: 'times'; id: number; file: string };

/** Speech between two pauses. Times are seconds from the start of the recording. */
export interface SpokenStretch {
  from: number;
  to: number;
  text: string;
  /** When each word of it starts. */
  words: [at: number, word: string][];
}

/** One line the helper writes back. */
export type HelperReply =
  | { type: 'ready' }
  | { type: 'speech'; stream: string; at: number }
  | { type: 'segment'; stream: string; start: number; end: number; total: number }
  /** Speech stopped (after any segment it produced); a burst too short for a segment produces only this. */
  | { type: 'quiet'; stream: string }
  | { type: 'asr'; id: number; text: string }
  | { type: 'turn'; id: number; p: number }
  | { type: 'clip'; id: number; wav: string }
  | { type: 'times'; id: number; stretches: SpokenStretch[] }
  | { type: 'error'; id?: number; message: string };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface VoiceHelper {
  send: (req: HelperRequest) => void;
  kill: () => void;
}

/** What a stream reports to its link (becomes a `voiceEvent`). */
export interface VoiceEventOut {
  event: 'speech' | 'partial' | 'utterance' | 'discard' | 'error';
  text?: string;
  language?: string;
  message?: string;
}

export interface VoiceStreamOptions {
  language?: string;
  translate?: boolean;
  pauseMs?: number;
  /** Whose speech it is: under `auto`, the language they spoke last starts the stream. */
  user?: string;
}

/** English dictation longer than this (2 min at 16 kHz 16-bit) stays on whisper. */
const DICTATION_PARAKEET_MAX_BYTES = 44 + 120 * VOICE_STREAM_RATE * 2;

/** The bridge's whisper (its shared queue), for languages Parakeet does not do well. */
export type WhisperTranscribe = (
  wavBase64: string,
  opts: { language: string; translate: boolean; onLanguage?: (language: string) => void },
) => Promise<string>;

export interface VoicePipelineDeps {
  spawnHelper?: (onReply: (reply: HelperReply) => void, onExit: (message: string) => void) => VoiceHelper | null;
  runtimeAvailable?: () => boolean;
  modelDir?: string;
  transcribe: WhisperTranscribe;
  fetch?: typeof fetch;
  onStatus?: (status: VoicePipelineStatus) => void;
  idleMs?: number;
  /** Overrides the extra wait for an unfinished turn, whatever Smart Turn's confidence (tests). */
  unfinishedExtraMs?: number;
  /** Overrides the caption interval (tests). */
  partialEveryMs?: number;
  /**
   * Start the bridge's whisper now: a stream whose speech goes to it (not
   * English, or `auto` until detected) must not wait out a cold start on its
   * first sentence — measured, that merged two sentences into one turn.
   */
  warmWhisper?: () => void;
}

/**
 * The helper: Silero (one VAD per stream), Parakeet and Smart Turn, behind a
 * line-JSON protocol. Inlined and run with `-e`, like the Kokoro helper, so the
 * desktop bundle has no extra entrypoint to keep in step.
 */
const NODE_HELPER = String.raw`
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
const req = createRequire(process.env.LINES_VOICE_RUNTIME);
const sherpa = req('sherpa-onnx-node');
const ort = req('onnxruntime-node');
function packageRoot(file) {
  let dir = path.dirname(file);
  while (!existsSync(path.join(dir, 'package.json')) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  return dir;
}
function esmEntry(root) {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ex = pkg.exports?.['.'] ?? pkg.exports;
  const imp = ex?.node?.import ?? ex?.import;
  const rel = typeof imp === 'string' ? imp : imp?.default ?? pkg.module ?? pkg.main;
  return pathToFileURL(path.join(root, rel)).href;
}
const SR = 16000, N = 8 * SR, KEEP = 60 * SR;
const write = (m) => process.stdout.write(JSON.stringify(m) + '\n');
let recognizer = null, session = null, fe = null, vadConfig = null;
const streams = new Map();

function slice(s, from, to) {
  from = Math.max(from, s.base); to = Math.min(to, s.total);
  const out = new Float32Array(Math.max(0, to - from));
  let off = s.base;
  for (const c of s.chunks) {
    const end = off + c.length;
    if (end > from && off < to) {
      const a = Math.max(from, off) - off, b = Math.min(to, end) - off;
      out.set(c.subarray(a, b), off + a - from);
    }
    off = end;
  }
  return out;
}
function recognize(samples) {
  const st = recognizer.createStream();
  st.acceptWaveform({ sampleRate: SR, samples });
  recognizer.decode(st);
  return recognizer.getResult(st);
}
const decode = (samples) => recognize(samples).text.trim();
function samplesOf(b) {
  let off = 12, rate = 0, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(off + 12);
    if (id === 'data') { data = b.subarray(off + 8, Math.min(b.length, off + 8 + size)); break; }
    off += 8 + size + (size % 2);
  }
  if (!data || rate !== SR) throw new Error('Not a 16 kHz WAV.');
  const f = new Float32Array(data.length >> 1);
  for (let i = 0; i < f.length; i++) f[i] = data.readInt16LE(i * 2) / 32768;
  return f;
}
async function times(r) {
  const f = samplesOf(readFileSync(r.file));
  const rest = () => new Promise(setImmediate);
  const vad = new sherpa.Vad({ ...vadConfig, sileroVad: { ...vadConfig.sileroVad, minSpeechDuration: 0.1, minSilenceDuration: 0.25 } }, 30);
  const found = [];
  const take = () => {
    for (; !vad.isEmpty(); vad.pop()) {
      const { start, samples } = vad.front();
      found.push([start, start + samples.length]);
    }
  };
  for (let i = 0; i + 512 <= f.length; i += 512) {
    vad.acceptWaveform(f.subarray(i, i + 512));
    take();
    if (i % (512 * 500) === 0) await rest();
  }
  vad.flush();
  take();
  // A little before and after it: the first and the last sound are soft.
  const lead = 0.1 * SR, second = (n) => Math.round((n / SR) * 100) / 100;
  const stretches = [];
  for (const [from, to] of found) {
    await rest();
    const start = Math.max(0, from - lead);
    const { text, tokens, timestamps } = recognize(f.subarray(start, to + lead));
    const words = [];
    tokens.forEach((token, i) => {
      if (words.length && !/^[ \u2581]/.test(token)) words.at(-1)[1] += token;
      else words.push([second(Math.max(from, start + timestamps[i] * SR)), token.replace(/^[ \u2581]+/, '')]);
    });
    stretches.push({ from: second(from), to: second(to), text: text.trim(), words });
  }
  write({ type: 'times', id: r.id, stretches });
}
async function smartTurn(samples) {
  const x = new Float32Array(N);
  const tail = samples.length > N ? samples.subarray(samples.length - N) : samples;
  x.set(tail, N - tail.length);
  let m = 0; for (let i = 0; i < N; i++) m += x[i]; m /= N;
  let v = 0; for (let i = 0; i < N; i++) v += (x[i] - m) ** 2;
  const sd = Math.sqrt(v / N + 1e-7);
  for (let i = 0; i < N; i++) x[i] = (x[i] - m) / sd;
  const { input_features } = await fe(x);
  const out = await session.run({ input_features: new ort.Tensor('float32', input_features.data, input_features.dims) });
  return out[Object.keys(out)[0]].data[0];
}
function wav(samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return b.toString('base64');
}
async function handle(r) {
  switch (r.op) {
    case 'load': {
      const d = r.dir;
      recognizer = new sherpa.OfflineRecognizer({
        featConfig: { sampleRate: SR, featureDim: 80 },
        modelConfig: {
          transducer: { encoder: d + '/parakeet/encoder.int8.onnx', decoder: d + '/parakeet/decoder.int8.onnx', joiner: d + '/parakeet/joiner.int8.onnx' },
          tokens: d + '/parakeet/tokens.txt', numThreads: 4, provider: 'cpu', debug: 0, modelType: 'nemo_transducer',
        },
      });
      vadConfig = { sileroVad: { model: d + '/silero_vad.onnx', threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: r.pauseProbeMs / 1000, windowSize: 512, maxSpeechDuration: 20 }, sampleRate: SR, debug: false, numThreads: 1 };
      const tf = await import(esmEntry(packageRoot(req.resolve('@huggingface/transformers'))));
      fe = new tf.WhisperFeatureExtractor({ feature_size: 80, sampling_rate: SR, hop_length: 160, chunk_length: 8, n_fft: 400, n_samples: N, nb_max_frames: 800, padding_value: 0 });
      session = await ort.InferenceSession.create(d + '/smart-turn-v3.2-cpu.onnx', { intraOpNumThreads: 2, interOpNumThreads: 1 });
      write({ type: 'ready' });
      return;
    }
    case 'open':
      streams.set(r.stream, { vad: new sherpa.Vad(vadConfig, 30), chunks: [], base: 0, total: 0, pending: new Float32Array(0), speaking: false });
      return;
    case 'close':
      streams.delete(r.stream);
      return;
    case 'asrWav': {
      const f = samplesOf(Buffer.from(r.wav, 'base64'));
      write({ type: 'asr', id: r.id, text: f.length ? decode(f) : '' });
      return;
    }
    case 'times':
      // Not waited for: between two stretches, whoever is speaking now is heard.
      times(r).catch((err) => write({ type: 'error', id: r.id, message: String(err?.message ?? err) }));
      return;
    case 'audio': {
      const s = streams.get(r.stream);
      if (!s) return;
      const bytes = Buffer.from(r.pcm, 'base64');
      const f = new Float32Array(bytes.length >> 1);
      for (let i = 0; i < f.length; i++) f[i] = bytes.readInt16LE(i * 2) / 32768;
      s.chunks.push(f);
      s.total += f.length;
      while (s.chunks.length > 1 && s.total - s.base - s.chunks[0].length >= KEEP) s.base += s.chunks.shift().length;
      let p = new Float32Array(s.pending.length + f.length);
      p.set(s.pending); p.set(f, s.pending.length);
      // Absolute index of p[0]: the leftover samples were counted when they arrived.
      const pStart = s.total - p.length;
      let i = 0;
      for (; i + 512 <= p.length; i += 512) {
        s.vad.acceptWaveform(p.subarray(i, i + 512));
        const now = s.vad.isDetected();
        if (now && !s.speaking) write({ type: 'speech', stream: r.stream, at: Math.max(0, pStart + i - 0.25 * SR) });
        while (!s.vad.isEmpty()) {
          const seg = s.vad.front();
          write({ type: 'segment', stream: r.stream, start: seg.start, end: seg.start + seg.samples.length, total: s.total });
          s.vad.pop();
        }
        // After any segment: a burst too short to be one ends here without one.
        if (!now && s.speaking) write({ type: 'quiet', stream: r.stream });
        s.speaking = now;
      }
      s.pending = p.slice(i);
      return;
    }
    case 'asr':
    case 'turn':
    case 'clip': {
      const s = streams.get(r.stream);
      if (!s) throw new Error('No such stream.');
      const samples = slice(s, r.from, r.to);
      if (r.op === 'asr') write({ type: 'asr', id: r.id, text: samples.length ? decode(samples) : '' });
      else if (r.op === 'turn') write({ type: 'turn', id: r.id, p: await smartTurn(samples) });
      else write({ type: 'clip', id: r.id, wav: wav(samples) });
      return;
    }
  }
}
let queue = Promise.resolve();
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let r;
  try { r = JSON.parse(line); } catch { return; }
  queue = queue.then(() => handle(r)).catch((err) => write({ type: 'error', id: r.id, message: String(err?.message ?? err) }));
});
rl.on('close', () => process.exit(0));
`;

function defaultSpawnHelper(
  onReply: (reply: HelperReply) => void,
  onExit: (message: string) => void,
): VoiceHelper | null {
  const runtime = resolveVoiceRuntime();
  if (!runtime) return null;
  const child = spawn(process.execPath, ['--input-type=module', '-e', NODE_HELPER], {
    stdio: ['pipe', 'pipe', 'pipe'],
    // ELECTRON_RUN_AS_NODE: the desktop build's Electron binary as plain node.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', LINES_VOICE_RUNTIME: runtime },
  });
  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-2000);
  });
  createInterface({ input: child.stdout! }).on('line', (line) => {
    try {
      onReply(JSON.parse(line) as HelperReply);
    } catch {
      // a stray log line, not protocol
    }
  });
  let exited = false;
  const exit = (message: string) => {
    if (exited) return;
    exited = true;
    onExit(message);
  };
  child.on('error', (err) => exit(err.message));
  child.on('exit', (code) => {
    const last = stderr
      .trim()
      .split('\n')
      .filter((l) => !/warning/i.test(l))
      .at(-1);
    exit(last || `The speech helper exited (${code ?? 'signal'}).`);
  });
  child.stdin?.on('error', () => {});
  return {
    send: (req) => {
      if (!exited) child.stdin?.write(`${JSON.stringify(req)}\n`);
    },
    kill: () => {
      exited = true;
      child.kill();
    },
  };
}

interface Segment {
  start: number;
  end: number;
  /** The whole utterance up to this segment's end, transcribed; null while out. */
  text: string | null;
}

interface Utterance {
  /** Where its audio starts (sample index, pre-roll included). */
  from: number;
  segments: Segment[];
  speaking: boolean;
  /** Smart Turn's verdict on the newest segment, once back. */
  turn: number | null;
  timer: NodeJS.Timeout | null;
  partialBusy: boolean;
  lastPartialAt: number;
}

interface Stream {
  owner: unknown;
  id: string;
  /** The stream's name in the helper (unique bridge-wide). */
  hid: string;
  emit: (e: VoiceEventOut) => void;
  language: string;
  translate: boolean;
  pauseMs: number;
  /**
   * Under `auto`: the language this stream's speech is taken to be in, once
   * whisper has detected it — or English from the start when this user was last
   * heard speaking it (checked on every turn, see `transcribeSegment`).
   */
  locked: string | null;
  user: string | undefined;
  utt: Utterance | null;
  closed: boolean;
  /** Samples sent to the helper so far: the end of what it has heard. */
  sent: number;
}

export interface VoicePipeline {
  status: () => VoicePipelineStatus;
  /** Open a stream for `owner` (a link). `emit` gets what it hears. False when it cannot run. */
  open: (owner: unknown, streamId: string, opts: VoiceStreamOptions, emit: (e: VoiceEventOut) => void) => boolean;
  audio: (owner: unknown, streamId: string, base64Pcm: string) => void;
  /**
   * A dictated clip (base64 WAV) through Parakeet, for English dictation: about
   * 0.1–0.3 s against whisper's 1–2 s. Null when the pipeline cannot run.
   */
  transcribeWav: (wavBase64: string) => Promise<string> | null;
  /** What is said in a recording on this machine (a 16 kHz mono WAV), and when. Null when the pipeline cannot run. */
  times: (file: string) => Promise<SpokenStretch[]> | null;
  /**
   * A dictated clip, routed: English to Parakeet — named English, or `auto`
   * when the user was last heard speaking English (checked: a transcript that
   * does not read as English goes to whisper instead) — everything else to
   * whisper, whose detection under `auto` updates what is remembered.
   */
  dictate: (
    user: string,
    wavBase64: string,
    opts: { language?: string; translate?: boolean },
    whisper: (onLanguage?: (language: string) => void) => Promise<string>,
  ) => Promise<{ text: string; language?: string }>;
  /** The language last detected in this user's speech under `auto`. */
  rememberedLanguage: (user: string) => string | undefined;
  close: (owner: unknown, streamId: string) => void;
  closeAll: (owner: unknown) => void;
  download: () => void;
  shutdown: () => void;
}

export function createVoicePipeline(deps: VoicePipelineDeps): VoicePipeline {
  const spawnHelper = deps.spawnHelper ?? defaultSpawnHelper;
  const runtimeAvailable = deps.runtimeAvailable ?? (() => resolveVoiceRuntime() !== null);
  const modelDir = deps.modelDir ?? voiceModelDir();
  const fetchImpl = deps.fetch ?? fetch;
  const idleMs = deps.idleMs ?? VOICE_IDLE_MS;
  const partialEveryMs = deps.partialEveryMs ?? PARTIAL_EVERY_MS;

  let helper: VoiceHelper | null = null;
  let loaded = false;
  let downloading = false;
  let progress: number | undefined;
  let lastError: string | undefined;
  let modelsPresent = existsSync(path.join(modelDir, MODEL_MARKER));
  const streams = new Map<string, Stream>();
  const byHelperId = new Map<string, Stream>();
  /** Requests waiting on the helper, by id. */
  const waiting = new Map<number, (reply: HelperReply) => void>();
  /** Sent before the model finished loading; flushed on `ready`. */
  let backlog: HelperRequest[] = [];
  let nextId = 1;
  let nextStream = 1;
  /** By user: the language whisper last detected in their speech under `auto`. */
  const spokeLast = new Map<string, string>();
  const remember = (user: string | undefined, language: string) => {
    if (user) spokeLast.set(user, language);
  };
  let idleTimer: NodeJS.Timeout | null = null;

  const status = (): VoicePipelineStatus => {
    if (downloading) return { ready: false, downloading: true, ...(progress !== undefined ? { progress } : {}) };
    if (!runtimeAvailable()) return { ready: false, downloading: false, reason: 'missing-runtime' };
    if (lastError) return { ready: false, downloading: false, reason: 'error', message: lastError };
    if (!modelsPresent) return { ready: false, downloading: false, reason: 'missing-model' };
    return { ready: true, downloading: false };
  };
  const publish = () => deps.onStatus?.(status());

  const send = (req: HelperRequest) => {
    if (!helper) return;
    if (!loaded && req.op !== 'load') backlog.push(req);
    else helper.send(req);
  };

  const ask = <T extends HelperReply>(req: DistributiveOmit<Extract<HelperRequest, { id: number }>, 'id'>): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, (reply) => (reply.type === 'error' ? reject(new Error(reply.message)) : resolve(reply as T)));
      send({ ...req, id } as HelperRequest);
    });

  const stopHelper = () => {
    helper?.kill();
    helper = null;
    loaded = false;
    backlog = [];
    for (const [, cb] of waiting) cb({ type: 'error', message: 'The speech helper stopped.' });
    waiting.clear();
  };

  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (streams.size > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (streams.size === 0) stopHelper();
    }, idleMs);
    idleTimer.unref?.();
  };

  const failStreams = (message: string) => {
    for (const s of streams.values()) {
      clearUtt(s);
      s.emit({ event: 'error', message });
    }
  };

  const onReply = (reply: HelperReply) => {
    switch (reply.type) {
      case 'ready':
        loaded = true;
        lastError = undefined;
        for (const req of backlog.splice(0)) helper?.send(req);
        return;
      case 'speech': {
        const s = byHelperId.get(reply.stream);
        if (s) onSpeech(s, reply.at);
        return;
      }
      case 'segment': {
        const s = byHelperId.get(reply.stream);
        if (s) void onSegment(s, reply.start, reply.end, reply.total);
        return;
      }
      case 'quiet': {
        const s = byHelperId.get(reply.stream);
        if (s) onQuiet(s);
        return;
      }
      case 'error':
        if (reply.id !== undefined && waiting.has(reply.id)) {
          const cb = waiting.get(reply.id)!;
          waiting.delete(reply.id);
          cb(reply);
          return;
        }
        // A load failure: nothing works until something changes.
        lastError = reply.message.split('\n')[0];
        stopHelper();
        failStreams(lastError);
        publish();
        return;
      default: {
        const cb = waiting.get(reply.id);
        waiting.delete(reply.id);
        cb?.(reply);
      }
    }
  };

  const onExit = (message: string) => {
    const hadWork = streams.size > 0 || waiting.size > 0;
    helper = null;
    loaded = false;
    backlog = [];
    for (const [, cb] of waiting) cb({ type: 'error', message });
    waiting.clear();
    if (hadWork) {
      lastError = message.split('\n')[0];
      failStreams(lastError);
      publish();
    }
  };

  const ensureHelper = (): boolean => {
    if (helper) return true;
    helper = spawnHelper(onReply, onExit);
    if (!helper) return false;
    loaded = false;
    helper.send({ op: 'load', dir: modelDir, pauseProbeMs: VOICE_PAUSE_PROBE_MS });
    return true;
  };

  /** Which transcriber a stream's speech goes to: Parakeet for English, whisper for the rest. */
  const spokenLanguage = (s: Stream) => (s.language === 'auto' ? (s.locked ?? 'auto') : s.language);
  const useParakeet = (s: Stream) => spokenLanguage(s) === 'en' && !s.translate;

  const clearUtt = (s: Stream) => {
    if (s.utt?.timer) clearTimeout(s.utt.timer);
    s.utt = null;
  };

  const onSpeech = (s: Stream, at: number) => {
    if (s.closed) return;
    if (!s.utt) {
      s.utt = {
        from: Math.max(0, at - PRE_ROLL_SAMPLES),
        segments: [],
        speaking: true,
        turn: null,
        timer: null,
        partialBusy: false,
        lastPartialAt: Date.now(),
      };
      s.emit({ event: 'speech' });
      return;
    }
    // Speech again before the turn was judged over: the same turn goes on.
    s.utt.speaking = true;
    if (s.utt.timer) clearTimeout(s.utt.timer);
    s.utt.timer = null;
  };

  /**
   * Speech stopped. After a segment this changes nothing (its judging is under
   * way); after a burst too short for one, the turn is judged on what it already
   * had — or, with nothing at all, was only noise.
   */
  const onQuiet = (s: Stream) => {
    const u = s.utt;
    if (!u || !u.speaking) return;
    u.speaking = false;
    if (u.segments.length === 0) {
      finish(s, u);
      return;
    }
    judge(s, u);
  };

  /**
   * The utterance's text: its newest transcription. Each pause transcribes the
   * whole utterance so far rather than the stretch since the last pause — a
   * short stretch alone loses its context ("session list endpoint" came back as
   * "Session list then find" on a real recording), and Parakeet is cheap enough.
   */
  const joined = (u: Utterance) => (u.segments.at(-1)?.text ?? '').trim();

  const finish = (s: Stream, u: Utterance) => {
    if (s.utt !== u || u.speaking || s.closed) return;
    if (u.timer) clearTimeout(u.timer);
    s.utt = null;
    const text = joined(u);
    if (!text) s.emit({ event: 'discard' });
    else s.emit({ event: 'utterance', text, ...(spokenLanguage(s) !== 'auto' ? { language: spokenLanguage(s) } : {}) });
  };

  /** Every segment transcribed and Smart Turn back: send now, or give the speaker more time. */
  const judge = (s: Stream, u: Utterance) => {
    if (s.utt !== u || u.speaking || u.turn === null || u.segments.some((g) => g.text === null)) return;
    const text = joined(u);
    if (!text && u.segments.length > 0) {
      finish(s, u);
      return;
    }
    if (turnComplete(u.turn, text)) {
      finish(s, u);
      return;
    }
    if (u.timer) clearTimeout(u.timer);
    // Waiting to see whether the speaker goes on: meanwhile show all that was
    // heard, its last words included (partials stop when the speech does).
    if (text) s.emit({ event: 'partial', text });
    // The probe's 0.45 s already passed; the rest of "pause + extra" is waited here.
    // Sure it is mid-sentence: time to think. Unsure: a little longer than a finished turn.
    const extra = deps.unfinishedExtraMs ?? unfinishedWaitMs(u.turn);
    const wait = Math.max(0, s.pauseMs + extra - VOICE_PAUSE_PROBE_MS);
    u.timer = setTimeout(() => finish(s, u), wait);
    u.timer.unref?.();
  };

  const transcribeSegment = async (s: Stream, from: number, to: number): Promise<string> => {
    if (useParakeet(s)) {
      const text = (await ask<Extract<HelperReply, { type: 'asr' }>>({ op: 'asr', stream: s.hid, from, to })).text;
      // Locked to English under `auto`: a turn that is not English goes to whisper to detect again.
      if (s.language !== 'auto' || looksEnglish(text)) return text;
      s.locked = null;
    }
    const { wav } = await ask<Extract<HelperReply, { type: 'clip' }>>({ op: 'clip', stream: s.hid, from, to });
    const language = spokenLanguage(s);
    return deps.transcribe(wav, {
      language,
      translate: s.translate,
      ...(language === 'auto'
        ? {
            onLanguage: (l: string) => {
              s.locked ??= l;
              remember(s.user, l);
            },
          }
        : {}),
    });
  };

  const onSegment = async (s: Stream, start: number, end: number, total: number) => {
    if (s.closed) return;
    if (!s.utt) onSpeech(s, start);
    const u = s.utt!;
    u.speaking = false;
    u.turn = null;
    if (u.segments.length === 0) u.from = Math.min(u.from, Math.max(0, start - PRE_ROLL_SAMPLES));
    const seg: Segment = { start, end, text: null };
    u.segments.push(seg);
    const tail = Math.min(total, end + TURN_TAIL_SAMPLES);
    try {
      const [text, turn] = await Promise.all([
        transcribeSegment(s, u.from, end),
        ask<Extract<HelperReply, { type: 'turn' }>>({ op: 'turn', stream: s.hid, from: u.from, to: tail }),
      ]);
      seg.text = cleanText(text);
      if (s.utt === u && u.segments.at(-1) === seg) u.turn = turn.p;
    } catch (err) {
      seg.text = '';
      if (s.utt === u && u.segments.at(-1) === seg) u.turn = 1;
      console.warn('[voice]', err instanceof Error ? err.message : String(err));
    }
    judge(s, u);
  };

  /** A caption of the utterance so far, while it is being spoken (Parakeet only: whisper is too slow to re-run). */
  const maybePartial = (s: Stream) => {
    const u = s.utt;
    if (!u || !u.speaking || u.partialBusy || !useParakeet(s)) return;
    if (Date.now() - u.lastPartialAt < partialEveryMs) return;
    u.partialBusy = true;
    u.lastPartialAt = Date.now();
    void ask<Extract<HelperReply, { type: 'asr' }>>({ op: 'asr', stream: s.hid, from: u.from, to: s.sent })
      .then((r) => {
        const text = cleanText(r.text);
        if (s.utt === u && u.speaking && text) s.emit({ event: 'partial', text });
      })
      .catch(() => {})
      .finally(() => {
        u.partialBusy = false;
      });
  };

  /** A whole clip through Parakeet; null when the pipeline cannot run. */
  const transcribeWav = (wavBase64: string): Promise<string> | null => {
    if (!status().ready || !ensureHelper()) return null;
    armIdle();
    return ask<Extract<HelperReply, { type: 'asr' }>>({ op: 'asrWav', wav: wavBase64 }).then((r) => cleanText(r.text));
  };

  const times = (file: string): Promise<SpokenStretch[]> | null => {
    if (!status().ready || !ensureHelper()) return null;
    armIdle();
    return ask<Extract<HelperReply, { type: 'times' }>>({ op: 'times', file }).then((r) => r.stretches);
  };

  return {
    status,
    open(owner, streamId, opts, emit) {
      if (!status().ready) return false;
      const mine = [...streams.values()].filter((s) => s.owner === owner);
      if (mine.some((s) => s.id === streamId)) return true;
      if (mine.length >= MAX_STREAMS_PER_OWNER || streams.size >= MAX_STREAMS) return false;
      if (!ensureHelper()) return false;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
      const hid = `s${nextStream++}`;
      const s: Stream = {
        owner,
        id: streamId,
        hid,
        emit,
        language: typeof opts.language === 'string' && /^(?:auto|[a-z]{2,3})$/.test(opts.language) ? opts.language : 'auto',
        translate: opts.translate === true,
        pauseMs: typeof opts.pauseMs === 'number' && opts.pauseMs >= 300 && opts.pauseMs <= 3000 ? opts.pauseMs : 900,
        locked: null,
        user: typeof opts.user === 'string' ? opts.user : undefined,
        utt: null,
        closed: false,
        sent: 0,
      };
      // Under `auto`, a user last heard speaking English starts on Parakeet (each turn is checked).
      // Any other language is detected again: a stream locked to it would never notice English.
      if (s.language === 'auto' && s.user && spokeLast.get(s.user) === 'en') s.locked = 'en';
      streams.set(`${hid}`, s);
      byHelperId.set(hid, s);
      send({ op: 'open', stream: hid });
      if (!useParakeet(s)) deps.warmWhisper?.();
      return true;
    },
    audio(owner, streamId, base64Pcm) {
      const s = [...streams.values()].find((x) => x.owner === owner && x.id === streamId);
      if (!s || typeof base64Pcm !== 'string') return;
      if (Math.floor((base64Pcm.length * 3) / 4) > VOICE_STREAM_MAX_CHUNK_BYTES) return;
      s.sent += Math.floor((base64Pcm.length * 3) / 4 / 2);
      send({ op: 'audio', stream: s.hid, pcm: base64Pcm });
      maybePartial(s);
    },
    transcribeWav,
    times,
    async dictate(user, wavBase64, opts, whisper) {
      const auto = !opts.language || opts.language === 'auto';
      const english = !opts.translate && (opts.language === 'en' || (auto && spokeLast.get(user) === 'en'));
      const bytes = Math.floor((wavBase64.length * 3) / 4);
      const quick = english && bytes <= DICTATION_PARAKEET_MAX_BYTES ? transcribeWav(wavBase64) : null;
      const text = quick ? await quick.catch(() => null) : null;
      if (text !== null && (!auto || looksEnglish(text))) return { text, ...(auto ? { language: 'en' } : {}) };
      let detected: string | undefined;
      const heard = await whisper(
        auto
          ? (l) => {
              detected = l;
              remember(user, l);
            }
          : undefined,
      );
      return { text: heard, ...(detected ? { language: detected } : {}) };
    },
    rememberedLanguage: (user) => spokeLast.get(user),
    close(owner, streamId) {
      const s = [...streams.values()].find((x) => x.owner === owner && x.id === streamId);
      if (!s) return;
      s.closed = true;
      clearUtt(s);
      streams.delete(s.hid);
      byHelperId.delete(s.hid);
      send({ op: 'close', stream: s.hid });
      armIdle();
    },
    closeAll(owner) {
      for (const s of [...streams.values()]) if (s.owner === owner) this.close(owner, s.id);
    },
    download() {
      if (downloading || (modelsPresent && !lastError)) return;
      downloading = true;
      progress = 0;
      lastError = undefined;
      publish();
      void downloadModels(modelDir, fetchImpl, (p) => {
        progress = p;
        publish();
      })
        .then(() => {
          modelsPresent = true;
        })
        .catch((err: unknown) => {
          lastError = err instanceof Error ? err.message : String(err);
        })
        .finally(() => {
          downloading = false;
          progress = undefined;
          publish();
        });
    },
    shutdown() {
      if (idleTimer) clearTimeout(idleTimer);
      for (const s of streams.values()) clearUtt(s);
      streams.clear();
      byHelperId.clear();
      stopHelper();
    },
  };
}

/**
 * Transcript tidying: whisper's leading dash and bracketed markers out, the
 * fillers Parakeet writes down ("uh", "um") out — whisper drops them itself,
 * and nobody wants them in a prompt — spaces collapsed, first letter capital.
 */
export function cleanText(text: string): string {
  const t = text
    .replace(/\[[A-Z_ ]+\]/g, ' ')
    .replace(/^\s*[-–—]\s*/, '')
    .replace(/\b(?:uh|um|uhm|erm|hmm|mm)\b[,.]?\s*/gi, '')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

/**
 * Fetch every model file into `dir`, each through a `.part` that is renamed only
 * when its byte count is the one this build expects — so a half-written file or
 * an HTML error page never reaches the path the helper loads. Then the marker.
 */
export async function downloadModels(
  dir: string,
  fetchImpl: typeof fetch,
  onProgress: (fraction: number) => void,
  files: readonly { file: string; url: string; bytes: number }[] = VOICE_MODEL_FILES,
): Promise<void> {
  const total = files.reduce((n, f) => n + f.bytes, 0);
  let done = 0;
  let lastReport = 0;
  for (const f of files) {
    const target = path.join(dir, f.file);
    if (existsSync(target) && (await fs.stat(target)).size === f.bytes) {
      done += f.bytes;
      continue;
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    const res = await fetchImpl(f.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Downloading ${path.basename(f.file)} failed (HTTP ${res.status}).`);
    const part = `${target}.part`;
    let received = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        received += chunk.length;
        const now = Date.now();
        if (now - lastReport >= PROGRESS_EVERY_MS) {
          lastReport = now;
          onProgress(Math.min(1, (done + received) / total));
        }
        cb(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(res.body as never), counter, createWriteStream(part));
      if (received !== f.bytes) throw new Error(`${path.basename(f.file)} arrived incomplete (${received} of ${f.bytes} bytes).`);
      await fs.rename(part, target);
    } catch (err) {
      await fs.rm(part, { force: true });
      throw err;
    }
    done += f.bytes;
  }
  await fs.writeFile(path.join(dir, MODEL_MARKER), new Date().toISOString());
  onProgress(1);
}
