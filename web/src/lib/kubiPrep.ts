/**
 * Whether the session's agent is getting a Kubi design ready, read off its
 * current turn — and how far along it is. Preparing means: the turn is running,
 * or the background helper it handed the work to (KUBI_AGENT_NAME), which goes on
 * after the turn and through the next ones; the agent has started working toward a design in Kubi (lists the islands,
 * writes Kubi's setup under `.kubi/`, draws), and has not handed the design to
 * the user yet — asked them something (a question, a plan, a pick), ended the
 * turn, or had its helper finish. A first frame with islands does not end it: the agent usually goes on
 * building and drawing, and the canvas is not ready until it stops.
 *
 * The Design pane keeps its splash over the canvas meanwhile, with these stages
 * (KubiPane's KubiSplash), so the user sees progress instead of a half-built
 * canvas. DOM-free, for its test; the per-document memory below is the one
 * browser touch.
 */
import { KUBI_AGENT_NAME, type TranscriptEvent } from '@lines/shared';
import { backgroundTaskOrigins, toolsIn, type ToolBlock, type TranscriptItem } from './transcript.ts';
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

/** The Kubi helpers among a session's live background tasks, and the seq of the call that launched the first of them. */
export interface KubiHelpers {
  ids: ReadonlySet<string>;
  /** Null when no launch is among the loaded events. */
  since: number | null;
}

export const NO_HELPERS: KubiHelpers = { ids: new Set(), since: null };

export function kubiHelpers(events: TranscriptEvent[], tasks: readonly { id: string; type: string }[] | undefined): KubiHelpers {
  if (!tasks?.length) return NO_HELPERS;
  const running = [...backgroundTaskOrigins(events, [...tasks])].filter(([, o]) => o.subagentType === KUBI_AGENT_NAME);
  if (!running.length) return NO_HELPERS;
  const launches = running.flatMap(([, o]) => (o.seq === undefined ? [] : [o.seq]));
  return { ids: new Set(running.map(([id]) => id)), since: launches.length ? Math.min(...launches) : null };
}

/** Where the preparation's turn starts: the last prompt, or with a helper running the one it was launched for. */
export function prepStart(events: TranscriptEvent[], helpers: KubiHelpers): number {
  const { since } = helpers;
  let i = events.length - 1;
  while (i > 0 && (events[i].kind !== 'user' || (since !== null && events[i].seq > since))) i--;
  return Math.max(i, 0);
}

/** The background task a call launched, when it is a Kubi helper's. */
function helperTask(t: ToolBlock): string | null {
  return t.input.subagent_type === KUBI_AGENT_NAME && t.background ? t.background.taskId : null;
}

/**
 * The preparation in `items`, from the `user` row of its turn on (see prepStart).
 * `live`: the session's turn is still running. `running`: the ids of the Kubi helpers
 * at work. With neither, nothing is being prepared.
 */
export function kubiPrep(items: TranscriptItem[], live: boolean, running: ReadonlySet<string> = NO_HELPERS.ids): KubiPrep {
  const first = items[0];
  const startedAt = first?.kind === 'user' ? first.ts : null;
  let engaged = false;
  let wroteSetup = false;
  let listed = false;
  let drawn = false;
  let handedOver = false;
  let helper: ToolBlock | null = null;
  for (const t of items.flatMap(toolsIn)) {
    const task = helperTask(t);
    if (task !== null) {
      // Its own calls came just before it. Done, the design is there to look at.
      if (running.has(task)) helper = t;
      else if (engaged) handedOver = true;
      continue;
    }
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
  // What the main agent asks meanwhile is about something else: the helper still draws.
  if (!engaged || (!helper && (!live || handedOver))) return { ...NOT_PREPARING, drawn, startedAt };
  const stage: KubiPrepStage = drawn || listed ? 'render' : wroteSetup ? 'build' : 'setup';
  return { preparing: true, stage, wroteSetup, drawn, doing: helper ? helperStep(helper) : currentStep(items), startedAt };
}

/** What the helper is doing, or the job it was given while it has not said. */
function helperStep(helper: ToolBlock): string | null {
  const { description } = helper.input;
  return currentStep(helper.children ?? []) ?? (typeof description === 'string' && description ? description : null);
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
