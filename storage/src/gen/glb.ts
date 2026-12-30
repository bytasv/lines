import type { KubiScene } from '../../../shared/kubiDesign.ts';

/**
 * `.glb` files, taken apart and put together by hand. A Kubi scene is data in a document,
 * and its models are files of that document: the library keeps it as one file that needs
 * neither. In both, y is up, z comes to the front and a unit is a metre.
 */

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];
/** Column by column, as glTF has it. */
type Mat4 = number[];

interface View {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  target?: number;
}
interface Accessor {
  bufferView?: number;
  componentType: number;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
  sparse?: { indices: { bufferView: number }; values: { bufferView: number } };
}
interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  targets?: Record<string, number>[];
  extensions?: unknown;
}
interface Mesh {
  name?: string;
  primitives: Primitive[];
}
interface Node {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: Mat4;
  translation?: Vec3;
  rotation?: Quat;
  scale?: Vec3;
}
interface Material {
  name?: string;
  pbrMetallicRoughness?: { baseColorFactor?: number[]; [more: string]: unknown };
  [more: string]: unknown;
}
export interface Gltf {
  asset: { version: string; generator?: string };
  scene?: number;
  scenes?: { nodes?: number[]; extras?: unknown }[];
  nodes?: Node[];
  meshes?: Mesh[];
  materials?: Material[];
  accessors?: Accessor[];
  bufferViews?: View[];
  buffers?: { byteLength: number; uri?: string }[];
  images?: { bufferView?: number; uri?: string }[];
  textures?: { source?: number; sampler?: number; extensions?: Record<string, { source?: number }> }[];
  samplers?: unknown[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}
export interface Glb {
  json: Gltf;
  bin: Buffer;
}

export const isGlb = (b: Buffer): boolean => b.length >= 20 && b.toString('latin1', 0, 4) === 'glTF' && b.readUInt32LE(4) === 2;

/** Throws, for whoever brought the file, when it is not one that stands by itself. */
export function readGlb(b: Buffer): Glb {
  const broken = () => new Error('This is not a 3D model that can be read');
  if (!isGlb(b)) throw broken();
  const size = b.readUInt32LE(12);
  if (b.toString('latin1', 16, 20) !== 'JSON' || 20 + size > b.length) throw broken();
  let json: Gltf;
  try {
    json = JSON.parse(b.toString('utf8', 20, 20 + size)) as Gltf;
  } catch {
    throw broken();
  }
  const at = 20 + size;
  const bin = at + 8 <= b.length && b.toString('latin1', at + 4, at + 7) === 'BIN' ? b.subarray(at + 8, at + 8 + b.readUInt32LE(at)) : Buffer.alloc(0);
  const outside = [...(json.buffers ?? []), ...(json.images ?? [])].some(({ uri }) => uri && !uri.startsWith('data:'));
  if (outside) throw new Error('This model keeps some of itself in other files. Export it as one .glb');
  if (!json.meshes?.some((m) => m.primitives?.length)) throw new Error('This model has nothing in it to show');
  return { json, bin };
}

const padded = (b: Buffer, fill: number) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]) : b);

export function writeGlb({ json, bin }: Glb): Buffer {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(body.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
  };
  const chunks = Buffer.concat([chunk('JSON', padded(Buffer.from(JSON.stringify(json)), 0x20)), ...(bin.length ? [chunk('BIN\0', padded(bin, 0))] : [])]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + chunks.length, 8);
  return Buffer.concat([head, chunks]);
}

// ---------------------------------------------------------------------------
// How large a model is

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const times = (a: Mat4, b: Mat4): Mat4 => a.map((_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0));
function matrixOf({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }: Node): Mat4 {
  if (matrix) return matrix;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    ...t, 1,
  ];
}

export interface Box {
  min: Vec3;
  max: Vec3;
}
const rootsOf = (json: Gltf): number[] => json.scenes?.[json.scene ?? 0]?.nodes ?? [];

/** The box a model fills as its file has it. */
export function boxOf({ json }: Glb): Box {
  const box: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const visit = (index: number, around: Mat4, depth: number) => {
    const node = json.nodes?.[index];
    if (!node || depth > 64) return;
    const m = times(around, matrixOf(node));
    for (const p of json.meshes?.[node.mesh ?? -1]?.primitives ?? []) {
      const { min, max } = json.accessors?.[p.attributes.POSITION] ?? {};
      if (!min || !max) continue;
      for (let corner = 0; corner < 8; corner++) {
        const [x, y, z] = [0, 1, 2].map((axis) => (corner & (1 << axis) ? max : min)[axis]);
        for (const axis of [0, 1, 2] as const) {
          const v = m[axis] * x + m[4 + axis] * y + m[8 + axis] * z + m[12 + axis];
          box.min[axis] = Math.min(box.min[axis], v);
          box.max[axis] = Math.max(box.max[axis], v);
        }
      }
    }
    for (const child of node.children ?? []) visit(child, m, depth + 1);
  };
  for (const root of rootsOf(json)) visit(root, IDENTITY, 0);
  return Number.isFinite(box.min[0]) ? box : { min: [0, 0, 0], max: [0, 0, 0] };
}

// ---------------------------------------------------------------------------
// The solids a scene is built of: a metre each way, standing on the ground

interface Shape {
  position: number[];
  normal: number[];
  index: number[];
}
const ROUND = 64;

/** Rings of points one over the other, joined: each with its height, its radius and which way it faces. */
function turned(rings: { y: number; r: number; out: number; up: number }[]): Shape {
  const s: Shape = { position: [], normal: [], index: [] };
  for (const { y, r, out, up } of rings)
    for (let i = 0; i <= ROUND; i++) {
      const [sin, cos] = [Math.sin((i / ROUND) * 2 * Math.PI), Math.cos((i / ROUND) * 2 * Math.PI)];
      s.position.push(r * sin, y, r * cos);
      s.normal.push(out * sin, up, out * cos);
    }
  // Every other pair of rings: a ring on an edge is there twice, once for each face that meets in it.
  for (let ring = 0; ring + 1 < rings.length; ring++) {
    if (rings[ring].y === rings[ring + 1].y && rings[ring].r === rings[ring + 1].r) continue;
    for (let i = 0; i < ROUND; i++) {
      const a = ring * (ROUND + 1) + i;
      const b = a + ROUND + 1;
      s.index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  return s;
}

function box(): Shape {
  const s: Shape = { position: [], normal: [], index: [] };
  for (const axis of [0, 1, 2])
    for (const side of [1, -1]) {
      const at = s.position.length / 3;
      for (const [u, v] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        const p = [0, 0, 0];
        p[axis] = side * 0.5;
        p[(axis + 1) % 3] = u * side;
        p[(axis + 2) % 3] = v;
        s.position.push(p[0], p[1] + 0.5, p[2]);
        s.normal.push(...[0, 1, 2].map((a) => (a === axis ? side : 0)));
      }
      s.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    }
  return s;
}

/** Whether `p` lies in the triangle of the other three, its edges included. */
const inTriangle = (p: number[], a: number[], b: number[], c: number[]): boolean => {
  const side = (q: number[], r: number[]) => (r[0] - q[0]) * (p[1] - q[1]) - (r[1] - q[1]) * (p[0] - q[0]);
  const [d, e, f] = [side(a, b), side(b, c), side(c, a)];
  return !((d < 0 || e < 0 || f < 0) && (d > 0 || e > 0 || f > 0));
};

/** An outline on the ground, `[x, z]` a corner, as a block `height` high. */
function prism(corners: number[][], height: number): Shape {
  const s: Shape = { position: [], normal: [], index: [] };
  // One said twice, as where an outline comes back to its start, has no side of its own.
  const outline = corners.filter(([x, z], i) => Math.hypot(corners[(i + 1) % corners.length][0] - x, corners[(i + 1) % corners.length][1] - z) > 1e-6);
  const turn = outline.reduce((sum, [x, z], i) => sum + x * outline[(i + 1) % outline.length][1] - outline[(i + 1) % outline.length][0] * z, 0);
  // The way round that makes a face turned up be seen from above.
  const points = turn > 0 ? [...outline].reverse() : outline;
  const face = (points: number[][], normal: number[]) => {
    const at = s.position.length / 3;
    for (const p of points) {
      s.position.push(...p);
      s.normal.push(...normal);
    }
    return at;
  };
  points.forEach(([x, z], i) => {
    const [x1, z1] = points[(i + 1) % points.length];
    const long = Math.hypot(x1 - x, z1 - z) || 1;
    const at = face([[x, 0, z], [x1, 0, z1], [x1, height, z1], [x, height, z]], [(z - z1) / long, 0, (x1 - x) / long]);
    s.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  });
  // Corner by corner off the outline, each a triangle nothing else of it lies in.
  const left = points.map((_, i) => i);
  const triangles: number[][] = [];
  while (left.length > 2) {
    const ear = left.findIndex((b, i) => {
      const [a, c] = [left[(i + left.length - 1) % left.length], left[(i + 1) % left.length]];
      const [p, q, r] = [points[a], points[b], points[c]];
      if ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) >= 0) return false;
      return !left.some((o) => o !== a && o !== b && o !== c && inTriangle(points[o], p, q, r));
    });
    // An outline that crosses itself has none left at some point: what there is has to do.
    if (ear < 0) break;
    triangles.push([left[(ear + left.length - 1) % left.length], left[ear], left[(ear + 1) % left.length]]);
    left.splice(ear, 1);
  }
  const top = face(points.map(([x, z]) => [x, height, z]), [0, 1, 0]);
  const under = face(points.map(([x, z]) => [x, 0, z]), [0, -1, 0]);
  for (const [a, b, c] of triangles) s.index.push(top + a, top + b, top + c, under + a, under + c, under + b);
  return s;
}

const SLOPE = Math.hypot(1, 0.5);
/** Drawn as a shape stretched to its size. The rest is made of its own corners. */
type Solid = 'box' | 'cylinder' | 'sphere' | 'cone';
const SOLIDS: Record<Solid, () => Shape> = {
  box,
  cylinder: () =>
    turned([{ y: 0, r: 0, out: 0, up: -1 }, { y: 0, r: 0.5, out: 0, up: -1 }, { y: 0, r: 0.5, out: 1, up: 0 }, { y: 1, r: 0.5, out: 1, up: 0 }, { y: 1, r: 0.5, out: 0, up: 1 }, { y: 1, r: 0, out: 0, up: 1 }]),
  cone: () => turned([{ y: 0, r: 0, out: 0, up: -1 }, { y: 0, r: 0.5, out: 0, up: -1 }, { y: 0, r: 0.5, out: 1 / SLOPE, up: 0.5 / SLOPE }, { y: 1, r: 0, out: 1 / SLOPE, up: 0.5 / SLOPE }]),
  sphere: () =>
    turned(
      Array.from({ length: 33 }, (_, i) => {
        const [sin, cos] = [Math.sin((i / 32) * Math.PI), Math.cos((i / 32) * Math.PI)];
        return { y: 0.5 - 0.5 * cos, r: 0.5 * sin, out: sin, up: -cos };
      }),
    ),
};

// ---------------------------------------------------------------------------
// A scene as one file

const rgb = (hex: string): number[] =>
  [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const isHex = (v: string | undefined): v is string => /^#[0-9a-f]{6}$/i.test(v ?? '');

/** Degrees about x, y and z, as Kubi turns an object: z first. */
function quatOf(degrees: Vec3): Quat {
  const [a, b, c] = degrees.map((d) => (d * Math.PI) / 360);
  const [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return [sa * cb * cc + ca * sb * sc, ca * sb * cc - sa * cb * sc, ca * cb * sc + sa * sb * cc, ca * cb * cc - sa * sb * sc];
}

/** `v` with every texture it names moved along by `by`. */
function retextured<T>(v: T, by: number): T {
  if (Array.isArray(v)) return v.map((x) => retextured(x, by)) as T;
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.entries(v).map(([key, x]) => {
      const inner = retextured(x, by) as { index?: number } | null;
      return [key, /texture$/i.test(key) && typeof inner?.index === 'number' ? { ...inner, index: inner.index + by } : inner];
    }),
  ) as T;
}

interface Placed {
  /** Its nodes, by what they were in its own file, and the ones to begin with. */
  nodes: Node[];
  roots: number[];
  box: Box;
}

function builder() {
  const json = {
    asset: { version: '2.0', generator: 'Lines' }, scene: 0, scenes: [{ nodes: [] as number[] }] as [{ nodes: number[]; extras?: unknown }],
    nodes: [] as Node[], meshes: [] as Mesh[], materials: [] as Material[], accessors: [] as Accessor[], bufferViews: [] as View[],
    images: [] as NonNullable<Gltf['images']>, textures: [] as NonNullable<Gltf['textures']>, samplers: [] as unknown[],
  };
  const extensions = new Set<string>();
  const parts: Buffer[] = [];
  let length = 0;
  const append = (bytes: Buffer): number => {
    const at = length;
    const whole = padded(bytes, 0);
    parts.push(whole);
    length += whole.length;
    return at;
  };
  const push = <T>(list: T[], item: T): number => list.push(item) - 1;

  const accessor = (values: Float32Array | Uint16Array, type: 'VEC3' | 'SCALAR', bounds?: Pick<Accessor, 'min' | 'max'>) => {
    const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength);
    const floats = values instanceof Float32Array;
    const bufferView = push(json.bufferViews, { buffer: 0, byteOffset: append(bytes), byteLength: bytes.length, target: floats ? 34962 : 34963 });
    return push(json.accessors, { bufferView, componentType: floats ? 5126 : 5123, count: values.length / (type === 'VEC3' ? 3 : 1), type, ...bounds });
  };
  const stored = (s: Shape, bounds: Pick<Accessor, 'min' | 'max'>): Pick<Primitive, 'attributes' | 'indices'> => ({
    attributes: { POSITION: accessor(new Float32Array(s.position), 'VEC3', bounds), NORMAL: accessor(new Float32Array(s.normal), 'VEC3') },
    indices: accessor(new Uint16Array(s.index), 'SCALAR'),
  });
  const shapes = new Map<string, Pick<Primitive, 'attributes' | 'indices'>>();
  const colours = new Map<string, number>();
  const dyed = (colour: string): number => {
    if (!colours.has(colour)) {
      // With a trace of shine, as Kubi has them: more of it washes a strong colour out.
      extensions.add('KHR_materials_specular');
      colours.set(colour, push(json.materials, { name: colour, pbrMetallicRoughness: { baseColorFactor: [...rgb(colour), 1], metallicFactor: 0, roughnessFactor: 0.8 }, extensions: { KHR_materials_specular: { specularFactor: 0.2 } } }));
    }
    return colours.get(colour)!;
  };
  const solids = new Map<string, number>();
  /** One mesh for all objects of a shape and a colour. */
  const solid = (kind: Solid, colour: string): number => {
    const key = `${kind} ${colour}`;
    if (!solids.has(key)) {
      if (!shapes.has(kind)) shapes.set(kind, stored(SOLIDS[kind](), { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }));
      solids.set(key, push(json.meshes, { name: kind, primitives: [{ ...shapes.get(kind)!, material: dyed(colour) }] }));
    }
    return solids.get(key)!;
  };
  /** A mesh of its own, for an object nothing else is shaped like. */
  const own = (name: string, shape: Shape, colour: string): number => {
    const axis = (a: number) => shape.position.filter((_, i) => i % 3 === a);
    const bounds = { min: [0, 1, 2].map((a) => Math.min(...axis(a))), max: [0, 1, 2].map((a) => Math.max(...axis(a))) };
    return push(json.meshes, { name, primitives: [{ ...stored(shape, bounds), material: dyed(colour) }] });
  };

  /** Everything of another file but its nodes, which each copy of it has of its own. A tint is over its own colours. */
  const model = (glb: Glb, tint?: string): Placed => {
    const from = glb.json;
    if (from.extensionsRequired?.some((e) => /draco|meshopt/i.test(e))) throw new Error('This model is compressed');
    const base = append(glb.bin);
    const at = { views: json.bufferViews.length, accessors: json.accessors.length, images: json.images.length, samplers: json.samplers.length, textures: json.textures.length, materials: json.materials.length, meshes: json.meshes.length };
    json.bufferViews.push(...(from.bufferViews ?? []).map((v) => ({ ...v, buffer: 0, byteOffset: base + (v.byteOffset ?? 0) })));
    json.accessors.push(
      ...(from.accessors ?? []).map((a) => ({
        ...a,
        ...(a.bufferView !== undefined ? { bufferView: a.bufferView + at.views } : {}),
        ...(a.sparse ? { sparse: { ...a.sparse, indices: { ...a.sparse.indices, bufferView: a.sparse.indices.bufferView + at.views }, values: { ...a.sparse.values, bufferView: a.sparse.values.bufferView + at.views } } } : {}),
      })),
    );
    json.images.push(...(from.images ?? []).map((i) => (i.bufferView !== undefined ? { ...i, bufferView: i.bufferView + at.views } : i)));
    json.samplers.push(...(from.samplers ?? []));
    json.textures.push(
      ...(from.textures ?? []).map((t) => ({
        ...t,
        ...(t.source !== undefined ? { source: t.source + at.images } : {}),
        ...(t.sampler !== undefined ? { sampler: t.sampler + at.samplers } : {}),
        ...(t.extensions ? { extensions: Object.fromEntries(Object.entries(t.extensions).map(([k, x]) => [k, x.source !== undefined ? { ...x, source: x.source + at.images } : x])) } : {}),
      })),
    );
    const over = tint ? [...rgb(tint), 1] : null;
    json.materials.push(
      ...(from.materials ?? []).map((m) => {
        const own = retextured(m, at.textures);
        if (!over) return own;
        const pbr = own.pbrMetallicRoughness ?? {};
        return { ...own, pbrMetallicRoughness: { ...pbr, baseColorFactor: over.map((c, i) => c * (pbr.baseColorFactor?.[i] ?? 1)) } };
      }),
    );
    const moved = (list: Record<string, number>) => Object.fromEntries(Object.entries(list).map(([k, i]) => [k, i + at.accessors]));
    json.meshes.push(
      ...(from.meshes ?? []).map((m) => ({
        ...m,
        primitives: m.primitives.map(({ extensions: _left, ...p }) => ({
          ...p,
          attributes: moved(p.attributes),
          ...(p.indices !== undefined ? { indices: p.indices + at.accessors } : {}),
          ...(p.targets ? { targets: p.targets.map(moved) } : {}),
          ...(p.material !== undefined ? { material: p.material + at.materials } : {}),
        })),
      })),
    );
    for (const e of from.extensionsUsed ?? []) extensions.add(e);
    return {
      nodes: (from.nodes ?? []).map(({ name, mesh, children, matrix, translation, rotation, scale }) => ({
        ...(name ? { name } : {}), ...(mesh !== undefined ? { mesh: mesh + at.meshes } : {}), ...(children ? { children } : {}), ...(matrix ? { matrix } : {}), ...(translation ? { translation } : {}), ...(rotation ? { rotation } : {}), ...(scale ? { scale } : {}),
      })),
      roots: rootsOf(from),
      box: boxOf(glb),
    };
  };
  /** A model's nodes once more, standing on the ground with its middle over the origin. */
  const copy = ({ nodes, roots, box }: Placed): number => {
    const at = json.nodes.length;
    json.nodes.push(...nodes.map((n) => (n.children ? { ...n, children: n.children.map((c) => c + at) } : n)));
    const down: Vec3 = [-(box.min[0] + box.max[0]) / 2, -box.min[1], -(box.min[2] + box.max[2]) / 2];
    return push(json.nodes, { children: roots.map((r) => r + at), ...(down.some((v) => Math.abs(v) > 1e-5) ? { translation: down } : {}) });
  };

  return {
    solid,
    own,
    model,
    copy,
    /** A node that only another one names. */
    part: (node: Node) => push(json.nodes, node),
    /** One more thing in the scene. */
    add: (node: Node) => void json.scenes[0].nodes.push(push(json.nodes, node)),
    done: (extras: unknown): Buffer => {
      json.scenes[0].extras = extras;
      const bin = Buffer.concat(parts);
      const lists = Object.fromEntries(Object.entries(json).filter(([, v]) => !Array.isArray(v) || v.length));
      return writeGlb({ json: { ...(lists as unknown as Gltf), buffers: [{ byteLength: bin.length }], ...(extensions.size ? { extensionsUsed: [...extensions] } : {}) }, bin });
    },
  };
}

/** What a file made here says of how its scene is looked at, for the app's own view of it. */
export interface SceneExtras {
  view: KubiScene['view'];
  camera?: KubiScene['camera'];
  background?: string;
}

/**
 * A scene as one `.glb`: each object a node by its name. `models`: its model files, by the
 * `src` its objects have. Where one is missing stands a box of its size.
 */
export function composeScene(scene: KubiScene, models: ReadonlyMap<string, Glb | null>): Buffer {
  const b = builder();
  const placed = new Map<string, Placed>();
  for (const { name, kind, src = '', color, position, rotation, size, points, width } of scene.objects) {
    // They hold nothing of their own to draw, and only a drawing has them, which is not kept here.
    if (kind === 'group' || kind === 'opening') continue;
    if (points) {
      const colour = isHex(color) ? color.toUpperCase() : '#B8B8B8';
      // Its corners are where they are in the scene, however it is turned.
      if (width) {
        const parts = points.slice(1).map(([x, z], i) => {
          const [px, pz] = points[i];
          return b.part({ translation: [(x + px) / 2, position[1], (z + pz) / 2], rotation: quatOf([0, (Math.atan2(pz - z, x - px) * 180) / Math.PI, 0]), scale: [Math.hypot(x - px, z - pz), size[1], width], mesh: b.solid('box', colour) });
        });
        b.add({ name, children: parts });
      } else if (points.length > 2) b.add({ name, translation: [0, position[1], 0], mesh: b.own(name, prism(points, size[1]), colour) });
      continue;
    }
    const place = { name, translation: position, ...(rotation.some(Boolean) ? { rotation: quatOf(rotation) } : {}) };
    const tint = isHex(color) ? color.toUpperCase() : undefined;
    const glb = kind === 'model' ? models.get(src) : null;
    const key = `${src} ${tint ?? ''}`;
    if (glb && !placed.has(key)) placed.set(key, b.model(glb, tint));
    const own = glb && placed.get(key);
    if (own) {
      // A flat one has no thickness to stretch.
      const scale = size.map((side, axis) => side / Math.max(own.box.max[axis] - own.box.min[axis], 1e-6)) as Vec3;
      b.add({ ...place, scale, children: [b.copy(own)] });
    } else b.add({ ...place, scale: size, mesh: b.solid(kind === 'cylinder' || kind === 'sphere' || kind === 'cone' ? kind : 'box', tint ?? '#B8B8B8') });
  }
  const { view, camera, background } = scene;
  return b.done({ view, ...(camera ? { camera } : {}), ...(background ? { background } : {}) } satisfies SceneExtras);
}
