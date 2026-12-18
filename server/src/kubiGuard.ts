/**
 * The design pane's "application files unchanged" proof: what changed under a
 * session's target since the pane opened, read without writing anything.
 *
 * Two methods, picked by whether the target sits in a git work tree:
 * - git: `git status --porcelain` plus a content hash of every path it lists, so
 *   a file already dirty when the pane opened only counts once its content moves
 *   again. Run with optional locks off, so even git's index refresh stays out of
 *   the work tree.
 * - manifest: a content hash of every file under the target (the demo kit is a
 *   plain folder), capped in count and bytes.
 *
 * Every failure is `unknown`, never `clean`: a git error, a target that is gone,
 * a folder past the caps, or no baseline taken yet. This deliberately does not
 * use `git()` from git.ts, which swallows errors and hands back partial output —
 * fine for a branch label, wrong for a proof.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { KUBI_GUARD_MAX_FILES, type KubiGuardResult } from '@lines/shared';

/** Files a manifest hashes before giving up as unknown. */
export const MANIFEST_MAX_FILES = 5000;
/** Bytes a manifest reads before giving up as unknown. */
export const MANIFEST_MAX_BYTES = 200 * 1024 * 1024;
const GIT_TIMEOUT_MS = 10_000;
const MANIFEST_SKIP = new Set(['.git', 'node_modules']);

/** Path (relative to the target) to content hash; `-` for a path that is not a readable file. */
type Snapshot = Map<string, string>;

interface Baseline {
  method: 'git' | 'manifest';
  snapshot: Snapshot;
}

/** Baselines by the target's real path. Per bridge process; a restart asks the pane to re-take one. */
const baselines = new Map<string, Baseline>();

class GuardError extends Error {}

function hashFile(abs: string): string {
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) return `link:${fs.readlinkSync(abs)}`;
    if (!st.isFile()) return '-';
    return createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
  } catch {
    return '-';
  }
}

/** Whether `dir` is inside a git work tree, judged from the file system alone. */
export function inGitWorkTree(dir: string): boolean {
  for (let cur = dir; ; ) {
    if (fs.existsSync(path.join(cur, '.git'))) return true;
    const up = path.dirname(cur);
    if (up === cur) return false;
    cur = up;
  }
}

/**
 * Run one read-only git command in `cwd`. Throws on any failure — a missing
 * binary, a non-zero exit, a timeout — rather than returning what it got.
 */
export function gitReadOnly(cwd: string, args: string[]): string {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (err) {
    throw new GuardError(`git ${args[0]} failed: ${(err as Error).message.split('\n')[0]}`);
  }
}

/** Dirty paths under `dir` (relative to it) with their current content hashes. */
function gitSnapshot(dir: string): Snapshot {
  // `-z` keeps names verbatim; `.` limits status to the target when it is a subfolder.
  const out = gitReadOnly(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']);
  const top = gitReadOnly(dir, ['rev-parse', '--show-toplevel']).trim();
  const snap: Snapshot = new Map();
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const rel = entry.slice(3);
    // A rename or copy carries its source as the next NUL field.
    if (xy[0] === 'R' || xy[0] === 'C') i++;
    const abs = path.join(top, rel);
    snap.set(path.relative(dir, abs) || rel, `${xy}:${hashFile(abs)}`);
  }
  return snap;
}

/** Every file under `dir` with its content hash, or a GuardError past the caps. */
function manifestSnapshot(dir: string): Snapshot {
  const snap: Snapshot = new Map();
  let bytes = 0;
  const walk = (cur: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch (err) {
      throw new GuardError(`cannot list ${path.relative(dir, cur) || '.'}: ${(err as Error).message}`);
    }
    for (const e of entries) {
      if (MANIFEST_SKIP.has(e.name)) continue;
      const abs = path.join(cur, e.name);
      if (e.isDirectory()) {
        walk(abs);
        continue;
      }
      if (snap.size >= MANIFEST_MAX_FILES) throw new GuardError('too many files to check');
      if (e.isFile()) {
        try {
          bytes += fs.statSync(abs).size;
        } catch {
          /* gone between listing and stat: hashFile records it as '-' */
        }
        if (bytes > MANIFEST_MAX_BYTES) throw new GuardError('too much data to check');
      }
      snap.set(path.relative(dir, abs), hashFile(abs));
    }
  };
  walk(dir);
  return snap;
}

function diff(before: Snapshot, after: Snapshot): string[] {
  const changed: string[] = [];
  for (const [rel, h] of after) if (before.get(rel) !== h) changed.push(rel);
  for (const rel of before.keys()) if (!after.has(rel)) changed.push(rel);
  return changed.sort();
}

/**
 * Check `dir` (an already-granted real path) against its baseline, or take a new
 * baseline when `takeBaseline` — answered `clean`, since nothing has had time to change.
 */
export function checkKubiGuard(dir: string, takeBaseline: boolean): KubiGuardResult {
  try {
    if (!fs.statSync(dir).isDirectory()) return { state: 'unknown', files: [], reason: 'not a folder' };
  } catch {
    return { state: 'unknown', files: [], reason: 'folder not found' };
  }
  const method = inGitWorkTree(dir) ? 'git' : 'manifest';
  try {
    const snapshot = method === 'git' ? gitSnapshot(dir) : manifestSnapshot(dir);
    if (takeBaseline) {
      baselines.set(dir, { method, snapshot });
      return { state: 'clean', method, files: [] };
    }
    const base = baselines.get(dir);
    if (!base) return { state: 'unknown', method, files: [], reason: 'no baseline taken' };
    if (base.method !== method) return { state: 'unknown', method, files: [], reason: 'folder changed kind' };
    const all = diff(base.snapshot, snapshot);
    // Kubi's definitions are design scaffolding the agent writes while designing,
    // not the application: listed apart, never a reason to say "changed".
    const isDesign = (f: string) => f === '.kubi' || f.startsWith(`.kubi${path.sep}`) || f.startsWith('.kubi/');
    const files = all.filter((f) => !isDesign(f));
    const designFiles = all.filter(isDesign);
    return {
      state: files.length ? 'changed' : 'clean',
      method,
      files: files.slice(0, KUBI_GUARD_MAX_FILES),
      ...(designFiles.length ? { designFiles: designFiles.slice(0, KUBI_GUARD_MAX_FILES) } : {}),
    };
  } catch (err) {
    if (takeBaseline) baselines.delete(dir);
    return {
      state: 'unknown',
      method,
      files: [],
      reason: err instanceof GuardError ? err.message : 'check failed',
    };
  }
}

/** Test seam: forget every baseline. */
export function resetKubiGuardBaselines(): void {
  baselines.clear();
}
