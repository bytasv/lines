/**
 * `capture_ui`'s bridge half: put a page of the user's running app into the
 * session's Kubi document as it really renders, instead of the agent redrawing it.
 *
 * The capture runs here, headless, with Kubi's own extractor: Kubi's checkout
 * ships `scripts/lines-capture.mjs` (its site-sweep capture, for one URL), and
 * Kubi's Tilt publishes where that checkout is (`~/.kubi-dev/dev-ports.json`,
 * `repo`). The browser profile it runs in is Kubi's, kept outside both repos;
 * an app behind a sign-in (Lines' own dev app is one) needs that profile signed
 * in once, which the error says how to do.
 *
 * The result can be megabytes, so it never rides the relay broadcast: it waits
 * here in a temp file, the relay carries only its id, and the one tab that
 * claimed the request reads it in 1 MB chunks (fileRequest kind `kubiCapture`),
 * the way media previews are read, so live traffic interleaves. Pictures of the
 * designs for a phone wait here and are read the same way (kubiPreview.ts).
 *
 * Only pages on this machine: `http(s)://localhost`, `127.0.0.1` or `[::1]`, and
 * `lines://session` (this session's page in Lines' dev app). Nothing here can be
 * pointed at the internet.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  KUBI_CAPTURE_ID,
  KUBI_WIDTH_DEFAULT,
  type KubiCaptureInput,
  type KubiDesignTarget,
  type MediaChunkBody,
} from '@lines/shared';
import type { KubiRelayOp, KubiRelayOutcome } from './kubiDesignRelay.ts';

/** How long one capture may take, end to end (Kubi's own per-page budget is 90 s). */
export const KUBI_CAPTURE_TIMEOUT_MS = 150_000;
/** Largest capture served to the browser; Kubi's CLI keeps its output under 12 MB. */
export const KUBI_CAPTURE_MAX_BYTES = 16 * 1024 * 1024;
/** A capture nobody fetched is deleted after this. */
const CAPTURE_TTL_MS = 10 * 60_000;
const CHUNK_BYTES = 1024 * 1024;
const CLI = path.join('scripts', 'lines-capture.mjs');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;

/** Read a small JSON file, or null. */
function readJson(file: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The Kubi checkout whose capture CLI runs here: Kubi's Tilt says, or `LINES_KUBI_REPO`. */
export function kubiRepo(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string | null {
  const candidates = [env.LINES_KUBI_REPO, readJson(path.join(home, '.kubi-dev', 'dev-ports.json'))?.repo];
  for (const c of candidates) {
    if (typeof c === 'string' && path.isAbsolute(c) && fs.existsSync(path.join(c, CLI))) return c;
  }
  return null;
}

/** Kubi's dev web origin, as its Tilt published it (`~/.kubi-dev/dev-ports.json`, `web`). */
export function kubiWebOrigin(home: string = os.homedir()): string | null {
  const web = readJson(path.join(home, '.kubi-dev', 'dev-ports.json'))?.web;
  return typeof web === 'number' && Number.isInteger(web) && web > 0 && web < 65536 ? `http://localhost:${web}` : null;
}

/** Lines' own dev web port (`~/.lines-app-dev/dev-ports.json`), for `lines://` URLs. */
export function linesDevWebPort(home: string = os.homedir()): number | null {
  const web = readJson(path.join(home, '.lines-app-dev', 'dev-ports.json'))?.web;
  return typeof web === 'number' && Number.isInteger(web) && web > 0 && web < 65536 ? web : null;
}

/**
 * Where a capture runs. Lines' own pages (`lines://session`, `lines://session/<id>`,
 * `lines://`, or an explicit URL on Lines' dev port) are captured in the user's
 * signed-in tab, by path, so no headless browser ever meets the sign-in page.
 * Any other page must be local http(s), captured headlessly by Kubi's CLI.
 */
export function classifyCaptureUrl(
  raw: string,
  sessionId: string,
  linesWebPort: number | null,
): { kind: 'lines'; path: string } | { kind: 'headless'; url: string } | { error: string } {
  if (raw.startsWith('lines://')) {
    const rest = raw.slice('lines://'.length).replace(/\/+$/, '');
    if (rest === '' || rest === 'home') return { kind: 'lines', path: '/' };
    if (rest === 'session') return { kind: 'lines', path: `/session/${sessionId}` };
    const m = /^session\/(.+)$/.exec(rest);
    if (m && SESSION_ID.test(m[1])) return { kind: 'lines', path: `/session/${m[1]}` };
    return { error: `Unknown Lines page "${raw}". Use lines://session, lines://session/<id> or lines://.` };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: `"${raw}" is not a URL.` };
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !LOCAL_HOSTS.has(url.hostname)) {
    return { error: 'Only pages of an app running on this machine can be captured: http://localhost:<port>/…' };
  }
  if (linesWebPort !== null && url.port === String(linesWebPort)) {
    return { kind: 'lines', path: `${url.pathname}${url.search}` };
  }
  return { kind: 'headless', url: url.toString() };
}

/** The headless URL for a capture, or why it cannot be one (kept for callers that only capture headlessly). */
export function resolveCaptureUrl(raw: string, sessionId: string, linesWebPort: number | null): { url: string } | { error: string } {
  const c = classifyCaptureUrl(raw, sessionId, linesWebPort);
  if ('error' in c) return c;
  return c.kind === 'headless' ? { url: c.url } : linesWebPort !== null ? { url: `http://localhost:${linesWebPort}${c.path}` } : { error: "lines:// pages are captured in the user's Lines tab." };
}

interface StoredCapture {
  file: string;
  dir: string;
  size: number;
  mediaType: string;
  timer: ReturnType<typeof setTimeout>;
}

const stored = new Map<string, StoredCapture>();

/** Hold a file this module made, under a new id, until it is dropped or `ttlMs` is over. */
function store(capture: Omit<StoredCapture, 'timer'>, ttlMs: number): string {
  const id = randomUUID();
  const timer = setTimeout(() => dropCapture(id), ttlMs);
  timer.unref?.();
  stored.set(id, { ...capture, timer });
  return id;
}

/** Hold bytes made elsewhere (a design's picture) the same way: on disk, readable by this user alone. */
export function holdCapture(data: Buffer, mediaType: string, ttlMs: number = CAPTURE_TTL_MS): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-picture-'));
  const file = path.join(dir, 'picture');
  fs.writeFileSync(file, data, { mode: 0o600 });
  return store({ file, dir, size: data.length, mediaType }, ttlMs);
}

/** Whether a capture is still held. */
export function hasCapture(id: string): boolean {
  return stored.has(id);
}

/** Forget a capture and delete its file. */
export function dropCapture(id: string): void {
  const c = stored.get(id);
  if (!c) return;
  clearTimeout(c.timer);
  stored.delete(id);
  fs.rmSync(c.dir, { recursive: true, force: true });
}

/** One chunk of a held capture, for the claiming tab (fileRequest kind `kubiCapture`). */
export function readCaptureChunk(id: unknown, offset: unknown, length: unknown): { status: number; body?: MediaChunkBody } {
  if (typeof id !== 'string' || !KUBI_CAPTURE_ID.test(id)) return { status: 400 };
  const c = stored.get(id);
  if (!c) return { status: 404 };
  const at = offset === undefined ? 0 : offset;
  if (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at > c.size) return { status: 400 };
  const asked = typeof length === 'number' && length > 0 ? Math.floor(length) : CHUNK_BYTES;
  const n = Math.min(asked, CHUNK_BYTES, c.size - at);
  const buf = Buffer.alloc(n);
  const fd = fs.openSync(c.file, 'r');
  let read = 0;
  try {
    while (read < n) {
      const got = fs.readSync(fd, buf, read, n - read, at + read);
      if (got === 0) break;
      read += got;
    }
  } finally {
    fs.closeSync(fd);
  }
  return {
    status: 200,
    body: { data: buf.subarray(0, read).toString('base64'), mediaType: c.mediaType, size: c.size },
  };
}

export type CaptureRun =
  | { ok: true; id: string; title: string; warnings: string[] }
  | { ok: false; error: string };

/**
 * Run Kubi's capture CLI on `url` and hold its output for the browser. Every
 * failure is a sentence the agent can act on, including the one-time sign-in.
 */
export function runKubiCapture(opts: {
  repo: string;
  url: string;
  input: Pick<KubiCaptureInput, 'selector' | 'width' | 'waitFor' | 'steps' | 'colorScheme' | 'height'>;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Test seam: the program to run instead of `node <repo>/scripts/lines-capture.mjs`. */
  command?: { cmd: string; args: string[] };
}): Promise<CaptureRun> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-capture-'));
  const out = path.join(dir, 'capture.json');
  const flags = [
    '--out',
    out,
    '--width',
    String(opts.input.width ?? KUBI_WIDTH_DEFAULT),
    ...(opts.input.height ? ['--height', String(opts.input.height)] : []),
    ...(opts.input.selector ? ['--selector', opts.input.selector] : []),
    ...(opts.input.waitFor ? ['--wait-for', opts.input.waitFor] : []),
    // Checked by checkCaptureInput; one argv entry, never through a shell.
    ...(opts.input.steps?.length ? ['--steps', JSON.stringify(opts.input.steps)] : []),
    ...(opts.input.colorScheme ? ['--color-scheme', opts.input.colorScheme] : []),
  ];
  const { cmd, args } = opts.command ?? { cmd: process.execPath, args: [path.join(opts.repo, CLI), 'capture', opts.url] };
  const login = `node ${path.join(opts.repo, CLI)} login ${opts.url}`;
  const fail = (error: string): CaptureRun => {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: false, error };
  };

  return new Promise<CaptureRun>((resolve) => {
    let stderr = '';
    let settled = false;
    const child = spawn(cmd, [...args, ...flags], { cwd: opts.repo, stdio: ['ignore', 'ignore', 'pipe'], env: process.env });
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    const stop = (why: string) => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      resolve(fail(why));
    };
    const timer = setTimeout(
      () => stop(`The capture did not finish within ${Math.round((opts.timeoutMs ?? KUBI_CAPTURE_TIMEOUT_MS) / 1000)} s.`),
      opts.timeoutMs ?? KUBI_CAPTURE_TIMEOUT_MS,
    );
    timer.unref?.();
    opts.signal?.addEventListener('abort', () => stop('Interrupted.'), { once: true });
    child.on('error', (err) => {
      clearTimeout(timer);
      stop(`Could not start Kubi's capture: ${err.message}`);
    });
    child.on('close', () => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      let size = 0;
      try {
        size = fs.statSync(out).size;
      } catch {
        resolve(fail(`Kubi's capture wrote nothing${stderr.trim() ? `: ${stderr.trim().split('\n').slice(-3).join(' ')}` : '.'}`));
        return;
      }
      if (size > KUBI_CAPTURE_MAX_BYTES) {
        resolve(fail(`The capture is ${Math.round(size / 1e6)} MB, over the ${KUBI_CAPTURE_MAX_BYTES / 1024 / 1024} MB limit: capture a smaller part with \`selector\`.`));
        return;
      }
      const result = readJson(out);
      if (!result) {
        resolve(fail('Kubi\'s capture wrote something Lines could not read.'));
        return;
      }
      if (result.ok !== true) {
        const message = typeof result.message === 'string' ? result.message.slice(0, 500) : String(result.error ?? 'failed');
        resolve(
          fail(
            result.signInSuspected === true
              ? `The page showed a sign-in screen, not the app: a headless capture cannot sign in, and the user should not have to. ` +
                `For Lines itself, capture lines://session (or lines://session/<id>) — that runs in the user's signed-in tab. ` +
                `For another app, capture a page that needs no sign-in, or draw it with render_design and say it is a redraw. ` +
                `(Only if the user asks: \`${login}\` signs the capture browser in once.)`
              : result.error === 'steps'
                ? `A step failed before the capture, so nothing was captured: ${message}. Check the selector against the page (read its code), then call again.`
                : `Kubi could not capture ${opts.url}: ${message}`,
          ),
        );
        return;
      }
      const id = store({ file: out, dir, size, mediaType: 'application/json' }, CAPTURE_TTL_MS);
      const warnings = Array.isArray(result.warnings)
        ? result.warnings.filter((w): w is string => typeof w === 'string').map((w) => w.slice(0, 300)).slice(0, 20)
        : [];
      resolve({ ok: true, id, title: typeof result.title === 'string' ? result.title.slice(0, 200) : '', warnings });
    });
  });
}

/** What `capture_ui` hears back, besides the relay's outcome. */
export interface CaptureOutcome {
  outcome: KubiRelayOutcome;
  url?: string;
  title?: string;
  warnings: string[];
}

/**
 * The whole call: resolve the URL, run the capture, relay its id to the
 * claiming tab, and drop the file once the tab has read it (or given up).
 */
export async function captureForAgent(deps: {
  sessionId: string;
  input: KubiCaptureInput;
  relay: (call: KubiRelayOp) => Promise<KubiRelayOutcome>;
  signal?: AbortSignal;
  repo?: string | null;
  linesWebPort?: number | null;
  run?: typeof runKubiCapture;
}): Promise<CaptureOutcome> {
  const where = classifyCaptureUrl(deps.input.url, deps.sessionId, deps.linesWebPort === undefined ? linesDevWebPort() : deps.linesWebPort);
  if ('error' in where) return { outcome: { ok: false, error: where.error }, warnings: [] };
  if (where.kind === 'lines') {
    // Lines' own page: the claiming tab captures it, signed in (web lib/linesCapture.ts).
    const { input } = deps;
    const outcome = await deps.relay({
      op: 'captureLines',
      input: {
        path: where.path,
        name: input.name,
        // Absent, the tab captures at the user's own window size: what they really see.
        ...(input.width !== undefined ? { width: input.width } : {}),
        ...(input.height !== undefined ? { height: input.height } : {}),
        ...(input.selector ? { selector: input.selector } : {}),
        ...(input.waitFor ? { waitFor: input.waitFor } : {}),
        ...(input.steps?.length ? { steps: input.steps } : {}),
        ...(input.colorScheme ? { colorScheme: input.colorScheme } : {}),
        target: input.target,
        ...(input.document ? { document: input.document } : {}),
      },
    });
    return { outcome, url: `lines:/${where.path}`, title: 'Lines', warnings: [] };
  }
  const repo = deps.repo === undefined ? kubiRepo() : deps.repo;
  if (!repo) {
    return {
      outcome: {
        ok: false,
        error: "Kubi's capture is not available on this machine: Kubi's dev stack has not published its checkout (`repo` in ~/.kubi-dev/dev-ports.json). Draw it with render_design instead, and say it is a redraw.",
      },
      warnings: [],
    };
  }
  const resolved = { url: where.url };
  const run = await (deps.run ?? runKubiCapture)({ repo, url: resolved.url, input: deps.input, signal: deps.signal });
  if (!run.ok) return { outcome: { ok: false, error: run.error }, url: resolved.url, warnings: [] };
  try {
    const target: KubiDesignTarget = deps.input.target;
    const outcome = await deps.relay({
      op: 'capture',
      input: { name: deps.input.name, captureId: run.id, target, ...(deps.input.document ? { document: deps.input.document } : {}) },
    });
    return { outcome, url: resolved.url, title: run.title, warnings: run.warnings };
  } finally {
    dropCapture(run.id);
  }
}

/** Test seam: forget every held capture. */
export function resetKubiCaptures(): void {
  for (const id of [...stored.keys()]) dropCapture(id);
}
