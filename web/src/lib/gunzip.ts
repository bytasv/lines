/**
 * Unpacking the compressed `hello` (see `e2eeData` in shared/types.ts).
 *
 * DOM-free, so the server's runner can test it (server/src/e2eeChannel.test.ts).
 */

/** Whether this browser can; it only offers `gzip` to the bridge when it does. */
export function canGunzip(): boolean {
  return typeof DecompressionStream !== 'undefined';
}

/** The text whose gzipped bytes are `packed`, in base64. */
export async function gunzipBase64(packed: string): Promise<string> {
  const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
