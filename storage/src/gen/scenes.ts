import { createHash } from 'node:crypto';
import path from 'node:path';
import type { GenJob, Prisma, PrismaClient } from '@prisma/client';
import { KUBI_SCENE_MODEL, type AssetScene, type GenView } from '../../../shared/genAi.ts';
import { isSceneLit, narrowScene, type KubiScene } from '../../../shared/kubiDesign.ts';
import { DRAWN, GenRefusal, scrubKey, type AssetLibrary, type AssetRow } from './assets.ts';
import type { AssetFiles } from './files.ts';
import { createFolders } from './folders.ts';
import { composeScene, readGlb, type Glb } from './glb.ts';
import { download, stillsOf, turnOf } from './media.ts';
import { tidy } from './names.ts';

/**
 * 3D in the library. A scene the agent builds in Kubi is kept as one `.glb` that stands by
 * itself, and beside it what it was put together from, so Kubi can take it up again as it was.
 *
 * It is one asset, kept up to date with the scene for as long as the agent is at it. Later
 * on, once a model file is no longer in the scene, the asset that has it stays as it is and
 * the scene goes on as another: such a file is what took the work. It has a row among the
 * runs, as what a model made has, which says what session it is from; nothing ever runs it.
 *
 * Storage has no eyes for 3D: its first picture is Kubi's, the others a browser draws.
 */

/** Different model files in one scene, and all of them together, at most. Kubi keeps none over 16 MB. */
const MODELS_MAX = 40;
const MODELS_BYTES = 64 * 1024 * 1024;
const NAME_MAX = 120;

const hash = (of: string | Buffer, length = 16) => createHash('sha256').update(of).digest('hex').slice(0, length);
const text = (v: unknown, max: number): string => (typeof v === 'string' && v.length <= max ? v : '');

const beside = (r2Key: string) => r2Key.replace(/\.\w+$/, '');
/** What goes with the picture called `DRAWN`. */
const SMALL = '.small.webp';
/** The scene as Kubi has it, but that the `src` of a model is the hash of its file. */
const sceneKey = (r2Key: string) => `${beside(r2Key)}.scene.json`;
/** The scene from four sides, as Kubi drew it. */
const sidesKey = (r2Key: string) => `${beside(r2Key)}.sides.png`;
const modelKey = (userId: string, model: string) => `assets/${encodeURIComponent(userId)}/models/${model}.glb`;
/** All there is of one version of a scene. */
const versionOf = (r2Key: string) => ['.glb', '.scene.json', '.sides.png', '.poster.webp', '.thumb.webp', DRAWN, SMALL, '.scrub.mp4'].map((end) => beside(r2Key) + end);

const isScene = (a: { job: GenJob | null }): boolean => a.job?.modelSlug === KUBI_SCENE_MODEL;
/** What a scene's row says beyond any other's: the files in it, and in which turn of the session it was last changed. */
const stateOf = (job: GenJob | null | undefined) => (job?.settings ?? {}) as { models?: string[]; turn?: string };

/** Kubi draws a scene on a sheet of two by two, a line of words over each; first as it is seen in the design. One with light has a third row, in it. */
const SHEET_WORDS = 24;
async function firstOf(sheet: Buffer, rows: number) {
  const { default: sharp } = await import('sharp');
  const { width = 0, height = 0 } = await sharp(sheet).metadata();
  return stillsOf(sheet, { top: SHEET_WORDS, width: Math.floor(width / 2), height: Math.floor(height / rows) - SHEET_WORDS });
}

export function createScenes({ prisma, files, library, fetch: doFetch }: { prisma: PrismaClient; files: AssetFiles; library: Pick<AssetLibrary, 'row'>; fetch?: typeof fetch }) {
  const folders = createFolders(prisma);
  const find = async (userId: string, id: string): Promise<AssetRow> => {
    const a = await library.row(userId, id);
    if (a.kind !== '3d') throw new GenRefusal(400, `${a.name} is not 3D`);
    return a;
  };
  return {
    /** Keeps a scene as it is now. Answers with its asset's id. */
    async keep(userId: string, raw: { project?: unknown; node?: unknown; name?: unknown; scene?: unknown; picture?: unknown; turn?: unknown; session?: { id?: unknown; name?: unknown } }): Promise<string> {
      const [project, node, turn] = [text(raw.project, 200), text(raw.node, 200), text(raw.turn, 100)];
      const scene = narrowScene(raw.scene);
      if (!project || !node || !scene?.objects.length) throw new GenRefusal(400, 'That is not a 3D scene');
      const name = tidy(raw.name, NAME_MAX) || '3D scene';
      const session = { id: text(raw.session?.id, 200) || null, name: tidy(raw.session?.name, NAME_MAX) };

      const sources = [...new Set(scene.objects.flatMap((o) => (o.src ? [o.src] : [])))];
      if (sources.length > MODELS_MAX) throw new GenRefusal(413, `It has over ${MODELS_MAX} different models`);
      const models = new Map<string, { key: string; body: Buffer; glb: Glb }>();
      let left = MODELS_BYTES;
      for (const src of sources) {
        const body = await download(src, doFetch, left).catch((err: Error) => {
          throw new GenRefusal(502, `One of its models could not be read: ${err.message}`);
        });
        left -= body.length;
        models.set(src, { key: hash(body), body, glb: readGlb(body) });
      }
      const keys = [...new Set([...models.values()].map((m) => m.key))];

      const base = `scene-${hash(`${userId}\n${project}\n${node}`, 32)}`;
      const last = await prisma.asset.findFirst({ where: { userId, id: { startsWith: `${base}-` } }, include: { job: true }, orderBy: { createdAt: 'desc' } });
      const had = stateOf(last?.job);
      const same = (turn && had.turn === turn) || !had.models?.some((key) => !keys.includes(key));
      const goesOn = last && !last.deletedAt && same ? last : null;
      const id = goesOn?.id ?? `${base}-${last ? Number(last.id.slice(base.length + 1)) + 1 : 1}`;

      const body = composeScene(scene, new Map([...models].map(([src, m]) => [src, m.glb])));
      // By what is in it: an address is kept by whoever has read it once.
      const r2Key = `assets/${encodeURIComponent(userId)}/${id}.${hash(body)}.glb`;
      const kept: KubiScene = { ...scene, objects: scene.objects.map((o) => (o.src ? { ...o, src: models.get(o.src)!.key } : o)) };
      const sheet = Buffer.from(text(raw.picture, 8_000_000), 'base64');
      const stills = sheet.length ? await firstOf(sheet, isSceneLit(scene) ? 3 : 2) : null;
      const [posterKey, thumbKey] = stills ? [`${beside(r2Key)}.poster.webp`, `${beside(r2Key)}.thumb.webp`] : [null, null];
      await Promise.all([
        files.put(r2Key, body, 'model/gltf-binary'),
        files.put(sceneKey(r2Key), Buffer.from(JSON.stringify(kept)), 'application/json'),
        ...[...models.values()].flatMap((m) => (had.models?.includes(m.key) ? [] : [files.put(modelKey(userId, m.key), m.body, 'model/gltf-binary')])),
        ...(stills ? [files.put(sidesKey(r2Key), sheet, 'image/png'), files.put(posterKey!, stills.poster, 'image/webp'), files.put(thumbKey!, stills.thumb, 'image/webp')] : []),
      ]);

      const now = new Date();
      const file = { r2Key, posterKey, thumbKey, mime: 'model/gltf-binary', bytes: body.length, width: stills?.width ?? null, height: stills?.height ?? null, createdAt: now };
      const view: GenView = { title: name, kind: 'image', makes: 'image', model: 'Kubi', makerId: 'kubi', maker: 'Kubi', brief: '', settings: [], count: 1, ratio: null, seconds: 0, ...(session.name ? { session: session.name } : {}) };
      const settings: Prisma.InputJsonObject = { models: keys, ...(turn ? { turn } : {}) };
      if (goesOn) {
        const before = goesOn.job!.view as unknown as GenView;
        await prisma.$transaction([
          // One the user has given a name keeps it.
          prisma.asset.update({ where: { id }, data: { ...file, ...(goesOn.name === before.title ? { name } : {}) } }),
          prisma.genJob.update({ where: { id: goesOn.jobId! }, data: { settings, view: { ...before, title: name } as unknown as Prisma.InputJsonValue } }),
        ]);
        // An agent changes a scene many times over: the version before is nobody's any more.
        if (goesOn.r2Key !== r2Key) await files.remove(versionOf(goesOn.r2Key)).catch((err: Error) => console.warn('[storage] an old 3D scene was not removed:', err.message));
        return id;
      }
      const job = await prisma.genJob.create({
        data: {
          id, userId, clientKey: id, sessionId: session.id, provider: 'kubi', modelSlug: KUBI_SCENE_MODEL, prompt: '', settings, count: 1, refs: [], view: view as unknown as Prisma.InputJsonValue,
          status: 'succeeded', estimateUsd: 0, actualUsd: 0, finishedAt: now,
        },
      });
      const folderId = await folders.forJob({ ...job, prompt: name });
      await prisma.asset.create({ data: { id, userId, folderId, jobId: id, kind: '3d', name, costUsd: 0, ...file } });
      return id;
    },

    /** Taken apart: a scene as it was, or a file somebody brought in as the one model it is. */
    async parts(userId: string, id: string): Promise<AssetScene> {
      const a = await find(userId, id);
      if (!isScene(a)) return { name: a.name, scene: null, models: { whole: await files.url(a.r2Key) } };
      const scene = JSON.parse((await files.get(sceneKey(a.r2Key))).toString('utf8')) as KubiScene;
      const keys = [...new Set(scene.objects.flatMap((o) => (o.src ? [o.src] : [])))];
      return { name: a.name, scene, models: Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await files.url(modelKey(userId, key))]))) };
    },

    /** The picture Kubi made of a scene from four sides; null for anything else. */
    async sides(userId: string, id: string): Promise<Buffer | null> {
      const a = await library.row(userId, id);
      return isScene(a) && a.posterKey ? files.get(sidesKey(a.r2Key)) : null;
    },

    /**
     * A picture a browser drew from the file: first once round it (`around`: `columns` of them across, and as many
     * down), then how it stands at rest. `file`: the name of the one it drew, which a change may have replaced.
     */
    async drawn(userId: string, id: string, body: Buffer, raw: { as?: string; file?: string; columns?: string }): Promise<void> {
      const a = await find(userId, id);
      if (raw.file !== path.basename(a.r2Key)) throw new GenRefusal(409, 'It has changed since');
      if (raw.as === 'around') {
        const columns = Number(raw.columns);
        const turn = Number.isInteger(columns) && columns > 1 && columns <= 12 ? await turnOf(body, columns) : undefined;
        if (!turn) throw new GenRefusal(422, 'It could not be drawn');
        return files.put(scrubKey(a.r2Key), turn, 'video/mp4');
      }
      const stills = await stillsOf(body);
      const [posterKey, thumbKey] = [beside(a.r2Key) + DRAWN, beside(a.r2Key) + SMALL];
      await Promise.all([files.put(posterKey, stills.poster, 'image/webp'), files.put(thumbKey, stills.thumb, 'image/webp')]);
      // Only while it is still that file's.
      await prisma.asset.updateMany({ where: { id: a.id, r2Key: a.r2Key }, data: { posterKey, thumbKey, width: stills.width, height: stills.height } });
    },
  };
}
export type Scenes = ReturnType<typeof createScenes>;
