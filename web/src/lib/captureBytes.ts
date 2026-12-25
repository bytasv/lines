import type { MediaChunkBody } from '@lines/shared';
import { fileRequest } from '../ws';

const CHUNK_BYTES = 1024 * 1024;

/** The bridge holds nothing under this id, or not any more: what it holds is deleted after a while. */
export class CaptureGone extends Error {}

/**
 * What the bridge holds under this id (server/src/kubiCapture.ts): a capture for
 * the Design pane, or a design's picture for a phone. Read in 1 MB chunks the way
 * media is, so live traffic interleaves. `deviceId` names the machine; without it,
 * the one hosting the session on screen.
 */
export async function readCapture(captureId: string, deviceId?: string): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let size = 0;
  do {
    const { status, body } = await fileRequest('kubiCapture', { rel: captureId, offset, length: CHUNK_BYTES }, deviceId);
    if (status === 404) throw new CaptureGone('The capture could not be read (404).');
    if (status !== 200) {
      throw new Error(status === 400 ? 'The bridge cannot hand over captures yet: restart it.' : `The capture could not be read (${status}).`);
    }
    const chunk = body as MediaChunkBody;
    const bytes = Uint8Array.from(atob(chunk.data), (c) => c.charCodeAt(0));
    if (!bytes.length && offset < chunk.size) break;
    chunks.push(bytes);
    offset += bytes.length;
    size = chunk.size;
  } while (offset < size);
  const all = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}
