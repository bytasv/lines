/**
 * Kubi's local runner (`kubi-connect`) for a session's repo, run by the bridge so
 * the user never opens a terminal for it: it serves the repo's **live
 * components** to the Kubi editor in the Design pane, and runs the Sync to code
 * jobs the user starts in Kubi.
 *
 * One process per git toplevel. Lines starts it when a session designs in a repo
 * set up for Kubi (the Design pane opens, or the agent lists the islands) and
 * the pane connects it to the document by itself; the pane's header can stop
 * and start it. Dev-only like the rest of the pane: the runner comes
 * from Kubi's checkout (`npm --prefix <kubi> run connect`, which rebuilds it so
 * it is never stale), pointed at Kubi's dev API and web.
 *
 * kubi-connect has no machine-readable output, so its status is read off the
 * lines it prints (`parseRunnerLine`, kept pure for its test). What it cannot
 * say — linked to this document, trusted in this browser — the Kubi editor
 * reports over the embed instead.
 *
 * Lifecycle: the process runs in its own process group; Stop sends one SIGINT to
 * the group (kubi-connect then cancels its job and stops its agents cleanly),
 * then SIGKILL after a grace period. The bridge stops every runner on exit, and
 * a pid file lets the next bridge stop one a crash left behind.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { KubiRunnerStatus } from '@lines/shared';
import { gitReadOnly } from './kubiGuard.ts';

const LOG_LINES = 60;
const STOP_GRACE_MS = 10_000;
/** Kubi's dev API (its Tiltfile's `api` resource). */
const DEFAULT_API = 'http://localhost:8080';

/** The git toplevel of `cwd`, or null when it is not in a work tree. */
export function gitToplevel(cwd: string): string | null {
  try {
    const top = gitReadOnly(cwd, ['rev-parse', '--show-toplevel']).trim();
    return top || null;
  } catch {
    return null;
  }
}

/**
 * What list_components answers in a repo with no Kubi setup (`.kubi/`): there is
 * no runner to connect until the agent writes the setup, so the answer says how,
 * and never "ask the user to connect" — Lines starts and connects the runner.
 */
export function kubiSetupMissingText(root: string, kubiCheckout: string | null): string {
  const brief = kubiCheckout ? path.join(kubiCheckout, 'packages', 'sync-protocol', 'src', 'brief', 'discover-3.md') : null;
  const format =
    brief && fs.existsSync(brief)
      ? `read ${brief} for the definition format (CSF3 story files plus a few Kubi fields; its kubi_* job tools are not yours, ` +
        'list_components with wait: true is how you check a build), then '
      : 'definitions are CSF3 story files; ';
  return (
    `This repo has no Kubi setup yet (no .kubi/ folder in ${root}), so it has no live components to list. ` +
    'Setting it up is part of designing in Kubi, which the user already chose: ' +
    format +
    'write .kubi/kubi.config.tsx when the app needs providers, global styles or module mocks to render, and one ' +
    '.kubi/components/<Name>.kubi.tsx per component the design needs, plus its close siblings. Touch only .kubi/**. ' +
    "Then call list_components with wait: true: Lines starts and connects the repo's kubi-connect by itself, so never " +
    'ask the user to press Connect, start anything, or confirm a connection.'
  );
}

/** A fresh status for `root`. */
export function initialRunnerStatus(root: string): KubiRunnerStatus {
  return { root, state: 'off', log: [] };
}

const STAMP = /^\d{2}:\d{2}:\d{2} /;

/**
 * One line of kubi-connect's output folded into the status. Pure: everything the
 * pane shows about the runner comes through here.
 */
export function parseRunnerLine(prev: KubiRunnerStatus, raw: string): KubiRunnerStatus {
  const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trimEnd();
  if (!line.trim()) return prev;
  const s: KubiRunnerStatus = { ...prev, log: [...prev.log, line].slice(-LOG_LINES) };
  const body = line.replace(STAMP, '').trim();
  let m: RegExpExecArray | null;
  if (/^To connect this machine to Kubi, open:/.test(body)) {
    s.state = 'login';
    s.message = 'Approve this machine in Kubi to connect it.';
  } else if (s.state === 'login' && !s.loginUrl && /^https?:\/\/\S+\/connect\?code=/.test(body)) {
    s.loginUrl = body;
  } else if ((m = /^and check the code shows (\S+?)\.?$/.exec(body))) {
    s.loginCode = m[1];
  } else if ((m = /^Connected as "(.+?)"/.exec(body))) {
    // Signed in and registered: Kubi can link it now. The preview builds before
    // "Waiting for jobs" is printed, which takes a while on a first start.
    s.runnerName = m[1];
    if (s.state === 'login' || s.state === 'starting') s.state = 'running';
    s.loginUrl = undefined;
    s.loginCode = undefined;
    s.message = undefined;
  } else if ((m = /^Runner "(.+?)"/.exec(body))) {
    s.runnerName = m[1];
  } else if ((m = /^Agent\s+(\S+)\s+\S*\s*(ready|— (.+))$/.exec(body))) {
    const ready = m[2] === 'ready';
    s.agents = { ...(prev.agents ?? {}), [m[1]]: ready ? 'ready' : (m[3] ?? 'unavailable') };
  } else if (/^Waiting for jobs from Kubi/.test(body)) {
    s.state = 'running';
    s.message = undefined;
  } else if ((m = /^Preview (\d+) live component\(s\)/.exec(body))) {
    s.components = Number(m[1]);
  } else if ((m = /^Preview: (\d+) component\(s\) live(?:, (\d+) failed)?/.exec(body))) {
    s.components = Number(m[1]);
    s.failed = m[2] ? Number(m[2]) : 0;
    s.previewError = undefined;
    if (s.state === 'offline') s.state = 'running';
  } else if ((m = /^Preview build failed: (.+)$/.exec(body))) {
    s.previewError = m[1].slice(0, 300);
  } else if ((m = /^Kubi is unreachable \((.+?)\)/.exec(body))) {
    s.state = 'offline';
    s.message = `Kubi is unreachable (${m[1].slice(0, 200)}); retrying.`;
  } else if ((m = /^kubi-connect: (.+)$/.exec(body))) {
    s.message = m[1].slice(0, 300);
  } else if ((m = /^\[job ([0-9a-f]+)\] (.+)$/.exec(body))) {
    s.lastJob = `${m[1]}: ${m[2]}`.slice(0, 300);
    if (s.state === 'offline') s.state = 'running';
  }
  return s;
}

interface Running {
  child: ChildProcess;
  status: KubiRunnerStatus;
  stopping: boolean;
  /** The Kubi web origin it serves. */
  web: string;
}

/** Where pids of running runners are kept, so a bridge after a crash can stop leftovers. */
const DEFAULT_PID_FILE = path.join(os.homedir(), '.lines-app-dev', 'kubi-runners.json');

function readPids(file: string): Record<string, number> {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writePids(file: string, pids: Record<string, number>): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(pids));
  } catch {
    /* best effort: only a crash leftover depends on it */
  }
}

/** Stop a runner group a previous bridge left behind for `root`, if one is still alive. */
function stopLeftover(file: string, root: string): void {
  const pid = readPids(file)[root];
  if (!pid) return;
  try {
    process.kill(-pid, 'SIGINT');
  } catch {
    /* already gone */
  }
}

export interface KubiRunnerOptions {
  /** Kubi's checkout (kubiRepo()). */
  kubiRepo: string;
  /** Kubi's web origin, e.g. http://localhost:3002. */
  web: string;
  api?: string;
  /** The program to run instead of `npm --prefix <kubi> run connect -- …` (the flags follow it). */
  command?: { cmd: string; args: string[] };
}

/** Kubi production, where the published kubi-connect talks to by default here. */
export const KUBI_PRODUCTION = { web: 'https://kubi.design', api: 'https://api.kubi.design' };

/**
 * The runner outside Kubi's dev stack: the published `kubi-connect` (npm), fetched by npx on first use,
 * against Kubi production. `LINES_KUBI_WEB` / `LINES_KUBI_API` point it elsewhere; `LINES_KUBI_CONNECT`
 * pins the package spec (default `kubi-connect@latest`).
 */
export function productionRunner(env: NodeJS.ProcessEnv = process.env, web?: string): KubiRunnerOptions {
  const target = web || env.LINES_KUBI_WEB || KUBI_PRODUCTION.web;
  return {
    kubiRepo: '',
    web: target,
    // kubi.design's API; another Kubi names its own with LINES_KUBI_API.
    api: env.LINES_KUBI_API || KUBI_PRODUCTION.api,
    command: {
      cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx',
      args: ['--yes', env.LINES_KUBI_CONNECT || 'kubi-connect@latest'],
    },
  };
}

/**
 * The runners this bridge started. `onChange` gets every status change (the
 * bridge broadcasts it to the owner's tabs).
 */
export class KubiRunnerManager {
  private running = new Map<string, Running>();
  private last = new Map<string, KubiRunnerStatus>();

  constructor(
    private readonly onChange: (status: KubiRunnerStatus) => void,
    /** Test seam: where the pids live. */
    private readonly pidFile: string = DEFAULT_PID_FILE,
  ) {}

  status(root: string): KubiRunnerStatus {
    return this.running.get(root)?.status ?? this.last.get(root) ?? initialRunnerStatus(root);
  }

  private set(root: string, status: KubiRunnerStatus): void {
    const r = this.running.get(root);
    if (r) r.status = status;
    this.last.set(root, status);
    this.onChange(status);
  }

  /** The Kubi web origin the runner for `root` serves, while one runs. */
  servesWeb(root: string): string | null {
    const live = this.running.get(root);
    return live && !live.stopping ? live.web : null;
  }

  /** Start the runner for `root` (a git toplevel); a no-op while one runs. */
  start(root: string, opts: KubiRunnerOptions): KubiRunnerStatus {
    const live = this.running.get(root);
    if (live && !live.stopping) return live.status;
    stopLeftover(this.pidFile, root);
    const api = opts.api ?? process.env.LINES_KUBI_API ?? DEFAULT_API;
    const flags = ['--cwd', root, '--no-open', '--api', api, '--web', opts.web];
    const { cmd, args } = opts.command ?? {
      cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm',
      args: ['--prefix', opts.kubiRepo, 'run', 'connect', '--silent', '--', ...flags],
    };
    const child = spawn(cmd, opts.command ? [...args, ...flags] : args, {
      cwd: root,
      // Its own group, so Stop reaches npm, the build and kubi-connect at once.
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    const status: KubiRunnerStatus = { ...initialRunnerStatus(root), state: 'starting', pid: child.pid, startedAt: Date.now() };
    this.running.set(root, { child, status, stopping: false, web: opts.web });
    if (child.pid) writePids(this.pidFile, { ...readPids(this.pidFile), [root]: child.pid });
    this.set(root, status);

    const feed = (chunk: Buffer, carry: { rest: string }) => {
      const text = carry.rest + chunk.toString('utf8');
      const lines = text.split(/\r?\n/);
      carry.rest = lines.pop() ?? '';
      let s = this.status(root);
      for (const line of lines) s = parseRunnerLine(s, line);
      if (s !== this.status(root)) this.set(root, s);
    };
    const out = { rest: '' };
    const err = { rest: '' };
    child.stdout?.on('data', (c: Buffer) => feed(c, out));
    child.stderr?.on('data', (c: Buffer) => feed(c, err));
    child.on('error', (e) => {
      this.set(root, { ...this.status(root), state: 'failed', message: `Could not start kubi-connect: ${e.message}` });
    });
    child.on('close', (code, signal) => {
      const r = this.running.get(root);
      const stopping = r?.stopping === true;
      this.running.delete(root);
      const pids = readPids(this.pidFile);
      delete pids[root];
      writePids(this.pidFile, pids);
      const prev = this.last.get(root) ?? status;
      const ok = stopping || code === 0;
      this.set(root, {
        ...prev,
        state: ok ? 'stopped' : 'failed',
        pid: undefined,
        loginUrl: undefined,
        loginCode: undefined,
        message: ok ? undefined : (prev.message ?? `kubi-connect exited (${signal ?? `code ${code}`}).`),
      });
    });
    return this.status(root);
  }

  /** Stop the runner for `root`: one SIGINT to its group, SIGKILL after a grace period. */
  stop(root: string): KubiRunnerStatus {
    const r = this.running.get(root);
    if (!r) return this.status(root);
    r.stopping = true;
    const pid = r.child.pid;
    const signal = (sig: NodeJS.Signals) => {
      try {
        if (pid) process.kill(-pid, sig);
      } catch {
        /* gone */
      }
    };
    signal('SIGINT');
    const t = setTimeout(() => {
      if (this.running.get(root) === r) signal('SIGKILL');
    }, STOP_GRACE_MS);
    t.unref?.();
    this.set(root, { ...r.status, message: 'Stopping…' });
    return this.status(root);
  }

  /** On bridge exit: stop every runner this bridge started. */
  stopAll(): void {
    for (const root of [...this.running.keys()]) this.stop(root);
  }
}
