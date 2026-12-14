// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * The local voice's runtime, installed from Settings (owner only) so nobody
 * needs a terminal: what the speech pipeline (voicePipeline.ts) and the Kokoro
 * voice (tts.ts) run on.
 *
 *  - `<app root>/tts`: npm packages — sherpa-onnx (Silero, Parakeet), ONNX
 *    Runtime and transformers.js (Smart Turn, and Kokoro on the CPU). Exactly
 *    the versions in voiceRuntimeLock.ts, each tarball checked against its
 *    integrity hash and unpacked with `tar`. npm itself never runs, and no
 *    package's install script does either.
 *  - `<app root>/tts-mlx` (Apple Silicon only): a Python environment for Kokoro
 *    on the GPU through MLX. A pinned `uv` (checked against its published
 *    sha256) creates it with its own Python and installs voiceRuntimeMlx.ts's
 *    requirements with `--require-hashes`, wheels only.
 *
 * Each goes into a `-next` folder and replaces the old one only once complete,
 * so a failed install never breaks a working runtime. A marker holding a
 * fingerprint of the lock says which version is installed; a build with a newer
 * lock reports the runtime as outdated until it is installed again.
 */
import { execFile as nodeExecFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { VoiceRuntimeStatus } from '@lines/shared';
import { APP_ROOT } from './workerProtocol.ts';
import { VOICE_RUNTIME_DEPENDENCIES, VOICE_RUNTIME_PACKAGES, type LockedPackage } from './voiceRuntimeLock.ts';
import { MLX_PYTHON, MLX_REQUIREMENTS, UV_RELEASE } from './voiceRuntimeMlx.ts';

/** Marker files, holding the fingerprint of what was installed. */
export const NODE_MARKER = '.lines-runtime';
export const MLX_MARKER = '.lines-complete';

const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
export const NODE_FINGERPRINT = fingerprint(JSON.stringify(VOICE_RUNTIME_PACKAGES));
export const MLX_FINGERPRINT = fingerprint(`${MLX_REQUIREMENTS}|${UV_RELEASE.version}|${MLX_PYTHON}`);

const PROGRESS_EVERY_MS = 500;

export function nodeRuntimeDir(appRoot = APP_ROOT): string {
  return path.join(appRoot, 'tts');
}

export function mlxRuntimeDir(appRoot = APP_ROOT): string {
  return path.join(appRoot, 'tts-mlx');
}

/** This machine gets the Apple-GPU voice (Kokoro on MLX). */
export function wantsGpuVoice(platform: string = process.platform, arch: string = process.arch): boolean {
  return platform === 'darwin' && arch === 'arm64';
}

/** The locked packages this platform installs: an os/cpu-limited one only where it runs. */
export function packagesFor(platform: string, arch: string, packages: readonly LockedPackage[] = VOICE_RUNTIME_PACKAGES): LockedPackage[] {
  return packages.filter((p) => (!p.os || p.os.includes(platform)) && (!p.cpu || p.cpu.includes(arch)));
}

/** npm's `sha512-<base64>` integrity, checked against the bytes. */
export function integrityMatches(bytes: Buffer, integrity: string): boolean {
  const sha512 = integrity
    .split(/\s+/)
    .find((i) => i.startsWith('sha512-'))
    ?.slice('sha512-'.length);
  return Boolean(sha512) && createHash('sha512').update(bytes).digest('base64') === sha512;
}

export type RunFn = (cmd: string, args: string[], opts?: { cwd?: string; env?: NodeJS.ProcessEnv }) => Promise<void>;

const defaultRun: RunFn = (cmd, args, opts = {}) =>
  new Promise((resolve, reject) => {
    nodeExecFile(cmd, args, { ...opts, maxBuffer: 16 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (!err) return resolve();
      const last = String(stderr ?? '')
        .trim()
        .split('\n')
        .at(-1);
      reject(new Error(last || err.message));
    });
  });

export interface VoiceRuntimeDeps {
  appRoot?: string;
  fetch?: typeof fetch;
  run?: RunFn;
  platform?: string;
  arch?: string;
  /** Packages downloaded at once. */
  concurrency?: number;
  onStatus?: (status: VoiceRuntimeStatus) => void;
  /** The runtime was installed: helpers should restart on it, models can download. */
  onInstalled?: () => void;
  /** Overrides of what is installed (tests). */
  packages?: readonly LockedPackage[];
  uvRelease?: { version: string; url: string; sha256: string };
  requirements?: string;
}

export interface VoiceRuntime {
  status: () => VoiceRuntimeStatus;
  /** Install (or update) everything this machine needs. Progress through `onStatus`. */
  install: () => void;
}

export function createVoiceRuntime(deps: VoiceRuntimeDeps = {}): VoiceRuntime {
  const root = deps.appRoot ?? APP_ROOT;
  const fetchImpl = deps.fetch ?? fetch;
  const run = deps.run ?? defaultRun;
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const concurrency = deps.concurrency ?? 6;
  const gpu = wantsGpuVoice(platform, arch);
  const nodeDir = nodeRuntimeDir(root);
  const mlxDir = mlxRuntimeDir(root);
  const lockedPackages = deps.packages ?? VOICE_RUNTIME_PACKAGES;
  const uvRelease = deps.uvRelease ?? UV_RELEASE;
  const requirementsText = deps.requirements ?? MLX_REQUIREMENTS;
  const nodeFingerprint = deps.packages ? fingerprint(JSON.stringify(lockedPackages)) : NODE_FINGERPRINT;
  const mlxFingerprint =
    deps.uvRelease || deps.requirements ? fingerprint(`${requirementsText}|${uvRelease.version}|${MLX_PYTHON}`) : MLX_FINGERPRINT;

  let installing = false;
  let phase: string | undefined;
  let progress: number | undefined;
  let error: string | undefined;
  let lastPublish = 0;

  const marker = (dir: string, name: string): string | null => {
    try {
      return readFileSync(path.join(dir, name), 'utf8').trim();
    } catch {
      return null;
    }
  };

  const status = (): VoiceRuntimeStatus => {
    if (installing) return { state: 'installing', gpu, ...(phase ? { phase } : {}), ...(progress !== undefined ? { progress } : {}) };
    if (error) return { state: 'error', gpu, message: error };
    const nodeMark = marker(nodeDir, NODE_MARKER);
    const mlxMark = gpu ? marker(mlxDir, MLX_MARKER) : mlxFingerprint;
    if (nodeMark === nodeFingerprint && mlxMark === mlxFingerprint) return { state: 'ready', gpu };
    return { state: 'missing', gpu, ...(nodeMark || (gpu && mlxMark) ? { outdated: true } : {}) };
  };

  const publish = (force = false) => {
    const now = Date.now();
    if (!force && now - lastPublish < PROGRESS_EVERY_MS) return;
    lastPublish = now;
    deps.onStatus?.(status());
  };

  /** Put `next` in place of `dir`; the old copy goes once nothing points at it. */
  const swap = async (dir: string, next: string) => {
    const old = `${dir}-old-${Date.now()}`;
    if (existsSync(dir)) await fs.rename(dir, old);
    await fs.rename(next, dir);
    void fs.rm(old, { recursive: true, force: true }).catch(() => {});
  };

  const download = async (url: string): Promise<Buffer> => {
    const res = await fetchImpl(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`Downloading ${path.basename(new URL(url).pathname)} failed (HTTP ${res.status}).`);
    return Buffer.from(await res.arrayBuffer());
  };

  const installNode = async () => {
    const packages = packagesFor(platform, arch, lockedPackages);
    const next = `${nodeDir}-next`;
    await fs.rm(next, { recursive: true, force: true });
    await fs.mkdir(next, { recursive: true });
    await fs.writeFile(
      path.join(next, 'package.json'),
      JSON.stringify({ name: 'lines-voice-runtime', private: true, dependencies: VOICE_RUNTIME_DEPENDENCIES }, null, 1),
    );
    let done = 0;
    let index = 0;
    const one = async (p: LockedPackage, i: number) => {
      const bytes = await download(p.resolved);
      if (!integrityMatches(bytes, p.integrity)) throw new Error(`${p.path.replace(/^node_modules\//, '')} did not match its checksum.`);
      const dest = path.join(next, p.path);
      await fs.mkdir(dest, { recursive: true });
      const tgz = path.join(next, `.pkg-${i}.tgz`);
      await fs.writeFile(tgz, bytes);
      try {
        await run('tar', ['-xzf', tgz, '-C', dest, '--strip-components=1']);
      } finally {
        await fs.rm(tgz, { force: true });
      }
      done++;
      progress = (done / packages.length) * (gpu ? 0.5 : 1);
      phase = `Installing voice packages (${done} of ${packages.length})`;
      publish();
    };
    const workers = Array.from({ length: Math.min(concurrency, packages.length) }, async () => {
      while (index < packages.length) {
        const i = index++;
        await one(packages[i], i);
      }
    });
    await Promise.all(workers);
    // ONNX Runtime ships every platform's binaries; this machine needs one.
    const ortBin = path.join(next, 'node_modules', 'onnxruntime-node', 'bin');
    for (const napi of existsSync(ortBin) ? await fs.readdir(ortBin) : []) {
      const napiDir = path.join(ortBin, napi);
      for (const os of await fs.readdir(napiDir).catch(() => [] as string[])) {
        if (os !== platform) await fs.rm(path.join(napiDir, os), { recursive: true, force: true });
        else {
          for (const a of await fs.readdir(path.join(napiDir, os)).catch(() => [] as string[])) {
            if (a !== arch) await fs.rm(path.join(napiDir, os, a), { recursive: true, force: true });
          }
        }
      }
    }
    await fs.writeFile(path.join(next, NODE_MARKER), nodeFingerprint);
    await swap(nodeDir, next);
  };

  const installMlx = async () => {
    phase = 'Installing the Apple GPU voice';
    progress = undefined;
    publish(true);
    const tools = path.join(root, 'tts-tools');
    await fs.mkdir(tools, { recursive: true });
    const archive = await download(uvRelease.url);
    if (createHash('sha256').update(archive).digest('hex') !== uvRelease.sha256) throw new Error('uv did not match its checksum.');
    const uvTgz = path.join(tools, 'uv.tar.gz');
    await fs.writeFile(uvTgz, archive);
    await run('tar', ['-xzf', uvTgz, '-C', tools, '--strip-components=1']);
    await fs.rm(uvTgz, { force: true });
    const uv = path.join(tools, 'uv');
    const env = {
      ...process.env,
      UV_PYTHON_INSTALL_DIR: path.join(root, 'tts-python'),
      UV_CACHE_DIR: path.join(tools, 'cache'),
      // Nothing of the user's own uv or Python setup leaks in.
      UV_NO_CONFIG: '1',
      UV_PYTHON_PREFERENCE: 'only-managed',
    };
    const next = `${mlxDir}-next`;
    await fs.rm(next, { recursive: true, force: true });
    await run(uv, ['venv', '--python', MLX_PYTHON, next], { env });
    const requirements = path.join(tools, 'requirements.txt');
    await fs.writeFile(requirements, requirementsText);
    await run(
      uv,
      ['pip', 'install', '--python', path.join(next, 'bin', 'python'), '--require-hashes', '--only-binary', ':all:', '-r', requirements],
      { env },
    );
    await fs.writeFile(path.join(next, MLX_MARKER), mlxFingerprint);
    await swap(mlxDir, next);
    await fs.rm(path.join(tools, 'cache'), { recursive: true, force: true });
  };

  return {
    status,
    install() {
      if (installing) return;
      installing = true;
      error = undefined;
      progress = 0;
      phase = 'Installing voice packages';
      publish(true);
      void (async () => {
        try {
          if (marker(nodeDir, NODE_MARKER) !== nodeFingerprint) await installNode();
          if (gpu && marker(mlxDir, MLX_MARKER) !== mlxFingerprint) await installMlx();
          installing = false;
          phase = undefined;
          progress = undefined;
          publish(true);
          deps.onInstalled?.();
        } catch (err) {
          installing = false;
          phase = undefined;
          progress = undefined;
          error = err instanceof Error ? err.message : String(err);
          publish(true);
        }
      })();
    },
  };
}
