/**
 * `edit_3d` for a user with an asset library: a scene can start from what is in it. The
 * models of one are fetched to where `edit_3d` reads files from (`AGENT_ASSETS`), and the
 * scene is built from the numbers that were kept, as an agent would send them.
 */
import type { AssetScene, KubiSceneInput, KubiSceneObjectInput, KubiSceneResult } from '@lines/shared';
import { KUBI_SCENE_FILES_MAX, narrowSceneResult } from '@lines/shared';
import { copyInto } from './assetFiles.ts';
import { AGENT_ASSETS } from './autoGuard.ts';
import type { GenAi } from './genAi.ts';
import type { SceneOutcome } from './kubiScene.ts';
import type { McpToolSpec } from './workerProtocol.ts';

/** `edit_3d` with its `asset`; any other tool as it is. */
export function withSceneAssets(t: McpToolSpec): McpToolSpec {
  if (t.name !== 'edit_3d') return t;
  return {
    ...t,
    description:
      `${t.description}\n\n` +
      "Every scene is kept in the user's asset library by itself, and changes with it: the answer has its asset id. One made before that is kept by a call with its `nodeId` and nothing else. A model takes long to make, so look there first (asset_list with type \"3d\") when the user wants something again.",
    inputSchema: {
      ...t.inputSchema,
      properties: {
        ...t.inputSchema.properties,
        asset: {
          type: 'string',
          description:
            'A 3D asset of the library, by its id, to make the new scene from: all of its objects, models too. `objects`, `remove` and the rest are then changes to it. ' +
            'Not with `nodeId`: to put an asset into a scene there is, give the `file` that asset_get returns as one object\'s `file`.',
        },
      },
    },
  };
}

/** The objects of a scene in calls of so many files each, as one takes no more. */
function inCalls(objects: KubiSceneObjectInput[]): KubiSceneObjectInput[][] {
  const calls: { objects: KubiSceneObjectInput[]; files: Set<string> }[] = [{ objects: [], files: new Set() }];
  for (const o of objects) {
    // The first with room for its file, or where that is already.
    let call = calls.find((c) => !o.file || c.files.has(o.file) || c.files.size < KUBI_SCENE_FILES_MAX);
    if (!call) calls.push((call = { objects: [], files: new Set() }));
    call.objects.push(o);
    if (o.file) call.files.add(o.file);
  }
  return calls.map((c) => c.objects);
}

/** An asset as the calls that build it: the first one makes the scene, the others add to it. */
export async function callsFor(gen: Pick<GenAi, 'derived' | 'read'>, id: string, dir: string): Promise<{ name: string; first: Pick<KubiSceneInput, 'objects' | 'view' | 'camera' | 'background' | 'grid' | 'light'>; more: KubiSceneObjectInput[][] }> {
  const { name, scene, models } = await gen.derived<AssetScene>(id, 'scene');
  const files = new Map(await Promise.all(Object.entries(models).map(async ([key, url]) => [key, await copyInto(gen, url, dir, `model-${scene ? key : id}.glb`)] as const)));
  if (!scene) return { name, first: { objects: [{ id: 'model', name: name.replace(/\.glb$/i, ''), file: files.get('whole')! }] }, more: [] };
  const [objects, ...more] = inCalls(
    scene.objects.map(({ kind, src, ...o }) => ({ ...o, ...(src && files.has(src) ? { file: files.get(src)! } : { kind: kind === 'model' ? ('box' as const) : kind }) })),
  );
  return { name, first: { objects, view: scene.view, ...(scene.camera ? { camera: scene.camera } : {}), background: scene.background ?? null, grid: scene.grid, ...(scene.light ? { light: scene.light } : {}) }, more };
}

/**
 * Builds a scene from an asset, then makes the call's own changes to it. The answer is the
 * last call's, about a scene that is new. As it was, it is in the library already: only
 * what is changed about it is kept anew.
 */
export async function sceneFromAsset(
  gen: Pick<GenAi, 'derived' | 'read'>,
  id: string,
  input: KubiSceneInput,
  build: (input: KubiSceneInput, keep: boolean) => Promise<SceneOutcome>,
  /** Test seam: where the models go. */
  dir = AGENT_ASSETS,
): Promise<SceneOutcome> {
  const { name, first, more } = await callsFor(gen, id, dir);
  const { asset: _asset, objects, remove, ...asked } = input;
  let last = await build({ ...first, ...asked, objects: first.objects, name: asked.name ?? name }, false);
  const made = last.outcome.ok ? narrowSceneResult(last.outcome.data) : null;
  if (!made) return last;
  const added = new Set(made.added);
  const changes = [...more.map((part) => ({ objects: part, own: false })), ...(objects.length || remove?.length ? [{ objects, remove, own: true }] : [])];
  for (const { own, ...change } of changes) {
    last = await build({ nodeId: made.nodeId, target: { mode: 'new' }, ...change }, own);
    if (!last.outcome.ok) return { outcome: { ok: false, error: `The scene is there (#${made.nodeId}), but not all of it: ${last.outcome.error}` } };
    for (const each of narrowSceneResult(last.outcome.data)?.added ?? []) added.add(each);
  }
  const whole = last.outcome.ok ? narrowSceneResult(last.outcome.data) : null;
  return whole ? { ...last, outcome: { ok: true, data: { ...whole, made: true, created: made.created, added: [...added] } satisfies KubiSceneResult } } : last;
}
