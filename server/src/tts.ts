// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * Conversation mode's voice: text in, speech out, synthesized on this machine by
 * Kokoro so the answer is never sent to a third-party speech API. The audio rides
 * back to the browser over the same encrypted link a transcript does.
 *
 * Kokoro runs in one long-lived helper process, so the model loads once per
 * conversation rather than once per sentence. The helper speaks line-delimited
 * JSON on stdin/stdout (see {@link HelperRequest} / {@link HelperReply}); the
 * default one is a small Node script around the `kokoro-js` package, which is not
 * a dependency of the bridge (its ONNX runtime alone is ~300 MB). It is looked
 * for in `<app root>/tts/node_modules`, then beside the bridge, and anyone may
 * point `LINES_KOKORO_BIN` at their own executable speaking the same protocol.
 * With neither, `ttsStatus` says `missing-runtime` and the browser falls back to
 * its own `speechSynthesis` voices.
 *
 * One synthesis at a time, bridge-wide, like transcription: the words may be a
 * guest's but the CPU is the host's. Requests are split into sentences and the
 * queue takes one sentence per step, so a `speakCancel` (the user talking over
 * the answer) frees the helper within one sentence.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { TTS_DEFAULT_VOICE, TTS_TEXT_MAX_CHARS } from '@lines/shared';
import type { TtsStatus } from '@lines/shared';
import { APP_ROOT } from './workerProtocol.ts';

/** The model `kokoro-js` loads. */
export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
/**
 * Full precision, not the 8-bit quantized file: on the CPU it is about twice as
 * fast (measured on an M1 Pro: 1.4 s against 2.9 s for a 13-word sentence), for
 * a 326 MB download instead of 92 MB. ONNX Runtime's float kernels beat its
 * dequantizing ones here.
 */
export const KOKORO_DTYPE = 'fp32';
/** An idle helper is stopped after this long; the next `speak` starts it again. */
export const TTS_IDLE_MS = 5 * 60_000;
/** Pending sentences across all requests. More is refused rather than read out minutes late. */
export const TTS_MAX_QUEUED = 64;
/** How often download progress is broadcast. */
const PROGRESS_EVERY_MS = 500;
/**
 * Written into the model directory once a download has fully loaded. Named for
 * the precision, so an install of an earlier one (q8) reads as a model still to
 * download rather than as ready-but-failing.
 */
const MODEL_MARKER = `.lines-complete-${KOKORO_DTYPE}`;

/**
 * Which Kokoro runs: on Apple Silicon with the MLX runtime installed, MLX on the
 * GPU — measured on an M1 Pro, 0.15–0.21 s for a short line against 0.54–0.79 s
 * for ONNX Runtime on the CPU (its CoreML provider was slower still: Kokoro's
 * input length changes per sentence). Everywhere else, ONNX on the CPU.
 */
export type TtsEngine = 'mlx' | 'onnx';

/** The MLX build of the same Kokoro model. */
export const KOKORO_MLX_REPO = 'mlx-community/Kokoro-82M-bf16';
/** Written into the MLX runtime's folder once it is fully installed (see voiceRuntime.ts). */
export const MLX_RUNTIME_MARKER = '.lines-complete';

/** The MLX runtime's Python, when it is installed on Apple Silicon. */
export function mlxPython(appRoot = APP_ROOT): string | null {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return null;
  const dir = path.join(appRoot, 'tts-mlx');
  const python = path.join(dir, 'bin', 'python');
  return existsSync(python) && existsSync(path.join(dir, MLX_RUNTIME_MARKER)) ? python : null;
}

export function ttsMlxModelDir(appRoot = APP_ROOT): string {
  return path.join(appRoot, 'models', 'kokoro-mlx');
}

/** The "download complete" marker for an engine's model. */
function markerFor(engine: TtsEngine): string {
  return engine === 'mlx' ? '.lines-complete-mlx' : MODEL_MARKER;
}

/** Where a finished download lands inside the model folder (it must be there, not elsewhere). */
function savedModelPath(engine: TtsEngine, dir: string): string {
  return engine === 'mlx'
    ? path.join(dir, 'hub', `models--${KOKORO_MLX_REPO.replace('/', '--')}`)
    : path.join(dir, KOKORO_MODEL_ID);
}

/** One line the bridge writes to the helper. */
export type HelperRequest =
  | { op: 'load'; modelDir: string; download: boolean }
  | { op: 'speak'; id: string; text: string; voice: string; speed: number };

/** One line the helper writes back. `audio` is base64 16-bit LE mono PCM. */
export type HelperReply =
  | { type: 'ready'; voices: string[] }
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'audio'; id: string; sampleRate: number; audio: string }
  | { type: 'error'; id?: string; message: string };

/** The helper process as the queue sees it. */
export interface TtsHelper {
  send: (req: HelperRequest) => void;
  kill: () => void;
}

export interface TtsDeps {
  /** Start a helper; `onReply` gets each line it writes, `onExit` once when it is gone. */
  spawnHelper?: (
    onReply: (reply: HelperReply) => void,
    onExit: (message: string) => void,
    engine: TtsEngine,
  ) => TtsHelper | null;
  /** Which engine runs now; by default MLX when its runtime is installed, else ONNX. */
  engine?: () => TtsEngine;
  /** Whether a helper could be started at all. */
  runtimeAvailable?: () => boolean;
  modelDir?: string;
  idleMs?: number;
  /** Status changes, for the broadcast. */
  onStatus?: (status: TtsStatus) => void;
}

/** One `speakChunk`, before it is put on the wire. */
export interface TtsChunk {
  id: string;
  seq: number;
  audio: string;
  sampleRate: number;
  last: boolean;
  error?: string;
}

interface Job {
  id: string;
  owner: unknown;
  sentences: string[];
  seq: number;
  voice: string;
  speed: number;
  onChunk: (chunk: TtsChunk) => void;
}

/**
 * Split text into sentences for streaming: each is synthesized and sent on its
 * own, so the first one plays while the rest are still being made. A run with no
 * sentence end is kept whole; very long pieces are cut at the last comma or
 * space before 300 characters, which Kokoro reads fine.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  const parts = text.replace(/\s+/g, ' ').trim().match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g) ?? [];
  for (const raw of parts) {
    let part = raw.trim();
    while (part.length > 300) {
      const window = part.slice(0, 300);
      const cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf(' '));
      const at = cut > 100 ? cut + 1 : 300;
      out.push(part.slice(0, at).trim());
      part = part.slice(at).trim();
    }
    if (part && /[\p{L}\p{N}]/u.test(part)) out.push(part);
  }
  return out;
}

export function ttsModelDir(appRoot = APP_ROOT): string {
  return path.join(appRoot, 'models', 'kokoro');
}

/** Where the default helper loads `kokoro-js` from, or null when it is not installed. */
export function resolveKokoroModule(appRoot = APP_ROOT): string | null {
  const bases = [path.join(appRoot, 'tts', 'package.json'), import.meta.url];
  for (const base of bases) {
    try {
      return createRequire(base).resolve('kokoro-js');
    } catch {
      // not here
    }
  }
  return null;
}

/**
 * The default helper: Node running a short script around `kokoro-js`, with the
 * model cached under `modelDir`. Inlined and run with `-e` rather than shipped as
 * a file, so the desktop bundle has no extra entrypoint to keep in step.
 */
const NODE_HELPER = String.raw`
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
const kokoroFile = process.env.LINES_KOKORO_MODULE;
const write = (m) => process.stdout.write(JSON.stringify(m) + '\n');
let tts = null;
let kokoroUrl = null;
let queue = Promise.resolve();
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
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let req;
  try { req = JSON.parse(line); } catch { return; }
  queue = queue.then(() => handle(req)).catch((err) => write({ type: 'error', id: req.id, message: String(err?.message ?? err) }));
});
rl.on('close', () => process.exit(0));
async function handle(req) {
  if (req.op === 'load') {
    // Both packages ship CJS and ESM builds, each with its own transformers
    // instance. Load the ESM ones, so the env configured here is the one kokoro
    // reads; otherwise the cache path is ignored and the model lands in node_modules.
    const kokoroRoot = packageRoot(kokoroFile);
    const tfRoot = packageRoot(createRequire(kokoroFile).resolve('@huggingface/transformers'));
    const tf = await import(esmEntry(tfRoot));
    tf.env.cacheDir = req.modelDir;
    tf.env.allowRemoteModels = !!req.download;
    kokoroUrl = esmEntry(kokoroRoot);
    const { KokoroTTS } = await import(kokoroUrl);
    tts = await KokoroTTS.from_pretrained(${JSON.stringify(KOKORO_MODEL_ID)}, {
      dtype: ${JSON.stringify(KOKORO_DTYPE)},
      device: 'cpu',
      progress_callback: (p) => {
        if (p && p.status === 'progress' && p.total) write({ type: 'progress', loaded: p.loaded, total: p.total });
      },
    });
    write({ type: 'ready', voices: Object.keys(tts.voices ?? {}) });
    return;
  }
  if (req.op === 'speak') {
    if (!tts) throw new Error('The voice model is not loaded.');
    const out = await tts.generate(req.text, { voice: req.voice, speed: req.speed });
    const f = out.audio;
    const pcm = Buffer.alloc(f.length * 2);
    for (let i = 0; i < f.length; i++) {
      const s = Math.max(-1, Math.min(1, f[i]));
      pcm.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
    }
    write({ type: 'audio', id: req.id, sampleRate: out.sampling_rate, audio: pcm.toString('base64') });
  }
}
`;

/**
 * The MLX helper, the same protocol in Python (mlx-audio). The protocol gets its
 * own copy of stdout and the libraries' prints go to stderr, so a log line can
 * never land inside a JSON one.
 */
const PY_HELPER = String.raw`
import base64, json, os, sys
proto = os.fdopen(os.dup(1), "w", buffering=1)
sys.stdout = sys.stderr
REPO = "${KOKORO_MLX_REPO}"
model = None

def write(m):
    proto.write(json.dumps(m) + "\n")
    proto.flush()

def load(r):
    global model
    os.environ["HF_HOME"] = r["modelDir"]
    if not r.get("download"):
        os.environ["HF_HUB_OFFLINE"] = "1"
    from huggingface_hub import snapshot_download
    path = snapshot_download(REPO)
    from mlx_audio.tts.utils import load_model
    model = load_model(REPO)
    vdir = os.path.join(path, "voices")
    voices = sorted(f[: -len(".safetensors")] for f in os.listdir(vdir) if f.endswith(".safetensors")) if os.path.isdir(vdir) else []
    write({"type": "ready", "voices": voices})

def speak(r):
    import numpy as np
    voice = r.get("voice") or "af_heart"
    lang = voice[0] if voice[:1] in "abefhijpz" else "a"
    parts = [np.asarray(res.audio, dtype=np.float32).reshape(-1) for res in model.generate(text=r["text"], voice=voice, speed=float(r.get("speed") or 1.0), lang_code=lang)]
    audio = np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)
    pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
    write({"type": "audio", "id": r["id"], "sampleRate": 24000, "audio": base64.b64encode(pcm).decode("ascii")})

for line in sys.stdin:
    try:
        r = json.loads(line)
    except Exception:
        continue
    try:
        if r.get("op") == "load":
            load(r)
        elif r.get("op") == "speak":
            speak(r)
    except Exception as e:
        write({"type": "error", "id": r.get("id"), "message": (str(e).split("\n")[0] or type(e).__name__)})
`;

function defaultSpawnHelper(
  onReply: (reply: HelperReply) => void,
  onExit: (message: string) => void,
  engine: TtsEngine,
): TtsHelper | null {
  const bin = process.env.LINES_KOKORO_BIN;
  const python = engine === 'mlx' && !bin ? mlxPython() : null;
  const kokoro = bin || python ? null : resolveKokoroModule();
  if (!bin && !python && !kokoro) return null;
  const child = bin
    ? spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    : python
      ? spawn(python, ['-I', '-u', '-c', PY_HELPER], { stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn(process.execPath, ['--input-type=module', '-e', NODE_HELPER], {
          stdio: ['pipe', 'pipe', 'pipe'],
          // ELECTRON_RUN_AS_NODE: the desktop build's Electron binary as plain node.
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', LINES_KOKORO_MODULE: kokoro! },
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
  child.on('exit', (code) => exit(stderr.trim().split('\n').at(-1) || `The voice helper exited (${code ?? 'signal'}).`));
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

export interface Tts {
  status: () => TtsStatus;
  /** Start the helper and load the model now, if both are there. */
  warm: () => void;
  /** Queue `text`; each sentence comes back through `onChunk`, the last with `last: true`. */
  speak: (
    owner: unknown,
    req: { id: string; text: string; voice?: string; speed?: number },
    onChunk: (chunk: TtsChunk) => void,
  ) => void;
  /** Drop `owner`'s request `id`, or all of its requests. Nothing more is sent for them. */
  cancel: (owner: unknown, id?: string) => void;
  /** Fetch the model (owner-only at the message gate). */
  download: () => void;
  /** Stop the helper and drop everything queued. */
  shutdown: () => void;
}

export function createTts(deps: TtsDeps = {}): Tts {
  const spawnHelper = deps.spawnHelper ?? defaultSpawnHelper;
  const engine = deps.engine ?? ((): TtsEngine => (mlxPython() ? 'mlx' : 'onnx'));
  const runtimeAvailable =
    deps.runtimeAvailable ??
    (() => engine() === 'mlx' || Boolean(process.env.LINES_KOKORO_BIN) || resolveKokoroModule() !== null);
  const dirFor = (e: TtsEngine) => deps.modelDir ?? (e === 'mlx' ? ttsMlxModelDir() : ttsModelDir());
  /** The current engine's model is downloaded (its marker is there). */
  const modelPresent = () => {
    const e = engine();
    return existsSync(path.join(dirFor(e), markerFor(e)));
  };
  const idleMs = deps.idleMs ?? TTS_IDLE_MS;
  /** The engine the running helper was started for. */
  let helperEngine: TtsEngine = 'onnx';

  let helper: TtsHelper | null = null;
  /** The helper has loaded the model and answered `ready`. */
  let loaded = false;
  let voices: string[] = [];
  let downloading = false;
  let progress: number | undefined;
  let lastError: string | undefined;
  const jobs: Job[] = [];
  /** The job whose sentence the helper is synthesizing, if any. */
  let busy: Job | null = null;
  /** Set when `busy` was cancelled mid-sentence: its audio is dropped. */
  let busyCancelled = false;
  let idleTimer: NodeJS.Timeout | null = null;
  let lastProgressAt = 0;

  const status = (): TtsStatus => {
    if (downloading) {
      return { ready: false, voices: [], downloading: true, ...(progress !== undefined ? { progress } : {}) };
    }
    if (!runtimeAvailable()) return { ready: false, voices: [], downloading: false, reason: 'missing-runtime' };
    if (lastError) return { ready: false, voices: [], downloading: false, reason: 'error', message: lastError };
    if (!modelPresent()) return { ready: false, voices: [], downloading: false, reason: 'missing-model' };
    return { ready: true, voices, downloading: false };
  };
  const publish = () => deps.onStatus?.(status());

  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!busy && jobs.length === 0 && !downloading) stopHelper();
    }, idleMs);
    idleTimer.unref?.();
  };

  const stopHelper = () => {
    helper?.kill();
    helper = null;
    loaded = false;
  };

  const failAll = (message: string) => {
    const all = busy ? [busy, ...jobs] : [...jobs];
    jobs.length = 0;
    busy = null;
    for (const job of all) job.onChunk({ id: job.id, seq: job.seq, audio: '', sampleRate: 0, last: true, error: message });
  };

  const onReply = (reply: HelperReply) => {
    switch (reply.type) {
      case 'progress':
        if (downloading) {
          progress = reply.total > 0 ? Math.min(1, reply.loaded / reply.total) : undefined;
          // The pane needs a bar, not every chunk (same pace as whisperModel.ts).
          const now = Date.now();
          if (now - lastProgressAt >= PROGRESS_EVERY_MS) {
            lastProgressAt = now;
            publish();
          }
        }
        return;
      case 'ready':
        loaded = true;
        voices = reply.voices;
        lastError = undefined;
        if (downloading) {
          downloading = false;
          progress = undefined;
          // Ready proves it loaded, not where it was cached: a model outside
          // `modelDir` would be fetched again on every load, so do not mark it.
          const dir = dirFor(helperEngine);
          if (!existsSync(savedModelPath(helperEngine, dir))) {
            lastError = 'The voice model was not saved where Lines keeps it.';
            stopHelper();
            publish();
            return;
          }
          mkdirSync(dir, { recursive: true });
          writeFileSync(path.join(dir, markerFor(helperEngine)), new Date().toISOString());
          // The quantized model an earlier version used is no longer read.
          if (helperEngine === 'onnx') {
            void fs.rm(path.join(dir, KOKORO_MODEL_ID, 'onnx', 'model_quantized.onnx'), { force: true }).catch(() => {});
          }
        }
        publish();
        pump();
        return;
      case 'audio': {
        const job = busy;
        const cancelled = busyCancelled;
        busy = null;
        busyCancelled = false;
        if (job && !cancelled && job.id === reply.id) {
          const last = job.sentences.length === 0;
          job.onChunk({ id: job.id, seq: job.seq++, audio: reply.audio, sampleRate: reply.sampleRate, last });
          if (!last) jobs.unshift(job);
        }
        pump();
        return;
      }
      case 'error': {
        if (reply.id && busy?.id === reply.id) {
          const job = busy;
          const cancelled = busyCancelled;
          busy = null;
          busyCancelled = false;
          if (!cancelled) job.onChunk({ id: job.id, seq: job.seq, audio: '', sampleRate: 0, last: true, error: reply.message });
          pump();
          return;
        }
        // A load failure: the helper is of no use until something changes.
        lastError = reply.message.split('\n')[0];
        downloading = false;
        progress = undefined;
        stopHelper();
        failAll(lastError);
        publish();
        return;
      }
    }
  };

  const onExit = (message: string) => {
    const wasDownloading = downloading;
    helper = null;
    loaded = false;
    downloading = false;
    progress = undefined;
    if (busy || jobs.length || wasDownloading) {
      lastError = message.split('\n')[0];
      failAll(lastError);
    }
    publish();
  };

  /** Start the helper (and the model load) if there is none. False when it cannot run. */
  const ensureHelper = (download: boolean): boolean => {
    // An install switched engines (the MLX runtime arrived): start over on it.
    if (helper && helperEngine !== engine() && !busy && jobs.length === 0) stopHelper();
    if (helper) return true;
    if (!runtimeAvailable()) return false;
    helperEngine = engine();
    helper = spawnHelper(onReply, onExit, helperEngine);
    if (!helper) return false;
    loaded = false;
    helper.send({ op: 'load', modelDir: dirFor(helperEngine), download });
    return true;
  };

  /** Hand the helper the next sentence, if it is free and loaded. */
  const pump = () => {
    if (busy || !helper || !loaded) {
      if (!busy && jobs.length === 0) armIdle();
      return;
    }
    const job = jobs.shift();
    if (!job) {
      armIdle();
      return;
    }
    const sentence = job.sentences.shift()!;
    busy = job;
    busyCancelled = false;
    helper.send({ op: 'speak', id: job.id, text: sentence, voice: job.voice, speed: job.speed });
  };

  return {
    status,
    warm: () => {
      if (modelPresent() && !downloading) {
        lastError = undefined;
        if (ensureHelper(false)) armIdle();
      }
    },
    speak: (owner, req, onChunk) => {
      const fail = (error: string) => onChunk({ id: req.id, seq: 0, audio: '', sampleRate: 0, last: true, error });
      const text = typeof req.text === 'string' ? req.text.slice(0, TTS_TEXT_MAX_CHARS) : '';
      const sentences = splitSentences(text);
      if (sentences.length === 0) return fail('Nothing to say.');
      const st = status();
      if (!modelPresent() || downloading || st.reason === 'missing-runtime') {
        return fail('Spoken answers are not set up on this machine.');
      }
      const pending = jobs.reduce((n, j) => n + j.sentences.length, 0);
      if (pending + sentences.length > TTS_MAX_QUEUED) return fail('Too much is waiting to be spoken.');
      lastError = undefined;
      if (!ensureHelper(false)) return fail('The voice helper could not start.');
      const speed = typeof req.speed === 'number' && req.speed >= 0.5 && req.speed <= 2 ? req.speed : 1;
      const voice = typeof req.voice === 'string' && /^[a-z]{2}_[a-z]+$/.test(req.voice) ? req.voice : TTS_DEFAULT_VOICE;
      jobs.push({ id: req.id, owner, sentences, seq: 0, voice, speed, onChunk });
      pump();
    },
    cancel: (owner, id) => {
      const match = (job: Job) => job.owner === owner && (id === undefined || job.id === id);
      for (let i = jobs.length - 1; i >= 0; i--) if (match(jobs[i])) jobs.splice(i, 1);
      if (busy && match(busy)) busyCancelled = true;
    },
    download: () => {
      if (downloading || (modelPresent() && loaded && helperEngine === engine())) return;
      if (!runtimeAvailable()) return;
      stopHelper();
      downloading = true;
      progress = undefined;
      lastError = undefined;
      helperEngine = engine();
      helper = spawnHelper(onReply, onExit, helperEngine);
      if (!helper) {
        downloading = false;
        publish();
        return;
      }
      helper.send({ op: 'load', modelDir: dirFor(helperEngine), download: true });
      publish();
    },
    shutdown: () => {
      if (idleTimer) clearTimeout(idleTimer);
      jobs.length = 0;
      busy = null;
      stopHelper();
    },
  };
}

