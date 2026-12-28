/**
 * 3D with three.js: a `.glb` read, lit as Kubi lights a scene, turned by hand and drawn as
 * pictures. A large library that few pages need: this file is only ever read by `import()`
 * (lib/pictures3d.ts, ModelStage).
 */
import {
  Box3,
  DirectionalLight,
  LoadingManager,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** A mild lens, and how much of the picture is filled, both as Kubi has them. */
const FIELD_OF_VIEW = 32;
const FILL = 0.86;
/** From its middle towards who looks at it: over its right front corner. */
const CORNER = new Vector3(0.78, 0.52, 1).normalize();
const UP = new Vector3(0, 1, 0);
/** What a scene stands on in Kubi when nobody has picked a colour. */
const BACKGROUND = '#F3F3F3';

type Triple = [number, number, number];
const isTriple = (v: unknown): v is Triple => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));
/** How a scene of Kubi's is looked at, as its file says (storage/src/gen/glb.ts). Of any other file, nothing. */
function lookOf(extras: Record<string, unknown>): { background: string; camera?: { position: Triple; target: Triple } } {
  const { view, background, camera } = extras as { view?: unknown; background?: unknown; camera?: { position?: unknown; target?: unknown } };
  const { position, target } = camera ?? {};
  return {
    background: typeof background === 'string' && /^#[0-9a-f]{6}$/i.test(background) ? background : BACKGROUND,
    ...(view === 'camera' && isTriple(position) && isTriple(target) ? { camera: { position, target } } : {}),
  };
}

const reasonOf = (err: unknown): string => {
  const said = String((err as Error)?.message ?? err);
  if (/DRACOLoader|MeshoptDecoder/.test(said)) return 'This model is compressed, and Lines cannot unpack it. Export it without compression.';
  if (/KTX2Loader/.test(said)) return 'This model has KTX2 textures, which Lines cannot read. Export it with PNG or JPEG ones.';
  return 'This model could not be read.';
};

async function read(bytes: ArrayBuffer): Promise<{ root: Object3D; box: Box3; points: Vector3[] }> {
  // One file stands by itself: what it points to elsewhere is not fetched.
  const manager = new LoadingManager();
  manager.setURLModifier((url) => (/^(blob:|data:)/.test(url) ? url : 'data:,'));
  const root = await new GLTFLoader(manager)
    // Its textures as `<img>`s: on the server, the page's policy lets none be fetched.
    .register((parser) => {
      parser.textureLoader = new TextureLoader(manager);
      return { name: 'lines-textures' };
    })
    .parseAsync(bytes, '')
    .then((file) => file.scene)
    .catch((err: unknown) => {
      throw new Error(reasonOf(err));
    });
  root.updateMatrixWorld(true);
  const box = new Box3().setFromObject(root);
  const points = pointsOf(root, box.getCenter(new Vector3()));
  // Lines and loose dots are no surface to light.
  if (!points.length) throw new Error('There is nothing in this model to show.');
  return { root, box, points };
}

/** Lets go of all a scene has on the graphics card. */
function release(root: Object3D): void {
  root.traverse((each) => {
    const { geometry, material } = each as Mesh;
    geometry?.dispose();
    for (const m of [material ?? []].flat() as Material[]) {
      for (const value of Object.values(m)) if ((value as Texture | null)?.isTexture) (value as Texture).dispose();
      m.dispose();
    }
  });
}

/** Points all over a model, from its middle: a few thousand, however many it has. */
function pointsOf(root: Object3D, middle: Vector3): Vector3[] {
  const meshes: Mesh[] = [];
  root.traverse((each) => each instanceof Mesh && each.geometry.getAttribute('position') && meshes.push(each));
  const all = meshes.reduce((sum, { geometry }) => sum + geometry.getAttribute('position').count, 0);
  const every = Math.max(1, Math.floor(all / 6000));
  // As a posed one has them, not as its file does.
  return meshes.flatMap((mesh) =>
    Array.from({ length: Math.ceil(mesh.geometry.getAttribute('position').count / every) }, (_, i) => mesh.getVertexPosition(i * every, new Vector3()).applyMatrix4(mesh.matrixWorld).sub(middle)),
  );
}

/** The slope from an eye to the edge of its picture, up and down, short of which everything has to be. */
const EDGE = Math.tan(MathUtils.degToRad(FIELD_OF_VIEW / 2)) * FILL;

/**
 * Where to stand to see these points along `from`, as near as all of them are in the
 * picture and in the middle of it: what to look at, and how far off. What is nearer looks
 * larger, so that is not their own middle. Along each side the eye is as far across and as
 * far back as the two planes through it that touch the outermost points.
 */
function framed(points: Vector3[], from: Vector3, aspect: number): { target: Vector3; back: number } {
  const right = UP.clone().cross(from).normalize();
  const up = from.clone().cross(right);
  const eye = (side: Vector3, slope: number) => {
    let [upper, lower] = [-Infinity, -Infinity];
    for (const p of points) {
      upper = Math.max(upper, p.dot(side) + slope * p.dot(from));
      lower = Math.max(lower, slope * p.dot(from) - p.dot(side));
    }
    return { at: (upper - lower) / 2, back: (upper + lower) / (2 * slope) };
  };
  const [across, along] = [eye(right, EDGE * aspect), eye(up, EDGE)];
  return { target: right.multiplyScalar(across.at).addScaledVector(up, along.at), back: Math.max(across.back, along.back) };
}

/** How far from their middle to stand for all of these points to be in the picture, looking at that. */
function distanceOf(points: Vector3[], from: Vector3, aspect: number): number {
  const right = UP.clone().cross(from).normalize();
  const up = from.clone().cross(right);
  return points.reduce((far, p) => Math.max(far, p.dot(from) + Math.max(Math.abs(p.dot(right)) / aspect, Math.abs(p.dot(up))) / EDGE), 0);
}

/** The model on a canvas, lit and with the shadow it leaves on the ground. */
async function setUp(canvas: HTMLCanvasElement, bytes: ArrayBuffer) {
  const { root, box, points } = await read(bytes);
  const { background, camera: own } = lookOf(root.userData);
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true });
  } catch {
    throw new Error('This browser cannot show 3D.');
  }
  renderer.setClearColor(background);
  // Drawn once: nothing here moves but who looks at it.
  Object.assign(renderer.shadowMap, { enabled: true, autoUpdate: false, needsUpdate: true });

  const space = new Scene();
  const generator = new PMREMGenerator(renderer);
  const room = generator.fromScene(new RoomEnvironment(), 0.04);
  generator.dispose();
  space.environment = room.texture;
  space.environmentIntensity = 0.35;

  const middle = box.getCenter(new Vector3());
  const reach = Math.max(box.getSize(new Vector3()).length() / 2, 0.01);
  const sun = new DirectionalLight(0xffffff, 1.6);
  sun.position.set(middle.x + reach * 2.2, middle.y + reach * 4, middle.z + reach * 2.4);
  sun.target.position.copy(middle);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 5;
  sun.shadow.normalBias = reach * 0.004;
  const side = reach * 1.6;
  Object.assign(sun.shadow.camera, { left: -side, right: side, top: side, bottom: -side, near: reach * 0.5, far: reach * 9 });
  const ground = new Mesh(new PlaneGeometry(), new ShadowMaterial({ opacity: 0.16, depthWrite: false }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(middle.x, box.min.y - reach * 0.001, middle.z);
  ground.scale.setScalar(reach * 12);
  ground.receiveShadow = true;
  root.traverse((each) => {
    if (each instanceof Mesh) each.castShadow = each.receiveShadow = true;
  });
  space.add(root, sun, sun.target, ground);

  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, reach / 200, reach * 60);
  return {
    renderer,
    camera,
    reach,
    /** As it is seen at first: through a scene's own camera, or over its corner. Answers with what is looked at. */
    look(aspect: number): Vector3 {
      const { target, back } = own ? { target: new Vector3(...own.target), back: 0 } : framed(points, CORNER, aspect);
      if (own) camera.position.set(...own.position);
      else camera.position.copy(target.add(middle)).addScaledVector(CORNER, back);
      camera.aspect = aspect;
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      return target;
    },
    /** Once round it in `steps`, all of them from as far as the widest needs. */
    turns(aspect: number, steps: number): (() => void)[] {
      const from = Array.from({ length: steps }, (_, i) => CORNER.clone().applyAxisAngle(UP, (i / steps) * 2 * Math.PI));
      const back = Math.max(...from.map((side) => distanceOf(points, side, aspect)));
      return from.map((side) => () => {
        camera.aspect = aspect;
        camera.position.copy(middle).addScaledVector(side, back);
        camera.lookAt(middle);
        camera.updateProjectionMatrix();
      });
    },
    draw: () => renderer.render(space, camera),
    close(): void {
      release(space);
      room.dispose();
      renderer.dispose();
      // Browsers have about sixteen of them for a page.
      renderer.forceContextLoss();
    },
  };
}

const blobOf = (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('It could not be drawn.'))), type, 0.92));

/** 3D to turn by hand, on a canvas of its own. */
export interface Stage3D {
  /** In CSS pixels. */
  resize(width: number, height: number): void;
  /** Nearer by this much; under 1, further off. */
  zoom(by: number): void;
  /** Back to how it stood at first. */
  reset(): void;
  /** What is seen of it now, `width` pixels wide. */
  picture(width: number): Promise<Blob>;
  close(): void;
}

/** `onTurned`: whether it no longer stands as it did at first. */
export async function openStage(canvas: HTMLCanvasElement, bytes: ArrayBuffer, onTurned: (turned: boolean) => void): Promise<Stage3D> {
  const scene = await setUp(canvas, bytes);
  const { renderer, camera, reach } = scene;
  const size = { width: 1, height: 1 };
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.zoomToCursor = true;
  controls.minDistance = reach / 20;
  controls.maxDistance = reach * 20;

  // A frame is drawn when something moved, and while it still does.
  let frame = 0;
  const draw = () => {
    frame = 0;
    controls.update();
    scene.draw();
  };
  const ask = () => {
    frame ||= requestAnimationFrame(draw);
  };
  let turned = false;
  const turn = (on: boolean) => {
    turned = on;
    onTurned(on);
  };
  const rest = () => {
    controls.target.copy(scene.look(size.width / size.height));
    controls.update();
    ask();
  };
  controls.addEventListener('change', ask);
  controls.addEventListener('start', () => turn(true));
  const stage: Stage3D = {
    resize(width, height) {
      Object.assign(size, { width, height });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      if (turned) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        ask();
      } else rest();
      // At once: a canvas that changed its size is empty.
      scene.draw();
    },
    zoom(by) {
      turn(true);
      camera.position.sub(controls.target).multiplyScalar(1 / by).clampLength(controls.minDistance, controls.maxDistance).add(controls.target);
      ask();
    },
    reset() {
      turn(false);
      rest();
    },
    picture(width) {
      renderer.setPixelRatio(1);
      renderer.setSize(width, Math.round((width * size.height) / size.width), false);
      scene.draw();
      // Taken before this returns: the canvas may be gone right after.
      const taken = blobOf(canvas, 'image/webp');
      stage.resize(size.width, size.height);
      return taken;
    },
    close() {
      cancelAnimationFrame(frame);
      controls.dispose();
      scene.close();
    },
  };
  return stage;
}

/** Of the picture it is at rest, and of each of those once round it. */
const STILL = { width: 1600, height: 1200 };
const STEP = { width: 400, height: 300 };
/** So many across, and as many down. */
const COLUMNS = 6;

/** The pictures the library keeps of 3D: how it stands at rest, and once round it, all of those on one sheet. */
export async function photograph(bytes: ArrayBuffer): Promise<{ front: Blob; around: Blob; columns: number }> {
  const canvas = document.createElement('canvas');
  const scene = await setUp(canvas, bytes);
  const { renderer } = scene;
  try {
    renderer.setSize(STILL.width, STILL.height, false);
    scene.look(STILL.width / STILL.height);
    scene.draw();
    const front = await blobOf(canvas, 'image/webp');

    const sheet = Object.assign(document.createElement('canvas'), { width: STEP.width * COLUMNS, height: STEP.height * COLUMNS });
    const paper = sheet.getContext('2d')!;
    // Twice as large, and made small on the sheet: its edges are smooth.
    renderer.setSize(STEP.width * 2, STEP.height * 2, false);
    for (const [i, turn] of scene.turns(STEP.width / STEP.height, COLUMNS ** 2).entries()) {
      turn();
      scene.draw();
      paper.drawImage(canvas, (i % COLUMNS) * STEP.width, Math.floor(i / COLUMNS) * STEP.height, STEP.width, STEP.height);
      // The page goes on meanwhile.
      await new Promise((resolve) => setTimeout(resolve));
    }
    return { front, around: await blobOf(sheet, 'image/jpeg'), columns: COLUMNS };
  } finally {
    scene.close();
  }
}
