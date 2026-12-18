// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { zipSync, strToU8 } from 'fflate';
import { VIDEO_FORMATS, type VideoFormat } from '@lines/shared';
import { STUDIO_DIGEST, WEATHER_SCENE } from './studioCompatibility.ts';
import { provisionEncoder } from './packageRuntime.ts';
import { MAX_SCENE_CHARS, parseTimeline, stageGuide, type Film } from './studioTimeline.ts';

const smallNumbers =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

// Only an unquoted, whole value can be a written number. Consume JSON strings
// (including escaped quotes) intact so a caption can contain arbitrary examples.
function normalizeNumberWords(source: string) {
  return source.replace(
    /"(?:\\.|[^"\\])*"|([:[,]\s*)([a-z]+(?:[ -][a-z]+)?)(?=\s*[,\]}])/gi,
    (token, prefix, word) => {
      if (!word) return token;
      const [first, second] = word.toLowerCase().split(/[ -]/);
      const n = smallNumbers.indexOf(first);
      if (n >= 0 && !second) return prefix + n;
      const decade = tens.indexOf(first);
      const unit = second ? smallNumbers.indexOf(second) : 0;
      if (decade < 0 || (second && (unit < 1 || unit > 9))) return token;
      return prefix + ((decade + 2) * 10 + unit);
    },
  );
}

/** Frozen artifacts always require strict JSON, including when checking approval. */
export function parseScene(text: string): Film {
  return readScene(text, false).scene;
}

export function parseSceneResponse(text: string) {
  return readScene(text, true);
}

function readScene(text: string, fromAgent: boolean) {
  if (text.length > MAX_SCENE_CHARS) throw Error('Scene is too long.');
  let draft: Record<string, unknown>;
  let repaired = false;
  // Keep commentary in the transcript. Only a single standalone JSON object
  // (optionally fenced) is eligible to reach the renderer.
  const raw = text.trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  const prefix = raw.slice(0, start);
  const suffix = raw.slice(end + 1).trim();
  try {
    if (start < 0 || end <= start) throw Error();
    if (/(?:^|\n)[ \t]*\x60{3}(?:json)?$/i.test(prefix.trimEnd())) {
      if (!/^\x60{3}(?:\r?\n|$)/.test(suffix)) throw Error();
    } else if (suffix || (prefix && !/[:\n][ \t]*$/.test(prefix))) throw Error();
    const source = raw.slice(start, end + 1);
    try {
      draft = JSON.parse(source);
    } catch (error) {
      if (!fromAgent) throw error;
      const normalized = normalizeNumberWords(source);
      if (normalized === source) throw error;
      draft = JSON.parse(normalized);
      repaired = true;
    }
  } catch {
    const reason = start < 0 && raw ? ' ' + raw.slice(0, 320) : '';
    throw Error('Expected a complete JSON scene. Retry to request a corrected timeline.' + reason);
  }
  return { scene: validateScene(draft), repaired };
}

function validateScene(draft: Record<string, unknown>): Film {
  if (typeof draft.unsupported === 'string')
    throw Error('Cannot render this request. ' + draft.unsupported.slice(0, 320));
  if (Object.hasOwn(draft, 'shots')) return parseTimeline(draft);
  const unknown = Object.keys(draft).find((key) => !Object.hasOwn(WEATHER_SCENE, key));
  if (unknown) throw Error('Unsupported scene field "' + unknown.slice(0, 60) + '". Use the shots timeline.');
  const scene = { ...WEATHER_SCENE };
  for (const [key, example] of Object.entries(scene)) {
    // A single brand has no partner. Never inherit Kubi from the example.
    const value = draft?.[key] ?? (key === 'partner' ? '' : undefined);
    const valid = Array.isArray(example)
      ? Array.isArray(value) &&
        value.length === 3 &&
        value.every((x) => typeof x === 'string' && x.trim() && x.length <= 14)
      : typeof example === 'number'
        ? typeof value === 'number' && Number.isInteger(value)
        : typeof value === 'string' &&
          (key === 'partner' || value.trim()) &&
          value.length <= (key === 'footer' ? 64 : 36) &&
          !/[\u0000-\u001f]/.test(value);
    if (!valid) throw Error('Missing or invalid scene field "' + key + '". Ask for a revised scene.');
    Object.assign(scene, { [key]: value });
  }
  if (
    ![scene.background, scene.accent].every((v) => /^#[0-9a-f]{6}$/i.test(v)) ||
    scene.seconds < 15 ||
    scene.seconds > 20 ||
    Math.abs(scene.transpose) > 6 ||
    !['drift', 'march', 'bounce'].includes(scene.rhythm) ||
    !['record', 'flower', 'weather', 'symbol'].includes(scene.motif) ||
    scene.symbol.length > 3
  ) {
    throw Error('Invalid scene duration, colors, motif or score.');
  }
  scene.partner = scene.partner.trim();
  if (!scene.partner) {
    if (scene.footer === WEATHER_SCENE.footer) scene.footer = scene.brand + '   /   Concept preview';
    if (scene.design === WEATHER_SCENE.design) scene.design = 'You design it.';
  }
  if (scene.brand.toLowerCase() === 'lines' && scene.partner.toLowerCase() === 'kubi')
    scene.footer = WEATHER_SCENE.footer;
  return scene;
}

function worker(data: object, signal: AbortSignal, progress: (percent: number) => void) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const task = new Worker(new URL('./studioWorker.cjs', import.meta.url), {
      workerData: data,
      execArgv: [],
    });
    const abort = () => {
      void task.terminate();
    };
    signal.addEventListener('abort', abort, { once: true });
    task.on('message', progress);
    let error: unknown;
    task.once('error', (e) => {
      error = e;
    });
    task.once('exit', (code) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted || error || code) reject(signal.reason ?? error ?? Error('Renderer exited ' + code));
      else resolve();
    });
  });
}
function encode(encoder: string, dir: string, args: string[], signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const p = spawn(encoder, args, {
      cwd: dir,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      signal,
    });
    let message = '';
    p.stderr.on('data', (data) => {
      message = (message + data).slice(-600);
    });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(Error('Encoding failed. ' + message))));
  });
}
export function encoderArgs(preview: boolean) {
  return [
    '-loglevel',
    'error',
    '-framerate',
    '12',
    '-i',
    'frame%04d.png',
    '-f',
    'f32le',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-i',
    'sound.f32',
    '-vf',
    'fps=' + (preview ? 12 : 60) + ',format=yuv420p',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-threads',
    '3',
    '-crf',
    preview ? '23' : '18',
    '-c:a',
    'aac',
    '-b:a',
    preview ? '112k' : '192k',
    '-movflags',
    '+faststart',
    'out.mp4',
  ];
}
async function sourceFile() {
  const file = Buffer.from(
    (await fs.readFile(new URL('./studio.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'),
  );
  if (createHash('sha256').update(file).digest('hex') !== STUDIO_DIGEST)
    throw Error('Studio source does not match the pinned version.');
  return file;
}
// Provisioning is shared by concurrent runs. A cancelled run should release its
// session immediately without aborting another run's download.
async function encoderForRun(signal: AbortSignal, portable: boolean) {
  signal.throwIfAborted();
  const encoder = provisionEncoder(portable ? 'wasm' : undefined).catch((error) => {
    if (portable || signal.aborted) throw error;
    return provisionEncoder('wasm');
  });
  let cancel: () => void;
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([encoder, stopped]);
  } finally {
    signal.removeEventListener('abort', cancel!);
  }
}

export async function renderFilm(
  scene: Film,
  format: VideoFormat,
  preview: boolean,
  signal: AbortSignal,
  status: (s: string) => void,
  portable = false,
) {
  if (!VIDEO_FORMATS.includes(format)) throw Error('Unknown video format.');
  await sourceFile();
  signal.throwIfAborted();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lines-studio-'));
  const name = (preview ? 'Preview' : 'Master') + ' · ' + format + ' · ';
  try {
    status(name + 'Checking encoder');
    let encoder = await encoderForRun(signal, portable);
    await worker({ dir, format, scene, preview }, signal, (n) => status(name + n + '% of poses'));
    status(name + 'Encoding MP4');
    const args = encoderArgs(preview);
    if (!encoder.endsWith('.cjs')) {
      try {
        await encode(encoder, dir, args, signal);
      } catch {
        signal.throwIfAborted();
        status(name + 'Switching to portable encoder');
        encoder = await encoderForRun(signal, true);
      }
    }
    if (encoder.endsWith('.cjs')) await worker({ dir, encoder, args }, signal, () => {});
    signal.throwIfAborted();
    return await fs.readFile(path.join(dir, 'out.mp4'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Indentation alone can make a dense but valid score too large to reopen.
function editableScene(scene: Film) {
  for (const indent of [2, 1]) {
    const text = JSON.stringify(scene, null, indent);
    if (text.length <= MAX_SCENE_CHARS) return text;
  }
  return JSON.stringify(scene);
}

export async function editableSource(scene: Film, formats: VideoFormat[]) {
  const local = createRequire(import.meta.url);
  const asset = (file: string, id: string) =>
    fs
      .readFile(new URL(file, import.meta.url))
      .catch(() => fs.readFile(local.resolve('@fontsource/nunito-sans/' + id)));
  return zipSync({
    'scene.json': strToU8(editableScene(scene)),
    'studio.mjs': await sourceFile(),
    'studioWorker.cjs': await fs.readFile(new URL('./studioWorker.cjs', import.meta.url)),
    'studio.woff': await asset('./studio.woff', 'files/nunito-sans-latin-900-normal.woff'),
    'Nunito-LICENSE': await asset('./Nunito-LICENSE', 'LICENSE'),
    'README.txt': strToU8(
      ('shots' in scene ? stageGuide + '\n\n' : '') +
        'Edit scene.json, the artwork and score in studio.mjs. Formats: ' +
        formats.join(', ') +
        '.\nTo rebuild outside Lines, use a fresh folder with Node 20+, @resvg/resvg-wasm 2.6.2 and FFmpeg.\n' +
        'Run node studioWorker.cjs ' +
        formats[0] +
        '\nThen run ffmpeg ' +
        encoderArgs(false).join(' ') +
        '\nUse a separate folder for each format. The included font is Nunito Sans, licensed under the SIL OFL.\n',
    ),
  });
}
