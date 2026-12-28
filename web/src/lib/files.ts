import { useCallback, useEffect, useState } from 'react';
import type {
  AttachmentBody,
  DocsResponse,
  FileContentResponse,
  FilePathResponse,
  FileWriteResponse,
  FindResponse,
  GrepResponse,
  MatchOptions,
  MediaChunkBody,
  SessionSearchResponse,
  TreeEntry,
  TreeResponse,
} from '@lines/shared';
import { fileRequest } from '../ws';

/**
 * Workspace reads travel over the WebSocket, not HTTP — see FileRequestKind in
 * shared/types.ts. `status` still uses HTTP codes, which the maps below turn
 * into user-facing messages exactly as before.
 */
function fail(status: number, messages: Record<number, string>, fallback: string): never {
  throw new Error(messages[status] ?? `${fallback} (${status}).`);
}

const ERROR_MESSAGES: Record<number, string> = {
  403: 'Access denied — file is outside the project.',
  404: 'File not found. It may have been moved or deleted since.',
  413: 'File too large to preview.',
  415: 'Binary files cannot be previewed.',
};

export async function fetchTree(dir: string): Promise<TreeEntry[]> {
  const { status, body } = await fileRequest('tree', { paths: [dir] });
  if (status !== 200) fail(status, {}, 'Failed to list directory');
  return (body as TreeResponse).entries;
}

/**
 * Ranked file-name matches for `query` across every project root, each hit
 * relative to its own root. Gitignored files stay out unless `includeIgnored`.
 */
export async function searchFiles(
  roots: string[],
  query: string,
  limit: number,
  includeIgnored = false,
): Promise<{ root: string; rel: string }[]> {
  // One path per root — the bridge 403s if any fails to resolve.
  const { status, body } = await fileRequest('find', {
    paths: roots,
    q: query,
    limit,
    includeIgnored,
  });
  if (status !== 200) fail(status, {}, 'Failed to search files');
  return (body as FindResponse).files;
}

const SEARCH_ERROR_MESSAGES: Record<number, string> = {
  // A bare 400 is the bridge not knowing the request kind at all — one older
  // than find-in-files. An invalid regex is a 400 too, but says so in its body.
  400: 'This bridge does not support search yet — restart or update it.',
  403: 'Access denied — outside the project.',
};

function failSearch(status: number, body: unknown, fallback: string): never {
  if (status === 400 && (body as { error?: string } | undefined)?.error === 'invalidRegex') {
    throw new Error('Invalid regular expression.');
  }
  fail(status, SEARCH_ERROR_MESSAGES, fallback);
}

/**
 * Content matches for `query` across every project root, grouped by file.
 * Rejects with "Invalid regular expression." for a bad `regex` query.
 */
export async function grepFiles(
  roots: string[],
  query: string,
  opts: MatchOptions & { includeIgnored?: boolean },
): Promise<GrepResponse> {
  const { status, body } = await fileRequest('grep', { paths: roots, q: query, ...opts });
  if (status !== 200) failSearch(status, body, 'Failed to search files');
  return body as GrepResponse;
}

/**
 * Transcript matches for `query`, most recently updated session first. With
 * `sessionIds` exactly those sessions are searched; without, every session
 * under `roots`. The bridge clamps either list to the connection's grant.
 */
export async function searchSessions(
  roots: string[],
  query: string,
  opts: MatchOptions,
  sessionIds?: string[],
): Promise<SessionSearchResponse> {
  const { status, body } = await fileRequest('sessionSearch', {
    paths: roots,
    q: query,
    ...opts,
    ...(sessionIds ? { sessionIds } : {}),
  });
  if (status !== 200) failSearch(status, body, 'Failed to search sessions');
  return body as SessionSearchResponse;
}

const DOCS_ERROR_MESSAGES: Record<number, string> = {
  403: 'Access denied — the docs folder is outside the project.',
  404: 'This project has no `docs/` folder.',
};

/** The documentation corpus of a project lives under its `docs/` directory. */
export function docsRootFor(projectRoot: string): string {
  return `${projectRoot}/docs`;
}

/** The whole markdown corpus under `docsRoot`, in one request. */
export async function fetchDocs(docsRoot: string): Promise<DocsResponse> {
  const { status, body } = await fileRequest('docs', { paths: [docsRoot] });
  if (status !== 200) fail(status, DOCS_ERROR_MESSAGES, 'Failed to load documentation');
  return body as DocsResponse;
}

/**
 * Load a project's docs bundle once per project. Everything the reader does —
 * tree, cards, search, doc-to-doc navigation — runs off this one payload, so
 * `reload` is the only way it refreshes (there is no watcher).
 */
export function useDocs(projectRoot: string | null) {
  const [bundle, setBundle] = useState<DocsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!projectRoot) {
      setBundle(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    let cancelled = false;
    fetchDocs(docsRootFor(projectRoot))
      .then((data) => {
        if (!cancelled) setBundle(data);
      })
      .catch((err) => {
        if (cancelled) return;
        setBundle(null);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectRoot, reloadKey]);

  return { bundle, error, loading, reload };
}

/**
 * Fetch a file's contents from the bridge; returns loading/error/content states.
 * Bumping `reloadKey` refetches the same path — used by the plan card to pick up
 * a plan revised since the card was opened last.
 */
export function useFileContent(path: string | undefined, reloadKey?: number) {
  const [content, setContent] = useState<string | null>(null);
  const [mtimeMs, setMtimeMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What is in it, when it is a folder. */
  const [entries, setEntries] = useState<TreeEntry[] | null>(null);

  useEffect(() => {
    if (!path) return;
    setEntries(null);
    setContent(null);
    setMtimeMs(null);
    setError(null);
    let cancelled = false;
    fileRequest('file', { paths: [path] })
      .then(({ status, body }) => {
        if (cancelled) return;
        if (status !== 200) {
          setError(ERROR_MESSAGES[status] ?? `Failed to load file (${status}).`);
          return;
        }
        const file = body as FileContentResponse;
        setContent(file.content);
        setEntries((body as { entries?: TreeEntry[] }).entries ?? null);
        // Absent from a bridge older than `writeFile`; a save then goes unchecked.
        setMtimeMs(typeof file.mtimeMs === 'number' ? file.mtimeMs : null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [path, reloadKey]);

  return { content, mtimeMs, entries, error };
}

const SAVE_ERROR_MESSAGES: Record<number, string> = {
  // A bare 400 is a bridge older than the `writeFile` kind.
  400: 'This bridge cannot save files yet — restart or update it.',
  403: 'You can only view files on this machine.',
  404: 'File not found.',
  413: 'File too large to save.',
  415: 'Binary content cannot be saved.',
};

/** What a save came to: the file's new mtime, or — when it changed on disk since
 *  `expectedMtimeMs` — a conflict the caller resolves (overwrite or reload). */
export type SaveFileResult = { conflict: false; mtimeMs: number } | { conflict: true; mtimeMs: number };

/**
 * Write `content` over an existing workspace file. With `expectedMtimeMs` the
 * bridge refuses (409, returned as `conflict`) if the file changed since; without
 * it the write is unconditional. Other failures reject with a user-facing message.
 */
export async function saveFile(
  path: string,
  content: string,
  expectedMtimeMs?: number,
): Promise<SaveFileResult> {
  const { status, body } = await fileRequest('writeFile', {
    paths: [path],
    content,
    ...(expectedMtimeMs !== undefined ? { expectedMtimeMs } : {}),
  });
  if (status === 409) return { conflict: true, mtimeMs: (body as FileWriteResponse).mtimeMs };
  if (status !== 200) fail(status, SAVE_ERROR_MESSAGES, 'Failed to save file');
  return { conflict: false, mtimeMs: (body as FileWriteResponse).mtimeMs };
}

const CREATE_ERROR_MESSAGES: Record<number, string> = {
  // A bare 400 is also what a bridge older than the `createPath` kind answers.
  400: 'This bridge cannot create files yet — restart or update it.',
  403: 'You can only view files on this machine.',
  409: 'Something with that name already exists.',
};

/**
 * Create an empty file or a directory at `path` (missing parents included).
 * Owner-only and inside a project root; failures reject with a user-facing message.
 */
export async function createPath(path: string, type: 'file' | 'dir'): Promise<void> {
  const { status } = await fileRequest('createPath', { paths: [path], type });
  if (status !== 201 && status !== 200) fail(status, CREATE_ERROR_MESSAGES, 'Failed to create');
}

const EDIT_ERROR_MESSAGES: Record<number, string> = {
  ...CREATE_ERROR_MESSAGES,
  // From an up-to-date bridge a 400 is a move into its own folder; an older
  // bridge answers the same to a kind it does not know.
  400: 'Cannot move or copy a folder into itself (or this bridge needs a restart or update).',
  403: 'Not allowed here: project folders stay put, and edits stay inside the project.',
  404: 'It is no longer there.',
};

/** Rename or move `src` to `dest`; resolves to where it landed. */
export async function movePath(src: string, dest: string): Promise<string> {
  const { status, body } = await fileRequest('movePath', { paths: [src, dest] });
  if (status !== 201 && status !== 200) fail(status, EDIT_ERROR_MESSAGES, 'Failed to move');
  return (body as FilePathResponse).path;
}

/** Copy `src` to `dest`; with `unique`, an occupied `dest` gets a free `copy`
 *  name beside it. Resolves to where the copy landed. */
export async function copyPath(src: string, dest: string, opts: { unique?: boolean } = {}): Promise<string> {
  const { status, body } = await fileRequest('copyPath', {
    paths: [src, dest],
    ...(opts.unique ? { unique: true } : {}),
  });
  if (status !== 201 && status !== 200) fail(status, EDIT_ERROR_MESSAGES, 'Failed to copy');
  return (body as FilePathResponse).path;
}

/**
 * Delete `paths`: to the OS trash, or outright with `permanent`. Resolves to
 * `'noTrash'` when the machine has nowhere to put them, so the caller can offer
 * a permanent delete instead.
 */
export async function deletePaths(paths: string[], permanent = false): Promise<'done' | 'noTrash'> {
  const { status } = await fileRequest('deletePath', { paths, ...(permanent ? { permanent: true } : {}) });
  if (status === 501) return 'noTrash';
  if (status !== 200) {
    fail(status, { ...EDIT_ERROR_MESSAGES, 400: 'This bridge cannot delete files yet — restart or update it.' }, 'Failed to delete');
  }
  return 'done';
}

/**
 * A stored attachment as an object URL.
 *
 * Attachments used to be a plain `<img src>` against the bridge's HTTP route.
 * They now arrive as base64 on the socket, so each one is turned into a blob URL
 * here and revoked when the component unmounts (or the attachment changes) —
 * without that, every re-render would leak a blob for the life of the page.
 */
export function useAttachmentUrl(rel: string | undefined): { url: string | null; error: string | null } {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!rel) return;
    let revoked: string | null = null;
    let cancelled = false;
    fileRequest('attachment', { rel })
      .then(({ status, body }) => {
        if (cancelled) return;
        if (status !== 200) {
          setError(ERROR_MESSAGES[status] ?? `Failed to load attachment (${status}).`);
          return;
        }
        const { data, mediaType } = body as AttachmentBody;
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        revoked = URL.createObjectURL(new Blob([bytes], { type: mediaType }));
        setUrl(revoked);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [rel]);

  return { url, error };
}

/** Matches the bridge's per-request cap; asking for more is clamped anyway. */
export const MEDIA_CHUNK_BYTES = 1024 * 1024;

const MEDIA_ERROR_MESSAGES: Record<number, string> = {
  ...ERROR_MESSAGES,
  // A bare 400 is a bridge older than the `media` kind.
  400: 'This bridge cannot preview media yet — restart or update it.',
};

/** The machine answered, and not with the file: it is gone, refused or too large. */
export class MediaError extends Error {}

export interface MediaChunk {
  bytes: Uint8Array<ArrayBuffer>;
  /** Of the whole file. */
  size: number;
  mediaType: string;
}

function mediaChunk({ status, body }: { status: number; body?: unknown }): MediaChunk {
  if (status !== 200) throw new MediaError(MEDIA_ERROR_MESSAGES[status] ?? `Failed to load file (${status}).`);
  const { data, size, mediaType } = body as MediaChunkBody;
  return { bytes: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), size, mediaType };
}

/**
 * One stretch of a previewable file, `MEDIA_CHUNK_BYTES` at most. Rejects with a
 * `MediaError` for what the machine answered, anything else is the connection.
 */
export async function readMediaChunk(path: string, offset: number, length: number, deviceId?: string): Promise<MediaChunk> {
  return mediaChunk(await fileRequest('media', { paths: [path], offset, length }, deviceId));
}

/**
 * A previewable workspace file (image, video, audio, pdf) as an object URL,
 * pulled one chunk at a time so live socket traffic interleaves between chunks.
 * `progress` is 0–1. Unmounting (or a new path) stops the loop after the
 * in-flight chunk and revokes the URL.
 */
export function useMediaUrl(path: string | undefined, artifactType?: string): {
  url: string | null;
  /** What `url` stands for. */
  blob: Blob | null;
  error: string | null;
  progress: number;
} {
  const [{ url, blob }, setFile] = useState<{ url: string; blob: Blob } | { url: null; blob: null }>({ url: null, blob: null });
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!path) return;
    setFile({ url: null, blob: null });
    setError(null);
    setProgress(0);
    let revoked: string | null = null;
    let cancelled = false;
    (async () => {
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let offset = 0;
      let size = 0;
      let mediaType = 'application/octet-stream';
      do {
        const { bytes, ...chunk } = artifactType
          ? mediaChunk(await fileRequest('workflowArtifact', { rel: path, offset }))
          : await readMediaChunk(path, offset, MEDIA_CHUNK_BYTES);
        if (cancelled) return;
        // An empty chunk short of `size` means the file shrank under us; stop
        // rather than loop forever.
        if (!bytes.length && offset < chunk.size) throw Error('File transfer was interrupted. Retry the download.');
        chunks.push(bytes);
        offset += bytes.length;
        size = chunk.size;
        mediaType = artifactType ?? chunk.mediaType;
        setProgress(size ? offset / size : 1);
      } while (offset < size);
      const blob = new Blob(chunks, { type: mediaType });
      revoked = URL.createObjectURL(blob);
      setFile({ url: revoked, blob });
    })().catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [path, artifactType]);

  return { url, blob, error, progress };
}
