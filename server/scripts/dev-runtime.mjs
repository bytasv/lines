#!/usr/bin/env node
/** Development-only supervisor. Its own code is never hot-reloaded. */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const checkout = path.resolve(import.meta.dirname, '../..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const names = ['worker', 'bridge'];
const log = (message) => console.log(`[dev-runtime] ${message}`);
/**
 * This stack's own data, beside the installed app's. Both processes are told, or they would open the
 * app's and take over its bridge, while the page looks for them here (web/vite.config.ts, devAppRoot).
 */
export const DEV_APP_ROOT = process.env.LINES_APP_ROOT || path.join(os.homedir(), '.lines-app-dev');
export const pathsFor = (root) => ({
  cache: path.join(root, '.cache/dev-runtime'),
  policy: path.join(root, '.cache/dev-runtime/policy.json'),
  control: path.join(root, '.cache/dev-runtime/control.json'),
  bridgeControl: path.join(root, '.cache/dev-runtime/bridge-control.json'),
  healthy: path.join(root, '.cache/dev-runtime/healthy.json'),
});
const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(temporary, file);
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

/** Copy local runtime inputs; external installed packages remain shared, never local workspace code. */
export async function buildGeneration(root) {
  const inputs = new Map();
  function walk(relative) {
    const target = path.join(root, relative);
    for (const entry of fs.readdirSync(target, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(relative, entry.name);
      if (entry.isDirectory() && !['node_modules', '.git', 'dist'].includes(entry.name)) walk(child);
      else if (entry.isFile() && !entry.name.endsWith('.test.ts')) inputs.set(child, fs.readFileSync(path.join(root, child)));
    }
  }
  walk('server/src');
  walk('shared');
  for (const file of ['package.json', 'server/package.json']) inputs.set(file, fs.readFileSync(path.join(root, file)));
  const hash = createHash('sha256').update('source-generation-v1');
  for (const [file, content] of inputs) hash.update(file).update('\0').update(content).update('\0');
  const id = hash.digest('hex').slice(0, 20);
  const directory = path.join(pathsFor(root).cache, 'generations', id);
  if (fs.existsSync(path.join(directory, 'complete.json'))) return { id, directory };
  fs.mkdirSync(directory, { recursive: true });
  for (const [file, content] of inputs) {
    const destination = path.join(directory, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, content);
  }
  const modules = path.join(directory, 'node_modules');
  fs.mkdirSync(modules, { recursive: true });
  const link = (source, destination) => {
    if (!fs.existsSync(destination)) fs.symlinkSync(source, destination, 'dir');
  };
  for (const entry of fs.readdirSync(path.join(root, 'node_modules'), { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const source = path.join(root, 'node_modules', entry.name);
    const destination = path.join(modules, entry.name);
    if (entry.name.startsWith('@')) {
      fs.mkdirSync(destination, { recursive: true });
      for (const item of fs.readdirSync(source)) {
        if (entry.name === '@lines') continue;
        link(path.join(source, item), path.join(destination, item));
      }
    } else link(source, destination);
  }
  fs.mkdirSync(path.join(modules, '@lines'), { recursive: true });
  link(path.join(directory, 'shared'), path.join(modules, '@lines/shared'));
  // Validate the entire reachable local graph without changing the running tree.
  // The actual runtime uses tsx so import.meta.url still identifies each helper correctly.
  await build({
    absWorkingDir: directory,
    entryPoints: ['server/src/index.ts', 'server/src/worker.ts', 'server/src/linesMcpStdio.ts'],
    outdir: 'validation', bundle: true, packages: 'external', platform: 'node', format: 'esm',
    write: false, logLevel: 'silent',
    plugins: [{ name: 'snapshot-shared', setup(plugin) {
      plugin.onResolve({ filter: /^@lines\/shared$/ }, () => ({ path: path.join(directory, 'shared/types.ts') }));
    } }],
  });
  writeJson(path.join(directory, 'complete.json'), { id });
  return { id, directory };
}

const WORKER_COMMAND = /(?:watch )?src\/worker\.ts(?:$|\s)/;
export function legacyRuntimeRunning(root) {
  const commands = execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8' });
  const executable = path.join(root, 'node_modules/.bin/tsx');
  return commands.split('\n').some((line) => line.includes(executable) && WORKER_COMMAND.test(line));
}

/** A run file can outlive its worker and name a recycled pid; only a pid whose
 *  command line is a worker counts. */
export function workerPidRunning(pid) {
  if (!pid || !alive(pid)) return false;
  try { return WORKER_COMMAND.test(execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })); }
  catch { return false; } // ps exits 1 when pid vanished between checks
}

export class Supervisor {
  constructor(root, options = {}) {
    this.root = root;
    this.paths = pathsFor(root);
    this.options = { quietMs: 2000, startupMs: 15000, freshMs: 1500, ...options };
    this.children = new Map();
    this.waiters = new Map();
    this.watchers = [];
    this.frozen = readJson(this.paths.policy, { frozen: [] }).frozen;
    this.current = null;
    this.candidate = null;
    this.error = null;
    this.phase = 'starting';
    this.stopping = false;
    this.revision = 0;
    this.idleSince = null;
    this.retryAt = 0;
    this.failureCount = 0;
    this.rejected = new Set();
  }
  state() {
    return {
      phase: this.phase, generation: this.current?.id, pending: this.candidate?.id,
      frozen: this.frozen, error: this.error,
      processes: Object.fromEntries([...this.children].map(([name, child]) => [name, {
        pid: child.process.pid, ready: this.fresh(child) && child.activity.ready,
        blockers: this.fresh(child) ? child.activity.blockers : ['activity unavailable'],
      }])),
    };
  }
  fresh(child) { return !!child?.activity && child.process.exitCode === null && !child.process.signalCode && Date.now() - child.at < this.options.freshMs; }
  idle() { return names.every((name) => { const child = this.children.get(name); return this.fresh(child) && child.activity.ready && child.activity.blockers.length === 0; }); }
  publish() {
    const state = this.state();
    for (const child of this.children.values()) if (child.process.connected) child.process.send({ type: 'devControl', action: 'status', status: state }, () => {});
    const summary = JSON.stringify([state.phase, state.generation, state.pending, state.frozen, state.error,
      Object.values(state.processes).flatMap((p) => p.blockers)]);
    if (summary !== this.lastSummary) { this.lastSummary = summary; log(JSON.stringify(state)); }
  }
  async startChild(name, generation) {
    if (this.stopping) throw new Error('Supervisor is stopping');
    const entry = name === 'worker' ? 'worker.ts' : 'index.ts';
    const command = this.options.command?.(name, generation) ?? [
      '--import', path.join(this.root, 'node_modules/tsx/dist/loader.mjs'),
      path.join(generation.directory, 'server/src', entry),
    ];
    const child = { process: spawn(process.execPath, [fileURLToPath(new URL('./dev-process.mjs', import.meta.url)), ...command], {
      cwd: path.join(this.root, 'server'), detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...process.env, LINES_APP_ROOT: DEV_APP_ROOT, LINES_DEV_SUPERVISED: '1', LINES_DEV_CHECKOUT: this.root,
        LINES_DEV_GENERATION: generation.id, ...this.options.env },
    }), activity: null, at: 0 };
    this.children.set(name, child);
    for (const stream of [child.process.stdout, child.process.stderr]) {
      stream.on('data', (chunk) => process.stdout.write(`[${name}] ${chunk}`));
    }
    child.process.on('error', (error) => { this.error = `${name}: ${error.message}`; });
    child.process.on('message', (message) => {
      if (message?.type === 'devActivity' || message?.type === 'devAck') {
        if (typeof message.ready !== 'boolean' || !Array.isArray(message.blockers)) return;
        child.activity = message;
        child.at = Date.now();
        if (message.type === 'devAck') this.waiters.get(message.id)?.(message);
      }
    });
    return child;
  }
  async control(name, action) {
    const child = this.children.get(name);
    if (!child?.process.connected) throw new Error(`${name} control unavailable`);
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters.delete(id); reject(new Error(`${name} ${action} timed out`)); }, 1500);
      this.waiters.set(id, (message) => { clearTimeout(timer); this.waiters.delete(id); resolve(message); });
      child.process.send({ type: 'devControl', action, id }, (error) => {
        if (error) { clearTimeout(timer); this.waiters.delete(id); reject(error); }
      });
    });
  }
  async ready(name, requireRelay = false) {
    const deadline = Date.now() + this.options.startupMs;
    while (!this.stopping && Date.now() < deadline) {
      await this.refreshChild(name);
      const child = this.children.get(name);
      if (!child || child.process.exitCode !== null || child.process.signalCode) throw new Error(`${name} exited during startup`);
      if (this.fresh(child) && child.activity.ready && (!requireRelay || child.activity.relayConnected)) return;
      await sleep(50);
    }
    throw new Error(`${name} readiness timed out`);
  }
  async startPair(generation, requireRelay = false) {
    await this.startChild('worker', generation);
    await this.ready('worker');
    await this.startChild('bridge', generation);
    await this.ready('bridge', requireRelay);
    // Keep admission closed through validation; never replay a prompt on a failed candidate.
    await sleep(300);
    await this.ready('worker');
    await this.ready('bridge', requireRelay);
    await this.control('worker', 'activate');
    await this.control('bridge', 'activate');
  }
  async stopChild(name) {
    const child = this.children.get(name);
    if (!child) return;
    this.children.delete(name);
    const signal = (value) => {
      if (!child.process.pid) return;
      try {
        if (process.platform === 'win32') child.process.kill(value);
        else process.kill(-child.process.pid, value);
      } catch (error) { if (error.code !== 'ESRCH') throw error; }
    };
    signal('SIGTERM');
    const deadline = Date.now() + 2500;
    while (child.process.exitCode === null && !child.process.signalCode && Date.now() < deadline) await sleep(25);
    signal('SIGKILL');
  }
  async stopPair() { await this.stopChild('bridge'); await this.stopChild('worker'); }
  async reload() {
    const next = this.candidate;
    if (!next) return;
    // Bridge closes admission first. Worker then checks commands already in transit.
    try {
      if (!(await this.control('bridge', 'prepare')).ok || !(await this.control('worker', 'prepare')).ok || !(await this.control('bridge', 'prepare')).ok || !this.idle() || this.frozen.length || this.candidate !== next) {
        await this.control('worker', 'activate'); await this.control('bridge', 'activate');
        this.idleSince = null; return;
      }
    } catch (error) {
      await this.control('worker', 'activate').catch(() => {});
      await this.control('bridge', 'activate').catch(() => {});
      this.error = error.message; this.idleSince = null; return;
    }
    const previous = this.current;
    const requireRelay = !!this.children.get('bridge')?.activity?.relayConnected;
    this.candidate = null;
    this.phase = 'reloading'; this.publish();
    try {
      await this.stopPair();
      await this.startPair(next, requireRelay);
      this.current = next;
      writeJson(this.paths.healthy, next);
      this.error = null;
    } catch (error) {
      if (this.stopping) return;
      this.rejected.add(next.id);
      this.error = `Rejected ${next.id}: ${error.message}; restoring ${previous.id}`;
      this.phase = 'restoring'; this.publish();
      await this.stopChild('bridge').catch(() => {});
      await this.stopChild('worker');
      // A relay outage must not prevent local recovery of the known working build.
      await this.startPair(previous);
    }
    this.phase = 'running'; this.idleSince = null;
  }
  /**
   * Restart both processes on freshly built source, without waiting for idle.
   *
   * `reload()` is the automatic path and is right to refuse while a session is
   * live — a reload kills in-flight turns. But a parked workflow step counts as
   * active and never settles, so on a real machine the automatic path can be
   * blocked for days while every edit piles up behind it. This is the deliberate
   * way through, and it is honest about the cost: turns die.
   *
   * Builds first rather than promoting whatever candidate is pending, so "restart"
   * means "run what is on disk now". Phase is `reloading`, never `starting`, which
   * is what keeps WorkerRunner.startPair from adopting the bridge's *old*
   * generation — the trap that makes restarting either process alone a no-op.
   */
  async forceReload() {
    if (this.stopping) throw new Error('Supervisor is stopping');
    // Hold tick() off for the whole restart. It is the crash-recovery loop, and
    // between stopPair and startPair both children are gone, which is exactly
    // what it recovers from: it would restart them on `this.current` — the *old*
    // generation — and startPair would then find a bridge running something else
    // and reject the build the user just asked for. reload() is immune only
    // because it runs inside tick.
    while (this.ticking) await sleep(25);
    this.ticking = true;
    try {
      // A deliberate restart means "run what is on disk now", so a build the
      // automatic path gave up on gets another chance rather than being skipped.
      this.rejected.clear();
      await this.rebuild();
      const next = this.candidate ?? this.current;
      if (!next) throw new Error('No generation to start');
      const previous = this.current;
      const requireRelay = !!this.children.get('bridge')?.activity?.relayConnected;
      this.candidate = null;
      this.phase = 'reloading';
      this.publish();
      let failure = null;
      try {
        await this.stopPair();
        await this.startPair(next, requireRelay);
        this.current = next;
        writeJson(this.paths.healthy, next);
        this.error = null;
      } catch (error) {
        if (this.stopping) throw error;
        // Same recovery reload() performs: a candidate that will not start must not
        // leave the machine with nothing running.
        this.rejected.add(next.id);
        failure = `Rejected ${next.id}: ${error.message}; restored ${previous.id}`;
        this.error = failure;
        this.phase = 'restoring';
        this.publish();
        await this.stopChild('bridge').catch(() => {});
        await this.stopChild('worker');
        await this.startPair(previous);
        this.current = previous;
      }
      // A watcher rebuild that finished mid-restart can name what is now running.
      if (this.candidate?.id === this.current?.id) this.candidate = null;
      this.phase = 'running';
      this.idleSince = null;
      this.publish();
      // Fail loudly: a restart that kept the old build is not a success, and
      // reporting it as one is how a stale bridge went unnoticed.
      if (failure) throw new Error(failure);
      return this.state();
    } finally {
      this.ticking = false;
    }
  }
  async rebuild() {
    const revision = this.revision;
    try {
      const generation = await buildGeneration(this.root);
      if (revision !== this.revision) return;
      if (this.rejected.has(generation.id)) return;
      this.candidate = generation.id === this.current?.id ? null : generation;
      this.error = null;
    } catch (error) {
      if (revision !== this.revision) return;
      this.candidate = null;
      this.error = `Build failed; current runtime retained: ${error.message}`;
    }
    this.publish();
  }
  changed() {
    this.revision++;
    this.candidate = null;
    this.idleSince = null;
    clearTimeout(this.buildTimer);
    this.buildTimer = setTimeout(() => { this.building = (this.building ?? Promise.resolve()).then(() => this.rebuild()); }, 500);
  }
  async tick() {
    if (this.ticking || this.stopping || !this.current) return;
    this.ticking = true;
    try {
      let recovered = false;
      await this.refreshChild('bridge');
      for (const name of names) {
        const child = this.children.get(name);
        if (!child || child.process.exitCode !== null || child.process.signalCode) {
          if (Date.now() < this.retryAt) return;
          this.phase = `recovering ${name}`;
          await this.stopChild(name);
          await this.startChild(name, this.current);
          await this.ready(name);
          await this.control(name, 'activate');
          this.failureCount = 0;
          this.phase = 'running';
          this.error = null;
          recovered = true;
        }
      }
      if (recovered && names.every((name) => this.fresh(this.children.get(name)) && this.children.get(name).activity.ready)) {
        await this.control('worker', 'activate');
        await this.control('bridge', 'activate');
        writeJson(this.paths.healthy, this.current);
      }
      if (this.candidate && !this.frozen.length && this.idle()) {
        this.idleSince ??= Date.now();
        if (Date.now() - this.idleSince >= this.options.quietMs) await this.reload();
      } else this.idleSince = null;
    } catch (error) {
      this.error = error.message;
      this.retryAt = Date.now() + Math.min(30000, 1000 * 2 ** Math.min(++this.failureCount, 5));
      this.phase = 'recovery pending';
    } finally { this.ticking = false; this.publish(); }
  }
  async startControl() {
    const prior = readJson(this.paths.control);
    if (prior?.pid && alive(prior.pid)) throw new Error('Another dev supervisor is running for this checkout.');
    this.token = randomBytes(32).toString('hex');
    this.http = http.createServer((req, res) => {
      const provided = Buffer.from(String(req.headers.authorization ?? ''));
      const expected = Buffer.from(`Bearer ${this.token}`);
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) { res.writeHead(403); res.end(); return; }
      if (req.method === 'POST' && req.url === '/shutdown') {
        void this.stop().then(() => res.end('{}'), (error) => {
          res.writeHead(503); res.end(JSON.stringify({ error: error.message }));
        });
        return;
      }
      if (req.method === 'POST' && req.url === '/restart') {
        // Serialized against itself: two restarts in flight would race stopPair
        // against startPair and leave the pair half-built.
        this.restarting = (this.restarting ?? Promise.resolve()).catch(() => {}).then(() => this.forceReload());
        void this.restarting.then(
          (state) => {
            res.setHeader('content-type', 'application/json');
            // `restarted` is the handshake, not decoration. A supervisor older than
            // this route answers an unknown URL with its plain state and a 200 —
            // indistinguishable from success, which is how a restart that never
            // happened reported as one. The client requires this field.
            res.end(JSON.stringify({ ...state, restarted: true }));
          },
          (error) => { res.writeHead(503); res.end(JSON.stringify({ error: error.message })); },
        );
        return;
      }
      if (req.method === 'POST' && req.url === '/policy') {
        this.frozen = readJson(this.paths.policy, { frozen: [] }).frozen;
        this.idleSince = null;
      }
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(this.state()));
      this.publish();
    });
    await new Promise((resolve, reject) => { this.http.once('error', reject); this.http.listen(0, '127.0.0.1', resolve); });
    if (this.stopping) { this.http.close(); return; }
    writeJson(this.paths.control, { pid: process.pid, port: this.http.address().port, token: this.token });
  }
  async start() {
    if (!this.options.command) {
      const runFile = path.join(DEV_APP_ROOT, 'run', process.env.LINES_INSTANCE ?? 'default', 'worker.json');
      const runtime = readJson(runFile);
      if (legacyRuntimeRunning(this.root) || workerPidRunning(runtime?.pid)) {
        throw new Error('A worker is already running. Stop its stack once sessions are idle before starting the safe runtime.');
      }
      // Stale run file (crash or recycled pid): drop it so the bridge stops trusting it too.
      if (runtime) fs.rmSync(runFile, { force: true });
    }
    await this.startControl();
    if (this.stopping) throw new Error('Supervisor is stopping');
    const previous = readJson(this.paths.healthy);
    try { this.current = await buildGeneration(this.root); }
    catch (error) {
      if (!previous || !fs.existsSync(path.join(previous.directory, 'complete.json'))) throw error;
      this.current = previous; this.error = `Build failed; using ${previous.id}: ${error.message}`;
    }
    try { await this.startPair(this.current); }
    catch (error) {
      if (!previous || previous.id === this.current.id) throw error;
      this.rejected.add(this.current.id);
      await this.stopPair(); this.current = previous;
      this.error = `Startup failed; restored ${previous.id}: ${error.message}`;
      await this.startPair(previous);
    }
    if (this.stopping) throw new Error('Supervisor is stopping');
    if (names.every((name) => this.fresh(this.children.get(name)) && this.children.get(name).activity.ready)) {
      writeJson(this.paths.healthy, this.current);
    }
    this.phase = 'running';
    for (const relative of ['server/src', 'shared']) {
      this.watchers.push(fs.watch(path.join(this.root, relative), { recursive: true }, (_, file) => {
        if (!String(file).endsWith('.test.ts')) this.changed();
      }));
    }
    this.changed(); // Catch edits made while the initial generation was starting.
    this.timer = setInterval(() => { void this.tick(); }, 250);
    this.publish();
  }
  stop() {
    return this.stopPromise ??= this.finishStop();
  }
  async finishStop() {
    this.stopping = true;
    clearInterval(this.timer); clearTimeout(this.buildTimer);
    for (const watcher of this.watchers) watcher.close();
    await this.stopOwned();
    this.http?.close();
    if (readJson(this.paths.control)?.pid === process.pid) fs.rmSync(this.paths.control, { force: true });
  }
  async stopOwned() { await this.stopPair(); }
  async refreshChild() {}
}

/** Requests never print the checkout-local bearer token. */
async function runnerRequest(root, role, action, payload = {}) {
  const endpoint = readJson(role === 'bridge' ? pathsFor(root).bridgeControl : pathsFor(root).control);
  if (!endpoint || !alive(endpoint.pid)) throw new Error(`${role} runner is unavailable`);
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: endpoint.port, path: role === 'worker' ? '/shutdown' : '/', method: 'POST',
      headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' }, timeout: 5000 }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        try {
          const value = JSON.parse(body);
          if (response.statusCode !== 200) throw new Error(value.error ?? 'Bridge control failed');
          resolve(value);
        } catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
    request.on('timeout', () => request.destroy(new Error('Bridge control timed out')));
    request.end(JSON.stringify({ action, ...payload }));
  });
}
const bridgeRequest = (root, action, payload) => runnerRequest(root, 'bridge', action, payload);

export async function shutdownRunners(root) {
  // Stop coordination first so it cannot restart the bridge during tilt down.
  for (const role of names) {
    const file = role === 'worker' ? pathsFor(root).control : pathsFor(root).bridgeControl;
    const endpoint = readJson(file);
    if (!endpoint || !alive(endpoint.pid)) continue;
    await runnerRequest(root, role, 'shutdown');
  }
}

export class WorkerRunner extends Supervisor {
  async refreshChild(name) {
    if (name !== 'bridge') return;
    try {
      const state = await bridgeRequest(this.root, 'state');
      if (!this.peerAvailable) { this.retryAt = 0; this.failureCount = 0; }
      this.peerAvailable = true;
      this.peerGeneration = state.generation;
      if (!state.child) { this.children.delete('bridge'); return; }
      this.children.set('bridge', {
        process: { ...state.child.process, connected: false },
        activity: state.child.activity, at: state.child.at,
      });
    } catch {
      this.peerAvailable = false;
      this.children.delete('bridge');
      this.peerGeneration = null;
    }
  }
  async startPair(generation, requireRelay = false) {
    // A coordinator restart adopts the bridge's generation. Starting the worker
    // must not replace a still-running bridge with newly edited source.
    if (this.phase === 'starting') {
      try {
        const state = await bridgeRequest(this.root, 'state');
        if (state.generation && state.child?.process.exitCode === null && !state.child.process.signalCode) {
          generation = state.generation;
          this.current = generation;
        }
      } catch { /* Bridge may be disabled or still starting in Tilt. */ }
    }
    try {
      return await super.startPair(generation, requireRelay);
    } catch (error) {
      if (this.stopping || this.phase !== 'starting') throw error;
      // A missing peer is not a worker startup failure. Keep its resource alive
      // and let tick reconnect when the independently owned bridge returns.
      let available = false;
      try { await bridgeRequest(this.root, 'state'); available = true; } catch {}
      const worker = this.children.get('worker');
      if (available || !this.fresh(worker) || !worker.activity.ready) throw error;
      await this.control('worker', 'activate');
      this.error = 'Waiting for bridge runner';
    }
  }
  async startChild(name, generation) {
    if (name !== 'bridge') return super.startChild(name, generation);
    if (this.stopping) throw new Error('Worker runner is stopping');
    await bridgeRequest(this.root, 'start', { generation });
    await this.refreshChild(name);
    return this.children.get(name);
  }
  async stopChild(name) {
    if (name !== 'bridge') return super.stopChild(name);
    await bridgeRequest(this.root, 'stop');
    this.children.delete(name);
  }
  async control(name, action) {
    if (name !== 'bridge') return super.control(name, action);
    return bridgeRequest(this.root, 'control', { command: action });
  }
  publish() {
    super.publish();
    if (!this.stopping) void bridgeRequest(this.root, 'status', { status: this.state() }).catch(() => {});
  }
  // Tilt owns the two lifetimes independently. Coordinated *reload* still uses
  // stopPair, but stopping this resource must never stop the bridge resource.
  async stopOwned() { await super.stopChild('worker'); }
}

export class BridgeRunner extends Supervisor {
  constructor(root, options = {}) {
    super(root, options);
    this.paths.control = this.paths.bridgeControl;
  }
  async start() {
    const prior = readJson(this.paths.bridgeControl);
    if (prior?.pid && alive(prior.pid)) throw new Error('Another bridge runner is running for this checkout.');
    this.token = randomBytes(32).toString('hex');
    this.http = http.createServer(async (request, response) => {
      const provided = Buffer.from(String(request.headers.authorization ?? ''));
      const expected = Buffer.from(`Bearer ${this.token}`);
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 1024 * 1024) throw new Error('Request too large');
        }
        const message = JSON.parse(body);
        if (this.stopping) throw new Error('Bridge runner is stopping');
        let result = {};
        if (message.action === 'shutdown') {
          await this.stop();
        } else if (message.action === 'start' || message.action === 'stop') {
          // Serialize lifecycle mutations, including requests whose client timed
          // out. Recheck stopping after the preceding mutation finishes.
          const operation = (this.operation ?? Promise.resolve()).catch(() => {}).then(async () => {
            if (this.stopping) throw new Error('Bridge runner is stopping');
            if (message.action === 'stop') return super.stopChild('bridge');
            const child = this.children.get('bridge');
            if (child?.process.exitCode === null && !child.process.signalCode) {
              if (this.current?.id !== message.generation.id) throw new Error('Bridge is running a different generation');
              return;
            }
            // Only accept complete immutable generations inside this checkout.
            const generation = message.generation;
            const directory = path.join(this.paths.cache, 'generations', generation.id);
            if (!/^[a-f0-9]{20}$/.test(generation.id) || directory !== generation.directory || !fs.existsSync(path.join(directory, 'complete.json'))) {
              throw new Error('Invalid generation');
            }
            await super.stopChild('bridge');
            await super.startChild('bridge', generation);
            this.current = generation;
          });
          this.operation = operation;
          await operation;
        } else if (message.action === 'control') {
          if (!['prepare', 'activate'].includes(message.command)) throw new Error('Invalid command');
          result = await super.control('bridge', message.command);
        } else if (message.action === 'status') {
          const child = this.children.get('bridge');
          if (child?.process.connected) child.process.send({ type: 'devControl', action: 'status', status: message.status }, () => {});
        } else if (message.action !== 'state') throw new Error('Invalid action');
        if (message.action === 'state') {
          const child = this.children.get('bridge');
          result = { generation: this.current, child: child ? {
            process: { pid: child.process.pid, exitCode: child.process.exitCode, signalCode: child.process.signalCode },
            activity: child.activity, at: child.at,
          } : null };
        }
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(result));
      } catch (error) { response.writeHead(503); response.end(JSON.stringify({ error: error.message })); }
    });
    await new Promise((resolve, reject) => { this.http.once('error', reject); this.http.listen(0, '127.0.0.1', resolve); });
    if (this.stopping) { this.http.close(); return; }
    writeJson(this.paths.bridgeControl, { pid: process.pid, port: this.http.address().port, token: this.token });
    log('bridge runner ready; waiting for worker coordinator');
  }
  async stopOwned() {
    await this.operation?.catch(() => {});
    await super.stopChild('bridge');
    if (readJson(this.paths.bridgeControl)?.pid === process.pid) fs.rmSync(this.paths.bridgeControl, { force: true });
  }
}

/** The runner itself stays in Tilt's group. Its guard survives a hard owner
 * kill just long enough to reap the private service group through IPC loss. */
export function watchOwner(stop) {
  const owner = process.ppid;
  const timer = setInterval(() => {
    if (process.ppid !== owner || !alive(owner)) stop();
  }, 250);
  timer.unref();
  return () => clearInterval(timer);
}

async function runRoles() {
  const children = names.map((name) => spawn(process.execPath, [fileURLToPath(import.meta.url), name], {
    stdio: 'inherit', env: process.env,
  }));
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    for (const child of children) child.kill('SIGTERM');
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  const unwatch = watchOwner(stop);
  await Promise.all(children.map((child) => new Promise((resolve) => {
    child.once('exit', (code) => { if (!stopping) { process.exitCode = code || 1; stop(); } resolve(); });
    child.once('error', (error) => { console.error(error.message); process.exitCode = 1; stop(); resolve(); });
  })));
  unwatch();
}

/**
 * Ask the worker supervisor to rebuild and restart both processes now.
 *
 * Goes to the supervisor rather than restarting anything itself: it owns both
 * children (the bridge through its runner's control port), and a restart issued
 * from outside is what leaves the two on different generations.
 */
export async function restartCommand(root) {
  const control = readJson(pathsFor(root).control);
  if (!control || !alive(control.pid)) {
    throw new Error('The backend supervisor is not running — start the worker resource first.');
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: control.port, path: '/restart', method: 'POST',
      // Generous: a restart builds a generation, then waits for both processes to
      // report ready. The supervisor's own startup budget is the real bound.
      headers: { authorization: `Bearer ${control.token}` }, timeout: 120_000 }, (res) => {
      let body = ''; res.on('data', (chunk) => { body += chunk; }); res.on('end', () => {
        try {
          const value = JSON.parse(body);
          if (res.statusCode !== 200) throw new Error(value.error ?? `Control HTTP ${res.statusCode}`);
          if (!value.restarted) {
            throw new Error(
              'The running supervisor predates this command and ignored it — nothing was restarted. ' +
              'Cycle it once by hand (`tilt down` then `tilt up`, or stop and restart the dev terminal); ' +
              'this command works from then on.',
            );
          }
          resolve(value);
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Restart timed out')));
    req.end();
  });
}

export async function policyCommand(root, action, targets = []) {
  const paths = pathsFor(root);
  const current = readJson(paths.policy, { frozen: [] });
  if (action !== 'status') {
    const expanded = targets.includes('all') ? names : targets;
    if (expanded.some((name) => !names.includes(name))) throw new Error('Expected worker, bridge, or all.');
    const frozen = action === 'set' ? expanded : action === 'freeze' ? [...new Set([...current.frozen, ...expanded])] : current.frozen.filter((name) => !expanded.includes(name));
    writeJson(paths.policy, { frozen });
  }
  const control = readJson(paths.control);
  if (!control || !alive(control.pid)) return { ...readJson(paths.policy), phase: 'stopped' };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: control.port, path: action === 'status' ? '/' : '/policy',
      method: action === 'status' ? 'GET' : 'POST', headers: { authorization: `Bearer ${control.token}` }, timeout: 2000 }, (res) => {
      let body = ''; res.on('data', (chunk) => { body += chunk; }); res.on('end', () => {
        try { if (res.statusCode !== 200) throw new Error(`Control HTTP ${res.statusCode}`); resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Control timed out'))); req.end();
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] ?? 'start';
  if (action === 'start') {
    await runRoles();
  } else if (names.includes(action)) {
    const supervisor = action === 'worker' ? new WorkerRunner(checkout) : new BridgeRunner(checkout);
    const stop = () => { void supervisor.stop().then(() => process.exit(0)); };
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
    const unwatch = watchOwner(stop);
    supervisor.start().catch(async (error) => {
      if (!supervisor.stopping) console.error(`[dev-runtime] ${error.message}`);
      await supervisor.stop(); unwatch(); process.exitCode = 1;
    });
  } else if (action === 'shutdown') {
    await shutdownRunners(checkout);
  } else if (action === 'legacy-running') {
    // Keep an already running tsx-owned Tilt stack intact during migration.
    // This process inspection happens only when Tilt evaluates its file.
    console.log(legacyRuntimeRunning(checkout) ? 'yes' : 'no');
  } else if (action === 'restart') {
    restartCommand(checkout).then((state) => log(JSON.stringify(state))).catch((error) => { console.error(error.message); process.exitCode = 1; });
  } else if (['freeze', 'resume', 'set', 'status'].includes(action)) {
    policyCommand(checkout, action, process.argv.slice(3)).then((state) => log(JSON.stringify(state))).catch((error) => { console.error(error.message); process.exitCode = 1; });
  } else { console.error('Usage: dev-runtime.mjs [start|worker|bridge|restart|shutdown|status|freeze|resume|set] [worker|bridge|all]'); process.exitCode = 1; }
}
