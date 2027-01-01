/**
 * What the agent is working on in Kubi right now, read off the transcript, for the Design pane to
 * show on the canvas (`working` in lib/kubiEmbed.ts).
 *
 * The agent says it itself, with `mark_work` as the first call of a job (shared/kubiDesign.ts).
 * Until it has, there is only what the user pointed at: a hint where the work is, never a claim
 * that this is what will change. A mark goes once the call that made the change has finished, and
 * all of them go with the job: nothing is stored, so a stopped or crashed one leaves nothing behind.
 *
 * It reads the events rather than the built transcript: a helper given more work keeps writing under
 * the call that first launched it, and only the events say which of its calls belong to the new job.
 * DOM-free, for its test.
 */
import { boxOf, checkWorkMarks, MARK_WORK_TOOL, referencesOf, subagentParentId, type Annotation, type KubiWorkMarks, type TranscriptEvent } from '@lines/shared';
import type { KubiSpot, KubiWorkMark } from './kubiEmbed.ts';
import type { KubiHelpers } from './kubiPrep.ts';
import { readKubiSelection } from './kubiSelection.ts';

export const NO_MARKS: readonly KubiWorkMark[] = [];

/** How large a place is when all there is of it is a spot: px on a page, metres in a drawing. */
const SPOT_PX = [160, 96];
const SPOT_M = [0.8, 0.8, 0.8];

interface Call {
  name: string;
  args: Record<string, unknown>;
  /** It has ended without an error. */
  done: boolean;
}

const LINES = 'mcp__lines__';

/** The Lines calls among `events` that were made under one of `parents` (null: by the main agent). */
function callsIn(events: readonly TranscriptEvent[], parents: ReadonlySet<string | null>): Call[] {
  const calls = new Map<string, Call>();
  for (const event of events) {
    if (event.kind !== 'sdk') continue;
    const msg = event.data as { type?: string; message?: { content?: unknown } };
    const content = msg.message?.content;
    if (!Array.isArray(content) || !parents.has(subagentParentId(msg))) continue;
    for (const b of content as Record<string, unknown>[]) {
      if (msg.type === 'assistant' && b?.type === 'tool_use' && typeof b.name === 'string' && b.name.startsWith(LINES)) {
        const input = (b.input ?? {}) as Record<string, unknown>;
        // codex keeps the arguments beside the server and the tool.
        const args = input.arguments && typeof input.arguments === 'object' ? (input.arguments as Record<string, unknown>) : input;
        calls.set(String(b.id), { name: b.name, args, done: false });
      } else if (msg.type === 'user' && b?.type === 'tool_result' && !b.is_error) {
        const call = calls.get(String(b.tool_use_id));
        if (call) call.done = true;
      }
    }
  }
  return [...calls.values()];
}

/** Where a helper's present job starts, and the calls its own ones are written under. */
function jobOf(events: readonly TranscriptEvent[], taskId: string): { start: number; parents: Set<string | null> } | null {
  let start = -1;
  const parents = new Set<string | null>();
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind !== 'sdk') continue;
    const msg = events[i].data as { type?: string; subtype?: string; task_id?: string; tool_use_id?: string };
    if (msg.type !== 'system' || msg.subtype !== 'task_started' || msg.task_id !== taskId) continue;
    if (start < 0) start = i;
    if (msg.tool_use_id) parents.add(msg.tool_use_id);
  }
  return start < 0 ? null : { start, parents };
}

// ── What the user pointed at ────────────────────────────────────────────────

const layerKey = (id: string, drawing?: string) => `layer:${drawing ?? ''}:${id}`;

/** The spot an annotation stands on: its number is there. */
function spotOf({ anchor, pts }: Annotation): KubiSpot | undefined {
  if (!pts.length || anchor.space === 'layer') return undefined;
  return { at: pts[0], ...(anchor.space === 'frame' ? { frame: anchor.frame } : anchor.space === 'drawing' ? { drawing: anchor.drawing } : {}) };
}

/** The place an annotation points at, where that is no thing of its own. */
function placeOf(a: Annotation): KubiWorkMark | null {
  const spot = spotOf(a);
  if (!spot) return null;
  const common = { key: `spot:${a.id}`, kind: 'add' as const, page: a.pageId, spot };
  if (a.anchor.space === 'drawing') return { ...common, drawing: a.anchor.drawing, at: spot.at, size: SPOT_M };
  const box = boxOf(a.pts);
  const w = Math.max(box.w, SPOT_PX[0]);
  const h = Math.max(box.h, SPOT_PX[1]);
  return {
    ...common,
    ...(a.anchor.space === 'frame' ? { in: a.anchor.frame } : {}),
    at: [box.x + box.w / 2 - w / 2, box.y + box.h / 2 - h / 2],
    size: [w, h],
  };
}

function pointedBy(a: Annotation): KubiWorkMark[] {
  // On nothing but the frame or the drawing around it: the spot is what is meant.
  const ground = a.anchor.space === 'frame' ? a.anchor.frame : a.anchor.space === 'drawing' ? a.anchor.drawing : undefined;
  const on = a.layers.filter((l) => l.id !== ground);
  if (!on.length) {
    const place = placeOf(a);
    return place ? [place] : [];
  }
  const spot = spotOf(a);
  return on.map((l) => ({ key: layerKey(l.id, l.drawing), kind: 'pointed', nodeId: l.id, ...(l.drawing ? { drawing: l.drawing } : {}), ...(spot ? { spot } : {}) }));
}

/** What the last message before `end` pointed at on the canvas: its annotations, then its selection. */
function pointedAt(events: readonly TranscriptEvent[], end: number): KubiWorkMark[] {
  let i = end;
  while (i >= 0 && events[i].kind !== 'user' && events[i].kind !== 'interject') i--;
  if (i < 0) return [];
  const data = events[i].data as { text?: unknown; annotations?: Annotation[]; step?: { userText?: string; annotations?: Annotation[] } } | null;
  const marks = [...(data?.annotations ?? []), ...(data?.step?.annotations ?? [])].flatMap(pointedBy);
  // From the words: a message of a workflow session keeps no mention, and a mention's id is cut short.
  const text = data?.step?.userText ?? data?.text;
  for (const block of typeof text === 'string' ? referencesOf(text) : []) {
    const selection = readKubiSelection(block);
    for (const id of selection?.ids ?? []) {
      const { drawing } = selection!;
      marks.push({ key: layerKey(id, drawing), kind: 'pointed', nodeId: id, ...(drawing ? { drawing } : {}) });
    }
  }
  return [...new Map(marks.reverse().map((m) => [m.key, m])).values()].reverse();
}

// ── What the agent said, less what is done ──────────────────────────────────

function marksOf({ drawing, change, remove, add }: KubiWorkMarks, pointed: readonly KubiWorkMark[]): KubiWorkMark[] {
  const within = drawing ? { drawing } : {};
  const spots = new Map(pointed.flatMap((m) => (m.spot ? [[m.key, m.spot] as const] : [])));
  const known = (kind: 'change' | 'remove') => (id: string): KubiWorkMark => {
    const key = layerKey(id, drawing);
    const spot = spots.get(key);
    return { key, kind, nodeId: id, ...within, ...(spot ? { spot } : {}) };
  };
  // Said again with the same place, a mark is the same mark.
  const seen = new Map<string, number>();
  return [
    ...change.filter((id) => !remove.includes(id)).map(known('change')),
    ...remove.map(known('remove')),
    ...add.map((place): KubiWorkMark => {
      const say = JSON.stringify([drawing, place.in, place.at, place.size, place.id]);
      const nth = seen.get(say) ?? 0;
      seen.set(say, nth + 1);
      return { key: `add:${nth}:${say}`, kind: 'add', ...within, ...place };
    }),
  ];
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** `marks` without what this finished call did. */
function without(marks: KubiWorkMark[], { name, args }: Call): KubiWorkMark[] {
  let left = marks;
  /** The first mark of something new that fits, as each call makes one thing. */
  const landed = (fits: (m: KubiWorkMark & { kind: 'add' }) => boolean) => {
    const i = left.findIndex((m) => m.kind === 'add' && fits(m));
    if (i >= 0) left = left.filter((_, j) => j !== i);
  };
  const changed = (ids: unknown[], drawing?: string) => {
    left = left.filter((m) => m.kind === 'add' || m.drawing !== drawing || !ids.includes(m.nodeId));
  };
  const newFrame = () => landed((m) => !m.drawing && !m.in);
  const drew = (target: unknown) => {
    const { mode, nodeId } = (target ?? {}) as { mode?: unknown; nodeId?: unknown };
    if (mode !== 'append' && mode !== 'replace') return newFrame();
    if (mode === 'append') landed((m) => !m.drawing && m.in === nodeId);
    changed([nodeId]);
  };
  switch (name.slice(LINES.length)) {
    case 'render_design': {
      const frames = list(args.frames) as ({ target?: unknown } | null)[];
      for (const f of frames.length ? frames : [args]) drew(f?.target ?? args.target);
      break;
    }
    case 'copy_island':
    case 'capture_ui':
      drew(args.target);
      break;
    case 'set_island_props':
      changed([args.nodeId]);
      break;
    case 'delete_design': {
      // Things in a drawing too: the call does not say which one.
      const ids = list(args.nodeIds);
      left = left.filter((m) => m.kind === 'add' || !ids.includes(m.nodeId));
      break;
    }
    case 'edit_3d': {
      const scene = str(args.nodeId);
      if (!scene) {
        if (!args.drawing && !args.plan) newFrame();
        break;
      }
      changed([scene]);
      const ids = list(args.objects).map((o) => (o as { id?: unknown } | null)?.id);
      changed([...ids, ...list(args.remove)], scene);
      for (const id of ids) landed((m) => m.drawing === scene && m.id === id);
      // Something new under an id nobody announced.
      if (left.some((m) => m.kind === 'add' && m.drawing === scene && !m.id)) {
        const announced = new Set(marks.map((m) => (m.kind === 'add' ? m.id : m.nodeId)));
        for (const id of ids) if (!announced.has(str(id))) landed((m) => m.drawing === scene && !m.id);
      }
      break;
    }
  }
  return left;
}

/** The marks of one job: the newest `mark_work` that said something, without what has been done since. */
function jobMarks(calls: readonly Call[], pointed: KubiWorkMark[]): KubiWorkMark[] {
  let marks = pointed;
  for (const call of calls) {
    if (call.name !== MARK_WORK_TOOL) {
      if (call.done) marks = without(marks, call);
      continue;
    }
    const said = checkWorkMarks(call.args);
    if ('marks' in said) marks = marksOf(said.marks, pointed);
  }
  return marks;
}

/**
 * What is being worked on. `helpers`: the Kubi helpers at work (kubiPrep.ts). `live`: the session's own
 * turn is running; it counts only without a helper, and once it has called `mark_work` (an older codex
 * draws in its main thread).
 */
export function kubiWorking(events: readonly TranscriptEvent[], live: boolean, helpers: KubiHelpers): readonly KubiWorkMark[] {
  if (!helpers.ids.size) {
    if (!live) return NO_MARKS;
    let start = events.length - 1;
    while (start >= 0 && events[start].kind !== 'user') start--;
    if (start < 0) return NO_MARKS;
    const calls = callsIn(events.slice(start), new Set([null]));
    return calls.some((c) => c.name === MARK_WORK_TOOL) ? jobMarks(calls, pointedAt(events, start)) : NO_MARKS;
  }
  const marks = [...helpers.ids].flatMap((id) => {
    const job = jobOf(events, id);
    return job ? jobMarks(callsIn(events.slice(job.start), job.parents), pointedAt(events, job.start)) : [];
  });
  return marks.length ? [...new Map(marks.map((m) => [m.key, m])).values()] : NO_MARKS;
}
