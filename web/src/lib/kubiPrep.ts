/**
 * Whether the session's agent is getting a Kubi design ready, read off its
 * current turn — and how far along it is. Preparing means: the turn is running,
 * the agent has started working toward a design in Kubi (lists the islands,
 * writes Kubi's setup under `.kubi/`, draws), and has not handed the design to
 * the user yet — asked them something (a question, a plan, a pick) or ended the
 * turn. A first frame with islands does not end it: the agent usually goes on
 * building and drawing, and the canvas is not ready until it stops.
 *
 * The Design pane keeps its splash over the canvas meanwhile, with these stages
 * (KubiPane's KubiSplash), so the user sees progress instead of a half-built
 * canvas. DOM-free, for its test; the per-document memory below is the one
 * browser touch.
 */
import type { ToolBlock, TranscriptItem } from './transcript.ts';
import { turnSteps, type TurnStep } from './turnSteps.ts';

/** Where a preparation is: Kubi's setup being written, waiting on the islands, or drawing. */
export type KubiPrepStage = 'setup' | 'build' | 'render';

export interface KubiPrep {
  /** The agent is working on a design in Kubi this turn and has not handed it to the user yet. */
  preparing: boolean;
  stage: KubiPrepStage;
  /** The agent wrote Kubi setup (`.kubi/**`) this turn. */
  wroteSetup: boolean;
  /** A frame with islands, a copied island or a capture landed this turn. */
  drawn: boolean;
  /** What the agent is doing now (its running task, else its current step), for the status line. */
  doing: string | null;
  /** When the turn began (its `user` row), to tell a document designed in an earlier turn. */
  startedAt: number | null;
}

/** No preparation: the turn is not running, or not working toward a design in Kubi. */
export const NOT_PREPARING: KubiPrep = { preparing: false, stage: 'setup', wroteSetup: false, drawn: false, doing: null, startedAt: null };

const PREP_TOOLS = new Set(['list_components', 'render_design', 'set_island_props']);
const DESIGN_TOOLS = new Set(['copy_island', 'capture_ui']);
/** Calls that hand the design to the user: they look at the canvas to answer. */
const HANDOVER_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const KUBI_PATH = /(?:^|[\\/])\.kubi(?:[\\/]|$)/;

/** The Lines tool a call is (`render_design` for `mcp__lines__render_design`), or null. */
function linesTool(name: string): string | null {
  const m = /^mcp__lines__([a-z_]+)$/.exec(name);
  return m ? m[1] : null;
}

function writesKubi(t: ToolBlock): boolean {
  // A codex patch names its files in a list of changes.
  if (t.name === 'ApplyPatch') {
    const changes: unknown = t.input.changes;
    return (
      Array.isArray(changes) &&
      changes.some((c: { path?: unknown } | null) => typeof c?.path === 'string' && KUBI_PATH.test(c.path))
    );
  }
  if (!WRITE_TOOLS.has(t.name)) return false;
  const file = t.input.file_path ?? t.input.notebook_path;
  return typeof file === 'string' && KUBI_PATH.test(file);
}

/** Finished without an error. */
function succeeded(t: ToolBlock): boolean {
  return t.result !== undefined && !t.isError;
}

/** A render that places the repo's islands: a design to work on, not a brief. */
function drawsIslands(t: ToolBlock): boolean {
  try {
    return JSON.stringify(t.input).includes('<kubi-component');
  } catch {
    return false;
  }
}

function toolsOf(items: TranscriptItem[]): ToolBlock[] {
  return items.flatMap((i) => (i.kind === 'tool-group' ? i.tools : []));
}

/**
 * The preparation in `items`, the current turn's (from its `user` row on).
 * `live`: the turn is still running — a finished turn prepares nothing.
 */
export function kubiPrep(items: TranscriptItem[], live: boolean): KubiPrep {
  const first = items[0];
  const startedAt = first?.kind === 'user' ? first.ts : null;
  let engaged = false;
  let wroteSetup = false;
  let listed = false;
  let drawn = false;
  let handedOver = false;
  for (const t of toolsOf(items)) {
    if (engaged && HANDOVER_TOOLS.has(t.name)) {
      handedOver = true;
      continue;
    }
    if (writesKubi(t)) {
      engaged = true;
      wroteSetup = true;
      continue;
    }
    const tool = linesTool(t.name);
    if (!tool) continue;
    if (PREP_TOOLS.has(tool) || DESIGN_TOOLS.has(tool)) engaged = true;
    if (!succeeded(t)) continue;
    if (tool === 'list_components') listed = true;
    if ((tool === 'render_design' && drawsIslands(t)) || DESIGN_TOOLS.has(tool)) drawn = true;
  }
  if (!live || !engaged || handedOver) return { ...NOT_PREPARING, drawn, startedAt };
  const stage: KubiPrepStage = drawn || listed ? 'render' : wroteSetup ? 'build' : 'setup';
  return { preparing: true, stage, wroteSetup, drawn, doing: currentStep(items), startedAt };
}

/** The agent's running task (its activeForm), else the label of the step it is on. */
function currentStep(items: TranscriptItem[]): string | null {
  const agentItems = items.filter((i) => i.kind !== 'user');
  const steps = turnSteps(agentItems, true).filter((e): e is TurnStep => e.kind === 'step');
  const active = steps.filter((s) => s.status === 'active').at(-1) ?? steps.at(-1);
  return active?.label ?? null;
}

// ── Documents that already hold a design ────────────────────────────────────
//
// A document designed in an earlier turn keeps its canvas in view: the splash
// holds only through the turn that gives a document its first design.
// Remembered per browser, from what the pane itself drew.

const designedKey = (projectId: string) => `lines.kubiDesigned.${projectId}`;

/** When this browser first saw a design land in the document, or null. */
export function kubiDesignedAt(projectId: string | null): number | null {
  if (!projectId) return null;
  try {
    const v = Number(globalThis.localStorage?.getItem(designedKey(projectId)) ?? NaN);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Remember that a design landed in the document (the first time only). */
export function markKubiDesigned(projectId: string, at = Date.now()): void {
  try {
    if (kubiDesignedAt(projectId) === null) globalThis.localStorage?.setItem(designedKey(projectId), String(at));
  } catch {
    /* not remembered: a later preparing turn holds the splash again */
  }
}
