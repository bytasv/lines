/**
 * Finding a plan's file for `read_plan`, and reading it in a worker of its own.
 *
 * Only what the session may read anyway: its project's folders, and the files attached to its own
 * chat. An attachment goes by its name: Claude is sent a PDF as a document, codex a path, and
 * neither has to know where Lines keeps it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { KubiPlanSource } from '@lines/shared';
import { isRealInside } from './autoGuard.ts';
import type { PlanReading } from './plan.ts';

export const PLAN_FORMATS = ['pdf', 'dxf', 'dwg'] as const;
export type PlanFormat = (typeof PLAN_FORMATS)[number];
/** The largest plan worth opening. */
export const PLAN_BYTES_MAX = 64 * 1024 * 1024;
const READ_MS = 60_000;
const READ_MB = 1536;
/** An attachment's name on disk: a random id, then its own name made safe (store.saveAttachment). */
const STORED = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-/;

export const planFormat = (name: string): PlanFormat | null => {
  const ending = path.extname(name).slice(1).toLowerCase();
  return (PLAN_FORMATS as readonly string[]).includes(ending) ? (ending as PlanFormat) : null;
};

/** Where a session's plans may come from. */
export interface PlanPlaces {
  /** What a relative path starts from. */
  cwd: string;
  /** The session's folders. */
  roots: string[];
  /** Where its attachments are, the user's own store first. */
  attachments: string[];
}

export interface PlanFile {
  file: string;
  name: string;
  format: PlanFormat;
}

/** The plans attached to the chat, newest first. */
function attached(dirs: string[]): PlanFile[] {
  return dirs
    .flatMap((dir) => {
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir);
      } catch {
        // Nothing was ever attached.
      }
      return names.flatMap((stored) => {
        const format = planFormat(stored);
        const file = path.join(dir, stored);
        const stat = format && fs.statSync(file, { throwIfNoEntry: false });
        return stat && stat.isFile() ? [{ file, name: stored.replace(STORED, ''), format, at: stat.mtimeMs }] : [];
      });
    })
    .sort((a, b) => b.at - a.at)
    .map(({ at: _at, ...rest }) => rest);
}

/** The file a call means, or why there is none. */
export function findPlan(wanted: string | undefined, { cwd, roots, attachments }: PlanPlaces): PlanFile | { error: string } {
  const here = attached(attachments);
  const list = here.length ? ` Attached to this chat: ${here.slice(0, 10).map((f) => f.name).join(', ')}.` : '';
  if (!wanted) return here[0] ?? { error: 'No PDF, DXF or DWG is attached to this chat. Give `file`: the path of one in this session\'s folders, or ask the user to attach it.' };

  const byName = here.find((f) => f.name === wanted || f.name === wanted.replace(/[^\w.-]/g, '_'));
  const abs = path.resolve(cwd || '/', wanted);
  const isAttachment = attachments.length > 0 && isRealInside(attachments, abs);
  // A plain name is the attachment first: it is what the user has just sent.
  if (byName && path.basename(wanted) === wanted) return byName;
  const format = planFormat(abs);
  if (!format) return { error: `${wanted} is not a PDF, DXF or DWG, the files a plan can be read from.${list}` };
  if (!isAttachment && !isRealInside(roots, abs)) {
    return { error: `${wanted} is outside this session's folders (${roots.join(', ')}). Copy the file into one of them, or ask the user to attach it to the chat.${list}` };
  }
  const stat = fs.statSync(abs, { throwIfNoEntry: false });
  if (!stat?.isFile()) return byName ?? { error: `There is no file ${wanted}.${list}` };
  return { file: abs, name: path.basename(abs).replace(STORED, ''), format };
}

/** The file read and made sense of, or the reason it cannot be. */
async function readPlanFile({ file, name, format }: PlanFile, source: KubiPlanSource, signal?: AbortSignal): Promise<{ reading: PlanReading } | { error: string }> {
  let bytes: Buffer;
  try {
    const { size } = await fs.promises.stat(file);
    if (size > PLAN_BYTES_MAX) return { error: `${name} is ${Math.round(size / 1024 / 1024)} MB, over the ${PLAN_BYTES_MAX / 1024 / 1024} MB a plan may be. Ask for the one sheet that is needed.` };
    bytes = await fs.promises.readFile(file);
  } catch (err) {
    return { error: `${name} could not be read: ${(err as Error).message}` };
  }
  if (!bytes.length) return { error: `${name} is empty.` };
  return new Promise((resolve) => {
    // A copy of its own, handed over rather than copied again.
    const data = new Uint8Array(bytes).buffer;
    const task = new Worker(new URL('./planWorker.mjs', import.meta.url), {
      workerData: { bytes: data, format, source, typescript: import.meta.url.endsWith('.ts') },
      transferList: [data],
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: READ_MB },
      // The readers talk to the console about every odd thing they meet.
      stdout: true,
      stderr: true,
    });
    let settled = false;
    const settle = (answer: { reading: PlanReading } | { error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve(answer);
      void task.terminate();
    };
    const stop = () => settle({ error: 'Interrupted.' });
    const timer = setTimeout(() => settle({ error: `${name} took longer than ${READ_MS / 1000} seconds to read. Ask for the one sheet that is needed, or a PDF of it.` }), READ_MS);
    signal?.addEventListener('abort', stop, { once: true });
    task.stdout.resume();
    task.stderr.resume();
    task.once('message', ({ cause, ...answer }: ({ reading: PlanReading } | { error: string }) & { cause?: string }) => {
      if (cause) console.warn(`[plan] could not read a ${format}: ${cause}`);
      settle(answer);
    });
    task.once('error', (err) => {
      const full = (err as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY';
      settle({ error: full ? `${name} is too much to read at once. Ask for the one sheet that is needed, or a PDF of it.` : `${name} could not be read: ${err.message}` });
    });
    task.once('exit', () => settle({ error: `${name} could not be read.` }));
    if (signal?.aborted) stop();
  });
}

/**
 * A call's plan, found, read and made sense of. `source` comes back with the file's name in it: asked
 * for again with that it is the same plan, though another was attached since. `at`: where an attached
 * DXF is. That is text, and in the chat there is only its name.
 */
export async function readPlan(source: KubiPlanSource, places: PlanPlaces, signal?: AbortSignal): Promise<{ reading: PlanReading; name: string; source: KubiPlanSource; at?: string } | { error: string }> {
  const found = findPlan(source.file, places);
  if ('error' in found) return found;
  const read = await readPlanFile(found, source, signal);
  if ('error' in read) return read;
  const at = found.format === 'dxf' && isRealInside(places.attachments, found.file) ? { at: found.file } : {};
  return { ...read, name: found.name, source: { ...source, file: source.file ?? found.name }, ...at };
}
