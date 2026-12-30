import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { KubiScene, KubiSceneObject } from '../../../shared/kubiDesign.ts';
import { boxOf, composeScene, isGlb, readGlb, writeGlb, type Glb, type Gltf } from './glb.ts';

/** `.glb` files taken apart and put together: one triangle here stands for a model. */

/** A model of one triangle, `size` metres across, standing `at`. */
function triangle({ at = [0, 0, 0], size = 1, colour, more = {} }: { at?: number[]; size?: number; colour?: number[]; more?: Partial<Gltf> } = {}): Buffer {
  const points = new Float32Array([0, 0, 0, size, 0, 0, 0, size, 0].map((v, i) => v + at[i % 3]));
  const bin = Buffer.from(points.buffer);
  return writeGlb({
    json: {
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'part', mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, ...(colour ? { material: 0 } : {}) }] }],
      ...(colour ? { materials: [{ pbrMetallicRoughness: { baseColorFactor: colour } }] } : {}),
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: at, max: [at[0] + size, at[1] + size, at[2]] }],
      bufferViews: [{ buffer: 0, byteLength: bin.length }], buffers: [{ byteLength: bin.length }], ...more,
    },
    bin,
  });
}
const object = (over: Partial<KubiSceneObject>): KubiSceneObject => ({ id: 'a', name: 'A', kind: 'box', position: [0, 0, 0], rotation: [0, 0, 0], size: [1, 1, 1], ...over });
const scene = (...objects: KubiSceneObject[]): KubiScene => ({ objects, view: 'corner', background: '#F3F3F3', grid: true });
const near = (got: number[], want: number[]) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-4, `${got} is not ${want}`));

describe('reading a file', () => {
  test('what is one and what is not', () => {
    assert.equal(isGlb(triangle()), true);
    for (const wrong of [Buffer.from('glTF'), Buffer.from('not a model at all, though long')]) {
      assert.equal(isGlb(wrong), false);
      assert.throws(() => readGlb(wrong), /not a 3D model/);
    }
  });

  test('one that keeps something in other files, or has nothing in it, is said to', () => {
    assert.throws(() => readGlb(triangle({ more: { images: [{ uri: 'wood.png' }] } })), /in other files/);
    assert.throws(() => readGlb(triangle({ more: { meshes: [] } })), /nothing in it/);
    assert.ok(readGlb(triangle({ more: { images: [{ uri: 'data:image/png;base64,AA==' }] } })));
  });

  test('how large it is, wherever its parts are moved and turned to', () => {
    near(boxOf(readGlb(triangle({ at: [2, 1, 0], size: 3 }))).max, [5, 4, 0]);
    // A quarter turn about z, twice as large: what was across now goes up.
    const turned = readGlb(triangle({ more: { nodes: [{ mesh: 0, scale: [2, 2, 2], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }] } }));
    near([...boxOf(turned).min, ...boxOf(turned).max], [-2, 0, 0, 0, 2, 0]);
  });
});

describe('a scene as one file', () => {
  const built = (s: KubiScene, models: [string, Glb][] = []) => readGlb(composeScene(s, new Map(models)));

  test('each object by its name, where it stands and as large as it is', () => {
    const glb = built(scene(object({ name: 'Seat', position: [1, 0.4, 0], size: [2, 0.1, 0.5] }), object({ id: 'b', name: 'Ball', kind: 'sphere', position: [0, 0, 3], size: [1, 2, 1] })));
    assert.deepEqual(glb.json.scenes![0].nodes!.map((n) => glb.json.nodes![n].name), ['Seat', 'Ball']);
    near([...boxOf(glb).min, ...boxOf(glb).max], [-0.5, 0, -0.25, 2, 2, 3.5]);
    assert.deepEqual(glb.json.scenes![0].extras, { view: 'corner', background: '#F3F3F3' });
  });

  test('turned as Kubi turns it: z first, then y, then x', () => {
    // A stick lying along x, a quarter turn about z: it stands up.
    near(boxOf(built(scene(object({ size: [4, 1, 1], rotation: [0, 0, 90] })))).max.map((v, i) => v - boxOf(built(scene(object({ size: [4, 1, 1], rotation: [0, 0, 90] })))).min[i]), [1, 4, 1]);
  });

  test('a floor, a wall and a path by their corners, which are where they are in the scene', () => {
    // An L, two metres by three, with one corner taken out of it.
    const floor = built(scene(object({ name: 'Floor', kind: 'area', position: [1, 0, 1.5], size: [2, 0.1, 3], points: [[0, 0], [2, 0], [2, 1], [1, 1], [1, 3], [0, 3]] })));
    near([...boxOf(floor).min, ...boxOf(floor).max], [0, 0, 0, 2, 0.1, 3]);
    // Six sides of two triangles, and a lid and an underside of four.
    assert.equal(floor.json.accessors![floor.json.meshes![0].primitives[0].indices!].count, (6 * 2 + 2 * 4) * 3);
    const wall = built(scene(object({ name: 'Wall', kind: 'wall', position: [0, 0, 2], rotation: [0, 90, 0], size: [4, 2.7, 0.25] })));
    near([...boxOf(wall).min, ...boxOf(wall).max], [-0.125, 0, 0, 0.125, 2.7, 4]);
    const again = built(scene(object({ name: 'Floor', kind: 'area', position: [1, 0, 1.5], size: [2, 0.1, 3], points: [[0, 0], [2, 0], [2, 1], [1, 1], [1, 3], [0, 3], [0, 0]] })));
    assert.deepEqual(again.bin, floor.bin, 'its first corner said again at the end is the same floor');
    const path = built(scene(object({ name: 'Path', kind: 'path', position: [2, 0, 1], size: [4, 0.02, 2], points: [[0, 0], [4, 0], [4, 2]], width: 1 })));
    near([...boxOf(path).min, ...boxOf(path).max], [0, 0, -0.5, 4.5, 0.02, 2]);
  });

  test('what only a drawing has is left out', () => {
    const glb = built(scene(object({ name: 'Seat' }), object({ id: 'g', name: 'Group', kind: 'group' }), object({ id: 'o', name: 'Door', kind: 'opening', parent: 'w' })));
    assert.deepEqual(glb.json.nodes!.map((n) => n.name), ['Seat']);
  });

  test('one mesh for all objects of a shape and a colour', () => {
    const glb = built(scene(...Array.from({ length: 30 }, (_, i) => object({ id: `s${i}`, position: [i, 0, 0], color: '#aa5500' })), object({ id: 'other', color: '#0055AA' })));
    assert.deepEqual([glb.json.meshes!.length, glb.json.materials!.length, glb.json.nodes!.length], [2, 2, 31]);
    assert.deepEqual(glb.json.extensionsUsed, ['KHR_materials_specular'], 'as dull as Kubi draws them');
  });

  test('a model stands on the ground at its place, once in the file however often it is used', () => {
    const model = readGlb(triangle({ at: [5, 7, 0], size: 2 }));
    const twice = built(scene(object({ kind: 'model', src: 'm', position: [0, 0, 0], size: [2, 2, 0] }), object({ id: 'b', kind: 'model', src: 'm', position: [10, 1, 0], size: [4, 4, 0] })), [['m', model]]);
    near([...boxOf(twice).min, ...boxOf(twice).max], [-1, 0, 0, 12, 5, 0]);
    assert.deepEqual([twice.json.meshes!.length, twice.bin.length], [1, model.bin.length]);
  });

  test('its own colours under the object’s', () => {
    const glb = built(scene(object({ kind: 'model', src: 'm', color: '#808080' })), [['m', readGlb(triangle({ colour: [1, 0.5, 0, 1] }))]]);
    near(glb.json.materials![0].pbrMetallicRoughness!.baseColorFactor!, [0.2158605, 0.10793, 0, 1]);
  });

  test('two models in one file: each has its own', () => {
    const [a, b] = [triangle({ colour: [1, 0, 0, 1] }), triangle({ size: 3, colour: [0, 1, 0, 1] })].map(readGlb);
    const { json, bin } = built(scene(object({ kind: 'model', src: 'a' }), object({ id: 'b', kind: 'model', src: 'b' })), [['a', a], ['b', b]]);
    const second = json.meshes![1].primitives[0];
    assert.deepEqual(json.materials![second.material!].pbrMetallicRoughness!.baseColorFactor, [0, 1, 0, 1]);
    const view = json.bufferViews![json.accessors![second.attributes.POSITION].bufferView!];
    assert.equal(bin.readFloatLE(view.byteOffset! + 12), 3, 'its points are its own');
  });

  test('a packed one is refused, not shown broken', () => {
    const packed = readGlb(triangle({ more: { extensionsRequired: ['KHR_draco_mesh_compression'] } }));
    assert.throws(() => composeScene(scene(object({ kind: 'model', src: 'm' })), new Map([['m', packed]])), /compressed/);
  });
});
