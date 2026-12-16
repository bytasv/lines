// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * whisper.cpp's `whisper-server`, kept loaded: the model is read and the GPU
 * set up once, instead of on every clip as `whisper-cli` does. Measured on the
 * user's M1 Pro with the multilingual model and real recordings: ~1.1 s per clip
 * against ~1.7 s for a fresh `whisper-cli`, with the same text.
 *
 * One server, for whichever model the last request needed; the language and
 * translation are per request. It listens on a free loopback port, is started
 * on first use, and is stopped after a few idle minutes. Anything that goes
 * wrong is the caller's cue to fall back to `whisper-cli` (see transcribe.ts),
 * so a missing or broken server never costs a transcription.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { whisperLanguageCode } from '@lines/shared';

/** A server unused this long is stopped; the next clip starts it again. */
export const WHISPER_SERVER_IDLE_MS = 5 * 60_000;
/** Loading a large model and the GPU can take a while the first time. */
const READY_TIMEOUT_MS = 90_000;

export interface ServerChild {
  kill: () => void;
  onExit: (cb: () => void) => void;
}

export interface WhisperServerDeps {
  spawn?: (bin: string, args: string[]) => ServerChild;
  fetch?: typeof fetch;
  freePort?: () => Promise<number>;
  idleMs?: number;
  readyTimeoutMs?: number;
}

export interface ServerResult {
  text: string;
  /** ISO 639-1, when `detect` was asked for and whisper named a language it knows. */
  language?: string;
}

/** `whisper-server` beside the `whisper-cli` in use (the desktop bundle and Homebrew ship both), or null. */
export function whisperServerBinary(cliPath: string | undefined): string | null {
  if (!cliPath) return null;
  const candidate = path.join(path.dirname(cliPath), 'whisper-server');
  return existsSync(candidate) ? candidate : null;
}

function defaultSpawn(bin: string, args: string[]): ServerChild {
  const child = nodeSpawn(bin, args, { stdio: 'ignore' });
  child.on('error', () => {});
  return {
    kill: () => child.kill(),
    onExit: (cb) => child.on('exit', cb),
  };
}

function defaultFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

export interface WhisperServer {
  transcribe: (
    bin: string,
    model: string,
    wav: Buffer,
    opts: { language: string; translate: boolean; detect: boolean; timeoutMs: number },
  ) => Promise<ServerResult>;
  shutdown: () => void;
}

export function createWhisperServer(deps: WhisperServerDeps = {}): WhisperServer {
  const spawn = deps.spawn ?? defaultSpawn;
  const fetchImpl = deps.fetch ?? fetch;
  const freePort = deps.freePort ?? defaultFreePort;
  const idleMs = deps.idleMs ?? WHISPER_SERVER_IDLE_MS;
  const readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS;

  let current: { bin: string; model: string; base: string; child: ServerChild; ready: Promise<void> } | null = null;
  let idleTimer: NodeJS.Timeout | null = null;

  const stop = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    current?.child.kill();
    current = null;
  };

  const start = async (bin: string, model: string) => {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    // Greedy decoding: on real recordings it gave the same text as beam search, a little sooner.
    // `-nc`: the server keeps one whisper state across requests, and without it the
    // last request's text becomes the next one's prompt. Dictation sends overlapping
    // clips (a preview, then the commit over the same audio), so whisper took the
    // overlap as already said and dropped it from the commit.
    const child = spawn(bin, ['-m', model, '--host', '127.0.0.1', '--port', String(port), '-nt', '-nc', '-bs', '1', '-bo', '1']);
    const entry = { bin, model, base, child, ready: Promise.resolve() };
    child.onExit(() => {
      if (current === entry) current = null;
    });
    // Current before the readiness loop starts: the loop gives up once it is not.
    current = entry;
    entry.ready = (async () => {
      const deadline = Date.now() + readyTimeoutMs;
      for (;;) {
        if (current !== entry) throw new Error('whisper-server exited while starting');
        try {
          const res = await fetchImpl(`${base}/`, { signal: AbortSignal.timeout(2_000) });
          if (res.ok) return;
        } catch {
          // not listening yet
        }
        if (Date.now() > deadline) throw new Error('whisper-server did not start in time');
        await new Promise((r) => setTimeout(r, 200));
      }
    })();
    return entry;
  };

  return {
    async transcribe(bin, model, wav, opts) {
      if (idleTimer) clearTimeout(idleTimer);
      let entry = current && current.bin === bin && current.model === model ? current : null;
      if (!entry) {
        stop();
        entry = await start(bin, model);
      }
      try {
        await entry.ready;
      } catch (err) {
        if (current === entry) stop();
        throw err;
      }
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
      form.append('language', opts.language);
      if (opts.translate) form.append('translate', 'true');
      form.append('response_format', opts.detect ? 'verbose_json' : 'json');
      try {
        const res = await fetchImpl(`${entry.base}/inference`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
        if (!res.ok) throw new Error(`whisper-server answered HTTP ${res.status}`);
        const json = (await res.json()) as { text?: unknown; language?: unknown; error?: unknown };
        if (typeof json.error === 'string') throw new Error(json.error);
        const language = opts.detect && typeof json.language === 'string' ? whisperLanguageCode(json.language) : undefined;
        return { text: typeof json.text === 'string' ? json.text : '', ...(language ? { language } : {}) };
      } finally {
        idleTimer = setTimeout(stop, idleMs);
        idleTimer.unref?.();
      }
    },
    shutdown: stop,
  };
}
