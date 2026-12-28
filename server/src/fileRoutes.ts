/**
 * Workspace reads requested by the browser: file contents, directory listings,
 * the docs bundle, `@mention` file search, stored attachments, and chunked
 * media (image/video/audio/pdf) for the file viewer — plus the one write, the
 * owner saving an edit to an existing text file (`writeFile`) and the file
 * tree's edits: create, move/rename, copy and delete (`createPath`, `movePath`,
 * `copyPath`, `deletePath`).
 *
 * Pure functions returning `{ status, body }` rather than writing to a
 * `http.ServerResponse`, so they can be driven over the WebSocket (and, later,
 * over a relay channel) with no HTTP anywhere. Kept out of index.ts only so they
 * are importable by their own test — index.ts starts listening on import.
 *
 * `status` keeps using HTTP codes: the client already maps 403/404/413/415 to
 * user-facing messages, and they name these outcomes as well as anything else
 * would.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type {
  FileRequestKind,
  FilePathResponse,
  FileRequestParams,
  FileWriteResponse,
  LineMatcher,
  MediaChunkBody,
  SessionMeta,
  SessionSearchHit,
  SessionSearchResponse,
  SocketAccess,
} from '@lines/shared';
import { buildMatcher } from '@lines/shared';
import { hiddenFromGuests } from './guestWorkflows.ts';
import { isRealInside, realPathOf } from './autoGuard.ts';
import { grepFilesAcross } from './contentSearch.ts';
import { checkKubiGuard } from './kubiGuard.ts';
import { readCaptureChunk } from './kubiCapture.ts';
import { packageRequest, readArtifact } from './workflowPackages.ts';
import { collectDocs } from './docsBundle.ts';
import { searchFilesAcross } from './fileSearch.ts';
import { searchSession } from './sessionSearch.ts';
import type { UserContext } from './userContext.ts';
import { resolveFilePath, resolveWorkspacePath, workspaceRoots } from './workspacePaths.ts';

export interface FileRouteResult {
  status: number;
  body?: unknown;
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Largest file the viewer previews as media; the browser buffers all of it. */
export const MAX_MEDIA_BYTES = 200 * 1024 * 1024;
/** One media request's worth: small enough that live frames interleave between chunks. */
export const MEDIA_CHUNK_BYTES = 1024 * 1024;
const FIND_MAX_LIMIT = 25;

/**
 * Directory entries hidden from the file tree. Dot-entries are not on the list:
 * an editor shows `.github/`, `.claude/`, `.env.example`, and a project whose
 * config lives in dot-directories is otherwise unbrowsable.
 */
const TREE_IGNORE = new Set(['node_modules', '.git']);

/** What the browser renders natively — the only extensions `media` serves. */
const MEDIA_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
};

const MIME: Record<string, string> = {
  ...MEDIA_MIME,
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json',
};

type PathResolver = typeof resolveWorkspacePath;

/**
 * The single `paths[0]` every route but `find` and `attachment` takes, checked
 * where it really lands (see resolveWorkspacePath): a symlink inside a granted
 * root can't serve a read, a write or a media chunk from outside it. The
 * single-file routes pass {@link resolveFilePath}, under which the owner reaches
 * any path and guests stay clamped; listing and search keep the root check.
 */
function soleRoot(
  ctx: UserContext,
  params: FileRequestParams,
  access: SocketAccess,
  resolve: PathResolver = resolveWorkspacePath,
): string | null {
  return resolve(ctx, params.paths?.[0] ?? '', access);
}

/**
 * Where an already-granted path really lands, gated again there — the path a
 * route then reads or writes. Touching the granted path itself would follow its
 * links a second time, after the check, so a link swapped in between could
 * redirect the access; this is the path that was checked. Null once it no
 * longer resolves inside the grant.
 */
function grantedReal(
  ctx: UserContext,
  abs: string,
  access: SocketAccess,
  resolve: PathResolver = resolveWorkspacePath,
): string | null {
  const real = realPathOf(abs);
  return real && resolve(ctx, real, access) ? real : null;
}

/** soleRoot as named (`abs`, for anything echoed back) and as touched (`real`, see grantedReal). */
function soleTarget(
  ctx: UserContext,
  params: FileRequestParams,
  access: SocketAccess,
  resolve: PathResolver = resolveWorkspacePath,
): { abs: string; real: string } | null {
  const abs = soleRoot(ctx, params, access, resolve);
  const real = abs ? grantedReal(ctx, abs, access, resolve) : null;
  return abs && real ? { abs, real } : null;
}

/**
 * A file, for the clickable-path preview. The owner may open any path on the
 * host; a guest only inside their session cwds (see resolveFilePath).
 */
const FOLDER_MAX = 500;
function entriesOf(dir: string): { name: string; type: 'file' | 'dir' }[] {
  const isDir = (e: fs.Dirent) => e.isDirectory() || (e.isSymbolicLink() && !!fs.statSync(path.join(dir, e.name), { throwIfNoEntry: false })?.isDirectory());
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.name !== '.DS_Store')
    .map((e) => ({ name: e.name, type: isDir(e) ? ('dir' as const) : ('file' as const) }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .slice(0, FOLDER_MAX);
}

function readFile(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  const target = soleTarget(ctx, params, access, resolveFilePath);
  if (!target) return { status: 403 };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(target.real);
  } catch {
    return { status: 404 };
  }
  // A link may name a folder: what is in it, one level, and for the owner alone.
  if (stat.isDirectory() && access.scope === 'owner') return { status: 200, body: { content: '', entries: entriesOf(target.real) } };
  if (!stat.isFile()) return { status: 404 };
  if (stat.size > MAX_FILE_BYTES) return { status: 413 };
  let buf: Buffer;
  try {
    buf = fs.readFileSync(target.real);
  } catch {
    return { status: 404 };
  }
  // Reject binary files (NUL byte in the first 8KB).
  if (buf.subarray(0, 8192).includes(0)) return { status: 415 };
  return { status: 200, body: { content: buf.toString('utf8'), mtimeMs: stat.mtimeMs } };
}

/**
 * Save an edit to an existing text file. Owner-only (also gated in
 * {@link handleFileRequest}): every file kind rides the `readFiles` cap, so this
 * check is what keeps a guest — even at Full — from writing to the host's disk.
 * The owner may save to any path on the host (see resolveFilePath).
 *
 * `expectedMtimeMs` is the mtime the editor loaded; a file changed since then
 * (the agent edited it) answers 409 with the current mtime rather than being
 * overwritten. The write goes to a sibling temp file renamed over the target,
 * so a crash mid-write never leaves a truncated file, and a symlink stays one.
 */
function writeFile(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (access.scope !== 'owner') return { status: 403 };
  // A write through a link lands on its target, so that is the path written.
  const real = soleTarget(ctx, params, access, resolveFilePath)?.real;
  if (!real) return { status: 403 };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(real);
  } catch {
    return { status: 404 };
  }
  if (!stat.isFile()) return { status: 404 };
  const content = params.content;
  if (typeof content !== 'string') return { status: 400 };
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) return { status: 413 };
  if (content.includes('\0')) return { status: 415 };
  if (params.expectedMtimeMs !== undefined && params.expectedMtimeMs !== stat.mtimeMs) {
    return { status: 409, body: { mtimeMs: stat.mtimeMs } satisfies FileWriteResponse };
  }
  const tmp = path.join(
    path.dirname(real),
    `.${path.basename(real)}.lines-${randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tmp, content, { flag: 'wx' });
    fs.chmodSync(tmp, stat.mode & 0o7777);
    fs.renameSync(tmp, real);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return { status: 200, body: { mtimeMs: fs.statSync(real).mtimeMs } satisfies FileWriteResponse };
}

/** A path segment that climbs (`..`) or names nothing (`.`). */
const BAD_SEGMENT = /(?:^|\/)\.{1,2}(?:\/|$)/;

/** A raw path the tree's edit routes refuse outright (400). Checked before
 *  resolving, which would quietly fold `a/../b` into `b`. */
function badRawPath(raw: string | undefined): boolean {
  return !raw || raw.includes('\0') || BAD_SEGMENT.test(raw);
}

/**
 * Create an empty file or a directory from the sidebar file tree. Owner-only,
 * like {@link writeFile} (also gated in {@link handleFileRequest}). Unlike
 * writeFile it stays root-scoped (resolveWorkspacePath, as `tree` does):
 * creation is a tree action, so it lands inside a project root, and a symlinked
 * parent that leaves the root fails the grantedReal re-check.
 *
 * Missing intermediate directories are created (`src/util/x.ts`). Anything
 * already at the target, or a parent component that is a file, answers 409.
 */
function createPath(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (access.scope !== 'owner') return { status: 403 };
  const type = params.type;
  if (type !== 'file' && type !== 'dir') return { status: 400 };
  if (badRawPath(params.paths?.[0])) return { status: 400 };
  const real = soleTarget(ctx, params, access)?.real;
  if (!real) return { status: 403 };
  const exists = (): boolean => {
    try {
      fs.lstatSync(real);
      return true;
    } catch {
      return false;
    }
  };
  if (exists()) return { status: 409 };
  const conflict = (err: unknown): boolean => {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EEXIST' || code === 'ENOTDIR';
  };
  try {
    fs.mkdirSync(path.dirname(real), { recursive: true });
    if (type === 'dir') {
      fs.mkdirSync(real);
      return { status: 201 };
    }
    fs.writeFileSync(real, '', { flag: 'wx' });
  } catch (err) {
    if (conflict(err)) return { status: 409 };
    throw err;
  }
  return { status: 201, body: { mtimeMs: fs.statSync(real).mtimeMs } satisfies FileWriteResponse };
}

/**
 * A directory entry the move/copy/delete routes act on — the entry itself, not
 * what it links to: its parent's real path plus its own name, so moving or
 * deleting a symlink moves or deletes the link. Root-scoped like `tree`
 * (resolveWorkspacePath), checked as written and where it really lands.
 * `abs` is the client's own spelling of the path, for echoing back.
 */
function entryTarget(
  ctx: UserContext,
  raw: string | undefined,
  access: SocketAccess,
): { abs: string; real: string } | { status: number } {
  if (badRawPath(raw)) return { status: 400 };
  const abs = resolveWorkspacePath(ctx, raw!, access);
  if (!abs) return { status: 403 };
  const parent = realPathOf(path.dirname(abs));
  const real = parent && path.join(parent, path.basename(abs));
  if (!real || !resolveWorkspacePath(ctx, real, access)) return { status: 403 };
  return { abs, real };
}

/** Is `real` one of the workspace roots itself (a project folder or a session's
 *  cwd)? Those are never moved or deleted from the tree. */
function isWorkspaceRoot(ctx: UserContext, real: string, access: SocketAccess): boolean {
  return workspaceRoots(ctx, access).some((root) => realPathOf(root) === real);
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** `child` is `parent` or somewhere below it. */
function isWithin(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent + path.sep);
}

function errCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

/**
 * Rename or move an entry (rename, cut/paste and drag in the tree). Owner-only
 * and root-scoped at both ends. Missing destination folders are created; an
 * occupied destination answers 409, a move into its own subtree 400. A
 * case-only rename (`Foo.ts` → `foo.ts`) on a case-insensitive disk is allowed
 * even though the destination "exists": it is the same file.
 */
function movePath(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (access.scope !== 'owner') return { status: 403 };
  const src = entryTarget(ctx, params.paths?.[0], access);
  if ('status' in src) return src;
  const dest = entryTarget(ctx, params.paths?.[1], access);
  if ('status' in dest) return dest;
  const srcStat = lstatOrNull(src.real);
  if (!srcStat) return { status: 404 };
  if (isWorkspaceRoot(ctx, src.real, access)) return { status: 403 };
  if (dest.real === src.real) return { status: 400 };
  if (isWithin(src.real, dest.real)) return { status: 400 };
  const destStat = lstatOrNull(dest.real);
  const sameFile = !!destStat && destStat.ino === srcStat.ino && destStat.dev === srcStat.dev;
  if (destStat && !sameFile) return { status: 409 };
  try {
    fs.mkdirSync(path.dirname(dest.real), { recursive: true });
    try {
      fs.renameSync(src.real, dest.real);
    } catch (err) {
      if (errCode(err) !== 'EXDEV') throw err;
      // Another volume: copy, then remove the original.
      fs.cpSync(src.real, dest.real, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
      fs.rmSync(src.real, { recursive: true, force: true });
    }
  } catch (err) {
    const code = errCode(err);
    if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'ENOTEMPTY') return { status: 409 };
    throw err;
  }
  return { status: 201, body: { path: dest.abs } satisfies FilePathResponse };
}

/** A free name beside `real`: `a copy.ts`, `a copy 2.ts`, … (a folder keeps
 *  dots in its name, so `v1.2` becomes `v1.2 copy`). */
function freeName(real: string, isDir: boolean): string {
  if (!lstatOrNull(real)) return real;
  const dir = path.dirname(real);
  const base = path.basename(real);
  const ext = isDir ? '' : path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  for (let n = 1; ; n++) {
    const candidate = path.join(dir, `${stem} copy${n > 1 ? ` ${n}` : ''}${ext}`);
    if (!lstatOrNull(candidate)) return candidate;
  }
}

/**
 * Copy an entry (copy/paste and duplicate). Owner-only and root-scoped at both
 * ends. Symlinks are copied as links, never followed, so a copy cannot pull in
 * a tree from outside the root. With `unique`, an occupied destination gets the
 * next free `copy` name rather than a 409 — that is what duplicate sends.
 */
function copyPath(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (access.scope !== 'owner') return { status: 403 };
  const src = entryTarget(ctx, params.paths?.[0], access);
  if ('status' in src) return src;
  const dest = entryTarget(ctx, params.paths?.[1], access);
  if ('status' in dest) return dest;
  const srcStat = lstatOrNull(src.real);
  if (!srcStat) return { status: 404 };
  if (dest.real !== src.real && isWithin(src.real, dest.real)) return { status: 400 };
  let target = dest.real;
  if (lstatOrNull(target)) {
    if (!params.unique) return { status: 409 };
    target = freeName(target, srcStat.isDirectory());
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(src.real, target, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  } catch (err) {
    const code = errCode(err);
    if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'ERR_FS_CP_EEXIST') return { status: 409 };
    throw err;
  }
  const landed = path.join(path.dirname(dest.abs), path.basename(target));
  return { status: 201, body: { path: landed } satisfies FilePathResponse };
}

/**
 * Moves entries to the OS trash with the platform's own tool, so they can be
 * restored from there (Finder's Put Back included). False when this machine
 * has no such tool; the client then offers a permanent delete instead. An
 * object so tests can stub it rather than fill the real Trash.
 */
export const trash = {
  move(paths: string[]): boolean {
    const run = (cmd: string, args: string[], env?: NodeJS.ProcessEnv): boolean => {
      try {
        execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 30_000, env });
        return true;
      } catch (err) {
        if (errCode(err) === 'ENOENT') return false;
        throw err;
      }
    };
    switch (process.platform) {
      case 'darwin':
        // Ships with macOS 15 and later.
        return fs.existsSync('/usr/bin/trash') && run('/usr/bin/trash', paths);
      case 'linux':
        return run('gio', ['trash', '--', ...paths]);
      case 'win32':
        // Paths ride an env var as JSON, so no quoting of them is needed.
        return run(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "Add-Type -AssemblyName Microsoft.VisualBasic; foreach ($p in ($env:LINES_TRASH | ConvertFrom-Json)) { if (Test-Path -LiteralPath $p -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } }",
          ],
          { ...process.env, LINES_TRASH: JSON.stringify(paths) },
        );
      default:
        return false;
    }
  },
};

/** The 501 that tells the client this machine has no trash to move things to. */
const NO_TRASH: FileRouteResult = { status: 501, body: { error: 'noTrash' } };

/**
 * Delete entries from the tree: to the OS trash by default, outright with
 * `permanent`. Owner-only and root-scoped; every path is checked before any is
 * touched, so one bad path deletes nothing. A workspace root itself is refused.
 */
function deletePath(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (access.scope !== 'owner') return { status: 403 };
  const raws = params.paths ?? [];
  if (!raws.length) return { status: 400 };
  const reals: string[] = [];
  for (const raw of raws) {
    const target = entryTarget(ctx, raw, access);
    if ('status' in target) return target;
    if (!lstatOrNull(target.real)) return { status: 404 };
    if (isWorkspaceRoot(ctx, target.real, access)) return { status: 403 };
    reals.push(target.real);
  }
  // A folder and something inside it, both selected: the folder covers it.
  const unique = [...new Set(reals)];
  const outermost = unique.filter((p) => !unique.some((other) => other !== p && isWithin(other, p)));
  if (params.permanent) {
    for (const p of outermost) fs.rmSync(p, { recursive: true, force: true });
    return { status: 200 };
  }
  return trash.move(outermost) ? { status: 200 } : NO_TRASH;
}

/** One directory listing for the sidebar file tree. */
function readTree(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  const real = soleTarget(ctx, params, access)?.real;
  if (!real) return { status: 403 };
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(real, { withFileTypes: true });
  } catch {
    return { status: 404 };
  }
  const kept = dirents.filter((d) => !TREE_IGNORE.has(d.name) && (d.isDirectory() || d.isFile()));
  const ignored = ignoredNames(real, kept);
  const entries = kept
    .map((d) => ({
      name: d.name,
      type: d.isDirectory() ? ('dir' as const) : ('file' as const),
      ...(ignored.has(d.name) && { ignored: true }),
    }))
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  return { status: 200, body: { entries } };
}

/**
 * Which of `dirents` git ignores, in one `check-ignore` per directory rather
 * than one per entry. An empty set outside a repo (or when git is unavailable),
 * which reads as "nothing is ignored" — the same thing the search side does.
 */
function ignoredNames(dir: string, dirents: fs.Dirent[]): Set<string> {
  if (!dirents.length) return new Set();
  try {
    const out = execFileSync('git', ['-C', dir, 'check-ignore', '--stdin'], {
      input: dirents.map((d) => d.name).join('\n'),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 5_000,
    });
    return new Set(out.split('\n').filter(Boolean));
  } catch {
    // Exit code 1 means "none of them are ignored", which throws here like any
    // other failure; both answers are the same empty set.
    return new Set();
  }
}

/**
 * A project's whole `docs/**` markdown corpus in one response — the reader's
 * only request. Not cached: the walk is small and the client holds the bundle
 * for the life of the page.
 */
function readDocs(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  const target = soleTarget(ctx, params, access);
  if (!target) return { status: 403 };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(target.real);
  } catch {
    return { status: 404 };
  }
  if (!stat.isDirectory()) return { status: 404 };
  // Doc paths are relative to the walk, so the client's own name for the root
  // goes back unchanged.
  return { status: 200, body: { root: target.abs, ...collectDocs(target.real) } };
}

/** Rank project files by name for the composer's `@mention` search. */
function findFiles(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  // One path per root. Any unresolvable root fails the whole request rather than
  // silently searching the rest: a partial result looks like "no match here" and
  // would quietly hide a whole folder from the mention list.
  const requested = params.paths ?? [];
  const roots = requested.map((raw) => resolveWorkspacePath(ctx, raw, access));
  if (!roots.length || roots.some((root) => root === null)) return { status: 403 };
  const limit = Math.min(params.limit || FIND_MAX_LIMIT, FIND_MAX_LIMIT);
  return {
    status: 200,
    body: {
      files: searchFilesAcross(
        roots as string[],
        params.q ?? '',
        limit,
        params.includeIgnored === true,
      ),
    },
  };
}

/**
 * A 400 that says why. A bare 400 is also what an unknown kind gets — which is
 * exactly what a bridge older than this route answers — so the client must be
 * able to tell "your regex is wrong" from "this bridge can't search".
 */
const INVALID_REGEX: FileRouteResult = { status: 400, body: { error: 'invalidRegex' } };

/**
 * Content search across the project's roots, for the sidebar's Search mode.
 * Same all-or-nothing root rule as {@link findFiles}; an invalid regex is the
 * client's mistake to show, so it is a 400 rather than a 500.
 */
async function grepFiles(
  ctx: UserContext,
  params: FileRequestParams,
  access: SocketAccess,
): Promise<FileRouteResult> {
  const roots = (params.paths ?? []).map((raw) => resolveWorkspacePath(ctx, raw, access));
  if (!roots.length || roots.some((root) => root === null)) return { status: 403 };
  try {
    return {
      status: 200,
      body: await grepFilesAcross(roots as string[], params.q ?? '', {
        caseSensitive: params.caseSensitive,
        regex: params.regex,
        wholeWord: params.wholeWord,
        includeIgnored: params.includeIgnored === true,
      }),
    };
  } catch (err) {
    if (err instanceof SyntaxError) return INVALID_REGEX;
    throw err;
  }
}

const SESSION_SEARCH_PER_SESSION = 50;
const SESSION_SEARCH_MAX_SESSIONS = 100;
const SESSION_SEARCH_BUDGET_MS = 3000;

/**
 * Transcript search over the project's sessions — or over exactly
 * `params.sessionIds` — most recently updated first. Every candidate passes
 * {@link sessionInReach}, so a session-scope guest can never learn what a
 * sibling session said; an id outside the grant is skipped, not an error,
 * because "all sessions" from a guest's sidebar is a list the bridge still
 * clamps.
 */
async function searchSessionsRoute(
  ctx: UserContext,
  params: FileRequestParams,
  access: SocketAccess,
): Promise<FileRouteResult> {
  let match: LineMatcher;
  try {
    match = buildMatcher(params.q ?? '', params);
  } catch (err) {
    if (err instanceof SyntaxError) return INVALID_REGEX;
    throw err;
  }
  let metas: SessionMeta[];
  if (params.sessionIds) {
    metas = params.sessionIds
      .map((id) => ctx.sessions.get(id))
      .filter((s): s is SessionMeta => !!s);
  } else {
    const roots = (params.paths ?? []).map((raw) => resolveWorkspacePath(ctx, raw, access));
    if (!roots.length || roots.some((root) => root === null)) return { status: 403 };
    const under = (cwd: string) =>
      (roots as string[]).some((root) => cwd === root || cwd.startsWith(root + path.sep));
    metas = ctx.sessions.list().filter((s) => under(s.cwd));
  }
  metas = metas
    .filter((s) => sessionInReach(s.id, access) && (access.scope === 'owner' || !hiddenFromGuests(s)))
    .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  if (!params.q) return { status: 200, body: { sessions: [] } satisfies SessionSearchResponse };
  const deadline = Date.now() + SESSION_SEARCH_BUDGET_MS;
  const sessions: SessionSearchHit[] = [];
  for (const meta of metas) {
    // One transcript read per session is the unit of work; yield between them
    // so a project with hundreds of long sessions does not stall the bridge.
    await setImmediate();
    if (Date.now() > deadline) return { status: 200, body: { sessions, truncated: true } };
    const hit = searchSession(meta.id, ctx.store.loadTranscript(meta.id), match, SESSION_SEARCH_PER_SESSION);
    if (!hit) continue;
    sessions.push(hit);
    if (sessions.length >= SESSION_SEARCH_MAX_SESSIONS) {
      return { status: 200, body: { sessions, truncated: true } satisfies SessionSearchResponse };
    }
  }
  return { status: 200, body: { sessions } satisfies SessionSearchResponse };
}

/**
 * A stored attachment as base64, guarding against path traversal. Only the
 * requesting user's own attachments root is searched, so another user's
 * sessionId simply 404s. Inside it, each session's attachments sit under its id,
 * and that session is the grant (sessionInReach): a session-scope guest reads
 * its own sessions' attachments and no others'.
 *
 * Base64 rather than raw bytes because this now travels as JSON on the socket;
 * the client turns it back into a blob URL. Symmetric with the upload path,
 * which is already base64.
 */
function readAttachment(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  const own = readAttachmentUnder(ctx, ctx.store.attachmentsRoot, params, access);
  // A dev store reads the installed app's attachments for sessions it only displays.
  const shared = ctx.store.sharedAttachmentsRoot;
  if (own.status === 200 || !shared) return own;
  const fallback = readAttachmentUnder(ctx, shared, params, access);
  return fallback.status === 200 ? fallback : own;
}

function readAttachmentUnder(ctx: UserContext, attachmentsRoot: string, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  const abs = path.resolve(attachmentsRoot, params.rel ?? '');
  // Through symlinks too: a link planted in the attachments directory must not
  // serve a file from anywhere else on the host. Read from where it lands, gated
  // again there, for the same reason as grantedReal.
  const real = isRealInside([attachmentsRoot], abs) ? realPathOf(abs) : null;
  const realRoot = realPathOf(attachmentsRoot);
  if (!real || !realRoot || !isRealInside([attachmentsRoot], real)) return { status: 403 };
  // The session is read off where the file really is, so a link from one
  // session's folder into another's doesn't carry the read across with it.
  const sessionId = path.relative(realRoot, real).split(path.sep)[0];
  if (!sessionId || !sessionInReach(sessionId, access)) return { status: 403 };
  if (access.scope !== 'owner' && hiddenFromGuests(ctx.sessions.get(sessionId))) return { status: 403 };
  let buf: Buffer;
  try {
    buf = fs.readFileSync(real);
  } catch {
    return { status: 404 };
  }
  if (buf.byteLength > MAX_FILE_BYTES) return { status: 413 };
  return {
    status: 200,
    body: {
      data: buf.toString('base64'),
      mediaType: MIME[path.extname(abs).toLowerCase()] ?? 'application/octet-stream',
    },
  };
}

/**
 * One chunk of a previewable workspace file, base64. Chunked rather than whole:
 * every read shares the session's socket (and the relay), so one 200 MB frame
 * would stall live transcript traffic. The client asks for chunks one at a time
 * until `offset` reaches `size`.
 */
function readMedia(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  const target = soleTarget(ctx, params, access, resolveFilePath);
  if (!target) return { status: 403 };
  const mediaType = MEDIA_MIME[path.extname(target.abs).toLowerCase()];
  if (!mediaType) return { status: 415 };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(target.real);
  } catch {
    return { status: 404 };
  }
  if (!stat.isFile()) return { status: 404 };
  if (stat.size > MAX_MEDIA_BYTES) return { status: 413 };
  const offset = params.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0 || offset > stat.size) return { status: 400 };
  // A missing or non-positive length means "a full chunk", so a client loop
  // always makes progress.
  const asked = params.length && params.length > 0 ? Math.floor(params.length) : MEDIA_CHUNK_BYTES;
  const length = Math.min(asked, MEDIA_CHUNK_BYTES, stat.size - offset);
  const buf = Buffer.alloc(length);
  let read = 0;
  let fd: number;
  try {
    fd = fs.openSync(target.real, 'r');
  } catch {
    return { status: 404 };
  }
  try {
    while (read < length) {
      const n = fs.readSync(fd, buf, read, length - read, offset + read);
      if (n === 0) break;
      read += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return {
    status: 200,
    body: { data: buf.subarray(0, read).toString('base64'), mediaType, size: stat.size } satisfies MediaChunkBody,
  };
}

/**
 * The bridge's storage-sync diagnostics: why the "cloud sync unavailable" pill
 * appeared, and whether it is still up. Rides this already-authenticated
 * plumbing rather than a socket message of its own — it is a read of a file
 * under the user's store root, like every other route here.
 */
function readSyncLog(ctx: UserContext, _params: FileRequestParams, _access: SocketAccess): FileRouteResult {
  return { status: 200, body: { entries: ctx.store.readSyncLog(200), status: ctx.sync.status } };
}

/**
 * Is this session inside the connection's grant? `readFiles` alone is not enough
 * for routes keyed by a session (attachments, session search): a session-scope
 * guest must not read a sibling session's data. Same in-handler clamping
 * `syncLog`'s owner check uses.
 */
function sessionInReach(sessionId: string, access: SocketAccess): boolean {
  if (access.scope === 'owner' || access.scope === 'machine') return true;
  return !!access.sessionIds?.includes(sessionId);
}

const ROUTES: Record<
  FileRequestKind,
  (
    ctx: UserContext,
    p: FileRequestParams,
    access: SocketAccess,
  ) => FileRouteResult | Promise<FileRouteResult>
> = {
  file: readFile,
  tree: readTree,
  docs: readDocs,
  find: findFiles,
  attachment: readAttachment,
  media: readMedia,
  syncLog: readSyncLog,
  grep: grepFiles,
  sessionSearch: searchSessionsRoute,
  writeFile,
  createPath,
  movePath,
  copyPath,
  deletePath,
  kubiGuard,
  kubiCapture,
  addAsset,
  workflowPackage: (ctx,p) => packageRequest({root:ctx.store.rootDir,owner:ctx.userId,sync:ctx.sync},p),
  workflowArtifact: (ctx,p) => readArtifact(ctx.store.rootDir,p),
};

/**
 * The design pane's "application files unchanged" check on one folder (see
 * kubiGuard.ts). Read-only, clamped to the grant like `tree`. Taking a baseline
 * is the owner's: a guest re-baselining would wipe the owner's evidence.
 */
function kubiGuard(ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (params.baseline === true && access.scope !== 'owner') return { status: 403 };
  const target = soleTarget(ctx, params, access);
  if (!target) return { status: 403 };
  return { status: 200, body: checkKubiGuard(target.real, params.baseline === true) };
}

/**
 * A capture `capture_ui` holds for the tab that claimed it (kubiCapture.ts), in
 * 1 MB chunks like `media`. Owner only: the relay that hands out the id never
 * reaches a guest, and neither does this.
 */
function kubiCapture(_ctx: UserContext, params: FileRequestParams, access: SocketAccess): FileRouteResult {
  if (access.scope !== 'owner') return { status: 403 };
  return readCaptureChunk(params.rel, params.offset, params.length);
}

/** A file into the owner's asset library, as one made in the session it was named in. */
async function addAsset(ctx: UserContext, params: FileRequestParams, access: SocketAccess): Promise<FileRouteResult> {
  const target = soleTarget(ctx, params, access, resolveFilePath);
  if (!target) return { status: 403 };
  try {
    const asset = await ctx.genAi.addFile(target.real, params.sessionIds?.[0]);
    ctx.broadcast({ type: 'genLibraryChanged' });
    return { status: 200, body: { asset } };
  } catch (err) {
    return { status: 422, body: { error: err instanceof Error ? err.message : String(err) } };
  }
}

/** Kinds that change the host's disk, or the owner's library: the owner's alone. */
const OWNER_ONLY = new Set<FileRequestKind>(['addAsset', 'workflowPackage','workflowArtifact','writeFile', 'createPath', 'movePath', 'copyPath', 'deletePath']);

/** Dispatch one request. An unknown kind is a client bug, not a path to serve. */
export async function handleFileRequest(
  ctx: UserContext,
  kind: FileRequestKind,
  params: FileRequestParams,
  /** The connection's grant. Every path is clamped to what it may reach. */
  access: SocketAccess,
): Promise<FileRouteResult> {
  const route = ROUTES[kind];
  if (!route) return { status: 400 };
  // A guest has no store of their own on this machine, so the sync log — which
  // is the host's storage-link history — is owner-only.
  if (kind === 'syncLog' && access.scope !== 'owner') return { status: 403 };
  // Every file kind rides the `readFiles` cap; writing to the host's disk is the
  // owner's alone, whatever a guest's share preset says.
  if (OWNER_ONLY.has(kind) && access.scope !== 'owner') return { status: 403 };
  try {
    return await route(ctx, params, access);
  } catch (err) {
    console.error('[file]', kind, err);
    return { status: 500 };
  }
}
