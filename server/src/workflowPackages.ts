// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import fs from 'node:fs/promises';
import { lstatSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { zipSync } from 'fflate';
import {
  HASH,
  STUDIO_AUTO_DURATION,
  STUDIO_AUTO_MAX,
  STUDIO_AUTO_MIN,
  STUDIO_DURATION_INPUT,
  STUDIO_ID,
  checkPins,
  isStudio,
  VIDEO_FORMATS,
  type PackageFiles,
  type PackageAction,
  type WorkflowPackage,
  type RunArtifact,
  type VideoFormat,
  type FileRequestParams,
  type PackageRun,
  type SessionMeta,
  type StudioOutline,
} from '@lines/shared';
import { STUDIO_PITCH_PROMPT, STUDIO_PREVIEW_PROMPT, studioPackage } from './studioCompatibility.ts';
import { pinFiles, sha256 } from '../../shared/packageIntegrity.ts';
import { canonicalize } from './syncSignature.ts';
import type { StorageSyncClient } from './sync.ts';
import { executeTool, type ToolInput } from './packageTools.ts';
import { editableSource, parseScene, parseSceneResponse, renderFilm } from './videoStudio.ts';
import {
  MAX_SCENE_CHARS,
  parseTimeline,
  reviewRevision,
  similarStaging,
  studioOutline,
  usesPaperTools,
} from './studioTimeline.ts';

type PackageSync = Pick<StorageSyncClient, 'putPackage' | 'getPackage'>;
export interface PackageContext {
  root: string;
  owner: string;
  sync?: PackageSync;
}
function packageFile(ctx: PackageContext, owner: string, digest: string) {
  if (!HASH.test(digest) || !owner) throw Error('Missing package pin.');
  return path.join(ctx.root, 'workflow-packages', sha256(owner), digest + '.json');
}
async function cache(file: string, files: PackageFiles) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID();
  await fs.writeFile(temp, JSON.stringify(files), { mode: 0o600, flag: 'wx' });
  await fs.rename(temp, file);
}
export async function registerPackage(ctx: PackageContext, files: PackageFiles) {
  const pin = pinFiles(ctx.owner, files);
  await ctx.sync?.putPackage(pin.digest, files);
  await cache(packageFile(ctx, ctx.owner, pin.digest), files);
  return pin;
}
async function readPackage(ctx: PackageContext, owner: string, digest: string) {
  const file = packageFile(ctx, owner, digest);
  let files: PackageFiles;
  try {
    files = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    if (!ctx.sync) throw Error('Package is unavailable on this machine.');
    files = await ctx.sync.getPackage(owner, digest);
    if (pinFiles(owner, files).digest !== digest) throw Error('Downloaded package failed integrity checks.');
    await cache(file, files);
  }
  const pin = pinFiles(owner, files);
  if (pin.digest !== digest)
    throw Error('Cached package failed integrity checks. Import the original folder again.');
  return { pin, files };
}
export async function packageRequest(ctx: PackageContext, params: FileRequestParams) {
  try {
    if (params.packageFiles) return { status: 200, body: await registerPackage(ctx, params.packageFiles) };
    const { files } = await readPackage(ctx, params.packageOwner ?? ctx.owner, params.packageDigest ?? '');
    return { status: 200, body: files };
  } catch (e) {
    return { status: 400, body: { error: e instanceof Error ? e.message : 'Cannot load package.' } };
  }
}
// Saved workflows and in-flight snapshots retain the original built-in manifest.
// Match it in full, including its tool entries, owner and file hash.
const originalStudioDigest = '183862610fcf43a85a6dc3103ba6ffff28bf64de0fc04453e4f0a6170ab0af9a';
const soloStudioDigest = '3be484dc1a2276b8a441fa9443b8ca39760effd95f67ea448231855c9c99fafb';
const timelineStudioDigest = '20e4337c6a46e91a4a51f8f4662b9f8dcb4a8b84546ba7e6b36ff76559548178';
const oldStudioPins = [
  ['1.0.0', originalStudioDigest],
  ['1.0.1', soloStudioDigest],
  ['1.1.0', timelineStudioDigest],
];
const studioPins = new Set([
  canonicalize(studioPackage),
  ...oldStudioPins.map(([version, digest]) =>
    canonicalize({ ...studioPackage, version, digest, files: { 'studio.mjs': digest } }),
  ),
]);

// Match only verbatim factory prompts from 1.0.0, 1.0.1 and 1.1.0. Never
// rewrite a saved definition, its signature or an author's edits.
const legacyPitchTemplates = new Set([
  'b5a5bb1a2cbed3fee7e6f73f2129503ec50a5142cb74373ac050991ab4a1553f',
  '50b703472f001d764801983eb6525ed557d0d5e1234d01c60dada0476ef9792d',
  '390f6af5c9d67b460037564816b05e6729a1c2c85b40e9bdbf2dfa6aea2dc138',
  'e87b160b44235a7b1b3fb8396f4693e55666b9199884b6fb5aa672b87cb1b34d',
]);
const legacyPreviewTemplates = new Set([
  '4f9f30034b97068ef4105bc1e217e4e4e1b81a5bb4d04a122769b2dff4ab3a5c',
  'f2c3a63309c182da0413cc03e1ac2ecffab52b666867698f74248a942abb3271',
  '293c8410b54af0b642238e172b90605b5f3a377803973b851a7960bf595f3522',
  '1bc6c5ec9487c84228cc7384e2e05b9e409f7474d31472c975a32d0793833820',
]);
export function studioPitchTemplate(template: string) {
  return legacyPitchTemplates.has(sha256(template)) ? STUDIO_PITCH_PROMPT : template;
}
export function studioPreviewTemplate(template: string) {
  return legacyPreviewTemplates.has(sha256(template)) ? STUDIO_PREVIEW_PROMPT : template;
}

export function checkTool(pins: WorkflowPackage[], action?: PackageAction) {
  checkPins(pins);
  for (const p of pins) {
    if (p.id === STUDIO_ID && !studioPins.has(canonicalize(p))) throw Error('Incorrect Video Studio pin.');
  }
  if (!action) return;
  if (
    !['run', 'transform'].includes(action.mode) ||
    !pins.find((p) => p.id === action.packageId)?.tools.some((t) => t.name === action.tool)
  ) {
    throw Error('Select a tool from an attached package.');
  }
}
function artifactPath(root: string, id: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw Error('Invalid artifact id.');
  return path.join(root, 'workflow-artifacts', id);
}
/** Newest first, from this owner's sessions on this bridge. Bound synchronous
 * reads and keep only de-identified staging, even when a preview is mid-edit. */
export function recentStudioFilms(root: string, current: SessionMeta, sessions: SessionMeta[]) {
  const history: StudioOutline[] = [];
  let checked = 0;
  for (const session of sessions) {
    if (history.length >= 3 || checked >= 10) break;
    if (session.id === current.id || session.readOnly || session.cwd !== current.cwd) continue;
    const def = session.workflow?.def;
    const run = session.workflow?.packageRun;
    const id = run?.preview ?? run?.studioRevision?.base;
    if (!id || !isStudio(def) || def?.untrusted) continue;
    checked++;
    try {
      const file = artifactPath(root, id);
      const info = lstatSync(file);
      if (!info.isFile() || info.size > MAX_SCENE_CHARS * 4) continue;
      const outline = studioOutline(parseScene(readFileSync(file, 'utf8')));
      if (!history.some((other) => similarStaging(other, outline))) history.push(outline);
    } catch {
      // Old, missing or remote artifacts should never prevent a new pitch.
    }
  }
  return history;
}

/** Only the local, validated scene is revision context. Never read an MP4 or execute the source ZIP. */
export function priorScene(root: string, run: PackageRun) {
  if (!run.studioRevision?.base) return;
  try {
    return parseScene(readFileSync(artifactPath(root, run.studioRevision.base), 'utf8'));
  } catch {
    throw Error('The previous scene is unavailable on this bridge. Open the rendering bridge to revise it.');
  }
}

export function studioDraft(root: string, run: PackageRun, response: string) {
  const { scene: draft, repaired } = parseSceneResponse(response);
  const revision = run.studioRevision;
  // Apply the factory look before review and hashing, never on a stored preview.
  const scene =
    revision?.directed && revision.finish && 'shots' in draft && !draft.finish
      ? parseTimeline({ ...draft, finish: revision.finish })
      : draft;
  const previous = priorScene(root, run);
  let changes = reviewRevision(previous, scene, run.studioRevision?.needs ?? []);
  const seconds = run.inputs?.[STUDIO_DURATION_INPUT]?.[0];
  if (seconds && scene.seconds !== Number(seconds))
    throw Error(`Use exactly ${seconds} seconds. Retime the shots, keyframes and audio together.`);
  if (run.studioRevision?.directed) {
    if (!('shots' in scene) || !scene.shots.some((shot) => shot.layers.some((l) => l.kind === 'robot')))
      throw Error('Direct a new Desk Crew timeline with shots and at least one cut-paper robot.');
    if (!seconds && (scene.seconds < STUDIO_AUTO_MIN || scene.seconds > STUDIO_AUTO_MAX))
      throw Error(`Use ${STUDIO_AUTO_DURATION} seconds or request a specific duration in chat.`);
    if (!previous && run.studioHistory?.length) {
      const outline = studioOutline(scene);
      if (run.studioHistory.some((other) => similarStaging(other, outline)))
        changes =
          'Similar staging to a recent project video. Ask for a new direction to change the storyboard.';
    }
  }
  if (repaired)
    changes = [changes, 'Converted written numbers to digits in the scene data.'].filter(Boolean).join(' ');
  return { scene, changes };
}
export async function readArtifact(root: string, { rel, offset = 0 }: FileRequestParams) {
  if (!rel || !Number.isSafeInteger(offset) || offset < 0) return { status: 400 };
  try {
    const file = await fs.open(artifactPath(root, rel), 'r');
    try {
      const { size } = await file.stat();
      if (offset > size) return { status: 416 };
      const { buffer, bytesRead } = await file.read(
        Buffer.alloc(Math.min(size - offset, 768 * 1024)),
        0,
        Math.min(size - offset, 768 * 1024),
        offset,
      );
      return { status: 200, body: { size, data: buffer.subarray(0, bytesRead).toString('base64') } };
    } finally {
      await file.close();
    }
  } catch {
    return { status: 404 };
  }
}

interface Job {
  pin: WorkflowPackage;
  action: PackageAction;
  input: ToolInput;
  step: number;
  run: PackageRun;
  signal: AbortSignal;
  status: (message: string) => void;
  approve: () => Promise<void>;
}
export async function runPackage(ctx: PackageContext, job: Job) {
  const { pin, action, input, step, run, signal, status, approve } = job;
  checkTool([pin], action);
  const tool = pin.tools.find((t) => t.name === action.tool)!;
  const revision =
    1 + Math.max(0, ...(run.artifacts ?? []).filter((a) => a.step === step).map((a) => a.revision));
  const artifacts: RunArtifact[] = [];
  const created: string[] = [];
  const write = async (data: Buffer) => {
    signal.throwIfAborted();
    const id = randomUUID();
    const file = artifactPath(ctx.root, id);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(file, data, { flag: 'wx', mode: 0o600 });
    created.push(file);
    return id;
  };
  const emit = async (name: string, kind: RunArtifact['kind'], data: Buffer) => {
    artifacts.push({ id: await write(data), size: data.length, name, kind, revision, step });
  };
  try {
    let text: string;
    let preview: string | undefined;
    if (pin.id === STUDIO_ID) {
      const draft = action.tool === 'preview';
      const formats = input.inputs[STUDIO_ID + '.formats'] as VideoFormat[];
      if (!formats?.length || formats.some((f) => !VIDEO_FORMATS.includes(f)))
        throw Error('Choose a video format.');
      if (!draft && (!run.preview || run.approved !== run.preview))
        throw Error('Approve a preview before rendering.');
      const { scene, changes } = draft
        ? studioDraft(ctx.root, run, input.response)
        : {
            scene: parseScene(await fs.readFile(artifactPath(ctx.root, run.preview!), 'utf8')),
            changes: undefined,
          };
      const frozen = JSON.stringify(scene);
      // Prior renderers also served older snapshots. Match the exact scene,
      // formats and renderer that could have produced the approved preview.
      const identity = (digest: string) => sha256(canonicalize({ frozen, formats, digest }));
      const timelineApproval =
        oldStudioPins.some(([, digest]) => digest === pin.digest) &&
        run.sceneHash === identity(timelineStudioDigest) &&
        !usesPaperTools(scene);
      const legacyApproval =
        !('shots' in scene) &&
        (([soloStudioDigest, originalStudioDigest].includes(pin.digest) &&
          run.sceneHash === identity(soloStudioDigest)) ||
          (scene.partner &&
            pin.digest === originalStudioDigest &&
            run.sceneHash === identity(originalStudioDigest)));
      if (!draft && run.sceneHash !== identity(studioPackage.digest) && !legacyApproval && !timelineApproval)
        throw Error('The preview changed. Review it again before rendering.');
      const bundle: Record<string, Uint8Array> = {};
      const prefix =
        'Desk-Crew-r' +
        (draft
          ? revision
          : (run.artifacts?.find((a) => a.kind === 'source' && a.id === run.source)?.revision ?? revision));
      for (const format of formats) {
        const name = prefix + '-' + format + (draft ? '-preview' : '') + '.mp4';
        const bytes = await renderFilm(scene, format, draft, signal, status);
        await emit(name, draft ? 'preview' : 'master', bytes);
        if (changes) artifacts.at(-1)!.changes = changes;
        bundle[name] = bytes;
      }
      if (draft) {
        await emit(prefix + '-source.zip', 'source', Buffer.from(await editableSource(scene, formats)));
        preview = await write(Buffer.from(frozen));
        run.sceneHash = identity(studioPackage.digest);
        run.source = artifacts.at(-1)!.id;
      } else {
        bundle[prefix + '-source.zip'] = await fs.readFile(artifactPath(ctx.root, run.source!));
      }
      await emit(
        prefix + (draft ? '-previews' : '-all') + '.zip',
        'bundle',
        Buffer.from(zipSync(bundle, { level: 0 })),
      );
      text = [
        draft ? 'Previews ready for review' : 'Masters ready',
        scene.seconds + 's',
        formats.join(', '),
      ].join(' · ');
    } else {
      status('Checking ' + pin.id + ' ' + pin.version);
      const pkg = await readPackage(ctx, pin.ownerId, pin.digest);
      if (canonicalize(pkg.pin) !== canonicalize(pin))
        throw Error('The signed manifest does not match the stored package.');
      status('Running ' + pin.id + ' / ' + tool.name);
      const output = await executeTool(tool, pkg.files, input, signal, approve);
      text = output.text;
      for (const [name, base64] of Object.entries(output.files ?? {}))
        await emit(name, 'file', Buffer.from(base64, 'base64'));
    }
    signal.throwIfAborted();
    return { artifacts, preview, text };
  } catch (e) {
    await Promise.allSettled(created.map((file) => fs.unlink(file)));
    throw e;
  }
}
