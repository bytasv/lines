/**
 * An `edit_3d` call as Kubi takes it: the change as the agent sent it, with the
 * bytes of the model files the bridge holds for it (server/src/kubiScene.ts).
 *
 * DOM-free: the server's tests run it.
 */
import type { KubiSceneRequest } from '@lines/shared';
import type { KubiFeature, LinesToKubi } from './kubiEmbed.ts';

export type KubiSceneMessage = Extract<LinesToKubi, { type: 'editScene' }>;

/** What the agent hears where Kubi has no 3D: an older Kubi would leave the request unanswered. */
export const KUBI_WITHOUT_3D =
  'The Kubi in the Design pane has no 3D yet, so nothing was changed. Tell the user: once Kubi is updated, reloading the Design pane is enough. ' +
  'Offer a flat drawing with render_design meanwhile.';

/** Throws where this Kubi has no 3D, or a file could not be read (`read` takes its id). */
export async function kubiSceneMessage(
  requestId: string,
  input: KubiSceneRequest,
  features: readonly KubiFeature[],
  read: (captureId: string) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<KubiSceneMessage> {
  if (!features.includes('scene3d')) throw new Error(KUBI_WITHOUT_3D);
  // The document is this pane's to open or make: Kubi changes the one that is open.
  const { files, document: _document, ...edit } = input;
  const read3d: NonNullable<KubiSceneMessage['files']> = [];
  for (const { captureId, ...file } of files) read3d.push({ ...file, data: (await read(captureId)).buffer });
  return { type: 'editScene', requestId, ...edit, ...(read3d.length ? { files: read3d } : {}) };
}
