/**
 * Gen AI's calls to the storage server: models, runs and the asset library. Straight
 * from the browser, so a machine that is off takes none of it along; only a window with
 * no storage address of its own (local development, the desktop app's local window) asks
 * through its bridge.
 */
import { GEN_UPLOAD_MAX_BYTES } from '@lines/shared';
import type { AssetFolderInfo, AssetInfo, GenAccess, GenJobInfo, GenLibrary, GenModel, TagInfo } from '@lines/shared';
import { useStore } from '../store';
import { genRequest, genUpload } from '../ws';
import { blobToBase64 } from './imageDownscale';
import { STORAGE_URL, storageCall } from './storage';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

async function call<T>(method: Method, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  if (STORAGE_URL)
    return storageCall<T>(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) });
  return answered<T>(await genRequest(method, path, body));
}

function answered<T>(res: { status: number; body?: unknown }): T {
  if (res.status >= 200 && res.status < 300) return res.body as T;
  const error = (res.body as { error?: unknown } | undefined)?.error;
  throw new Error(typeof error === 'string' ? error : `storage responded ${res.status}`);
}

/** Files can go straight to storage, not through a bridge. What a browser draws of 3D only goes this way. */
export const UPLOADS_DIRECT = Boolean(STORAGE_URL);
const uploads = (s: { bridge?: { genUpload?: boolean } | null }): boolean => UPLOADS_DIRECT || s.bridge?.genUpload === true;
/** Whether files can be uploaded at all: straight to storage, or through a bridge that takes them. */
export const canUpload = (): boolean => uploads(useStore.getState());
export const useCanUpload = (): boolean => useStore(uploads);
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

const at = encodeURIComponent;

async function uploadThroughBridge(file: File, folder: string | null): Promise<{ asset: AssetInfo }> {
  if (file.size > GEN_UPLOAD_MAX_BYTES) throw new Error(`It is too large: at most ${GEN_UPLOAD_MAX_BYTES / 1024 / 1024} MB from this window.`);
  return answered(await genUpload(file.name, folder, await blobToBase64(file)));
}

export const genApi = {
  access: () => call<GenAccess>('GET', '/gen/access'),
  models: () => call<{ models: GenModel[] }>('GET', '/gen/models').then((r) => r.models),
  openJobs: () => call<{ jobs: GenJobInfo[] }>('GET', '/gen/jobs?open=1').then((r) => r.jobs),
  job: (id: string) => call<{ job: GenJobInfo; files: AssetInfo[] }>('GET', `/gen/jobs/${at(id)}`),
  cancel: (id: string) => call<{ job: GenJobInfo }>('DELETE', `/gen/jobs/${at(id)}`).then((r) => r.job),
  library: () => call<GenLibrary>('GET', '/assets'),
  /** What sessions are called now, by id. Answers with their folders. */
  nameSessions: (names: Record<string, string>) => call<{ folders: AssetFolderInfo[] }>('PATCH', '/gen/sessions', { names }).then((r) => r.folders),
  renameAsset: (id: string, name: string) => call<{ asset: AssetInfo }>('PATCH', `/assets/${at(id)}`, { name }).then((r) => r.asset),
  /** One or several. With the library's tags as they are then, where it changed any. */
  changeAssets: (ids: string[], to: { folder?: string | null; starred?: boolean; deleted?: true; addTags?: string[]; removeTags?: string[] }) => call<{ ok: true; tags?: TagInfo[] }>('PATCH', '/assets', { ids, ...to }),
  downloadUrl: (id: string) => call<{ url: string }>('GET', `/assets/${at(id)}/download`).then((r) => r.url),
  /** Has a clip's small copy made, where it has none yet. */
  makeScrub: (id: string) => call<{ ok: true }>('POST', `/assets/${at(id)}/scrub`),
  /** The file itself, base64. Not from its signed address: the bucket answers no page's own requests. */
  assetData: (id: string) => call<{ name: string; mime: string; data: string }>('GET', `/assets/${at(id)}/data`, undefined, UPLOAD_TIMEOUT_MS),
  /** What a browser drew of 3D: `file` is the one it drew. */
  drawn: (id: string, picture: Blob, of: { as: 'around' | 'front'; file: string; columns?: number }) =>
    storageCall<{ asset: AssetInfo }>(`/assets/${at(id)}/pictures?${new URLSearchParams({ ...of, columns: String(of.columns ?? '') })}`, {
      method: 'POST',
      body: picture,
      headers: { 'content-type': picture.type },
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    }).then((r) => r.asset),
  addFolder: (name: string, parent: string | null) =>
    call<{ folder: AssetFolderInfo }>('POST', '/asset-folders', { name, ...(parent ? { parent } : {}) }).then((r) => r.folder),
  renameFolder: (id: string, name: string) =>
    call<{ folder: AssetFolderInfo }>('PATCH', `/asset-folders/${at(id)}`, { name }).then((r) => r.folder),
  deleteFolder: (id: string) => call<{ ok: true }>('DELETE', `/asset-folders/${at(id)}`),
  addTag: (name: string, shown: boolean) => call<{ tag: TagInfo }>('POST', '/asset-tags', { name, shown }).then((r) => r.tag),
  changeTag: (id: string, to: { name?: string; shown?: boolean }) => call<{ tag: TagInfo }>('PATCH', `/asset-tags/${at(id)}`, to).then((r) => r.tag),
  deleteTag: (id: string) => call<{ ok: true }>('DELETE', `/asset-tags/${at(id)}`),
  upload: (file: File, folder: string | null) =>
    (UPLOADS_DIRECT
      ? storageCall<{ asset: AssetInfo }>(`/assets/upload?name=${at(file.name)}${folder ? `&folder=${at(folder)}` : ''}`, {
          method: 'POST',
          body: file,
          headers: { 'content-type': file.type || 'application/octet-stream' },
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        })
      : uploadThroughBridge(file, folder)
    ).then((r) => r.asset),
};
