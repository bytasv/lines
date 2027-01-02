import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { checkSceneInput, type AssetInfo, type AssetScene, type KubiScene, type KubiSceneInput, type KubiSceneResult } from '@lines/shared';
import { findItemIndexForSeq, foldAgentTurns, buildTranscript } from '../../web/src/lib/transcript.ts';
import { openAsset } from './assetFiles.ts';
import { GenAi, type GenAiDeps } from './genAi.ts';
import { codexToolManifest, linesToolManifest, sceneResultText } from './mcpWorkflowTools.ts';
import { sceneFromAsset } from './sceneAssets.ts';

/** `edit_3d` and the user's asset library: every scene is kept, and can be made anew from there. */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-scenes-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let dirs = 0;

const PROJECT = '0123456789abcdef01234567';
const object = (id: string, over: object = {}) => ({ id, name: id, kind: 'box' as const, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], size: [1, 1, 1] as [number, number, number], ...over });
const model = (id: string, src: string) => object(id, { kind: 'model', src });
const result = (over: Partial<KubiSceneResult> = {}): KubiSceneResult => ({
  projectId: PROJECT, documentName: 'Garden', created: false, nodeId: 'node-9', rootId: 'node-9', name: 'Pines', made: true, added: ['a'], changed: [], removed: [], missing: [],
  scene: { objects: [object('a')], view: 'corner', grid: true }, models: [], warnings: [], ...over,
});

/** A library that holds one scene, and Kubi, which does as it is told. */
function kit(scene: KubiScene | null, models: Record<string, string>) {
  const dir = path.join(root, String(++dirs));
  const read: string[] = [];
  const gen = {
    derived: async <T>(id: string, what: string) => {
      assert.deepEqual([id, what], ['as-1', 'scene']);
      return { name: 'Pines.glb', scene, models } satisfies AssetScene as T;
    },
    read: async (url: string) => (read.push(url), new Response(`glTF of ${url}`)),
  };
  const calls: { input: KubiSceneInput; keep: boolean }[] = [];
  const build = async (input: KubiSceneInput, keep: boolean) => {
    calls.push({ input, keep });
    return { outcome: { ok: true as const, data: result({ made: !input.nodeId, created: !input.nodeId, added: input.objects.map((o) => o.id) }) }, picture: `/p/${calls.length}.png`, ...(keep ? { asset: 'scene-2' } : {}) };
  };
  const from = (args: Record<string, unknown> = {}) => {
    const checked = checkSceneInput({ asset: 'as-1', ...args });
    assert.ok('input' in checked, 'error' in checked ? checked.error : '');
    return sceneFromAsset(gen, 'as-1', checked.input, build, dir);
  };
  return { dir, read, calls, from };
}

describe('a scene made from an asset', () => {
  const scene: KubiScene = { objects: [object('plinth', { color: '#AABBCC' }), model('pine', 'k1'), model('pine-2', 'k1'), model('dog', 'k2')], view: 'camera', camera: { position: [0, 1, 5], target: [0, 1, 0] }, background: '#EEEEEE', grid: false };

  test('all of its objects as they were, its models from files here', async () => {
    const k = kit(scene, { k1: 'https://r2.test/k1.glb?sig=1', k2: 'https://r2.test/k2.glb?sig=1' });
    const made = await k.from();
    assert.equal(k.calls.length, 1);
    const { input, keep } = k.calls[0];
    const [pine, dog] = ['k1', 'k2'].map((key) => path.join(k.dir, `model-${key}.glb`));
    assert.deepEqual(input.objects.map((o) => [o.id, o.kind, o.file, o.src]), [['plinth', 'box', undefined, undefined], ['pine', undefined, pine, undefined], ['pine-2', undefined, pine, undefined], ['dog', undefined, dog, undefined]]);
    assert.deepEqual([input.name, input.view, input.camera, input.background, input.grid, input.asset, input.objects[0].color], ['Pines.glb', 'camera', scene.camera, '#EEEEEE', false, undefined, '#AABBCC']);
    assert.equal(fs.readFileSync(pine, 'utf8'), 'glTF of https://r2.test/k1.glb?sig=1');
    // As it was, it is in the library already.
    assert.deepEqual([keep, made.asset, made.picture], [false, undefined, '/p/1.png']);
  });

  test('in the light it was in, its lamps with it', async () => {
    const lamp = { lumens: 450, beam: 36, aim: [0, 2, 0] as [number, number, number] };
    const k = kit({ ...scene, objects: [object('spot', { lamp }), object('cloth', { shade: true })], light: { hour: 21 } }, {});
    await k.from();
    assert.deepEqual([k.calls[0].input.light, k.calls[0].input.objects.map((o) => [o.lamp, o.shade])], [{ hour: 21 }, [[lamp, undefined], [undefined, true]]]);
  });

  test('changed as the call says, and what comes of it is kept', async () => {
    const k = kit(scene, { k1: 'https://r2.test/k1.glb', k2: 'https://r2.test/k2.glb' });
    const made = await k.from({ name: 'Two pines', background: 'none', objects: [{ id: 'pine', position: [3, 0, 0] }, { id: 'bench', kind: 'box' }], remove: ['dog'] });
    assert.deepEqual(k.calls.map((c) => [c.input.nodeId, c.input.name, c.input.objects.length, c.input.remove, c.keep]), [[undefined, 'Two pines', 4, undefined, false], ['node-9', undefined, 2, ['dog'], true]]);
    assert.equal(k.calls[0].input.background, null);
    assert.ok(made.outcome.ok);
    const said = made.outcome.data as KubiSceneResult;
    assert.deepEqual([said.made, said.created, said.added], [true, true, ['plinth', 'pine', 'pine-2', 'dog', 'bench']], 'one new scene, however many calls it took');
    assert.equal(made.asset, 'scene-2');
  });

  test('one of more files than a call takes is built in several', async () => {
    const many = Array.from({ length: 23 }, (_, i) => model(`o${i}`, `k${i}`));
    const k = kit({ ...scene, objects: [...many, object('floor'), model('again', 'k0')] }, Object.fromEntries(many.map((o, i) => [`k${i}`, `https://r2.test/k${i}.glb`])));
    await k.from();
    assert.deepEqual(k.calls.map((c) => new Set(c.input.objects.flatMap((o) => o.file ?? [])).size), [10, 10, 3]);
    assert.equal(k.calls.flatMap((c) => c.input.objects).length, 25);
    assert.ok(k.calls[0].input.objects.some((o) => o.id === 'again'), 'beside the other of its file');
    assert.ok(k.calls.slice(1).every((c) => c.input.nodeId === 'node-9'));
  });

  test('a .glb that was brought in is one object, in its own size', async () => {
    const k = kit(null, { whole: 'https://r2.test/x.glb' });
    await k.from();
    assert.deepEqual(k.calls[0].input.objects, [{ id: 'model', name: 'Pines', file: path.join(k.dir, 'model-as-1.glb') }]);
  });

  test('what a call may say of it', () => {
    assert.deepEqual(checkSceneInput({ asset: 'as-1' }), { input: { asset: 'as-1', objects: [], target: { mode: 'new' } } });
    for (const wrong of [{ asset: 'as-1', nodeId: 'node-1' }, { asset: '' }, { asset: 7 }]) assert.match((checkSceneInput(wrong) as { error: string }).error, /`asset` is the id of a 3D asset/);
    assert.match((checkSceneInput({}) as { error: string }).error, /`name` is required/);
  });
});

describe('a scene on its way to the library', () => {
  function bridge(answer: (body: Record<string, unknown>) => Response | Promise<Response>) {
    const sent: Record<string, unknown>[] = [];
    const deps = {
      base: 'https://storage.test', token: () => 'token',
      sessions: { get: (id: string) => ({ id, name: 'Garden', turnStartedAt: 42 }) },
      store: { loadGenJobs: () => ({ enabled: true, jobs: [] }), saveGenJobs: () => {}, loadTranscript: () => [] },
      fetch: async (url: string, init: RequestInit) => {
        assert.deepEqual([url, init.method], ['https://storage.test/assets/scenes', 'POST']);
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        sent.push(body);
        return answer(body);
      },
    } as unknown as GenAiDeps;
    return { sent, gen: new GenAi(deps) };
  }

  test('goes with its session, its turn and Kubi’s picture', async () => {
    const { sent, gen } = bridge(() => Response.json({ id: 'scene-1' }));
    assert.deepEqual(await gen.keepScene('s1', result({ picture: 'data:image/png;base64,AAAA' })), { asset: 'scene-1' });
    const { scene, ...rest } = sent[0];
    assert.deepEqual(rest, { project: PROJECT, node: 'node-9', name: 'Pines', picture: 'AAAA', turn: 's1 42', session: { id: 's1', name: 'Garden' } });
    assert.equal((scene as KubiScene).objects.length, 1);
  });

  test('one after another, and one that fails holds up none', async () => {
    const done: string[] = [];
    const { gen } = bridge(async ({ name }) => {
      await new Promise((resolve) => setTimeout(resolve, name === 'slow' ? 30 : 0));
      done.push(String(name));
      return name === 'bad' ? Response.json({ error: 'It is too large' }, { status: 413 }) : Response.json({ id: String(name) });
    });
    const said = await Promise.all(['slow', 'bad', 'last'].map((name) => gen.keepScene('s1', result({ name }))));
    assert.deepEqual(done, ['slow', 'bad', 'last']);
    assert.deepEqual(said, [{ asset: 'slow' }, { notKept: 'It is too large' }, { asset: 'last' }]);
  });
});

describe('what the agent is told', () => {
  test('where the scene is kept, or why it is not', () => {
    assert.match(sceneResultText(result(), undefined, { asset: 'scene-7' }), /asset library as asset scene-7, and up to date/);
    assert.match(sceneResultText(result(), undefined, { from: 'as-1' }), /Made from asset as-1, which stays as it is/);
    assert.match(sceneResultText(result(), undefined, { notKept: 'It is too large' }), /not in the user's asset library: It is too large/);
    assert.doesNotMatch(sceneResultText(result()), /asset/);
  });

  test('of `asset` only where there is a library', () => {
    const spec = (genAi: boolean, of = linesToolManifest) => of({ kubi: true, genAi }).tools.find((t) => t.name === 'edit_3d')!;
    for (const of of [linesToolManifest, codexToolManifest]) {
      assert.ok(spec(true, of).inputSchema.properties?.asset);
      assert.equal(spec(false, of).inputSchema.properties?.asset, undefined);
    }
    assert.match(spec(true).description, /asset library/);
  });

  test('3D is opened from several sides, and a changed scene is not the old copy', async () => {
    const dir = path.join(root, 'open');
    const gen = { read: async (url: string) => new Response(url), derived: async <T>() => ({ data: 'iVBORw0KGgo=', columns: 2, at: [] }) as T };
    const at = (file: string): AssetInfo => ({ id: 'scene-1', name: 'Pines', kind: '3d', folder: null, mime: 'model/gltf-binary', bytes: 10, starred: false, createdAt: 1, url: `https://r2.test/u/${file}.glb?sig=1` });
    const [first, second] = [await openAsset(gen, at('scene-1.aaaa'), dir), await openAsset(gen, at('scene-1.bbbb'), dir)];
    assert.deepEqual([first.file, first.look, first.lookShows], [path.join(dir, 'scene-1.aaaa.glb'), path.join(dir, 'scene-1.aaaa.frames.png'), 'it from four sides, as they are called over them']);
    assert.notEqual(second.file, first.file);
  });
});

test('Show in chat finds the call that made it', () => {
  let seq = 0;
  const ev = (kind: 'user' | 'sdk', data: unknown) => ({ seq: ++seq, ts: seq, kind, data });
  const call = (id: string, name: string, says: string) => [
    ev('sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: {} }] } }),
    ev('sdk', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: says }] }] } }),
  ];
  const items = foldAgentTurns(buildTranscript([ev('user', { text: 'one' }), ...call('t1', 'Read', 'asset scene-7'), ev('user', { text: 'two' }), ...call('t2', 'mcp__lines__edit_3d', 'Kept as asset scene-7, and up to date')], true).items);
  const at = findItemIndexForSeq(items, 0, 'scene-7');
  assert.ok(at > items.findIndex((i) => i.kind === 'user' && i.text === 'two'), String(at));
  assert.equal(findItemIndexForSeq(items, 0, 'scene-8'), -1);
});
