/**
 * `edit_3d`'s bridge half: the model files that go into a scene, and the picture
 * that comes back out of it.
 *
 * A scene is data in the user's Kubi document, so the claiming tab makes the change
 * there (web KubiPane's `runScene`). What only this machine can do is done here: a
 * `.glb` the agent names is read from the session's folders, and the picture of the
 * result is put where the agent can open it.
 *
 * The files travel the way captures do (kubiCapture.ts): held on disk, only their ids
 * relayed, and read in chunks by the one tab that claimed the call.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  KUBI_SCENE_FILES_MAX,
  KUBI_SCENE_PICTURE_PREFIX,
  narrowSceneResult,
  type KubiSceneInput,
  type KubiSceneRequest,
} from '@lines/shared';
import { AGENT_PICTURES, isRealInside } from './autoGuard.ts';
import { dropCapture, holdCapture, KUBI_CAPTURE_MAX_BYTES } from './kubiCapture.ts';
import type { KubiRelayOp, KubiRelayOutcome } from './kubiDesignRelay.ts';

/** A picture is for the turn that took it: older ones are deleted as new ones come. */
const PICTURE_TTL_MS = 24 * 60 * 60_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** What `edit_3d` hears back: the relay's outcome, and where the scene's picture is. */
export interface SceneOutcome {
  outcome: KubiRelayOutcome;
  picture?: string;
  /** The asset the scene is in the user's library now, where they have one. */
  asset?: string;
  /** Why it is not in the library, where it should be. */
  notKept?: string;
}

const megabytes = (bytes: number): string => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;

/** A model file's bytes, or why the agent cannot use it. `abs` is `file` resolved. */
async function readModel(file: string, abs: string, roots: string[]): Promise<{ bytes: Buffer } | { error: string }> {
  if (path.extname(abs).toLowerCase() !== '.glb') {
    return { error: `${file} is not a .glb file, the only kind of model Kubi takes. Convert it to one first.` };
  }
  if (!isRealInside(roots, abs)) {
    return { error: `${file} is outside this session's folders (${roots.join(', ')}). Copy the model into one of them and call again with that path.` };
  }
  const tooLarge = (size: number) =>
    `${file} is ${megabytes(size)}, over the ${megabytes(KUBI_CAPTURE_MAX_BYTES)} one model may be. Smaller textures usually help the most.`;
  try {
    const stat = await fs.promises.stat(abs);
    if (!stat.isFile()) return { error: `${file} is not a file.` };
    if (stat.size > KUBI_CAPTURE_MAX_BYTES) return { error: tooLarge(stat.size) };
    const bytes = await fs.promises.readFile(abs);
    if (bytes.length > KUBI_CAPTURE_MAX_BYTES) return { error: tooLarge(bytes.length) };
    if (bytes.toString('latin1', 0, 4) !== 'glTF') return { error: `${file} is named .glb but holds no model.` };
    return { bytes };
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    return { error: code === 'ENOENT' ? `There is no file ${file}.` : `${file} could not be read: ${message}` };
  }
}

/** The scene's picture as a file the agent can open; undefined when what came is no PNG. */
function savePicture(dir: string, sessionId: string, dataUrl: string): string | undefined {
  const png = Buffer.from(dataUrl.slice(KUBI_SCENE_PICTURE_PREFIX.length), 'base64');
  if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return undefined;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const now = Date.now();
  for (const name of fs.readdirSync(dir)) {
    const old = path.join(dir, name);
    // Another session's call may have deleted it meanwhile.
    const taken = fs.statSync(old, { throwIfNoEntry: false })?.mtimeMs ?? now;
    if (now - taken > PICTURE_TTL_MS) fs.rmSync(old, { force: true });
  }
  const file = path.join(dir, `3d-${sessionId}-${now}.png`);
  fs.writeFileSync(file, png, { mode: 0o600 });
  return file;
}

/**
 * The whole call: hold each model file once, relay the change with their ids, drop
 * them once the tab has read them (or given up), and save the picture that came back.
 */
export async function sceneForAgent(deps: {
  sessionId: string;
  input: KubiSceneInput;
  /** What a relative path starts from. */
  cwd: string;
  /** The session's folders: a file outside them is refused. */
  roots: string[];
  relay: (call: KubiRelayOp) => Promise<KubiRelayOutcome>;
  /** Test seam: where pictures go. */
  pictures?: string;
}): Promise<SceneOutcome> {
  const { sessionId, input, cwd, roots } = deps;
  const no = (error: string): SceneOutcome => ({ outcome: { ok: false, error } });
  /** What the bridge holds, by path: one file at two levels of detail is still read once. */
  const held = new Map<string, string>();
  /** The request's files, by path and level of detail. */
  const files = new Map<string, KubiSceneRequest['files'][number]>();
  const objects: KubiSceneRequest['objects'] = [];
  try {
    for (const { file, detail, ...object } of input.objects) {
      if (file === undefined) {
        objects.push(object);
        continue;
      }
      const abs = path.resolve(cwd, file);
      const which = `${abs}\n${detail ?? 1}`;
      let sent = files.get(which);
      if (!sent) {
        if (files.size === KUBI_SCENE_FILES_MAX) return no(`One call takes at most ${KUBI_SCENE_FILES_MAX} different files: add the rest in the next one.`);
        let captureId = held.get(abs);
        if (!captureId) {
          const model = await readModel(file, abs, roots);
          if ('error' in model) return no(model.error);
          captureId = holdCapture(model.bytes, 'model/gltf-binary');
          held.set(abs, captureId);
        }
        sent = { key: `file-${files.size + 1}`, name: path.basename(abs), captureId, ...(detail !== undefined ? { detail } : {}) };
        files.set(which, sent);
      }
      objects.push({ ...object, file: sent.key });
    }
    const outcome = await deps.relay({ op: 'scene', input: { ...input, objects, files: [...files.values()] } });
    const taken = outcome.ok ? narrowSceneResult(outcome.data)?.picture : undefined;
    if (!taken) return { outcome };
    try {
      const picture = savePicture(deps.pictures ?? AGENT_PICTURES, sessionId, taken);
      return { outcome, ...(picture ? { picture } : {}) };
    } catch (err) {
      // The scene is changed all the same: the answer only comes without its picture.
      console.warn(`[kubi] could not save the picture of a 3D scene: ${(err as Error).message}`);
      return { outcome };
    }
  } finally {
    for (const id of held.values()) dropCapture(id);
  }
}
