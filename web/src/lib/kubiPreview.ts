/**
 * Pictures of a session's Kubi designs on a phone, which has no Design pane: what
 * the transcript says was drawn, what the bridge holds of it
 * (server/src/kubiPreview.ts), and what is open full screen (DesignPreview.tsx).
 *
 * What a turn drew is read off its design calls, which name the layers they made
 * in their answers and say in their input what each design is about. The last
 * call's id tells how old a picture is: one taken before it is asked for again.
 *
 * DOM-free: the server's tests run it.
 */
import { useSyncExternalStore } from 'react';
import {
  KUBI_ABOUT_MAX,
  KUBI_PREVIEW_FRAMES_MAX,
  KUBI_PREVIEW_LAYERS_MAX,
  type KubiPicture,
  type KubiPictures,
  type KubiPreviewProblem,
} from '@lines/shared';
import { toolsIn, type ToolBlock, type TranscriptItem } from './transcript.ts';

// ── What a turn drew ─────────────────────────────────────────────────────────

/** The calls that put something on the canvas, or change it. */
const DRAWING = new Set(['render_design', 'copy_island', 'capture_ui', 'set_island_props', 'edit_3d'].map((t) => `mcp__lines__${t}`));

/** A layer the agent drew, and its one line on it (`about`), when it gave one. */
export interface DrawnLayer {
  id: string;
  about?: string;
}

export interface DesignTurn {
  /** The turn's last design call: pictures taken after an earlier one are old. */
  drawn: string;
  /** What it drew or changed. */
  layers: DrawnLayer[];
  /** The key of its last row, which its pictures stand under. */
  under: string;
  /** The background tasks that drew it, if any did: while one is live, it may draw more. */
  tasks?: string[];
}

/**
 * The layers a design call says it drew (mcpWorkflowTools › renderResultText,
 * renderBatchText, sceneResultText and set_island_props), in the order of its frames.
 * Only its own lines are read, never the warnings and the page's outline after them.
 */
export function layersDrawn(result: string): string[] {
  const own = result.split(/\n(?:Warnings:|<<<)\n/)[0];
  return [...own.matchAll(/^(?:Drawn in Kubi: \d+ layers?, root |- frame \d+: root |Island |3D scene )#([^\s,]+)/gm)].map((m) => m[1]);
}

function oneLine(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const line = v.replace(/\s+/g, ' ').trim();
  return line.length > KUBI_ABOUT_MAX ? `${line.slice(0, KUBI_ABOUT_MAX - 1).trimEnd()}…` : line || undefined;
}

/**
 * A call's arguments and the text it was answered with. Codex keeps each in a
 * wrapper: the arguments beside the server and tool, the answer as the whole MCP
 * result in JSON.
 */
function plainCall(tool: ToolBlock): { args: Record<string, unknown>; text: string } {
  const wrapped = tool.input.arguments;
  const args = wrapped && typeof wrapped === 'object' ? (wrapped as Record<string, unknown>) : tool.input;
  const text = tool.result ?? '';
  if (!text.startsWith('{')) return { args, text };
  try {
    const { content } = JSON.parse(text) as { content?: { text?: unknown }[] };
    return { args, text: Array.isArray(content) ? content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '' };
  } catch {
    return { args, text: '' };
  }
}

/** What one call drew. A call that failed halfway still names the frames it got to. */
function drawnBy(tool: ToolBlock): DrawnLayer[] {
  if (!DRAWING.has(tool.name) || !tool.result) return [];
  const { args, text } = plainCall(tool);
  const frames = Array.isArray(args.frames) ? (args.frames as ({ about?: unknown } | null)[]) : [args];
  return layersDrawn(text).map((id, i) => {
    const about = oneLine(frames[i]?.about);
    return { id, ...(about ? { about } : {}) };
  });
}

/** The last turn in the transcript that drew designs, or null. A turn runs from one prompt to the next. */
export function latestDesignTurn(items: TranscriptItem[]): DesignTurn | null {
  let end = items.length;
  for (let start = items.length - 1; start >= -1; start--) {
    if (start >= 0 && items[start].kind !== 'user') continue;
    const layers = new Map<string, DrawnLayer>();
    const tasks: string[] = [];
    let drawn = '';
    for (const tool of items.slice(start + 1, end).flatMap(toolsIn)) {
      for (const layer of drawnBy(tool)) {
        // Drawn again (replaced, or changed): the last word on it.
        layers.set(layer.id, layer.about ? layer : { ...layers.get(layer.id), id: layer.id });
        drawn = tool.id;
      }
      if (tool.background && tool.children?.flatMap(toolsIn).some((t) => DRAWING.has(t.name))) tasks.push(tool.background.taskId);
    }
    if (drawn) {
      return {
        drawn,
        layers: [...layers.values()].slice(-KUBI_PREVIEW_LAYERS_MAX),
        under: items[end - 1].key,
        ...(tasks.length ? { tasks } : {}),
      };
    }
    end = Math.max(start, 0);
  }
  return null;
}

/** The pictures of what a turn drew, in canvas order. */
export function picturesOf(pictures: KubiPictures | null, layers: readonly DrawnLayer[]): KubiPicture[] {
  const ids = new Set(layers.map((l) => l.id));
  return (pictures?.pictures ?? []).filter((p) => p.layers.some((l) => ids.has(l)));
}

/** What the agent says a design is about, when the turn drew it and it said. The frame's own line before one of a layer in it. */
export function aboutOf(picture: KubiPicture, layers: readonly DrawnLayer[]): string | undefined {
  const of = (id: string) => layers.find((l) => l.id === id)?.about;
  return of(picture.frameId) ?? picture.layers.map(of).find(Boolean);
}

/** Whether the bridge has yet to be asked for these: some are missing, or older than the drawing. */
export function wantsPictures(pictures: KubiPictures | null, ask: { drawn: string; all: boolean }): boolean {
  return !pictures || pictures.drawn !== ask.drawn || (ask.all && !pictures.all);
}

/**
 * Which of a page's frames the Design worker photographs, in canvas order. Of more
 * than there may be, the ones asked for stay in: the list in the chat is made of them.
 */
export function framesToTake<T extends { id: string }>(frames: readonly T[], asked: { has(id: string): boolean }): T[] {
  const wanted = frames.filter((f) => asked.has(f.id)).slice(0, KUBI_PREVIEW_FRAMES_MAX);
  const others = frames.filter((f) => !asked.has(f.id)).slice(0, KUBI_PREVIEW_FRAMES_MAX - wanted.length);
  const taken = new Set([...wanted, ...others]);
  return frames.filter((f) => taken.has(f));
}

// ── What the bridge says ─────────────────────────────────────────────────────

export interface DesignPreviews {
  pictures: KubiPictures | null;
  /** Pictures being taken: the Mac's design window is on its way while `total` is 0. Null when none are. */
  progress: { done: number; total: number } | null;
  problem: KubiPreviewProblem | null;
  /** More on the problem, in the bridge's words. */
  error: string | null;
  /** The bridge has deleted these meanwhile: to be asked for again. */
  gone: boolean;
}

const NOTHING: DesignPreviews = { pictures: null, progress: null, problem: null, error: null, gone: false };

const previews = new Map<string, DesignPreviews>();
const turns = new Map<string, DesignTurn>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function applyKubiPreviewProgress(sessionId: string, progress: { done: number; total: number }): void {
  previews.set(sessionId, { ...(previews.get(sessionId) ?? NOTHING), progress, problem: null, error: null });
  changed();
}

/** The link to the machine is down: what it was doing is not known any more. It says so again once it is back. */
export function dropKubiPreviewProgress(sessionId: string): void {
  const now = previews.get(sessionId);
  if (!now?.progress) return;
  previews.set(sessionId, { ...now, progress: null });
  changed();
}

/** A picture could not be read, because the bridge has none under this id. */
export function noteKubiPictureGone(sessionId: string, id: string): void {
  const now = previews.get(sessionId);
  // Replaced by a newer one while it was read: nothing is lost.
  if (!now || now.gone || !now.pictures?.pictures.some((p) => p.captureId === id || p.thumbId === id)) return;
  previews.set(sessionId, { ...now, gone: true });
  changed();
}

export function applyKubiPreviewResult(
  sessionId: string,
  result: { pictures: KubiPictures | null; problem?: KubiPreviewProblem; error?: string },
): void {
  const before = previews.get(sessionId)?.pictures ?? null;
  previews.set(sessionId, {
    // Taking new ones failed, and the bridge has lost the last ones: better old than none.
    pictures: result.pictures ?? (result.problem ? before : null),
    progress: null,
    problem: result.problem ?? null,
    error: result.error ?? null,
    gone: false,
  });
  changed();
}

export function useDesignPreviews(sessionId: string): DesignPreviews {
  const read = () => previews.get(sessionId) ?? NOTHING;
  return useSyncExternalStore(subscribe, read, read);
}

/** The transcript's word on what was drawn last, by a turn that is done, for the viewer, which does not render it. */
export function noteDesignTurn(sessionId: string, turn: DesignTurn | null): void {
  const before = turns.get(sessionId);
  if (before?.drawn === turn?.drawn && before?.layers.length === turn?.layers.length) return;
  if (turn) turns.set(sessionId, turn);
  else turns.delete(sessionId);
  changed();
}

export function useDesignTurn(sessionId: string): DesignTurn | null {
  const read = () => turns.get(sessionId) ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

// ── What is open full screen ─────────────────────────────────────────────────

export interface OpenDesigns {
  sessionId: string;
  /** Every design on the page (the Designs button), or only the last turn's (its list). */
  all: boolean;
  /** The one to start on. */
  frameId?: string;
}

let open: OpenDesigns | null = null;

export function openDesigns(next: OpenDesigns): void {
  open = next;
  changed();
}

export function closeDesigns(): void {
  open = null;
  changed();
}

export function useOpenDesigns(): OpenDesigns | null {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => open,
  );
}

// ── In words ─────────────────────────────────────────────────────────────────

/** What to say about the pictures, and whether asking again could help. Null when there is nothing to say. */
export interface PreviewStatus {
  text: string;
  busy?: boolean;
  /** Offer to try again. */
  retry?: boolean;
  /** The bridge's own words, under the text. */
  detail?: string;
}

/** The machine that hosts the session, in the order its links are judged in (lib/machineHealth.ts). */
export interface PreviewMachine {
  connected: boolean;
  bridgeAttached: boolean;
  /** `BridgeInfo.designPreviews` of its bridge. */
  able: boolean | undefined;
}

export function previewStatus(
  { progress, problem, error }: Pick<DesignPreviews, 'progress' | 'problem' | 'error'>,
  machine: PreviewMachine,
): PreviewStatus | null {
  if (!machine.connected) return { text: 'Connecting to your Mac', busy: true };
  if (!machine.bridgeAttached) return { text: 'Your Mac is offline. It takes the pictures of the designs.' };
  if (machine.able === undefined) return { text: 'Update Lines on your Mac to see designs here.' };
  if (!machine.able) return { text: 'Pictures of designs need the Lines desktop app on your Mac.' };
  if (progress) {
    if (!progress.total) return { text: 'Starting the design window on your Mac', busy: true };
    return { text: `Taking ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`, busy: true };
  }
  switch (problem) {
    case null:
      return null;
    case 'noShell':
      return { text: 'Pictures of designs need the Lines desktop app on your Mac.' };
    case 'signedOut':
      return { text: 'Kubi is signed out on your Mac. Open Design there to sign in again.', retry: true };
    case 'noDocument':
      return { text: 'Nothing designed yet' };
    case 'oldKubi':
      return { text: 'This Kubi cannot take pictures yet.', retry: true };
    case 'failed':
      return { text: 'The pictures could not be taken.', retry: true, ...(error ? { detail: error } : {}) };
  }
}
