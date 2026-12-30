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
 *
 * A drawing may start from a plan the user has (`plan`): it is read here, and its walls and rooms go
 * out as objects like any others, so the agent never copies their numbers.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  KUBI_SCENE_FILES_MAX,
  KUBI_SCENE_OBJECTS_MAX,
  KUBI_SCENE_PICTURE_PREFIX,
  narrowSceneResult,
  type KubiScene,
  type KubiSceneInput,
  type KubiSceneObjectInput,
  type KubiSceneRequest,
  type KubiSceneResult,
} from '@lines/shared';
import { AGENT_PICTURES, isRealInside } from './autoGuard.ts';
import { dropCapture, holdCapture, KUBI_CAPTURE_MAX_BYTES } from './kubiCapture.ts';
import type { KubiRelayOp, KubiRelayOutcome } from './kubiDesignRelay.ts';
import { planObjects } from './planBuild.ts';
import type { PlanReading } from './plan.ts';

/** How far a drawing goes, metres (Kubi's own limit). */
const DRAWING_MAX = 1000;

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

/** How far things reach on the ground, x and z, metres: where they stand, and their corners. */
function reachOf(objects: readonly KubiSceneObjectInput[]): [number, number] {
  const places = objects.filter((o) => !o.parent).flatMap(({ points, position }) => points ?? (position ? [[position[0], position[2]]] : []));
  return [0, 1].map((axis) => places.reduce((most, p) => Math.max(most, p[axis]), -Infinity) - places.reduce((least, p) => Math.min(least, p[axis]), Infinity)) as [number, number];
}

/**
 * A call with a `plan` as the drawing of what was read, without what the call removes and the openings in it, and the
 * call's own `changes` to it. Those are for Kubi word for word: what a new `width` or new corners mean for a thing that is
 * there is its to say, and put together here they would say what nobody did.
 */
export function sceneFromPlan({ plan: _plan, remove, objects: changes, ...input }: KubiSceneInput, reading: PlanReading, name: string): { input: KubiSceneInput; changes: KubiSceneObjectInput[] } | { error: string } {
  const { objects: read, ...settings } = planObjects(reading);
  const removed = new Set(remove ?? []);
  const unknown = [...removed].find((id) => !read.some((o) => o.id === id));
  if (unknown) return { error: `The plan has no "${unknown}" to remove. read_plan lists what there is.` };
  const objects = read.filter((o) => !removed.has(o.id) && !(o.parent && removed.has(o.parent)));
  const there = new Set(objects.map((o) => o.id));
  for (const change of changes) {
    if (removed.has(change.id)) return { error: `"${change.id}" is both changed and removed.` };
    if (!there.has(change.id) && !change.kind && !change.file && !change.src) return { error: `The plan has no "${change.id}" to change; to add it, give its \`kind\`. read_plan lists what there is.` };
  }
  const count = new Set([...there, ...changes.map((c) => c.id)]).size;
  if (!count) return { error: 'Nothing would be left of the plan.' };
  const reach = reachOf(objects);
  if (Math.max(...reach) > DRAWING_MAX) {
    return { error: `This plan is ${reach.map(Math.round).join(' × ')} m, and a drawing reaches ${DRAWING_MAX} m. Is that its real size? Else give its \`scale\`, for a CAD file the unit it is drawn in; or take out what lies far from the rest with \`remove\`, or ask the user for the part of it that is needed.` };
  }
  if (count > KUBI_SCENE_OBJECTS_MAX) {
    return { error: `This plan has ${count} walls, openings, areas and things, and a drawing holds ${KUBI_SCENE_OBJECTS_MAX}. Read less of it: one of its plans (\`page\`), or only the layers that are walls (\`walls\`).` };
  }
  return { input: { ...settings, ...input, name: input.name ?? name, drawing: true, objects }, changes };
}

/** Makes the drawing of a plan, then the call's own changes to it. The answer is about a drawing that is new, with both in it. */
export async function buildFromPlan({ input, changes }: { input: KubiSceneInput; changes: KubiSceneObjectInput[] }, build: (input: KubiSceneInput) => Promise<SceneOutcome>): Promise<SceneOutcome> {
  const first = await build(input);
  if (!first.outcome.ok) {
    // It counts things in a list the agent has never seen.
    const error = first.outcome.error.replace(/objects\[(\d+)\]/g, (all, i) => (input.objects[i] ? `"${input.objects[i].id}"` : all));
    return { outcome: { ok: false, error } };
  }
  const made = narrowSceneResult(first.outcome.data);
  if (!made || !changes.length) return first;
  const last = await build({ nodeId: made.nodeId, objects: changes, target: { mode: 'new' } });
  if (!last.outcome.ok) {
    return { outcome: { ok: false, error: `The drawing is there (#${made.nodeId}), as the plan was read, but without your changes to it: ${last.outcome.error} Send them again with nodeId "${made.nodeId}", not with \`plan\`, which would make another drawing.` } };
  }
  const whole = narrowSceneResult(last.outcome.data);
  if (!whole) return last;
  const both = (what: 'added' | 'warnings') => [...new Set([...made[what], ...whole[what]])];
  return { ...last, outcome: { ok: true, data: { ...whole, made: true, created: made.created, added: both('added'), warnings: both('warnings') } satisfies KubiSceneResult } };
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.002;

/**
 * What of the asked for a drawing has otherwise, one line a thing: Kubi keeps an opening in its wall, and some things have
 * no such number. Corners are where a thing is and how large: next to them only a height counts.
 */
export function notAsAsked(asked: readonly KubiSceneObjectInput[], { objects }: Pick<KubiScene, 'objects'>): string[] {
  const there = new Map(objects.map((o) => [o.id, o]));
  return asked.flatMap((want) => {
    const is = there.get(want.id);
    if (!is) return [];
    const off: string[] = [];
    const differ = (what: string, got: unknown, said: unknown) => off.push(`${what} is ${JSON.stringify(got ?? null)}, not ${JSON.stringify(said)}`);
    const axes = is.kind === 'opening' ? [0, 1] : [0, 1, 2];
    if (want.position && !want.points && !axes.every((a) => near(is.position[a], want.position![a]))) differ('position', is.position, want.position);
    if (want.rotation && !want.points && !axes.every((a) => near(((is.rotation[a] - want.rotation![a]) % 360) + 0, 0))) differ('rotation', is.rotation, want.rotation);
    if (want.size && is.kind !== 'group' && !(want.points ? [1] : axes).every((a) => near(is.size[a], want.size![a]))) differ('size', is.size, want.size);
    if (want.height !== undefined && !near(is.size[1], want.height)) differ('height', is.size[1], want.height);
    const width = is.points || is.kind !== 'wall' ? is.width : is.size[2];
    if (want.width !== undefined && !(width !== undefined && near(width, want.width))) differ('width', width, want.width);
    for (const field of ['opening', 'hinge', 'opens'] as const) if (want[field] !== undefined && is[field] !== want[field]) differ(field, is[field], want[field]);
    for (const field of ['guessed', 'locked'] as const) if (want[field] !== undefined && !!is[field] !== want[field]) differ(field, !!is[field], want[field]);
    if (want.parent !== undefined && (is.parent ?? null) !== want.parent) differ('parent', is.parent, want.parent);
    return off.length ? [`${want.id}: ${off.join('; ')}`] : [];
  });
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
  const { sessionId, cwd, roots } = deps;
  // What was read from a plan is in `objects` by now (sceneFromPlan).
  const { plan: _plan, ...input } = deps.input;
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
