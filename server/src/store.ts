import fs from 'node:fs';
import type { McpSignIn } from './mcpClient.ts';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setImmediate as nextTick } from 'node:timers/promises';
import { APP_ROOT } from './workerProtocol.ts';
import { WORKTREE_ROOT } from './worktrees.ts';
import type { GenJobsFile } from './genAi.ts';
import { lineSlimmer, withoutResultCopy, type SlimmedTranscripts } from './transcriptSlim.ts';
import type {
  GuardAllowEntry,
  McpConnection,
  McpConnectionSecrets,
  MemoryReviewEntry,
  Project,
  ProjectKeyMap,
  GuestPushRegistration,
  PushRegistration,
  RecipeDef,
  SessionMeta,
  SpendHistoryBlob,
  StepDef,
  SyncLogEntry,
  SyncOutbox,
  TranscriptEvent,
  UserUiSettings,
  WorkflowDef,
  WorktreeInfo,
} from '@lines/shared';
import { isProjectColor, isProjectIcon, normalizeRootPath } from '@lines/shared';

/** Guard-allowlist sync bookkeeping, kept beside the entries but never mixed into them:
 *  `updatedAt` orders the storage row (LWW), `pending` is a remote list awaiting review,
 *  `rejected` remembers the remote content a "keep mine" answer already covered. */
export interface GuardSyncState {
  updatedAt: number;
  pending: { entries: GuardAllowEntry[]; remoteUpdatedAt: number; detectedAt: number } | null;
  rejected: { entries: GuardAllowEntry[]; rejectedAt: number } | null;
}

const EMPTY_GUARD_SYNC: GuardSyncState = { updatedAt: 0, pending: null, rejected: null };

/** MCP-connection sync bookkeeping. Same three fields, same meanings, and kept out
 *  of the connections file for the same reason — see GuardSyncState. */
export interface McpSyncState {
  updatedAt: number;
  pending: { connections: McpConnection[]; remoteUpdatedAt: number; detectedAt: number } | null;
  rejected: { connections: McpConnection[]; rejectedAt: number } | null;
}

const EMPTY_MCP_SYNC: McpSyncState = { updatedAt: 0, pending: null, rejected: null };

/**
 * Write one of the MCP files owner-only, which all four are. The secrets and env
 * files hold credentials outright; the connections and sync files hold the rest
 * of a connection's setup (command lines, URLs) and, from a build that predates
 * names-only sync, the env values it kept inline until the load migration moves
 * them out. `mode` only applies when a file is created, so an existing one is
 * chmod'd as well.
 */
function writeMcpFile(file: string, data: unknown) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // best-effort on platforms without POSIX perms
  }
}

/** A credential file — connection id -> name -> value. Anything else is dropped
 *  rather than handed to the SDK. */
function readMcpCredentials(file: string): McpConnectionSecrets {
  const raw = readJson<unknown>(file, {});
  const out: McpConnectionSecrets = {};
  // A file holding `null` must read as empty, not throw out of the constructor.
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, values] of Object.entries(raw)) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
    const entry: Record<string, string> = {};
    for (const [name, value] of Object.entries(values as Record<string, unknown>)) {
      if (typeof value === 'string') entry[name] = value;
    }
    if (Object.keys(entry).length) out[id] = entry;
  }
  return out;
}

/**
 * Agent-memory review bookkeeping. No `updatedAt`: memory is merged per file on
 * the storage server, so there is no whole-blob row for a timestamp to order.
 * `rejectedHash` remembers the exact remote content a "keep mine" answer already
 * covered, so the same staged write is not re-asked on every pull.
 */
export interface MemorySyncState {
  pending: { entries: MemoryReviewEntry[]; detectedAt: number } | null;
  rejectedHash: string | null;
}

const EMPTY_MEMORY_SYNC: MemorySyncState = { pending: null, rejectedHash: null };

/** Machine-global app root. Per-user stores live under `${APP_ROOT}/users/{userId}`;
 * machine-wide assets (vendored plugins) and the `run/<instance>/` port-discovery
 * files stay directly under this root.
 *
 * Defined in workerProtocol.ts and re-exported here: the worker needs it to
 * publish its port and cannot import this module without pulling the whole
 * bridge graph into its tsx-watch restart trigger. This module stays the owner
 * of every path *under* the root. */
export { APP_ROOT };

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, data: unknown) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

/** Cached form of one transcript file. `parsed` is built lazily — most reads
 *  (the wire frame) only ever need the raw lines. */
interface TranscriptEntry {
  /** Whole JSONL lines, each a complete JSON object. */
  lines: string[];
  parsed: TranscriptEvent[] | null;
  mtimeMs: number;
  size: number;
}

/** Cache bounds. Most transcripts are a few MB, so the byte cap is what actually
 *  binds; the count cap keeps the map small. One over the byte cap (hundreds of
 *  MB have been seen) is still cached, alone. */
const MAX_CACHED_TRANSCRIPTS = 12;
const MAX_CACHED_TRANSCRIPT_BYTES = 32 * 1024 * 1024;

/** How much of a transcript is slimmed before other work gets a turn. */
const SLIM_CHUNK_BYTES = 4 * 1024 * 1024;

/** Cap for sync-log.jsonl; over it, the older half is dropped on the next append. */
const MAX_SYNC_LOG_BYTES = 256 * 1024;

/**
 * Tolerant JSONL split. Keeps only whole JSON objects: a crash mid-append can
 * leave a torn final line, and the raw lines go on the wire unparsed, so a torn
 * line would make the entire frame unparseable for the client (which drops the
 * whole message and never retries). Mirrors loadTranscript's historic
 * parse-and-drop behavior.
 */
function splitJsonl(text: string): string[] {
  const lines: string[] = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (line[0] !== '{' || line[line.length - 1] !== '}') continue;
    lines.push(line);
  }
  return lines;
}

/**
 * Validate an untrusted projects file into canonical records. Tolerates the
 * pre-multi-root `string[]` form, which is what makes the load-time migration a
 * plain read-sanitize-write. Junk is dropped rather than repaired: a malformed
 * entry has no path to anchor on, so there is nothing to preserve.
 */
function sanitizeProjects(raw: unknown): Project[] {
  if (!Array.isArray(raw)) return [];
  const out: Project[] = [];
  for (const item of raw) {
    const rawPath = typeof item === 'string' ? item : (item as Project | null)?.path;
    if (typeof rawPath !== 'string') continue;
    const path = normalizeRootPath(rawPath);
    if (!path) continue;
    // First primary wins, so a duplicated tab collapses without losing its roots.
    if (out.some((p) => p.path === path)) continue;
    const rawRoots = typeof item === 'string' ? [] : (item as Project).extraRoots;
    const extraRoots: string[] = [];
    if (Array.isArray(rawRoots)) {
      for (const r of rawRoots) {
        if (typeof r !== 'string') continue;
        const root = normalizeRootPath(r);
        // A primary listed in its own extraRoots would double every tree/find hit.
        if (!root || root === path || extraRoots.includes(root)) continue;
        extraRoots.push(root);
      }
    }
    // Work trees are attribution paths, not roots, but the path rules are the
    // same: a record equal to the primary or to an extra root would make one
    // directory answer to two notions at once.
    const rawTrees = typeof item === 'string' ? undefined : (item as Project).worktrees;
    const worktrees: WorktreeInfo[] = [];
    if (Array.isArray(rawTrees)) {
      for (const w of rawTrees) {
        const raw = (w as WorktreeInfo | null)?.path;
        if (typeof raw !== 'string') continue;
        const dir = normalizeRootPath(raw);
        if (!dir || dir === path || extraRoots.includes(dir)) continue;
        if (worktrees.some((existing) => existing.path === dir)) continue;
        const rec = w as WorktreeInfo;
        worktrees.push({
          path: dir,
          // Carried only when correctly typed — a junk field is dropped, never repaired.
          ...(typeof rec.branch === 'string' && rec.branch ? { branch: rec.branch } : {}),
          ...(typeof rec.baseRef === 'string' && rec.baseRef ? { baseRef: rec.baseRef } : {}),
          ...(typeof rec.createdAt === 'number' ? { createdAt: rec.createdAt } : {}),
          ...(typeof rec.sessionId === 'string' && rec.sessionId ? { sessionId: rec.sessionId } : {}),
          ...(rec.createdByLines === true ? { createdByLines: true } : {}),
        });
      }
    }
    // Omitted when empty, so a project without work trees keeps byte-identical
    // JSON and the one-shot migration below stays a no-op on existing files.
    const look = typeof item === 'string' ? undefined : (item as Project);
    out.push({
      path,
      ...(extraRoots.length ? { extraRoots } : {}),
      ...(worktrees.length ? { worktrees } : {}),
      // Dropped when not one of the known names: never repaired.
      ...(look && isProjectIcon(look.icon) && look.icon !== 'folder' ? { icon: look.icon } : {}),
      ...(look && isProjectColor(look.color) ? { color: look.color } : {}),
    });
  }
  return out;
}

/**
 * How long a session tombstone is kept. Generous on purpose: a machine that was
 * off for a fortnight still has to learn about the delete rather than re-push the
 * row it never heard was gone.
 */
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Last-synced fingerprint per memory file (absolute path -> state). */
export type MemoryManifest = Record<string, { key: string; mtimeMs: number; size: number }>;

/**
 * Storage-server clock reading at the last successful pull, per resource. Sent
 * back as `?since=` so a pull transfers only rows changed since then. These are
 * *server* timestamps, never local ones — the bridge's clock may differ from the
 * database's, and a fast local clock would silently skip rows.
 *
 * `sessionsPushed` is the one exception: an *outbound* mark, the newest local
 * `SessionMeta.updatedAt` storage has already accepted, so a reconnect's bulk
 * push doesn't re-send every session it already holds.
 */
export type SyncWatermarks = Partial<
  Record<'workflows' | 'steps' | 'recipes' | 'sessions' | 'memory' | 'sessionsPushed', string>
>;

/** Persisted app-managed Claude OAuth credentials. Written 0600 (tokens are secrets). */
export interface StoredAuth {
  version: 1;
  accessToken: string;
  refreshToken: string;
  /** ms epoch when the access token expires. */
  expiresAt: number;
  scopes: string[];
  account?: { email?: string; organization?: string };
}

/**
 * Non-secret facts about the connected OpenAI (ChatGPT) account, parsed out of the
 * `id_token` claims at login.
 *
 * Deliberately separate from the tokens, which live *only* in
 * `$CODEX_HOME/auth.json` and are codex's to rotate: OpenAI rotates the refresh
 * token on every refresh, so a second Lines-held copy would be invalidated by the
 * first codex-side refresh. This file is what lets `AuthStatus` name the account
 * the way the Claude row does, with no network call and nothing codex can drop.
 */
export interface StoredOpenaiAccount {
  version: 1;
  email?: string;
  /** ChatGPT plan (`chatgpt_plan_type` claim), e.g. `plus`, `pro`, `team`. */
  plan?: string;
  accountId?: string;
  connectedAt: number;
  /** The 5-hour window was seen past 100% without blocking, so it is shown as
   *  informational — see `nextSoftPrimary` in openaiUsage.ts. Reset by a new login. */
  softPrimaryWindow?: boolean;
}

/** A plain token: letters, digits, `_` and `-`, starting with a letter or digit. */
const STORE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * Whether an id may name a path under the app root.
 *
 * User ids become `users/<id>` and session ids become `transcripts/<id>.jsonl`
 * and `attachments/<id>/` — and neither is always ours: a user id can be the
 * relay's word, and a session row can arrive from storage. Anything that is not
 * a plain token (a `../`, a slash, an empty string) would be a path out of the
 * store, so it is refused here rather than trusted at every join.
 */
export function isValidStoreId(id: unknown): id is string {
  return typeof id === 'string' && STORE_ID_RE.test(id);
}

/**
 * Flat-JSON persistence rooted at a single directory. One store per user
 * (`createStore(userStoreRoot(userId))`); the local disk is a cache/offline
 * fallback for the cloud storage server. Whole-file overwrites, no locking.
 */
export function createStore(root: string, options: { sharedRoot?: string } = {}) {
  const TRANSCRIPTS = path.join(root, 'transcripts');
  const ATTACHMENTS = path.join(root, 'attachments');
  // Another install's store for the same user, read only: transcripts and
  // attachments this one has no copy of are read from there, never written.
  const SHARED_TRANSCRIPTS = options.sharedRoot ? path.join(options.sharedRoot, 'transcripts') : null;
  const SHARED_ATTACHMENTS = options.sharedRoot ? path.join(options.sharedRoot, 'attachments') : null;
  const SESSIONS_FILE = path.join(root, 'sessions.json');
  // Separate file from SESSIONS_FILE, which stays a bare SessionMeta[]: an older
  // build's loader would call .map() on an envelope and throw on startup.
  const DELETED_SESSIONS_FILE = path.join(root, 'deleted-sessions.json');
  const WORKFLOWS_FILE = path.join(root, 'workflows.json');
  const STEPS_FILE = path.join(root, 'steps.json');
  const STEP_VERSIONS_FILE = path.join(root, 'step-versions.json');
  const RECIPES_FILE = path.join(root, 'recipes.json');
  const RECIPE_VERSIONS_FILE = path.join(root, 'recipe-versions.json');
  const RECIPE_STATS_FILE = path.join(root, 'recipe-stats.json');
  const RECENT_DIRS_FILE = path.join(root, 'recent-dirs.json');
  const PROJECTS_FILE = path.join(root, 'projects.json');
  const PROJECT_KEYS_FILE = path.join(root, 'project-keys.json');
  const AUTH_FILE = path.join(root, 'auth.json');
  // `$CODEX_HOME` for every codex child this user runs: its `auth.json` (the only
  // store of OpenAI secrets) and codex's own session/thread files.
  //
  // Per-app-user and Lines-owned, which has one consequence worth stating: it
  // SHADOWS the user's own `~/.codex/config.toml`, so their terminal codex
  // configuration (model providers, MCP servers, trust) does not apply inside
  // Lines. Seeding a config here deliberately is followup work.
  const CODEX_HOME = path.join(root, 'codex');
  const CODEX_AUTH_FILE = path.join(CODEX_HOME, 'auth.json');
  // Non-secret metadata only — see StoredOpenaiAccount.
  const OPENAI_ACCOUNT_FILE = path.join(root, 'openai-account.json');
  const GUARD_FILE = path.join(root, 'guard-allowlist.json');
  // Separate file from GUARD_FILE, which stays a bare GuardAllowEntry[]: wrapping
  // the entries in an envelope would make an older build's loader call .some() on
  // an object and throw on startup.
  const GUARD_SYNC_FILE = path.join(root, 'guard-allowlist-sync.json');
  // Same bare-array / separate-envelope split as the guard's two files, for the
  // same forward-compatibility reason.
  const MCP_FILE = path.join(root, 'mcp-connections.json');
  const MCP_SYNC_FILE = path.join(root, 'mcp-connections-sync.json');
  // Header values for HTTP/SSE connections — personal access tokens, in practice.
  // A third file, never read by sync.ts and never broadcast, so a connection that
  // travels to another machine arrives without its credential.
  const MCP_SECRETS_FILE = path.join(root, 'mcp-secrets.json');
  // The stdio counterpart: environment values — API keys, in practice — under
  // the same rules. A file of its own rather than a second namespace inside
  // MCP_SECRETS_FILE, whose shape an older build reads directly.
  const MCP_ENV_FILE = path.join(root, 'mcp-env.json');
  // Sign-ins Lines holds itself (mcpClient.ts), under the same rules.
  const MCP_TOKENS_FILE = path.join(root, 'mcp-tokens.json');
  // This user's TypeSafe API key for smart turn routing. Same posture as
  // MCP_SECRETS_FILE: 0600, never read by sync.ts, never broadcast.
  const TYPESAFE_KEY_FILE = path.join(root, 'typesafe-key.json');
  const SETTINGS_FILE = path.join(root, 'settings.json');
  // Day-resolution spend ledger. Its own file rather than a field on
  // SESSIONS_FILE's rows: it is not synced, and it is written on a different
  // cadence. New file, so the bare-array/envelope hazard noted above cannot
  // apply — no older build ever reads it.
  const SPEND_HISTORY_FILE = path.join(root, 'spend-history.json');
  // Web Push subscriptions of this user's devices, each with the VAPID keypair
  // the device minted. Bridge-local, never synced, 0600: the private keys sign
  // pushes to those devices.
  const PUSH_SUBSCRIPTIONS_FILE = path.join(root, 'push-subscriptions.json');
  // Guests' devices subscribed to this user's machine, each with the reach it
  // may be pushed for. A separate file so an older bridge, which reads only the
  // one above, never treats a guest row as an owner row and pushes it every
  // session. 0600 for the same reason.
  const PUSH_GUEST_SUBSCRIPTIONS_FILE = path.join(root, 'push-guest-subscriptions.json');
  const MEMORY_MANIFEST_FILE = path.join(root, 'memory-manifest.json');
  // Staged remote memory writes plus the last rejection, kept out of the
  // manifest for the same reason the guard's two files are split: the manifest
  // is a bare map an older build reads directly.
  const MEMORY_SYNC_FILE = path.join(root, 'memory-sync.json');
  const WATERMARKS_FILE = path.join(root, 'sync-watermarks.json');
  // Which transcripts were slimmed (transcriptSlim.ts). About this disk's files, so never synced.
  const SLIMMED_FILE = path.join(root, 'slimmed-transcripts.json');
  const SYNC_LOG_FILE = path.join(root, 'sync-log.jsonl');
  const SYNC_OUTBOX_FILE = path.join(root, 'sync-outbox.json');
  /** Gen AI jobs this machine follows, each with the key that reads it: 0600. */
  const GEN_JOBS_FILE = path.join(root, 'gen-jobs.json');

  fs.mkdirSync(TRANSCRIPTS, { recursive: true });
  fs.mkdirSync(ATTACHMENTS, { recursive: true });

  // Per-session transcript cache. Lives inside createStore so it is per-user,
  // matching the isolation model. Appends update the entry in place unless the
  // file grew from another writer (a dev bridge sharing this folder); the stat
  // revalidation below covers that, the offline migrate script and hand-edits.
  const transcriptCache = new Map<string, TranscriptEntry>();

  /** Throws for an id that is not a plain token — see isValidStoreId. Readers check first and treat one as absent. */
  const transcriptFile = (sessionId: string) => {
    if (!isValidStoreId(sessionId)) throw new Error('invalid session id');
    return path.join(TRANSCRIPTS, `${sessionId}.jsonl`);
  };

  /** A slimmed transcript being written. Not `.jsonl`, so no reader takes it for one. */
  const slimmingFile = (sessionId: string) => `${transcriptFile(sessionId)}.slimming`;

  /** Insertion order is the LRU order: re-insert on hit, evict from the front. */
  function touchEntry(sessionId: string, entry: TranscriptEntry) {
    transcriptCache.delete(sessionId);
    transcriptCache.set(sessionId, entry);
    let bytes = 0;
    for (const e of transcriptCache.values()) bytes += e.size;
    while (
      transcriptCache.size > 1 &&
      (transcriptCache.size > MAX_CACHED_TRANSCRIPTS || bytes > MAX_CACHED_TRANSCRIPT_BYTES)
    ) {
      const oldest = transcriptCache.keys().next();
      if (oldest.done) break;
      bytes -= transcriptCache.get(oldest.value)!.size;
      transcriptCache.delete(oldest.value);
    }
  }

  /** Cached entry for a session, revalidated against the file's mtime/size. */
  function transcriptEntry(sessionId: string): TranscriptEntry | null {
    // A malformed id has no transcript, rather than a read somewhere else.
    if (!isValidStoreId(sessionId)) return null;
    let file = transcriptFile(sessionId);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      // Not ours: the shared root's copy, read only (a dev store reading the installed app's).
      try {
        if (!SHARED_TRANSCRIPTS) throw new Error('no shared root');
        file = path.join(SHARED_TRANSCRIPTS, `${sessionId}.jsonl`);
        stat = fs.statSync(file);
      } catch {
        transcriptCache.delete(sessionId);
        return null;
      }
    }
    const cached = transcriptCache.get(sessionId);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      touchEntry(sessionId, cached);
      return cached;
    }
    const entry: TranscriptEntry = {
      lines: splitJsonl(fs.readFileSync(file, 'utf8')),
      parsed: null,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
    touchEntry(sessionId, entry);
    return entry;
  }

  /**
   * A predicate for "is this a work tree": anything under `WORKTREE_ROOT`, plus
   * every work tree a project records — which covers adopted ones living outside
   * it. Built once per call so a list filter reads projects.json once.
   */
  function worktreePathTest(): (dir: string) => boolean {
    const recorded = new Set(store.loadProjects().flatMap((p) => (p.worktrees ?? []).map((w) => w.path)));
    return (dir) =>
      dir === WORKTREE_ROOT ||
      dir.startsWith(WORKTREE_ROOT + path.sep) ||
      recorded.has(normalizeRootPath(dir));
  }

  const store = {
    loadSessions(): SessionMeta[] {
      // In-flight statuses may still be true — the worker process holds queries
      // across bridge restarts. reconcileWithWorker() clears the stale ones.
      return readJson<SessionMeta[]>(SESSIONS_FILE, []);
    },

    saveSessions(sessions: SessionMeta[]) {
      // Not pretty-printed: this is the largest and by far the most frequently
      // rewritten state file (every status transition), and nothing reads it by
      // hand. The indentation alone was roughly half the bytes written.
      fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions));
    },

    /**
     * Session tombstones (`id -> ms epoch of the delete`), pruned on load.
     *
     * Without them a delete is only an absence, and an absence loses every race:
     * any peer that still holds the row pushes it back on its next sync, and
     * `adoptSynced` has nothing to compare a re-arriving session against.
     */
    loadDeletedSessions(): Record<string, number> {
      const raw = readJson<Record<string, number>>(DELETED_SESSIONS_FILE, {});
      const cutoff = Date.now() - TOMBSTONE_TTL_MS;
      const kept: Record<string, number> = {};
      for (const [id, at] of Object.entries(raw)) {
        if (typeof at === 'number' && at >= cutoff) kept[id] = at;
      }
      return kept;
    },

    saveDeletedSessions(deleted: Record<string, number>) {
      writeJson(DELETED_SESSIONS_FILE, deleted);
    },

    loadWorkflows(): WorkflowDef[] {
      return readJson<WorkflowDef[]>(WORKFLOWS_FILE, []);
    },

    saveWorkflows(workflows: WorkflowDef[]) {
      writeJson(WORKFLOWS_FILE, workflows);
    },

    loadSteps(): StepDef[] {
      return readJson<StepDef[]>(STEPS_FILE, []);
    },

    saveSteps(steps: StepDef[]) {
      writeJson(STEPS_FILE, steps);
    },

    // Own steps' full immutable history — heads live in steps.json; this keeps
    // older versions resolvable across restarts when storage is offline.
    loadStepVersions(): StepDef[] {
      return readJson<StepDef[]>(STEP_VERSIONS_FILE, []);
    },

    saveStepVersions(versions: StepDef[]) {
      writeJson(STEP_VERSIONS_FILE, versions);
    },

    loadRecipes(): RecipeDef[] {
      return readJson<RecipeDef[]>(RECIPES_FILE, []);
    },

    saveRecipes(recipes: RecipeDef[]) {
      writeJson(RECIPES_FILE, recipes);
    },

    // Own recipes' full immutable history, as step-versions.json is for steps.
    loadRecipeVersions(): RecipeDef[] {
      return readJson<RecipeDef[]>(RECIPE_VERSIONS_FILE, []);
    },

    saveRecipeVersions(versions: RecipeDef[]) {
      writeJson(RECIPE_VERSIONS_FILE, versions);
    },

    // Cached run counts keyed `ownerId/recipeId`, so a `hello` served while
    // storage is unreachable shows numbers rather than blanks. Never the source
    // of truth — the counter lives in its own storage table.
    loadRecipeStats(): Record<string, number> {
      return readJson<Record<string, number>>(RECIPE_STATS_FILE, {});
    },

    saveRecipeStats(stats: Record<string, number>) {
      writeJson(RECIPE_STATS_FILE, stats);
    },

    // Filtered on read as well as write, so a list written before the filter
    // existed cleans itself up without a migration — and without this read writing.
    loadRecentDirs(): string[] {
      const worktree = worktreePathTest();
      return readJson<string[]>(RECENT_DIRS_FILE, []).filter((d) => !worktree(d));
    },

    // A work tree never lands in "Recent", whichever path records it (a session's
    // cwd is one route): opening it as its own tab would double-count every session
    // in it, since it resolves to the parent's project key.
    addRecentDir(dir: string) {
      if (worktreePathTest()(dir)) return;
      const dirs = store.loadRecentDirs().filter((d) => d !== dir);
      dirs.unshift(dir);
      writeJson(RECENT_DIRS_FILE, dirs.slice(0, 10));
    },

    // Sanitized on every read but never rewritten from here — a defensive read
    // must not write. The one-shot migration below owns the rewrite.
    loadProjects(): Project[] {
      return sanitizeProjects(readJson<unknown>(PROJECTS_FILE, []));
    },

    saveProjects(projects: Project[]) {
      writeJson(PROJECTS_FILE, projects);
    },

    // `projects` is this machine's open paths and the extra roots they span
    // (never synced — paths are local). `project-keys` maps those paths to
    // machine-independent identities and IS synced, so other installs can group
    // sessions by repo.
    loadProjectKeys(): ProjectKeyMap {
      return readJson<ProjectKeyMap>(PROJECT_KEYS_FILE, {});
    },

    saveProjectKeys(keys: ProjectKeyMap) {
      writeJson(PROJECT_KEYS_FILE, keys);
    },

    appendTranscript(sessionId: string, full: TranscriptEvent) {
      const event = withoutResultCopy(full);
      const line = JSON.stringify(event);
      const file = transcriptFile(sessionId);
      // A dev and a prod bridge can share this folder. If the file grew under us,
      // extending the cache below would hide the other writer's lines for good.
      const before = transcriptCache.get(sessionId);
      if (before) {
        try {
          if (fs.statSync(file).size !== before.size) transcriptCache.delete(sessionId);
        } catch {
          transcriptCache.delete(sessionId);
        }
      }
      // Owner-only: a transcript is every prompt, reply and file read of the
      // session. `mode` applies on creation; the app root's own 0700 covers files
      // an older build created.
      fs.appendFileSync(file, line + '\n', { mode: 0o600 });
      // Extend the cached entry rather than invalidating it — re-reading a
      // multi-MB transcript on every appended event is exactly the cost the
      // cache exists to remove.
      const entry = transcriptCache.get(sessionId);
      if (!entry) return;
      entry.lines.push(line);
      entry.parsed?.push(event);
      try {
        const stat = fs.statSync(file);
        entry.mtimeMs = stat.mtimeMs;
        entry.size = stat.size;
      } catch {
        transcriptCache.delete(sessionId);
      }
    },

    /**
     * The transcript's raw JSONL lines, unparsed. Lets the wire frame be built
     * by joining them instead of round-tripping the whole file through
     * JSON.parse + JSON.stringify on the bridge's only thread.
     */
    loadTranscriptRaw(sessionId: string): string[] {
      return transcriptEntry(sessionId)?.lines ?? [];
    },

    /**
     * Whether a session has a non-empty transcript, from a stat alone. Asked for
     * every session on startup, where reading the files takes seconds. Looks where
     * `transcriptEntry` does: the shared root's copy only when this store has none.
     */
    hasTranscript(sessionId: string): boolean {
      if (!isValidStoreId(sessionId)) return false;
      const own = fs.statSync(transcriptFile(sessionId), { throwIfNoEntry: false });
      const stat =
        own ??
        (SHARED_TRANSCRIPTS
          ? fs.statSync(path.join(SHARED_TRANSCRIPTS, `${sessionId}.jsonl`), { throwIfNoEntry: false })
          : undefined);
      return !!stat && stat.size > 0;
    },

    loadTranscript(sessionId: string): TranscriptEvent[] {
      const entry = transcriptEntry(sessionId);
      if (!entry) return [];
      if (!entry.parsed) {
        const parsed: TranscriptEvent[] = [];
        for (const line of entry.lines) {
          try {
            parsed.push(JSON.parse(line) as TranscriptEvent);
          } catch {
            // Unparseable line — dropped, as it always has been.
          }
        }
        entry.parsed = parsed;
      }
      // Shared, not copied: every caller only ever reads.
      return entry.parsed;
    },

    /**
     * Drop every event from `fromSeq` on (a session rewind), returning how many
     * lines went. The dropped lines are appended to a
     * `transcripts/<sessionId>.rewind-<ts>.jsonl` sidecar first, so the discarded
     * tail is recoverable by hand; nothing reads those files back.
     *
     * The cut index is found by parsing lines rather than by indexing into
     * `parsed`, which drops unparseable rows and so is not index-aligned with
     * `lines`. The cache entry is invalidated rather than trimmed in place:
     * `entry.lines`/`entry.parsed` are handed out by reference to live readers.
     */
    truncateTranscript(sessionId: string, fromSeq: number): number {
      const entry = transcriptEntry(sessionId);
      if (!entry) return 0;
      let cut = -1;
      for (let i = 0; i < entry.lines.length; i++) {
        let seq: unknown;
        try {
          seq = (JSON.parse(entry.lines[i]) as TranscriptEvent).seq;
        } catch {
          continue; // torn line — never the anchor, and kept where it lies
        }
        if (typeof seq === 'number' && seq >= fromSeq) {
          cut = i;
          break;
        }
      }
      if (cut < 0) return 0;
      const dropped = entry.lines.slice(cut);
      const kept = entry.lines.slice(0, cut);
      // Archive before truncating: a crash between the two costs a duplicate
      // sidecar, the other order costs the turns themselves.
      fs.appendFileSync(
        path.join(TRANSCRIPTS, `${sessionId}.rewind-${Date.now()}.jsonl`),
        dropped.join('\n') + '\n',
        { mode: 0o600 },
      );
      fs.writeFileSync(transcriptFile(sessionId), kept.length ? kept.join('\n') + '\n' : '');
      transcriptCache.delete(sessionId);
      return dropped.length;
    },

    /** Bytes of this store's own copy of a transcript; 0 when it has none. */
    transcriptSize(sessionId: string): number {
      if (!isValidStoreId(sessionId)) return 0;
      return fs.statSync(transcriptFile(sessionId), { throwIfNoEntry: false })?.size ?? 0;
    },

    /**
     * Rewrite this store's own copy of a transcript as `lineSlimmer` keeps it,
     * returning its new size. Null when it was left alone: it was written to
     * meanwhile, or `stillWanted` says no. The new file is complete on disk before
     * it takes the old one's place, and nothing can run between the last look at
     * the old one and that.
     */
    async slimTranscript(
      sessionId: string,
      opts: { images: boolean },
      stillWanted: () => boolean,
    ): Promise<number | null> {
      const file = transcriptFile(sessionId);
      const next = slimmingFile(sessionId);
      const old = await fs.promises.readFile(file);
      const slimmer = lineSlimmer(opts);
      let size = 0;
      try {
        const out = await fs.promises.open(next, 'w', 0o600);
        try {
          let kept: string[] = [];
          const flush = async () => {
            if (!kept.length) return;
            const bytes = Buffer.from(kept.join('\n') + '\n');
            kept = [];
            size += bytes.length;
            await out.writeFile(bytes);
          };
          let flushedAt = 0;
          for (let start = 0; start < old.length; ) {
            const newline = old.indexOf(0x0a, start);
            const end = newline < 0 ? old.length : newline;
            const line = end > start ? slimmer.next(old.toString('utf8', start, end)) : null;
            if (line !== null) kept.push(line);
            start = end + 1;
            if (start - flushedAt < SLIM_CHUNK_BYTES) continue;
            flushedAt = start;
            await flush();
            await nextTick();
          }
          const last = slimmer.end();
          if (last !== null) kept.push(last);
          await flush();
          await out.sync();
        } finally {
          await out.close();
        }
        if (fs.statSync(next).size !== size) throw new Error('the slimmed file is not complete');
        if (!stillWanted() || store.transcriptSize(sessionId) !== old.length) return null;
        if (size >= old.length) return old.length;
        fs.renameSync(next, file);
        transcriptCache.delete(sessionId);
        return size;
      } finally {
        fs.rmSync(next, { force: true });
      }
    },

    loadSlimmed(): SlimmedTranscripts {
      return readJson<SlimmedTranscripts>(SLIMMED_FILE, {});
    },

    saveSlimmed(slimmed: SlimmedTranscripts) {
      writeJson(SLIMMED_FILE, slimmed);
    },

    deleteTranscript(sessionId: string) {
      transcriptCache.delete(sessionId);
      // Nothing was ever written under a malformed id, and the joins below must
      // not delete whatever such an id would name.
      if (!isValidStoreId(sessionId)) return;
      fs.rmSync(transcriptFile(sessionId), { force: true });
      fs.rmSync(slimmingFile(sessionId), { force: true });
      fs.rmSync(path.join(ATTACHMENTS, sessionId), { recursive: true, force: true });
      // Rewind sidecars hold prompts and replies of this same session, so a delete
      // that left them behind would not be a delete.
      try {
        for (const name of fs.readdirSync(TRANSCRIPTS)) {
          if (name.startsWith(`${sessionId}.rewind-`)) {
            fs.rmSync(path.join(TRANSCRIPTS, name), { force: true });
          }
        }
      } catch {
        // Best-effort: the transcript itself is already gone.
      }
    },

    /**
     * Copy a session's transcript and attachments to a new id in this store's own
     * root, reading through the shared root when the source is not ours (a dev
     * bridge forking the installed app's session). Must run before anything is
     * appended under `toId`: that append would create the file this writes.
     */
    cloneSessionFiles(fromId: string, toId: string) {
      if (!isValidStoreId(fromId) || !isValidStoreId(toId)) throw new Error('invalid session id');
      const lines = transcriptEntry(fromId)?.lines ?? [];
      fs.writeFileSync(transcriptFile(toId), lines.length ? lines.join('\n') + '\n' : '', { mode: 0o600 });
      transcriptCache.delete(toId);
      // Attachments are keyed by session id, so the transcript's references only
      // resolve under the new id once the files sit there too.
      for (const root of SHARED_ATTACHMENTS ? [ATTACHMENTS, SHARED_ATTACHMENTS] : [ATTACHMENTS]) {
        const dir = path.join(root, fromId);
        if (!fs.existsSync(dir)) continue;
        fs.cpSync(dir, path.join(ATTACHMENTS, toId), { recursive: true });
        break;
      }
    },

    /** Persist an attachment's base64 to disk; returns the stored file basename. */
    saveAttachment(sessionId: string, name: string, base64: string): string {
      if (!isValidStoreId(sessionId)) throw new Error('invalid session id');
      const dir = path.join(ATTACHMENTS, sessionId);
      fs.mkdirSync(dir, { recursive: true });
      const safe = name.replace(/[^\w.-]/g, '_') || 'file';
      const file = `${randomUUID()}-${safe}`;
      fs.writeFileSync(path.join(dir, file), Buffer.from(base64, 'base64'));
      return file;
    },

    /** Where a previously staged attachment is on disk; null if the file is gone. */
    attachmentPath(sessionId: string, file: string): string | null {
      // `file` is a basename this store minted; anything with a directory in it is not.
      if (!isValidStoreId(sessionId) || path.basename(file) !== file) return null;
      for (const root of SHARED_ATTACHMENTS ? [ATTACHMENTS, SHARED_ATTACHMENTS] : [ATTACHMENTS]) {
        const full = path.join(root, sessionId, file);
        if (fs.statSync(full, { throwIfNoEntry: false })?.isFile()) return full;
      }
      return null;
    },

    /** Read a previously staged attachment back to base64; null if the file is gone. */
    loadAttachmentBase64(sessionId: string, file: string): string | null {
      const full = this.attachmentPath(sessionId, file);
      if (!full) return null;
      try {
        return fs.readFileSync(full).toString('base64');
      } catch {
        return null;
      }
    },

    loadAuth(): StoredAuth | null {
      const auth = readJson<StoredAuth | null>(AUTH_FILE, null);
      return auth && auth.accessToken && auth.refreshToken ? auth : null;
    },

    saveAuth(auth: StoredAuth) {
      // mode only applies at creation, so chmod too in case the file already exists.
      fs.writeFileSync(AUTH_FILE, JSON.stringify(auth, null, 2), { mode: 0o600 });
      try {
        fs.chmodSync(AUTH_FILE, 0o600);
      } catch {
        // best-effort on platforms without POSIX perms
      }
    },

    deleteAuth() {
      fs.rmSync(AUTH_FILE, { force: true });
    },

    /** `$CODEX_HOME` for this user's codex children, created on first ask. */
    codexHome(): string {
      fs.mkdirSync(CODEX_HOME, { recursive: true, mode: 0o700 });
      return CODEX_HOME;
    },

    /**
     * Write `$CODEX_HOME/auth.json` — the one time Lines ever does. Temp file plus
     * rename so a codex child reading it concurrently never sees a partial file,
     * and 0600 because it holds an OAuth refresh token.
     *
     * After this, codex owns the file: it refreshes and rewrites it, and a second
     * Lines write would clobber tokens fresher than ours.
     */
    saveCodexAuth(payload: unknown) {
      fs.mkdirSync(CODEX_HOME, { recursive: true, mode: 0o700 });
      const tmp = `${CODEX_AUTH_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, CODEX_AUTH_FILE);
      try {
        fs.chmodSync(CODEX_AUTH_FILE, 0o600);
      } catch {
        // best-effort on platforms without POSIX perms
      }
    },

    /** Presence only — the contents are codex's business, never read back here. */
    hasCodexAuth(): boolean {
      return fs.existsSync(CODEX_AUTH_FILE);
    },

    /**
     * The raw file, for the single reader that needs a secret out of it: logout's
     * best-effort revoke, immediately before deleting it. Nothing else may read
     * this — a Lines-held copy of a rotating refresh token is exactly what this
     * design avoids (see openaiAuth.ts).
     */
    readCodexAuthRaw(): unknown {
      return readJson<unknown>(CODEX_AUTH_FILE, null);
    },

    deleteCodexAuth() {
      fs.rmSync(CODEX_AUTH_FILE, { force: true });
    },

    loadOpenaiAccount(): StoredOpenaiAccount | null {
      return readJson<StoredOpenaiAccount | null>(OPENAI_ACCOUNT_FILE, null);
    },

    saveOpenaiAccount(account: StoredOpenaiAccount) {
      writeJson(OPENAI_ACCOUNT_FILE, account);
    },

    deleteOpenaiAccount() {
      fs.rmSync(OPENAI_ACCOUNT_FILE, { force: true });
    },

    loadGuardAllowlist<T>(fallback: T): T {
      return readJson(GUARD_FILE, fallback);
    },

    loadSettings(): UserUiSettings | null {
      return readJson<UserUiSettings | null>(SETTINGS_FILE, null);
    },

    saveSettings(settings: UserUiSettings) {
      writeJson(SETTINGS_FILE, settings);
    },

    /** Missing, empty or corrupt reads as "no history yet" — the ledger is
     *  additive and only ever rebuilt by the explicit backfill script. */
    loadSpendHistory(): SpendHistoryBlob {
      const raw = readJson<Partial<SpendHistoryBlob> | null>(SPEND_HISTORY_FILE, null);
      return {
        v: 1,
        tz: typeof raw?.tz === 'string' ? raw.tz : '',
        days: raw?.days && typeof raw.days === 'object' ? raw.days : {},
      };
    },

    saveSpendHistory(blob: SpendHistoryBlob) {
      writeJson(SPEND_HISTORY_FILE, blob);
    },

    /** Missing or corrupt reads as "no devices subscribed"; rows are validated by PushNotifier. */
    loadPushSubscriptions(): PushRegistration[] {
      const raw = readJson<unknown>(PUSH_SUBSCRIPTIONS_FILE, []);
      return Array.isArray(raw) ? (raw as PushRegistration[]) : [];
    },

    savePushSubscriptions(rows: PushRegistration[]) {
      // 0600 like AUTH_FILE, and chmod'd too in case the file already exists.
      fs.writeFileSync(PUSH_SUBSCRIPTIONS_FILE, JSON.stringify(rows, null, 2), { mode: 0o600 });
      try {
        fs.chmodSync(PUSH_SUBSCRIPTIONS_FILE, 0o600);
      } catch {
        // best-effort on platforms without POSIX perms
      }
    },

    /** Same contract as loadPushSubscriptions; rows are validated by PushNotifier. */
    loadGuestPushSubscriptions(): GuestPushRegistration[] {
      const raw = readJson<unknown>(PUSH_GUEST_SUBSCRIPTIONS_FILE, []);
      return Array.isArray(raw) ? (raw as GuestPushRegistration[]) : [];
    },

    saveGuestPushSubscriptions(rows: GuestPushRegistration[]) {
      fs.writeFileSync(PUSH_GUEST_SUBSCRIPTIONS_FILE, JSON.stringify(rows, null, 2), { mode: 0o600 });
      try {
        fs.chmodSync(PUSH_GUEST_SUBSCRIPTIONS_FILE, 0o600);
      } catch {
        // best-effort on platforms without POSIX perms
      }
    },

    saveGuardAllowlist(entries: unknown) {
      writeJson(GUARD_FILE, entries);
    },

    loadGuardSync(): GuardSyncState {
      const raw = readJson<Partial<GuardSyncState>>(GUARD_SYNC_FILE, EMPTY_GUARD_SYNC);
      return {
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
        pending: raw.pending ?? null,
        rejected: raw.rejected ?? null,
      };
    },

    saveGuardSync(state: GuardSyncState) {
      writeJson(GUARD_SYNC_FILE, state);
    },

    loadMcpConnections<T>(fallback: T): T {
      return readJson(MCP_FILE, fallback);
    },

    saveMcpConnections(connections: unknown) {
      writeMcpFile(MCP_FILE, connections);
    },

    loadMcpSync(): McpSyncState {
      const raw = readJson<Partial<McpSyncState>>(MCP_SYNC_FILE, EMPTY_MCP_SYNC);
      return {
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
        pending: raw.pending ?? null,
        rejected: raw.rejected ?? null,
      };
    },

    saveMcpSync(state: McpSyncState) {
      writeMcpFile(MCP_SYNC_FILE, state);
    },

    /** Header values, keyed connection id -> header name. Local only. */
    loadMcpSecrets(): McpConnectionSecrets {
      return readMcpCredentials(MCP_SECRETS_FILE);
    },

    saveMcpSecrets(secrets: McpConnectionSecrets) {
      // Bearer credentials for third-party services — 0600, like AUTH_FILE.
      writeMcpFile(MCP_SECRETS_FILE, secrets);
    },

    /** Stdio env values, keyed connection id -> variable name. Local only, like the header values. */
    loadMcpEnv(): McpConnectionSecrets {
      return readMcpCredentials(MCP_ENV_FILE);
    },

    saveMcpEnv(env: McpConnectionSecrets) {
      writeMcpFile(MCP_ENV_FILE, env);
    },

    /** Sign-ins to connections, keyed by connection id. Local only, like the values above. */
    loadMcpTokens(): Record<string, McpSignIn> {
      const raw = readJson<Record<string, McpSignIn> | null>(MCP_TOKENS_FILE, {});
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      return Object.fromEntries(Object.entries(raw).filter(([, entry]) => typeof entry?.url === 'string'));
    },

    saveMcpTokens(tokens: Record<string, McpSignIn>) {
      writeMcpFile(MCP_TOKENS_FILE, tokens);
    },

    /**
     * Tighten every MCP file that exists to 0600. Each write sets the mode, but
     * a file an older build left 0644 keeps it for as long as nothing rewrites
     * it — and an unchanged connections file never is. Run once at startup.
     */
    secureMcpFiles() {
      for (const file of [MCP_FILE, MCP_SYNC_FILE, MCP_SECRETS_FILE, MCP_ENV_FILE, MCP_TOKENS_FILE]) {
        try {
          fs.chmodSync(file, 0o600);
        } catch {
          // absent, or a platform without POSIX perms — best-effort either way
        }
      }
    },

    /** TypeSafe API key for smart turn routing, or null when none is saved. Local only. */
    loadTypesafeKey(): string | null {
      const raw = readJson<{ version?: unknown; key?: unknown } | null>(TYPESAFE_KEY_FILE, null);
      if (!raw || typeof raw !== 'object' || raw.version !== 1 || typeof raw.key !== 'string') return null;
      return raw.key.trim() || null;
    },

    saveTypesafeKey(key: string) {
      // 0600 like MCP_SECRETS_FILE, chmod'd too in case the file already exists.
      fs.writeFileSync(TYPESAFE_KEY_FILE, JSON.stringify({ version: 1, key }, null, 2), { mode: 0o600 });
      try {
        fs.chmodSync(TYPESAFE_KEY_FILE, 0o600);
      } catch {
        // best-effort on platforms without POSIX perms
      }
    },

    clearTypesafeKey() {
      fs.rmSync(TYPESAFE_KEY_FILE, { force: true });
    },

    // Last-synced state of every memory file, keyed by absolute path, so the
    // syncer can mtime-diff to find local changes without re-reading everything.
    loadMemoryManifest(): MemoryManifest {
      return readJson<MemoryManifest>(MEMORY_MANIFEST_FILE, {});
    },

    saveMemoryManifest(manifest: MemoryManifest) {
      writeJson(MEMORY_MANIFEST_FILE, manifest);
    },

    loadMemorySync(): MemorySyncState {
      const raw = readJson<Partial<MemorySyncState>>(MEMORY_SYNC_FILE, EMPTY_MEMORY_SYNC);
      return {
        pending: raw.pending ?? null,
        rejectedHash: typeof raw.rejectedHash === 'string' ? raw.rejectedHash : null,
      };
    },

    saveMemorySync(state: MemorySyncState) {
      writeJson(MEMORY_SYNC_FILE, state);
    },

    // Per-resource delta-sync cursors. Persisted so a bridge restart resumes
    // where it left off instead of re-pulling every row.
    loadSyncWatermarks(): SyncWatermarks {
      return readJson<SyncWatermarks>(WATERMARKS_FILE, {});
    },

    saveSyncWatermarks(marks: SyncWatermarks) {
      writeJson(WATERMARKS_FILE, marks);
    },

    /**
     * Writes storage has not confirmed yet (see `SyncOutbox`). Persisted so an
     * outage that spans a restart still flushes every queued delete and dirty
     * kind on recovery. Undefined when there is no file; the sync client fills in
     * the empty shape.
     */
    loadSyncOutbox(): SyncOutbox | undefined {
      return readJson<SyncOutbox | undefined>(SYNC_OUTBOX_FILE, undefined);
    },

    saveSyncOutbox(outbox: SyncOutbox) {
      writeJson(SYNC_OUTBOX_FILE, outbox);
    },

    /** Missing or torn reads as nothing open: storage still has every job, only its end is not written here. */
    loadGenJobs(): GenJobsFile {
      const raw = readJson<Partial<GenJobsFile> | null>(GEN_JOBS_FILE, null);
      return { ...(raw?.enabled === true ? { enabled: true } : {}), ...(raw?.assets === true ? { assets: true } : {}), jobs: Array.isArray(raw?.jobs) ? raw.jobs : [] };
    },

    /** Written beside and moved over: a crash mid-write must not lose the key of a job that is being paid for. */
    saveGenJobs(file: GenJobsFile) {
      const tmp = `${GEN_JOBS_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, GEN_JOBS_FILE);
    },

    /**
     * Append one storage-sync diagnostic row. Only failures and availability
     * transitions are written, so the file grows slowly; the cap is a backstop
     * against a storage server that is down for days, and keeps the newer half
     * because that is the half anyone reporting an outage cares about.
     */
    appendSyncLog(entry: SyncLogEntry) {
      try {
        fs.appendFileSync(SYNC_LOG_FILE, JSON.stringify(entry) + '\n');
        if (fs.statSync(SYNC_LOG_FILE).size <= MAX_SYNC_LOG_BYTES) return;
        const lines = splitJsonl(fs.readFileSync(SYNC_LOG_FILE, 'utf8'));
        fs.writeFileSync(SYNC_LOG_FILE, lines.slice(Math.ceil(lines.length / 2)).join('\n') + '\n');
      } catch {
        // Diagnostics are best-effort; losing a row must not break a sync path.
      }
    },

    /** The newest `limit` rows, oldest first. Torn trailing lines are dropped, as readJson does. */
    readSyncLog(limit = 200): SyncLogEntry[] {
      let text: string;
      try {
        text = fs.readFileSync(SYNC_LOG_FILE, 'utf8');
      } catch {
        return [];
      }
      const entries: SyncLogEntry[] = [];
      for (const line of splitJsonl(text).slice(-limit)) {
        try {
          entries.push(JSON.parse(line) as SyncLogEntry);
        } catch {
          // Unparseable row — dropped.
        }
      }
      return entries;
    },

    rootDir: root,
    attachmentsRoot: ATTACHMENTS,
    sharedTranscriptsRoot: SHARED_TRANSCRIPTS,
    sharedAttachmentsRoot: SHARED_ATTACHMENTS,
  };

  // One-shot migration of projects.json from the pre-multi-root `string[]` form
  // (and of any junk an older build wrote), mirroring GuardAllowlist's
  // constructor migration. Rewritten only when the sanitized form differs, so a
  // second createStore leaves the file's bytes alone.
  {
    const raw = readJson<unknown>(PROJECTS_FILE, null);
    if (raw !== null) {
      const projects = sanitizeProjects(raw);
      if (JSON.stringify(raw) !== JSON.stringify(projects)) {
        try {
          store.saveProjects(projects);
        } catch (err) {
          // In-memory reads still sanitize, so a failed rewrite costs nothing but a retry.
          console.warn('[store] could not migrate projects.json:', err);
        }
      }
    }
  }

  return store;
}

export type Store = ReturnType<typeof createStore>;

/** Directory holding a single user's flat-JSON state. Throws for an id that could name a path outside it. */
export function userStoreRoot(userId: string): string {
  if (!isValidStoreId(userId)) throw new Error('invalid user id');
  return path.join(APP_ROOT, 'users', userId);
}

