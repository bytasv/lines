import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { MemoryFileMap, MemoryReview, MemoryReviewEntry } from '@lines/shared';
import type { MemoryManifest, Store } from './store.ts';
import type { ProjectKeyRegistry } from './projectKeys.ts';

const ENTRY_MAX_BYTES = 256 * 1024;
const TOTAL_MAX_BYTES = 1.5 * 1024 * 1024;

/**
 * The slug the Claude CLI derives from an absolute path for its
 * `~/.claude/projects/<slug>/` dirs: every non-alphanumeric char becomes `-`
 * (e.g. `/Users/x/y` -> `-Users-x-y`). CLI-internal — re-verify on SDK upgrades.
 */
export function slugForPath(p: string): string {
  return p.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * Content key for a staged plan: what was decided about, not when. So a
 * "keep mine" answer survives the next pull of the same rows, and a pull that
 * changes them asks again.
 */
function planHash(entries: MemoryReviewEntry[]): string {
  const h = createHash('sha256');
  for (const e of entries) h.update(`${e.key}\0${e.change}\0${e.content}\0`);
  return h.digest('hex');
}

function statSafe(abs: string): fs.Stats | null {
  try {
    return fs.statSync(abs);
  } catch {
    return null;
  }
}

function readSafe(abs: string): string | null {
  try {
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

/** Recursively collect regular-file absolute paths under `dir`. */
function walkFiles(dir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(abs));
    else if (e.isFile()) out.push(abs);
  }
  return out;
}

/**
 * Syncs the allowlisted agent-memory locations under `~/.claude` to/from the
 * cross-machine map. The SDK reads memory only off disk, so disk stays the
 * SDK-facing cache; this class collects local changes to push and applies remote
 * changes back, per-file last-write-wins by file mtime. `claudeDir` is injectable
 * so a scratch dir can stand in for `~/.claude` in tests.
 */
export class MemorySyncer {
  private userMemory: string;
  private projectsDir: string;
  private warned = false;

  constructor(
    private store: Store,
    private projectKeys: ProjectKeyRegistry,
    claudeDir = path.join(os.homedir(), '.claude'),
  ) {
    this.userMemory = path.join(claudeDir, 'CLAUDE.md');
    this.projectsDir = path.join(claudeDir, 'projects');
  }

  /** slug (as the CLI writes it) -> machine-independent project key. */
  private slugToKey(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const [cwd, key] of Object.entries(this.projectKeys.all())) map[slugForPath(cwd)] = key;
    return map;
  }

  /** Every synced memory file present on disk right now, with its sync key. */
  private listFiles(): { abs: string; key: string }[] {
    const out: { abs: string; key: string }[] = [];
    if (fs.existsSync(this.userMemory)) out.push({ abs: this.userMemory, key: 'user/CLAUDE.md' });

    const slugKey = this.slugToKey();
    let slugs: fs.Dirent[];
    try {
      slugs = fs.readdirSync(this.projectsDir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const d of slugs) {
      if (!d.isDirectory()) continue;
      const memDir = path.join(this.projectsDir, d.name, 'memory');
      const projectKey = slugKey[d.name];
      for (const abs of walkFiles(memDir)) {
        const rel = path.relative(memDir, abs).split(path.sep).join('/');
        const key = projectKey ? `project/${projectKey}/memory/${rel}` : `slug/${d.name}/memory/${rel}`;
        out.push({ abs, key });
      }
    }
    return out;
  }

  /**
   * Whether the checkout behind a memory slug dir is gone from this machine.
   * False when the slug maps to no known cwd (a `slug/...` key): there is no
   * checkout to ask about, so it is treated as present.
   */
  private checkoutGone(abs: string): boolean {
    const rel = path.relative(this.projectsDir, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
    const slug = rel.split(path.sep)[0];
    const cwds = Object.keys(this.projectKeys.all()).filter((cwd) => slugForPath(cwd) === slug);
    return cwds.length > 0 && !cwds.some((cwd) => fs.existsSync(cwd));
  }

  /**
   * Local abs path(s) a synced key maps to on this machine (project keys can hit
   * several checkouts). Only checkouts that exist here: the registry is synced,
   * so it also lists other machines' paths and worktrees that were removed, and
   * neither should get memory written into it.
   */
  private targetsForKey(key: string): string[] {
    if (key === 'user/CLAUDE.md') return [this.userMemory];
    const proj = /^project\/(.+?)\/memory\/(.+)$/.exec(key);
    if (proj) {
      const [, projectKey, rel] = proj;
      return Object.entries(this.projectKeys.all())
        .filter(([cwd, k]) => k === projectKey && fs.existsSync(cwd))
        .map(([cwd]) => path.join(this.projectsDir, slugForPath(cwd), 'memory', rel));
    }
    const slug = /^slug\/(.+?)\/memory\/(.+)$/.exec(key);
    if (slug) return [path.join(this.projectsDir, slug[1], 'memory', slug[2])];
    return [];
  }

  /** Full snapshot for a fresh push (syncNow). Applies per-file and total-size caps. */
  collectAll(): MemoryFileMap {
    const map: MemoryFileMap = {};
    const sizeOf: Record<string, number> = {};
    for (const { abs, key } of this.listFiles()) {
      const stat = statSafe(abs);
      if (!stat) continue;
      if (stat.size > ENTRY_MAX_BYTES) continue;
      const mtimeMs = Math.round(stat.mtimeMs);
      // One key can sit in several checkouts: the newest copy is the one to push.
      const prev = map[key];
      if (prev && prev.updatedAt >= mtimeMs) continue;
      const content = readSafe(abs);
      if (content == null) continue;
      map[key] = { content, updatedAt: mtimeMs };
      sizeOf[key] = stat.size;
    }
    const sizes = Object.entries(sizeOf).map(([key, size]) => ({ key, size }));
    let total = sizes.reduce((sum, s) => sum + s.size, 0);
    // Total-size guard: drop largest until under the cap (never ship > express limit).
    if (total > TOTAL_MAX_BYTES) {
      sizes.sort((a, b) => b.size - a.size);
      for (const { key, size } of sizes) {
        if (total <= TOTAL_MAX_BYTES) break;
        delete map[key];
        total -= size;
        this.warnOnce(`memory too large — skipping ${key}`);
      }
    }
    return map;
  }

  /**
   * Files changed since the last sync (mtime/size diff vs the manifest), plus
   * tombstones for keys that vanished. Returns null when nothing changed.
   *
   * A project key can map to several checkouts on this machine. When one of
   * them changed, its newest copy is mirrored into the key's other checkouts
   * here, without a review: the content was read off this disk, so there is no
   * one else to ask. The mirrored copies match the source exactly, so the next
   * pull sees them as converged instead of staging them as remote updates.
   *
   * A tombstone is pushed only when the key is gone from every checkout here
   * and the checkout itself still exists: a removed worktree, or one sibling
   * losing its copy, is not a deletion of shared memory.
   *
   * The manifest is *not* rewritten here: `commit` does that, and the caller runs
   * it only once storage has accepted `files`. Advancing it up front marked a
   * change synced before the push had even been sent, so a push that failed (or
   * never left, offline) was never retried.
   */
  collectChanged(): { files: MemoryFileMap; commit: () => void } | null {
    const manifest = this.store.loadMemoryManifest();
    const next: MemoryManifest = {};
    const changed: MemoryFileMap = {};
    const sourceOf: Record<string, string> = {};
    const seen = new Set<string>();
    const liveKeys = new Set<string>();

    for (const { abs, key } of this.listFiles()) {
      const stat = statSafe(abs);
      if (!stat || stat.size > ENTRY_MAX_BYTES) continue;
      seen.add(abs);
      if (!this.checkoutGone(abs)) liveKeys.add(key);
      const mtimeMs = Math.round(stat.mtimeMs);
      next[abs] = { key, mtimeMs, size: stat.size };
      const prev = manifest[abs];
      if (prev && prev.mtimeMs === mtimeMs && prev.size === stat.size) continue;
      // Several changed copies of one key: the newest is the local version.
      const have = changed[key];
      if (have && have.updatedAt >= mtimeMs) continue;
      const content = readSafe(abs);
      if (content == null) continue;
      changed[key] = { content, updatedAt: mtimeMs };
      sourceOf[key] = abs;
    }

    this.mirrorLocal(changed, sourceOf, next);

    // Files the manifest knew but that are gone now -> tombstones, but only for
    // a key no checkout here still holds, in a checkout that still exists.
    for (const [abs, entry] of Object.entries(manifest)) {
      if (seen.has(abs) || fs.existsSync(abs)) continue;
      if (liveKeys.has(entry.key) || changed[entry.key]) continue;
      if (this.checkoutGone(abs)) continue;
      changed[entry.key] = { content: '', updatedAt: Date.now(), deleted: true };
    }

    if (!Object.keys(changed).length) {
      // Nothing to push, so nothing to wait for: the manifest can follow the disk now.
      this.store.saveMemoryManifest(next);
      return null;
    }
    return { files: changed, commit: () => this.store.saveMemoryManifest(next) };
  }

  /**
   * Copy each changed key's newest local copy into the key's other checkouts
   * on this machine. Only ever fed content read off this disk; pulled content
   * goes through `reviewRemote` and `acceptReview` alone. A sibling that is
   * already as new as the source, or already holds the content, is left alone.
   */
  private mirrorLocal(changed: MemoryFileMap, sourceOf: Record<string, string>, manifest: MemoryManifest): void {
    for (const [key, source] of Object.entries(sourceOf)) {
      const entry = changed[key];
      if (!entry || entry.deleted) continue;
      const targets = this.targetsForKey(key);
      if (targets.length < 2 || !targets.includes(source)) continue;
      for (const abs of targets) {
        if (abs === source) continue;
        const stat = statSafe(abs);
        if (stat && Math.round(stat.mtimeMs) >= entry.updatedAt) continue;
        if (stat && readSafe(abs) === entry.content) continue;
        this.writeLocal(abs, key, entry.content, entry.updatedAt, manifest);
      }
    }
  }

  /**
   * Stage — never apply — what a pulled memory blob wants to do to this disk.
   *
   * Memory is read into the prompt of every session on this machine, and
   * `user/CLAUDE.md` is read into all of them. Writing a pulled blob straight to
   * disk therefore makes anyone who can write the storage row (or who holds a
   * forwarded token to it) an author of every future turn here. So this computes
   * the writes and parks them, exactly as the guard allowlist and MCP connection
   * lists do, and `acceptReview` is the only thing that touches a file.
   *
   * Never mutates disk, so it is safe to call inside the syncer's `applying`
   * window.
   *
   * The one exception is mirroring between checkouts of the same project on
   * this machine (`collectChanged`), and that only ever copies content read off
   * this disk, never anything pulled.
   */
  reviewRemote(remote: MemoryFileMap): void {
    const entries = remote ? this.plan(remote) : [];
    if (!entries.length) {
      // Converged (or nothing pulled). Also forget the last rejection, so a
      // later divergence asks again rather than being silently swallowed.
      this.clearPending(true);
      return;
    }
    const hash = planHash(entries);
    const state = this.store.loadMemorySync();
    if (state.rejectedHash === hash) return; // already answered, for this exact content
    const pending = state.pending;
    this.store.saveMemorySync({
      pending: {
        entries,
        // Same remote content already pending: keep the original stamp, which is
        // the client's dedupe key for "don't re-open a modal I dismissed".
        detectedAt: pending && planHash(pending.entries) === hash ? pending.detectedAt : Date.now(),
      },
      rejectedHash: null, // remote moved on — an old answer no longer applies
    });
    this.onReview?.(this.review());
  }

  /** The staged review, or null when nothing is waiting on the user. */
  review(): MemoryReview | null {
    const pending = this.store.loadMemorySync().pending;
    return pending ? { entries: pending.entries, detectedAt: pending.detectedAt } : null;
  }

  /** Write exactly what the user was shown. Returns false when nothing was staged. */
  acceptReview(): boolean {
    const pending = this.store.loadMemorySync().pending;
    if (!pending) return false;
    this.write(pending.entries);
    this.clearPending(true);
    return true;
  }

  /** Keep this disk as it is, and remember the answer for that remote content. */
  rejectReview(): boolean {
    const state = this.store.loadMemorySync();
    if (!state.pending) return false;
    this.store.saveMemorySync({
      pending: null,
      rejectedHash: planHash(state.pending.entries),
    });
    this.onReview?.(null);
    return true;
  }

  /** Fired whenever the staged review appears or is resolved. */
  onReview?: (review: MemoryReview | null) => void;

  private clearPending(forgetRejection = false): void {
    const state = this.store.loadMemorySync();
    if (!state.pending && (!forgetRejection || !state.rejectedHash)) return;
    this.store.saveMemorySync({
      pending: null,
      rejectedHash: forgetRejection ? null : state.rejectedHash,
    });
    if (state.pending) this.onReview?.(null);
  }

  /**
   * Which writes a remote blob would make, with the local side of each for the
   * diff. The old unconditional-apply rules, minus the writing: newer-than-local
   * wins, oversized entries are skipped, a tombstone newer than the local file
   * deletes it.
   */
  private plan(remote: MemoryFileMap): MemoryReviewEntry[] {
    const out: MemoryReviewEntry[] = [];
    for (const [key, entry] of Object.entries(remote)) {
      if (!entry || typeof entry.updatedAt !== 'number') continue;
      if (typeof entry.content !== 'string') continue;
      const deleteTargets: string[] = [];
      const writeTargets: string[] = [];
      let localBefore: string | null = null;
      const targets = this.targetsForKey(key);

      // A checkout here already holds this content: this machine wrote it (the
      // pull is its own push coming back) or already has it. Siblings that lag
      // are brought along by the local mirror, not by a question.
      if (!entry.deleted && targets.some((abs) => readSafe(abs) === entry.content)) continue;

      for (const abs of targets) {
        const stat = statSafe(abs);
        const localMtime = stat ? Math.round(stat.mtimeMs) : 0;
        if (entry.deleted) {
          if (stat && localMtime < entry.updatedAt) deleteTargets.push(abs);
          continue;
        }
        if (Buffer.byteLength(entry.content, 'utf8') > ENTRY_MAX_BYTES) continue;
        if (stat && localMtime >= entry.updatedAt) continue; // local same or newer — keep it
        // Identical content is not a change worth asking about, whatever the
        // timestamps say: a re-push from another machine is the common case.
        const current = stat ? readSafe(abs) : null;
        if (current === entry.content) continue;
        if (current !== null && localBefore === null) localBefore = current;
        writeTargets.push(abs);
      }

      if (deleteTargets.length) {
        out.push({
          key,
          targets: deleteTargets,
          change: 'delete',
          content: '',
          updatedAt: entry.updatedAt,
        });
      }
      if (writeTargets.length) {
        out.push({
          key,
          targets: writeTargets,
          change: localBefore === null ? 'add' : 'update',
          content: entry.content,
          ...(localBefore === null ? {} : { local: localBefore }),
          updatedAt: entry.updatedAt,
        });
      }
    }
    // Stable order, so the same divergence hashes the same on every pull.
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.change < b.change ? -1 : 1));
  }

  /**
   * Apply an accepted plan. The written file's mtime is stamped to the entry's
   * `updatedAt` so the manifest stays consistent and the write can't bounce back
   * up as a fresh local change — but clamped to now first: the remote timestamp
   * is attacker-controlled, and a far-future one would win every later
   * comparison against a real local edit, permanently.
   */
  private write(entries: MemoryReviewEntry[]): void {
    const manifest = this.store.loadMemoryManifest();
    const now = Date.now();
    let dirty = false;

    for (const entry of entries) {
      const stamp = Math.min(entry.updatedAt, now);
      for (const abs of entry.targets) {
        if (entry.change === 'delete') {
          try {
            fs.rmSync(abs, { force: true });
            delete manifest[abs];
            dirty = true;
          } catch (err) {
            this.warnOnce(`memory delete failed: ${err instanceof Error ? err.message : String(err)}`);
          }
          continue;
        }
        if (this.writeLocal(abs, entry.key, entry.content, stamp, manifest)) dirty = true;
      }
    }

    if (dirty) this.store.saveMemoryManifest(manifest);
  }

  /**
   * Write one memory file, stamp its mtime to `stampMs` and record it in
   * `manifest`, so the write is not picked up again as a fresh local change.
   */
  private writeLocal(abs: string, key: string, content: string, stampMs: number, manifest: MemoryManifest): boolean {
    try {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      const t = stampMs / 1000;
      fs.utimesSync(abs, t, t);
      const ns = statSafe(abs);
      manifest[abs] = {
        key,
        mtimeMs: ns ? Math.round(ns.mtimeMs) : stampMs,
        size: ns?.size ?? Buffer.byteLength(content, 'utf8'),
      };
      return true;
    } catch (err) {
      this.warnOnce(`memory write failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  private warnOnce(msg: string): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(`[memory] ${msg}`);
  }
}
