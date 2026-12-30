/**
 * The inbox: the sessions that are open and the others with something for the user,
 * what each of them wants, and how many do. Read off `sessionRowMeta`, so a row here never disagrees
 * with the session's row in the sidebar.
 *
 * Pure on purpose, like `phoneLayers.ts`: the server's node:test runner exercises it.
 */
import {
  ASSET_DELETE_TOOL,
  GEN_PROPOSE_TOOL,
  isSessionMuted,
  isKeepPlanningReason,
  PLAN_REPLY_MARKER,
  type PermissionRequestData,
  type PlanChatEventData,
  type SessionGroup,
  type SessionMeta,
  type SessionTabRef,
  type TranscriptEvent,
} from '@lines/shared';
import { planVerdict, type PlanVerdict } from './askLog.ts';
import { splitRecommended } from './askDraft.ts';
import { isWorkflowFinished, RECENT_FINISH_MS, sessionActivityAt, sessionRowMeta, tracksSeen } from './format.ts';
import { openSessions } from './sessionTabs.ts';
import { CONTINUE_HERE_MESSAGE, START_SESSION_TOOL } from './startSession.ts';

export type InboxKind = 'permission' | 'question' | 'plan' | 'interrupted' | 'failed' | 'parked' | 'done';

export interface InboxEntry {
  /** The session. */
  id: string;
  /** What it wants. Null: an open tab that wants nothing. */
  kind: InboxKind | null;
  /** The agent cannot go on without the user. The rest have finished, and nobody has looked yet. */
  needsYou: boolean;
  /** It has a tab: the section it is listed in. */
  open: boolean;
}

/** Whether the user has put aside what the session had for them (`markSeen`), and nothing has happened in it since. */
export function isQuiet(session: SessionMeta): boolean {
  return session.seenAt !== undefined && session.seenAt >= sessionActivityAt(session);
}

/** What a session has for the user, or null for nothing. */
function kindOf(session: SessionMeta, now: number): InboxKind | null {
  return session.inboxHidden || isQuiet(session) ? null : kindIn(session, now);
}

/** What an open row answers: what its session stands on, also where that is put aside, seen or muted. */
export function kindNow(session: SessionMeta, now = Date.now()): InboxKind | null {
  const { status, workflow } = session;
  const parked = status === 'waiting-approval' && workflow?.stepStatuses[workflow.stepIndex] === 'waiting-approval';
  return kindIn(session, now) ?? (parked && !session.backgroundTasks?.length ? 'parked' : null);
}

function kindIn(session: SessionMeta, now: number): InboxKind | null {
  const row = sessionRowMeta(session);
  if (!tracksSeen(row)) return null;
  const { status, workflow } = session;
  if (row.actionable) {
    if (status === 'error') return 'failed';
    if (status !== 'waiting-permission') return 'interrupted';
    if (session.pendingPermissionTool === 'AskUserQuestion') return 'question';
    return session.pendingPermissionTool === 'ExitPlanMode' ? 'plan' : 'permission';
  }
  // Looked at already, with designs that were not: nothing for the inbox to ask about.
  if (status === 'idle') return null;
  if (sessionActivityAt(session) < now - RECENT_FINISH_MS) return null;
  if (status === 'waiting-approval') {
    // Approved, a step stays in this status while its output is merged for the next one.
    const parked = workflow?.stepStatuses[workflow.stepIndex] === 'waiting-approval';
    return parked && !workflow.parkSeen ? 'parked' : null;
  }
  // A step's turn ends 'done' for a moment before the engine moves on.
  return workflow?.started && !isWorkflowFinished(session) ? null : 'done';
}

/** Those at work first, then the last one to move. */
function inOrder(a: SessionMeta, b: SessionMeta): number {
  return Number(b.status === 'running') - Number(a.status === 'running') || sessionActivityAt(b) - sessionActivityAt(a);
}

/** Every session with something for the user, tab or no tab: what is counted. */
export function inboxEntries({
  sessions,
  groups,
  isShared,
  isAway,
  now = Date.now(),
}: {
  sessions: Record<string, SessionMeta>;
  groups?: readonly SessionGroup[];
  /** On a machine somebody shared with the user: theirs to answer. */
  isShared?: (sessionId: string) => boolean;
  /** On a machine this browser no longer holds a link to: what it last said may be long over. */
  isAway?: (sessionId: string) => boolean;
  now?: number;
}): InboxEntry[] {
  const found: InboxEntry[] = [];
  for (const session of Object.values(sessions).sort(inOrder)) {
    const { id } = session;
    if (session.archived || isSessionMuted(session, groups) || isShared?.(id) || isAway?.(id)) continue;
    const kind = kindOf(session, now);
    if (!kind) continue;
    found.push({ id, kind, needsYou: kind !== 'parked' && kind !== 'done', open: false });
  }
  return found;
}

/** Which sessions the inbox shows: its own, or the ones hidden from it (`SessionMeta.inboxHidden`). */
export type InboxFilter = 'visible' | 'hidden';

export function fitsFilter(session: SessionMeta | undefined, filter: InboxFilter): boolean {
  return !!session?.inboxHidden === (filter === 'hidden');
}

/** The hidden ones, whatever goes on in them: the way to get them back. */
export function hiddenSessions(sessions: Record<string, SessionMeta>): SessionMeta[] {
  return Object.values(sessions).filter((session) => session.inboxHidden && !session.archived);
}

/**
 * What the inbox lists: every session tab, those that want nothing too, then the
 * `entries` that have none; or, of the hidden ones, all there are. A tab
 * whose session is not here (its machine is off) goes last.
 */
export function inboxRows({
  entries,
  sessions,
  tabs,
  filter = 'visible',
}: {
  entries: readonly InboxEntry[];
  sessions: Record<string, SessionMeta>;
  tabs: readonly SessionTabRef[];
  filter?: InboxFilter;
}): InboxEntry[] {
  const wants = new Map(entries.map((e) => [e.id, e]));
  const ids = openSessions(tabs)
    .map((tab) => tab.id)
    .filter((id) => fitsFilter(sessions[id], filter));
  const [here, gone] = [ids.filter((id) => sessions[id]), ids.filter((id) => !sessions[id])];
  here.sort((a, b) => inOrder(sessions[a], sessions[b]));
  const entryOf = (id: string, open: boolean): InboxEntry => ({ ...(wants.get(id) ?? { id, kind: null, needsYou: false }), open });
  const have = new Set(openSessions(tabs).map((tab) => tab.id));
  const rest = (filter === 'hidden' ? hiddenSessions(sessions) : entries.map((e) => sessions[e.id])).filter(({ id }) => !have.has(id));
  return [...[...here, ...gone].map((id) => entryOf(id, true)), ...rest.sort(inOrder).map(({ id }) => entryOf(id, false))];
}

export interface InboxCount {
  /** Sessions that need the user. */
  waiting: number;
  /** Something has finished that nobody has looked at. */
  finished: boolean;
}

/** What the logo, the browser tab and the app's badge show. What is `onScreen` is left out: it says so itself. */
export function inboxCount(entries: readonly InboxEntry[], ...onScreen: (string | null | undefined)[]): InboxCount {
  const rest = entries.filter((e) => !onScreen.includes(e.id));
  const waiting = rest.filter((e) => e.needsYou).length;
  return { waiting, finished: rest.length > waiting };
}

/**
 * The rows of an open inbox, given the ones it has and the ones there would be now.
 * Nothing moves under the pointer: a row keeps its place, and a new one joins at the
 * end. One whose tab was opened or closed leaves its place for the end of the other
 * section, or a session would be listed twice. One that was dealt with stays as what it
 * was, to say what came of it, unless it is `quiet`: put aside, it has nothing to say.
 */
export function keepRows(
  rows: readonly InboxEntry[],
  now: readonly InboxEntry[],
  {
    quiet = () => false,
    pinned = () => false,
  }: {
    quiet?: (id: string) => boolean;
    /** Stays whatever became of it: completed here, with its tab gone, or being written in. */
    pinned?: (id: string) => boolean;
  } = {},
): InboxEntry[] {
  const live = new Map(now.map((e) => [e.id, e]));
  const kept = rows.flatMap((row): InboxEntry[] => {
    const next = live.get(row.id);
    if (pinned(row.id)) return [next?.open === row.open && next.kind ? next : row];
    // A closed tab goes; one without a tab was dealt with, if it wanted something.
    if (!next) return row.open || !row.kind || quiet(row.id) ? [] : [row];
    if (next.open !== row.open) return [];
    return [next.kind || !row.kind || quiet(row.id) ? next : row];
  });
  const have = new Set(kept.map((row) => row.id));
  return [...kept, ...now.filter((e) => !have.has(e.id))];
}

/** What a request asks about, as `pendingPermissionTool` words it (askPermission, server/src/sessions.ts). */
function toolOf({ elicitation, toolName }: PermissionRequestData): string {
  return elicitation ? `Authorize ${elicitation.serverName || 'an MCP server'}` : toolName;
}

/**
 * The request a session is stopped on, to answer without opening it. Only when the
 * transcript is all there and agrees with the session about what is asked: plans
 * nobody answered stay open in a transcript by design, and an answer to one of those
 * starts a new turn. Null leaves only opening the session.
 */
export function openRequest(
  session: Pick<SessionMeta, 'status' | 'pendingPermissionTool'>,
  events: readonly TranscriptEvent[] | undefined,
  loaded: boolean,
): PermissionRequestData | null {
  if (session.status !== 'waiting-permission' || !loaded || !events) return null;
  const answered = new Set<string>();
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind !== 'permission') continue;
    const data = events[i].data as PermissionRequestData;
    if (data.resolution) answered.add(data.requestId);
    else if (!answered.has(data.requestId)) return toolOf(data) === session.pendingPermissionTool ? data : null;
  }
  return null;
}

/** The answer a request got, whoever gave it and wherever; null while it is open. */
export function answerTo(events: readonly TranscriptEvent[] | undefined, requestId: string): PermissionRequestData | null {
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    if (events![i].kind !== 'permission') continue;
    const data = events![i].data as PermissionRequestData;
    if (data.requestId === requestId && data.resolution) return data;
  }
  return null;
}

/** Whether a plan was changed in its card's side chat since it was proposed: the request still carries the old one. */
export function planEdited(events: readonly TranscriptEvent[] | undefined, requestId: string): boolean {
  return !!events?.some((event) => {
    if (event.kind !== 'plan-chat') return false;
    const data = event.data as PlanChatEventData;
    return data.requestId === requestId && data.planEdited === true;
  });
}

/** The user's own words in a deny reason, without what Lines put around them; null when there are none. */
export function wordsIn(denyMessage: string | undefined): string | null {
  const at = denyMessage?.indexOf(PLAN_REPLY_MARKER) ?? -1;
  const words = at >= 0 ? denyMessage!.slice(at + PLAN_REPLY_MARKER.length) : denyMessage;
  const canned = !words || isKeepPlanningReason(words) || words === CONTINUE_HERE_MESSAGE;
  return canned ? null : words.trim() || null;
}

const PLAN_WORDS: Record<PlanVerdict, string> = {
  approved: 'Plan approved',
  'kept-planning': 'Keeps planning',
  declined: 'Plan declined',
  expired: 'No longer asked',
};

/** An answer in a few words, for the row it was given in. */
export function answerWords(
  asked: Pick<PermissionRequestData, 'toolName'>,
  answer: Pick<PermissionRequestData, 'resolution' | 'answers' | 'denyMessage' | 'resolvedBy'>,
): string {
  const { resolution, denyMessage } = answer;
  if (answer.resolvedBy === 'stop') return 'Stopped';
  if (!resolution || resolution === 'expired') return 'No longer asked';
  if (asked.toolName === 'AskUserQuestion') {
    const answers = Object.values(answer.answers ?? {}).map((a) => splitRecommended(a).label);
    return resolution === 'allow' ? answers.join(', ') || 'Answered' : 'Skipped';
  }
  let verdict = resolution === 'allow' ? 'Allowed' : 'Denied';
  if (asked.toolName === 'ExitPlanMode') verdict = PLAN_WORDS[planVerdict(resolution, denyMessage)];
  else if (asked.toolName === START_SESSION_TOOL) verdict = resolution === 'allow' ? 'Started as a new session' : 'Continued here';
  else if (asked.toolName === GEN_PROPOSE_TOOL) verdict = resolution === 'allow' ? 'Generating' : 'Dismissed';
  else if (asked.toolName === ASSET_DELETE_TOOL) verdict = resolution === 'allow' ? 'Deleted' : 'Kept';
  const words = resolution === 'deny' ? wordsIn(denyMessage) : null;
  return words ? `${verdict}: “${words}”` : verdict;
}
