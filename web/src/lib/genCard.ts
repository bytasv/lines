/**
 * Gen AI in a transcript: which of the agent's cards can still be run, and what somebody
 * without Gen AI does not see. Pure, tested in server/src/genCard.test.ts.
 */
import { GEN_PROPOSE_TOOL, genUsd, isSessionInterruptible, proposedTogether, readGenSummary, siblingRan, type GenEventData, type PermissionRequestData, type SessionMeta, type TranscriptEvent } from '@lines/shared';
import type { TranscriptItem } from './transcript.ts';

/** A run as a transcript holds it: how it started, and how it ended once it has. */
export interface GenRun {
  start: Extract<GenEventData, { phase: 'start' }>;
  startedTs: number;
  end?: Extract<GenEventData, { phase: 'end' }>;
  endedTs?: number;
  /** Pressed here and not answered yet: drawn at once, before the bridge knows of it. */
  sending?: true;
  /** It never started, and why. Drawn only where it was pressed. */
  refused?: string;
}

/** A press of Generate in this window, until its run is in the transcript. */
export interface GenPress {
  /** Its `clientKey`. */
  key: string;
  sessionId: string;
  /** The agent's card it was pressed on. */
  requestId?: string;
  run: GenRun;
}

/** A row's key: the same for the press and for the run it becomes, so the card stays put. */
export const genRowKey = (clientKey: string): string => `gk${clientKey}`;

/** A transcript with the presses of its Gen AI tab that are not in it yet, at its end. */
export function withPresses(items: TranscriptItem[], presses: readonly GenPress[]): TranscriptItem[] {
  // By its run's id too: a bridge from before `clientKey` does not say which press it was.
  const has = (p: GenPress) =>
    items.some((it) => it.kind === 'gen' && (it.key === genRowKey(p.key) || (p.run.start.jobId !== '' && it.run.start.jobId === p.run.start.jobId)));
  const own = presses.filter((p) => !p.requestId && !has(p));
  return own.length ? [...items, ...own.map((p): TranscriptItem => ({ kind: 'gen', key: genRowKey(p.key), run: p.run }))] : items;
}

/** The tools behind all of it, by the names an agent calls them. */
const GEN_TOOL = /^mcp__lines__(gen|asset)_/;
export const isGenTool = (name: string): boolean => GEN_TOOL.test(name);

/** The open cards of a session, oldest first: a message answers all of them. */
export function openGenRequests(events: readonly TranscriptEvent[]): PermissionRequestData[] {
  const open = new Map<string, PermissionRequestData>();
  for (const event of events) {
    if (event.kind !== 'permission') continue;
    const data = event.data as PermissionRequestData;
    if (data.resolution) open.delete(data.requestId);
    else if (data.toolName === GEN_PROPOSE_TOOL) open.set(data.requestId, data);
  }
  return [...open.values()];
}

/**
 * Whether an answered card can still be run, as the bridge will judge it again: it is the
 * newest one or was proposed together with it, somebody answered it without running it,
 * nothing else is asked, and the agent has had its say, or is at work on one of the others.
 */
export function canRunProposal(events: readonly TranscriptEvent[], session: Pick<SessionMeta, 'status'>, requestId: string): boolean {
  const busy = isSessionInterruptible(session.status);
  if (busy && session.status !== 'running') return false;
  const together = proposedTogether(events, requestId);
  if (busy && !siblingRan(events, together, requestId)) return false;
  const current = (id: string | null) => id !== null && together.has(id);
  let answer: PermissionRequestData | null = null;
  const open = new Set<string>();
  let newest: string | null = null;
  for (const event of events) {
    if (event.kind === 'gen') {
      const data = event.data as GenEventData;
      // Itself, or anything else that was run since: that came in its place.
      if (data.phase === 'start' && (data.requestId === requestId || (current(newest) && !current(data.requestId ?? null)))) return false;
      continue;
    }
    if (event.kind === 'workflow') {
      const marker = (event.data as { event?: string }).event;
      if (current(newest) && (marker === 'approved' || marker === 'started' || marker === 'workflow-done')) return false;
      continue;
    }
    if (event.kind !== 'permission') continue;
    const data = event.data as PermissionRequestData;
    if (!data.resolution) {
      open.add(data.requestId);
      if (data.toolName === GEN_PROPOSE_TOOL) newest = data.requestId;
      continue;
    }
    open.delete(data.requestId);
    if (data.requestId === requestId) answer = data;
  }
  return current(newest) && open.size === 0 && answer?.resolution === 'deny' && [undefined, 'user', 'plan-reply', 'recovery'].includes(answer.resolvedBy);
}

/** A transcript for somebody without Gen AI: no runs, no cards, none of the agent's calls behind them. */
export function withoutGen(items: TranscriptItem[]): TranscriptItem[] {
  let changed = false;
  const out: TranscriptItem[] = [];
  for (const item of items) {
    if (item.kind === 'gen' || (item.kind === 'permission' && isGenTool(item.data.toolName))) {
      changed = true;
      continue;
    }
    if (item.kind === 'tool-group' && item.tools.some((t) => isGenTool(t.name))) {
      changed = true;
      const tools = item.tools.filter((t) => !isGenTool(t.name));
      if (tools.length) out.push({ ...item, tools });
      continue;
    }
    if (item.kind === 'agent-turn') {
      const inner = withoutGen(item.items);
      if (inner !== item.items) {
        changed = true;
        if (inner.length) out.push({ ...item, items: inner });
        continue;
      }
    }
    out.push(item);
  }
  return changed ? out : items;
}

/** The request in one line, for a row that has no room for its card: "Two pictures, $0.06". */
export function genGist(input: Record<string, unknown> | undefined): string | null {
  const summary = readGenSummary(input);
  return summary && `${summary.title}, ${genUsd(summary.estimateUsd)}`;
}
