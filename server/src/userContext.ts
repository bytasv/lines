import { devRuntime } from './devRuntime.ts';
import type { ClientMessage, ServerMessage, SessionLayout, SessionMeta, SocketAccess, TranscriptEvent, UsageSnapshot, UserUiSettings } from '@lines/shared';
import { readGenSummary, allSessionGroups, findWorktree, isLinesSession, isPrivateStudioWorkflow, isSessionMuted, keepClosedTabs, projectRoots, sanitizeSessionLayout } from '@lines/shared';
import { createStore, type Store } from './store.ts';
import { AuthManager } from './auth.ts';
import { OpenaiAuthManager } from './openaiAuth.ts';
import { OpenaiUsagePoller } from './openaiUsage.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { McpConnections } from './mcpConnections.ts';
import { SessionManager } from './sessions.ts';
import { SpendHistory } from './spendHistory.ts';
import { PushNotifier } from './pushNotifier.ts';
import { UsagePoller } from './usage.ts';
import { WorkflowEngine } from './workflows.ts';
import { hiddenFromGuests } from './guestWorkflows.ts';
import { GoalEngine } from './goals.ts';
import { ReplySuggester } from './replySuggestions.ts';
import { LinesWatcher } from './linesWatch.ts';
import { RecipeEngine } from './recipes.ts';
import { StorageSyncClient, THROTTLED } from './sync.ts';
import { ProjectKeyRegistry } from './projectKeys.ts';
import { PresenceTracker } from './presence.ts';
import * as worktreeCommands from './worktreeCommands.ts';
import * as workflowCommands from './workflowCommands.ts';
import { ownSigningKey } from './syncSignature.ts';
import { MemorySyncer } from './memory.ts';
import type { WorkerClient } from './workerClient.ts';
import { watchSharedTranscripts } from './transcriptWatch.ts';
import { startSlimming } from './transcriptSlim.ts';
import fs from 'node:fs';
import path from 'node:path';
import { sessionForClient } from './sessionWire.ts';
import { GenAi } from './genAi.ts';
import { isGenAiTool } from './mcpWorkflowTools.ts';

const STORAGE_URL = process.env.STORAGE_URL ?? 'http://localhost:8790';

/**
 * The installed app's data root, set on a dev bridge (Tilt) that runs beside it.
 * Its sessions are shown here read only; sessions this bridge creates stay local.
 */
const SHARED_ROOT = process.env.LINES_SHARED_ROOT || null;

export const READ_ONLY_SESSION = 'This session runs in the installed Lines app, so it is read-only here.';

/**
 * What a browser may still send for a locked session (see `lockReason`): reads,
 * plus forkLockedSession, which reads the session to create a new one and never
 * writes the source.
 */
export const READ_ONLY_MESSAGES: ReadonlySet<ClientMessage['type']> = new Set<ClientMessage['type']>([
  'loadTranscript',
  'presence',
  'contextBreakdown',
  'fileRequest',
  'forkLockedSession',
]);

/** What the inbox knows of a read-only session here, by the fields it has on any other. */
type PutAside = Pick<SessionMeta, 'inboxHidden' | 'seenAt'>;

function loadPutAside(file: string): Record<string, PutAside> {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, PutAside>) : {};
  } catch {
    return {};
  }
}

function loadIdSet(file: string): Set<string> {
  try {
    const ids = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * The whole surface the bridge uses on a browser connection — structural, not
 * `ws.WebSocket`, so a connection can arrive over something other than a direct
 * socket (a relay channel) and still be handed to the same `handleConnection`.
 * A real `ws.WebSocket` satisfies this as-is.
 *
 * Keep it to what the bridge genuinely calls. Every addition is one more thing
 * an alternative transport has to implement.
 */
export interface BrowserLink {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /** Drop without a close handshake; used only by the shutdown path. */
  terminate(): void;
  on(event: 'message', cb: (raw: unknown) => void): unknown;
  on(event: 'close', cb: () => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  /** Compared against OPEN (1) numerically, so no ws constant is needed.
   *  `close()` must move this off OPEN synchronously — broadcast relies on it to
   *  avoid closing the same slow link on every subsequent message. */
  readonly readyState: number;
  /** Bytes queued but not yet flushed to the peer — the backpressure signal
   *  broadcast() uses. An implementation with no queue may report 0. */
  readonly bufferedAmount: number;
}

/** `WebSocket.OPEN`, inlined so BrowserLink implementations need no ws import. */
export const LINK_OPEN = 1;

/**
 * Backpressure thresholds for the broadcast fan-out, mirroring the worker's
 * OUTBOX_CAP policy at the other end of the pipe.
 *
 * `ws.send()` buffers without limit. On loopback the socket drains instantly, so
 * nothing ever queued and these never trip; over a relay a suspended laptop makes
 * bridge memory climb without bound. Deliberately generous — normal use must
 * never reach them.
 */
/*
 * Raised by a third when end-to-end encryption landed. The thresholds are read
 * off the *socket's* queue, and an encrypted frame is base64 — the relay's own
 * envelope is JSON, so the payload has to survive JSON — which inflates every
 * byte by ~33%. Left unchanged, an encrypted link would start shedding stream
 * deltas at three quarters of the traffic an unencrypted one tolerated, purely
 * because of the encoding.
 *
 * Still deliberately generous: normal use must never reach them.
 */
const SEND_HIGH_WATER = 5.5 * 1024 * 1024;
const SEND_HARD_LIMIT = 43 * 1024 * 1024;

/**
 * Stream deltas are the only droppable traffic: they are never persisted, and
 * the browser refetches the transcript on reconnect, so losing one costs a
 * partially-typed token — not state. Exactly the worker's rule in worker.ts.
 */
function isDroppable(msg: ServerMessage): boolean {
  return (
    msg.type === 'event' &&
    msg.event.kind === 'sdk' &&
    (msg.event.data as { type?: string } | null)?.type === 'stream_event'
  );
}

/**
 * What to do with one message for one link, given how much that link already has
 * queued. Pure so the policy is testable without a socket:
 *
 * - `send`  — normal case, and every critical message under the hard limit
 * - `skip`  — a stream delta for a link that is falling behind
 * - `close` — even critical traffic is backing up; drop the client and let it
 *             resync from `hello`
 */
export function linkSendAction(msg: ServerMessage, bufferedAmount: number): 'send' | 'skip' | 'close' {
  if (bufferedAmount > SEND_HARD_LIMIT) return 'close';
  if (bufferedAmount > SEND_HIGH_WATER && isDroppable(msg)) return 'skip';
  return 'send';
}

/**
 * Which session a broadcast is about, or null when it is about the user rather
 * than one of their sessions.
 *
 * The distinction is the whole of the fan-out rule below, so it is derived from
 * the message shape in one place: anything carrying a `sessionId` is per-session,
 * and everything else — settings, workflows, usage, auth, the guard allowlist,
 * project lists, update status — describes the account.
 */
export function sessionIdOf(msg: ServerMessage): string | null {
  return 'sessionId' in msg && typeof msg.sessionId === 'string'
    ? msg.sessionId
    : msg.type === 'sessionUpsert'
      ? msg.session.id
      : null;
}

/**
 * May this socket receive this broadcast?
 *
 * Default-deny for anything account-wide: a guest is on someone else's machine,
 * so `settings`, `workflows`, `usage`, `authStatus` and friends are none of their
 * business — and several would leak the host's project paths or Claude account.
 *
 * The exceptions are the machine's own health, `workerStatus` and
 * `storageStatus` — a guest whose turns are about to fail needs to know why, and
 * neither carries anything private — and, for a machine share only, `projects`
 * and `projectKeys`, the plan usage windows (`usage` / `openaiUsage`, sanitized
 * by `guestPayloadFor` in `fanOut`), plus the workflow library when the grant may
 * create sessions.
 */
export function mayReceive(
  msg: ServerMessage,
  sessionId: string | null,
  access: SocketAccess,
): boolean {
  if (access.scope === 'owner') return true;
  // The agent's Kubi design calls run in the owner's browser, signed in to the
  // owner's Kubi: a guest's tab would draw into the guest's own account instead,
  // and the HTML is the owner's design work. Never sent to a guest at all, and
  // neither is anything about the pictures taken of those designs, nor what a guest's
  // own `kubiLooks` asks of the owner's Design worker.
  if (
    msg.type === 'kubiDesignRequest' ||
    msg.type === 'kubiDesignClaimed' ||
    msg.type === 'kubiDesignCancel' ||
    msg.type === 'kubiPreviewRequest' ||
    msg.type === 'kubiPreviewProgress' ||
    msg.type === 'kubiPreviewResult' ||
    msg.type === 'kubiPreviewShotDone' ||
    msg.type === 'kubiLooksRequest'
  ) {
    return false;
  }
  if (sessionId) {
    // A machine grant covers every session on the machine; a session share
    // covers exactly its own.
    return access.scope === 'machine' || !!access.sessionIds?.includes(sessionId);
  }
  // A machine share lends the projects too (see `buildHello`), so their changes
  // follow live rather than waiting for the guest's next `hello`.
  if (access.scope === 'machine' && (msg.type === 'projects' || msg.type === 'projectKeys')) {
    return true;
  }
  // A machine guest's turns spend the host's plan windows, so they see them; the
  // payload is cut down to `guestUsage` before it is sent.
  if (access.scope === 'machine' && (msg.type === 'usage' || msg.type === 'openaiUsage')) {
    return true;
  }
  // A machine guest who may start sessions sees the host's workflow library (see
  // `buildHello`) so they can start one with a workflow; it follows live too.
  // Read only — authoring stays owner-only in MESSAGE_AUTHZ.
  if (
    access.scope === 'machine' &&
    access.caps.createSessions &&
    (msg.type === 'workflows' || msg.type === 'sharedWorkflows')
  ) {
    return true;
  }
  // The owner's sidebar layout follows live for a machine guest; the rest of
  // `settings` never leaves — `guestPayloadFor` cuts it down to the layout.
  if (access.scope === 'machine' && msg.type === 'settings') return true;
  return msg.type === 'workerStatus' || msg.type === 'storageStatus' || msg.type === 'pong';
}

/** The owner's sidebar layout, the one slice of their settings a machine guest gets. */
export function guestSessionLayout(settings: UserUiSettings | null | undefined): SessionLayout {
  return sanitizeSessionLayout({ sessionGroups: settings?.sessionGroups ?? {}, sessionOrder: settings?.sessionOrder ?? {} });
}

/**
 * The part of a plan usage snapshot a machine guest may see: the windows their
 * turns spend, the plan name and whether the limit is hit. An allowlist, so the
 * money (`credits`, reset credits) and any field added later stay on the machine.
 */
export function guestUsage(snapshot: UsageSnapshot | null): UsageSnapshot | null {
  if (!snapshot) return null;
  const { windows, fetchedAt, plan, limitReached } = snapshot;
  return { windows, fetchedAt, plan, limitReached, allowed: snapshot.allowed };
}

/**
 * Keeps Gen AI out of what a guest gets of a transcript: the runs, the agent's calls to
 * its tools and their results, and the cards. Every guest: Gen AI is switched on per user,
 * and this machine has no way to ask about a guest, whose sign-in it never keeps.
 *
 * One per context, shown every live event, since a tool's result names only the call it
 * answers.
 */
export class GuestGenFilter {
  /** Calls whose results are left out, newest last. */
  private readonly calls = new Set<string>();
  /** Where a hidden call is being written in a session's current message. */
  private readonly writing = new Map<string, Set<number>>();

  /** The event without its Gen AI parts: the same object when it has none, null when it has nothing else. */
  strip(event: TranscriptEvent, sessionId = ''): TranscriptEvent | null {
    if (event.kind === 'gen') return null;
    const data = event.data as Record<string, unknown> | null;
    if (event.kind === 'permission') {
      if (typeof data?.toolName === 'string' && isGenAiTool(data.toolName)) return null;
      const answered = data?.updatedInput as Record<string, unknown> | undefined;
      // A resolution carries no tool name, but it does carry what was approved.
      return answered && readGenSummary(answered) ? { ...event, data: { ...data, updatedInput: undefined, denyMessage: undefined } } : event;
    }
    if (event.kind !== 'sdk' || !data) return event;
    if (data.type === 'stream_event') return this.stream(data, sessionId) ? event : null;
    const message = data.message as { content?: unknown } | undefined;
    if (!Array.isArray(message?.content)) return event;
    const content = (message.content as Record<string, unknown>[]).filter((part) => {
      if (part?.type === 'tool_use' && isGenAiTool(String(part.name ?? ''))) {
        this.remember(String(part.id));
        return false;
      }
      return !(part?.type === 'tool_result' && this.calls.has(String(part.tool_use_id)));
    });
    if (content.length === message.content.length) return event;
    if (!content.length) return null;
    // `tool_use_result` is the whole answer again, beside the message.
    const { tool_use_result: _result, ...rest } = data;
    return { ...event, data: { ...rest, message: { ...message, content } } };
  }

  /** Whether a piece of a message still being written may be shown. */
  private stream(data: Record<string, unknown>, sessionId: string): boolean {
    const e = data.event as { type?: string; index?: number; content_block?: { type?: string; name?: string; id?: string } } | undefined;
    if (e?.type === 'message_start') this.writing.delete(sessionId);
    if (e?.type === 'content_block_start' && e.content_block?.type === 'tool_use' && isGenAiTool(e.content_block.name ?? '')) {
      if (e.content_block.id) this.remember(e.content_block.id);
      if (!this.writing.has(sessionId)) this.writing.set(sessionId, new Set());
      this.writing.get(sessionId)!.add(e.index ?? -1);
      return false;
    }
    return !(e?.index !== undefined && this.writing.get(sessionId)?.has(e.index));
  }

  private remember(id: string): void {
    this.calls.add(id);
    if (this.calls.size > 2000) this.calls.delete(this.calls.values().next().value!);
  }
}

/** A session as a guest gets it: without what only the owner's own view keeps up to date. */
export function guestSession(full: SessionMeta): SessionMeta {
  // It waits on something of the owner's; which tool is not said.
  const session = isGenAiTool(full.pendingPermissionTool ?? '') ? { ...full, pendingPermissionTool: undefined } : full;
  const { unseenDesigns, seenAt, inboxHidden, ...rest } = session;
  const asked = [...(session.queued ?? []), ...(session.steering ?? [])].some((m) => m.viaAsk) || session.workflow?.taskVia;
  if (!unseenDesigns && seenAt === undefined && !inboxHidden && !asked) return session;
  if (!asked) return rest;
  const { taskVia: _task, ...workflow } = session.workflow ?? {};
  return {
    ...rest,
    ...(rest.queued ? { queued: rest.queued.map(withoutAsk) } : {}),
    ...(rest.steering ? { steering: rest.steering.map(withoutAsk) } : {}),
    ...(rest.workflow ? { workflow: workflow as SessionMeta['workflow'] } : {}),
  };
}

/**
 * What the owner told their coordinator is between the two of them, and may be about
 * other sessions: a guest sees the message that came of it, never that.
 */
function withoutAsk<T extends { viaAsk?: string }>(from: T): T {
  if (!from.viaAsk) return from;
  const { viaAsk: _ask, ...rest } = from;
  return rest as T;
}

/**
 * The lines of a transcript file as a guest gets them (see {@link withoutAsk} and
 * {@link GuestGenFilter}). `whole`: the file they are a page of, since a call may be on
 * the page before its result's.
 */
export function guestTranscript(lines: string[], whole: string[] = lines): string[] {
  const about = (line: string) => line.includes('"gen"') || line.includes('mcp__lines__gen_') || line.includes('mcp__lines__asset_');
  if (whole.some(about)) {
    const filter = new GuestGenFilter();
    if (whole !== lines) for (const line of whole) if (about(line)) filter.strip(JSON.parse(line) as TranscriptEvent);
    lines = lines.flatMap((line) => {
      if (!about(line) && !line.includes('"tool_result"') && !line.includes('"updatedInput"')) return [line];
      const event = JSON.parse(line) as TranscriptEvent;
      const kept = filter.strip(event);
      return kept === event ? [line] : kept ? [JSON.stringify(kept)] : [];
    });
  }
  return lines.map((line) => {
    if (!line.includes('"viaAsk"')) return line;
    const event = JSON.parse(line) as TranscriptEvent;
    return JSON.stringify({ ...event, data: withoutAsk(event.data as { viaAsk?: string }) });
  });
}

/**
 * The version of a broadcast a guest socket gets instead, or undefined when it is
 * sent to guests unchanged.
 */
export function guestPayloadFor(msg: ServerMessage): ServerMessage | undefined {
  if (msg.type === 'workflows' || msg.type === 'sharedWorkflows') {
    return { ...msg, workflows: msg.workflows.filter((w) => !isPrivateStudioWorkflow(w)) };
  }
  // An owner can attach a private workflow to a blank session already visible
  // on a shared machine. Remove the old row from guest clients only.
  if (msg.type === 'sessionUpsert' && hiddenFromGuests(msg.session)) {
    return { type: 'sessionDeleted', sessionId: msg.session.id };
  }
  if (msg.type === 'sessionUpsert') {
    const session = guestSession(msg.session);
    return session === msg.session ? undefined : { ...msg, session };
  }
  if (msg.type === 'event') {
    const data = msg.event.data as { viaAsk?: string } | null;
    return data?.viaAsk ? { ...msg, event: { ...msg.event, data: withoutAsk(data) } } : undefined;
  }
  if (msg.type === 'usage' || msg.type === 'openaiUsage') return { ...msg, usage: guestUsage(msg.usage) };
  // Never undefined for `settings`: the caller would send the whole blob instead.
  if (msg.type === 'settings') return { type: 'sessionLayout', layout: guestSessionLayout(msg.settings) };
  return undefined;
}

/**
 * Everything the bridge holds for one user. Isolation is structural: each
 * context's SessionManager/WorkflowEngine only ever contain the owner's
 * state, so a client-supplied sessionId from another user no-ops for free.
 */
export interface UserContext {
  userId: string;
  store: Store;
  auth: AuthManager;
  /** The connected OpenAI (ChatGPT) account, for sessions on a Codex model.
   *  Its own manager, not a mode of `auth`: the two share no tokens, no refresh
   *  model and no wire messages. */
  openaiAuth: OpenaiAuthManager;
  /** ChatGPT plan usage, the OpenAI mirror of `usage`. */
  openaiUsage: OpenaiUsagePoller;
  guard: GuardAllowlist;
  /** User-managed MCP servers, spliced into every session's query options. */
  mcp: McpConnections;
  /** Cross-machine agent memory, and the review gate in front of its writes. */
  memory: MemorySyncer;
  sessions: SessionManager;
  workflows: WorkflowEngine;
  /** Session goals: judge each settled turn, auto-continue until met. */
  goals: GoalEngine;
  recipes: RecipeEngine;
  usage: UsagePoller;
  /** This machine's day-resolution spend ledger, for the hello snapshot. */
  spendHistory: SpendHistory;
  /** Gen AI: storage's jobs as this machine follows them. Says itself whether this user has it. */
  genAi: GenAi;
  /** This user's subscribed devices, and the Web Push of session alerts to them. */
  pushNotifier: PushNotifier;
  /** cwd -> machine-independent project identity; groups sessions across installs. */
  projectKeys: ProjectKeyRegistry;
  /**
   * Who is watching which of this user's sessions. In memory only, and reset by a
   * bridge restart — which is correct: nobody is watching anything across one.
   */
  presence: PresenceTracker;
  /**
   * This user's live browser connections, each with what it may see.
   *
   * A Map rather than a Set because the fan-out is now scoped: a guest socket
   * must not receive messages about sessions outside its grant, nor any of the
   * owner's account-wide state. The access lives here rather than on BrowserLink
   * — that interface is a deliberately minimal structural contract (see
   * browserLink.test.ts) and access data has no business in it.
   */
  sockets: Map<BrowserLink, SocketAccess>;
  broadcast: (msg: ServerMessage) => void;
  /**
   * Freshest verified Clerk token (handshake or relay); null in local no-auth mode.
   * Setting the first one (null -> token) flushes the sync outbox if it is not empty.
   */
  clerkToken: string | null;
  /** Storage-server sync; inert until clerkToken is set. */
  sync: StorageSyncClient;
  /**
   * Flush queued deletes, pull remote state and LWW-merge it in, then push local
   * state up. Fire-and-forget. `force` bypasses the pull throttle once (recovery,
   * the indicator's "Sync now").
   */
  syncNow: (opts?: { force?: boolean }) => Promise<void>;
  /** Re-pull other users' published workflows and broadcast if they changed. */
  refreshShared: () => Promise<void>;
  /** Re-pull the shared step library, resolve pins, and broadcast if changed. */
  refreshSharedSteps: () => Promise<void>;
  /** Re-pull other users' published recipes and broadcast if they changed. */
  refreshSharedRecipes: () => Promise<void>;
  touchedAt: number;
  /** A session as this user's browsers are shown it (read-only marking on a dev bridge). */
  presentSession: (session: SessionMeta) => SessionMeta;
  /** Why this session may not be driven from here, or null when it may. */
  lockReason: (sessionId: string) => string | null;
  /**
   * Take a read-only session out of this bridge's inbox, or mark it seen there. The row is
   * the installed app's, so it is kept beside it: that app's own inbox does not change.
   */
  putAside: (sessionId: string, how: PutAside) => void;
  /**
   * Continue a locked session in a new one this bridge owns (see
   * SessionManager.forkFromShared). Rejects with a human-readable reason for a
   * session that is not locked, or while the installed app runs a turn in it.
   */
  forkLockedSession: (sessionId: string) => Promise<SessionMeta>;
}

/**
 * Construct one user's full stack and wire the same crosslinks the bridge
 * previously wired for its singletons (auth change/refresh handlers, the
 * usage-refresh-on-result hook, worker attachment).
 *
 * `observe` sees every broadcast before the socket fan-out — the registry
 * uses it to track session ownership from upsert/delete messages.
 */
export function buildUserContext(
  userId: string,
  storeRoot: string,
  worker: WorkerClient,
  observe?: (msg: ServerMessage) => void,
): UserContext {
  const sharedRoot = SHARED_ROOT && userId !== 'local' ? path.join(SHARED_ROOT, 'users', userId) : null;
  const store = createStore(storeRoot, sharedRoot ? { sharedRoot } : {});
  // Sessions this bridge created, beside a shared root. Everything else came from
  // the installed app through storage and is read only here.
  const devSessionsFile = path.join(storeRoot, 'dev-sessions.json');
  const devOwned = sharedRoot ? loadIdSet(devSessionsFile) : null;
  const putAsideFile = path.join(storeRoot, 'dev-inbox.json');
  const aside = sharedRoot ? loadPutAside(putAsideFile) : {};
  let linesWatcher: LinesWatcher | null = null;
  /** Ids seen so far; set once the SessionManager has loaded, so a new id is a new session. */
  let knownSessions: Set<string> | null = null;
  const classify = (id: string, pulled: boolean) => {
    if (!devOwned || !knownSessions || knownSessions.has(id)) return;
    knownSessions.add(id);
    if (pulled) return;
    devOwned.add(id);
    fs.writeFileSync(devSessionsFile, JSON.stringify([...devOwned]), { mode: 0o600 });
  };
  // Kept off storage: a dev bridge's own sessions, and the coordinator, which belongs to one machine.
  const isLocalOnly = (id: string) => !!devOwned?.has(id) || isLinesSession(sessions.get(id));
  const lockReason = (id: string): string | null =>
    devOwned && knownSessions && sessions.get(id) && !devOwned.has(id) ? READ_ONLY_SESSION : null;
  const guard = new GuardAllowlist(store);
  const mcp = new McpConnections(store);
  const sockets = new Map<BrowserLink, SocketAccess>();
  const presence = new PresenceTracker();
  const sync = new StorageSyncClient(
    STORAGE_URL,
    () => ctx.clerkToken,
    (marks) => store.saveSyncWatermarks(marks),
    store.loadSyncWatermarks(),
    // Why sync went down, on disk: the bridge console isn't reachable on a
    // desktop/VPS install, so the `syncLog` file request reads this back.
    (entry) => store.appendSyncLog(entry),
    {
      // Bound into every workflow, step and recipe it signs: one machine key signs
      // for every account on this machine, so the signature has to say whose row it is.
      account: userId,
      // Writes storage has not confirmed, across restarts (see SyncOutbox).
      outbox: store.loadSyncOutbox(),
      persistOutbox: (outbox) => store.saveSyncOutbox(outbox),
      // Storage came back (or a token did): everything queued goes now, past the
      // pull throttle, instead of waiting for the next hello.
      onRecovered: () => void ctx.syncNow({ force: true }),
      // `knownSessions` is set once the SessionManager exists; before that there is nothing to count.
      localSessions: () => (knownSessions ? sessions.list().filter((s) => !isLocalOnly(s.id)) : []),
    },
  );
  // Storage/Supabase reachability flips → tell this user's browsers so they can
  // show the "cloud sync unavailable" notice (local persistence still works).
  sync.onStatusChange = (storage) => broadcast({ type: 'storageStatus', storage });
  const pushNotifier = new PushNotifier(store);
  // Group ids are UUIDs, so the flattened list resolves any session's group
  // without a cwd -> project-key lookup (see `allSessionGroups`).
  pushNotifier.isMuted = (session) => isSessionMuted(session, allSessionGroups(store.loadSettings()));

  // Turns another bridge is running in a shared transcripts folder (see
  // transcriptWatch): shown as running here, never pushed to storage.
  const remoteTurns = new Map<string, number>();
  const remoteAnnounced = new Map<string, number>();
  /** A session as this bridge's browsers see it: read only and, mid remote turn, running. */
  // As browsers see it: bridge-only fields dropped (sessionWire.ts), and a
  // session another app drives shown read-only.
  const presentSession = (full: SessionMeta): SessionMeta => {
    const session = sessionForClient(full);
    if (!lockReason(session.id)) return session;
    const startedAt = remoteTurns.get(session.id);
    return startedAt !== undefined && session.status === 'idle'
      ? { ...session, ...aside[session.id], readOnly: true, status: 'running', turnStartedAt: startedAt }
      : { ...session, ...aside[session.id], readOnly: true };
  };
  const putAside = (id: string, how: PutAside): void => {
    const session = sessions.get(id);
    if (!session || !lockReason(id)) return;
    aside[id] = { ...aside[id], ...how };
    fs.writeFileSync(putAsideFile, JSON.stringify(aside), { mode: 0o600 });
    fanOut(withRemoteTurn({ type: 'sessionUpsert', session }));
  };
  const forkLockedSession = async (id: string): Promise<SessionMeta> => {
    if (!lockReason(id)) throw new Error('This session is not read-only here, so there is nothing to fork.');
    // Mid-turn the transcript and the CLI conversation are both still growing; a
    // copy now would freeze half a turn.
    if (remoteTurns.has(id)) throw new Error("Wait for the installed app's turn to finish");
    // The new id is classified dev-owned by its own upsert (outside sync.applying),
    // which also keeps it out of storage.
    return sessions.forkFromShared(id);
  };
  const withRemoteTurn = (msg: ServerMessage): ServerMessage =>
    msg.type === 'sessionUpsert' ? { ...msg, session: presentSession(msg.session) } : msg;

  const broadcast = (msg: ServerMessage) => {
    observe?.(msg);
    // Push-on-persist: every state change surfaces as a broadcast, so this one
    // hook covers all persist paths. No-ops while pulled state is applied.
    if (msg.type === 'sessionUpsert') {
      classify(msg.session.id, sync.applying);
      // A dev bridge's own sessions never reach storage, so the installed app never lists them.
      if (!isLocalOnly(msg.session.id)) sync.pushSession(msg.session);
      // Not while pulled state is applied: `adoptSynced` upserts sessions that ran
      // on another machine, reset to idle here — that machine pushes for them.
      if (!sync.applying) pushNotifier.onSessionUpsert(msg.session);
    } else if (msg.type === 'sessionDeleted') {
      if (!isLocalOnly(msg.sessionId)) sync.deleteSession(msg.sessionId);
      pushNotifier.forget(msg.sessionId);
    }
    else if (msg.type === 'workflows') sync.pushWorkflows(msg.workflows);
    // Push the full own history, not just the heads in msg.steps — else the debounce
    // coalesces intermediate versions away and storage never records them.
    else if (msg.type === 'steps') sync.pushSteps(workflows.listOwnStepVersions());
    // Same reason as steps: heads alone would let the debounce coalesce
    // intermediate versions away before they ever reach Postgres.
    else if (msg.type === 'recipes') sync.pushRecipes(recipes.listOwnRecipeVersions());
    fanOut(withRemoteTurn(msg));
    linesWatcher?.observe(msg);
  };

  const genFilter = new GuestGenFilter();
  const fanOut = (msg: ServerMessage) => {
    // Fed whether or not a guest is here: one who joins gets results of calls made before.
    const forGuests = msg.type === 'event' ? genFilter.strip(msg.event, msg.sessionId) : undefined;
    const payload = JSON.stringify(msg);
    // Serialized at most once, and only when a guest socket is due a cut-down copy.
    let guestPayload: string | undefined;
    const sessionId = sessionIdOf(msg);
    for (const [ws, access] of sockets) {
      if (ws.readyState !== LINK_OPEN) continue;
      if (!mayReceive(msg, sessionId, access)) continue;
      if (
        access.scope !== 'owner' &&
        sessionId &&
        msg.type !== 'sessionUpsert' &&
        hiddenFromGuests(sessions.get(sessionId))
      ) continue;
      const action = linkSendAction(msg, ws.bufferedAmount);
      if (action === 'skip') continue;
      if (action === 'close') {
        // Even critical messages are backing up, so this client is wedged rather
        // than merely slow. Dropping it is safe: `hello` is a complete state
        // snapshot, so whatever it missed arrives whole when it reconnects.
        console.warn(`[ws] dropping a client backed up by ${Math.round(ws.bufferedAmount / 1e6)}MB`);
        ws.close(1013, 'too slow');
        // No sockets.delete here — the 'close' handler owns removal, and
        // readyState has already left OPEN so the next broadcast skips it.
        continue;
      }
      if (access.scope !== 'owner') {
        if (forGuests === null) continue;
        if (guestPayload === undefined) {
          const cut = msg.type === 'event' && forGuests && forGuests !== msg.event ? { ...msg, event: forGuests } : msg;
          const guestMsg = guestPayloadFor(cut);
          guestPayload = guestMsg ? JSON.stringify(guestMsg) : cut === msg ? payload : JSON.stringify(cut);
        }
        ws.send(guestPayload);
        continue;
      }
      ws.send(payload);
    }
  };

  // Push is suppressed while a review is pending: overwriting the remote row would
  // destroy the very state the user is being asked about, which is itself a silent
  // decision. A reject unblocks it (and is what converges the fleet).
  const pushGuard = () => {
    if (!guard.pendingReview) sync.pushGuardAllowlist(guard.blob());
  };
  guard.onChange = (entries) => {
    broadcast({ type: 'guardAllowlist', entries });
    pushGuard();
  };
  guard.onReview = (review) => broadcast({ type: 'guardAllowlistReview', review });

  // Same three lines, same reasoning as the guard's — including the suppression
  // of the push while a review is pending.
  const pushMcp = () => {
    if (!mcp.pendingReview) sync.pushMcpConnections(mcp.blob());
  };
  mcp.onChange = (connections) => {
    broadcast({ type: 'mcpConnections', connections });
    pushMcp();
    // The guard has no equivalent of this third line: its entries are read per
    // decision, while `mcpServers` is frozen into a query when it is created. So
    // without pushing the new list onto the live ones, a connection added here
    // would not exist for any running session — and, reporting no status, could
    // never be authorized either.
    void sessions.applyMcpServers();
  };
  mcp.onReview = (review) => broadcast({ type: 'mcpConnectionsReview', review });

  const projectKeys = new ProjectKeyRegistry(store, (keys) => {
    sync.pushProjectKeys(keys);
    broadcast({ type: 'projectKeys', projectKeys: keys });
  });

  // Cross-machine agent memory: disk is the SDK-facing cache, storage is the
  // shared source of truth. Pushed on turn end (below) and on connect (syncNow).
  const memory = new MemorySyncer(store, projectKeys);
  // Same shape as the guard's and the MCP list's: a pulled change is staged and
  // announced, never applied. Agent memory is read into every session's prompt
  // on this machine, so an unreviewed write is prompt injection that persists.
  memory.onReview = (review) => broadcast({ type: 'memoryReview', review });

  const auth = new AuthManager(store);
  const openaiAuth = new OpenaiAuthManager(store);
  const usage = new UsagePoller(broadcast, auth);
  // Reads codex's own credential per request; see openaiUsage.ts for why that is
  // safe when writing it a second time would not be.
  const openaiUsage = new OpenaiUsagePoller(broadcast, store);

  // Before the SessionManager, which is its only writer.
  const spendHistory = new SpendHistory(store, broadcast);

  const ownSeq = new Map<string, number>();
  const sessions = new SessionManager(
    store,
    guard,
    (msg) => {
      if (msg.type === 'event') {
        ownSeq.set(msg.sessionId, Math.max(ownSeq.get(msg.sessionId) ?? -1, msg.event.seq));
        remoteTurns.delete(msg.sessionId); // this bridge is driving it now
      }
      broadcast(msg);
      // A result message means plan usage just changed — refresh the poller soon.
      if (
        msg.type === 'event' &&
        msg.event.kind === 'sdk' &&
        (msg.event.data as { type?: string } | null)?.type === 'result'
      ) {
        usage.refreshSoon();
        // Both pollers are nudged rather than the one matching the turn's provider:
        // this hook sees a settled `result` with no provider on it, and both are
        // debounced and rate-limited, so the wrong one is a no-op rather than a
        // request.
        openaiUsage.refreshSoon();
        // Turn end is when the agent may have written memory; the mtime-diff also
        // catches hand-edits made outside a turn for free.
        // The manifest only advances once storage has the files (see collectChanged).
        const changed = memory.collectChanged();
        if (changed) sync.pushMemory(changed.files, changed.commit);
      }
    },
    auth,
    mcp,
    openaiAuth,
    userId,
    spendHistory,
  );
  sessions.attachWorker(worker);
  sessions.lockReason = lockReason;
  knownSessions = new Set(sessions.list().map((s) => s.id));
  // Live view of the installed app's turns, from its transcripts folder.
  const sharedTranscripts = store.sharedTranscriptsRoot;
  if (sharedTranscripts) watchSharedTranscripts(sharedTranscripts, ownSeq, (sessionId, event) => {
    if (!lockReason(sessionId)) return; // only sessions the installed app runs
    broadcast({ type: 'event', sessionId, event });
    const was = remoteTurns.has(sessionId);
    const data = event.data as { type?: string; recovering?: boolean } | null;
    if (event.kind === 'user' && !was) remoteTurns.set(sessionId, event.ts);
    else if (event.kind === 'sdk' && data?.type === 'result' && !data.recovering) remoteTurns.delete(sessionId);
    const now = Date.now();
    // Re-announced every few seconds mid-turn, so a reloaded page (whose hello
    // snapshot shows this bridge's own idle row) picks the turn back up.
    if (was === remoteTurns.has(sessionId) && (!was || now - (remoteAnnounced.get(sessionId) ?? 0) < 5000)) return;
    remoteAnnounced.set(sessionId, now);
    const session = sessions.get(sessionId);
    if (session) fanOut(withRemoteTurn({ type: 'sessionUpsert', session }));
  });

  const genAi = new GenAi({
    base: STORAGE_URL,
    token: () => ctx.clerkToken,
    sessions,
    store,
    // The tools are part of a query's options: an idle one starts again with them, or without.
    onAccessChange: () => sessions.recycleIdleQueries(),
    ask: (sessionId, request) => sessions.helper({ ...request, sessionId, claudeModel: 'claude-haiku-5-5' }),
    onTagged: () => ctx.broadcast({ type: 'genLibraryChanged' }),
    onArrived: ({ sessionId, requestId, ...run }) => {
      if (requestId) sessions.genRan(sessionId, requestId, run);
    },
  });
  sessions.genAi = genAi;

  const workflows = new WorkflowEngine(store, sessions, broadcast, userId, sync);
  // A plan step whose turn is already settled when its plan is approved (codex's
  // card, or a plan approved after a question about it): the advance has to be
  // asked for rather than fall out of the settle.
  sessions.onPlanApproved = (sessionId, stepIndex, note) =>
    note ? workflows.approveWithNote(sessionId, stepIndex, note.text, note.actor) : workflows.approve(sessionId, stepIndex);
  // Registered after WorkflowEngine, so a settle reaches the workflow first.
  const goals = new GoalEngine(sessions);
  // Step goals are judged by the same model and prompt as session goals.
  workflows.setGoalJudge((sessionId, condition) => goals.evaluate(sessionId, condition));
  // Registered last: parks, advances and goals are decided by the time it looks.
  new ReplySuggester(sessions, store);
  linesWatcher = new LinesWatcher(sessions);
  const recipes = new RecipeEngine(store, broadcast, userId);

  // Backfill: sessions that predate project keys (and any checkout opened while
  // the feature was off) get resolved once, from whatever exists on this disk.
  projectKeys.learnAll([
    ...store.loadProjects().flatMap(projectRoots),
    ...sessions.list().map((s) => s.cwd),
  ]);

  // Login/logout: tell this user's browsers, restart idle queries so their next
  // turn uses (or drops) the app-managed token, and re-check plan usage.
  auth.onChange = (status) => {
    void sessions.refreshModels(true);
    broadcast({ type: 'authStatus', auth: status });
    sessions.recycleIdleQueries();
    usage.refreshSoon();
  };
  // Token refresh: idle queries hold the old token in their spawn env.
  auth.onRefresh = () => sessions.recycleIdleQueries();

  // Connect/disconnect of the OpenAI account. No `recycleIdleQueries` and no
  // `usage.refreshSoon` counterpart: a codex turn carries no cached credential
  // (it reads `$CODEX_HOME/auth.json` per child), and the plan-usage poller is
  // Claude's.
  openaiAuth.onChange = (status) => {
    void sessions.refreshModels(true);
    broadcast({ type: 'openaiAuthStatus', auth: status });
    // A connect makes a reading possible for the first time; a disconnect has to
    // clear the one on screen.
    openaiUsage.refreshSoon();
  };
  // A device-code login fails long after the click that started it, so the
  // failure needs a channel of its own.
  openaiAuth.onError = (message) => broadcast({ type: 'openaiAuthError', message });

  const refreshShared = async () => {
    const list = await sync.pullShared();
    // The engine's view, not the raw pull: it drops rows that are really this
    // user's own (see WorkflowEngine.listShared), and broadcasting `list` would
    // hand the client back exactly the ones just filtered out.
    if (list && workflows.setShared(list)) {
      broadcast({ type: 'sharedWorkflows', workflows: workflows.listShared() });
    }
  };

  /** Re-pull the shared step library, resolve any pins not yet cached, and broadcast. */
  const refreshSharedSteps = async () => {
    const shared = await sync.pullSharedSteps();
    // Resolve any pinned versions this bridge hasn't cached (foreign pins, older versions).
    const missing = workflows.unresolvedRefs();
    if (missing.length) {
      const resolved = await sync.resolveSteps(missing);
      if (resolved) workflows.addStepVersions(resolved);
    }
    if (shared) {
      workflows.setSharedSteps(shared);
      broadcast({
        type: 'sharedSteps',
        sharedSteps: workflows.listSharedSteps(),
        pinnedSteps: workflows.listPinnedSteps(),
      });
    }
  };

  /** Re-pull the published recipe corpus and broadcast it. Nothing pins recipes,
   *  so there is no resolveSteps analogue to run alongside. */
  const refreshSharedRecipes = async () => {
    const shared = await sync.pullSharedRecipes();
    if (shared && recipes.setSharedRecipes(shared)) {
      broadcast({ type: 'sharedRecipes', sharedRecipes: recipes.listSharedRecipes() });
    }
  };

  const syncNow = async (opts?: { force?: boolean }) => {
    // Deletes before the pull: the pulled rows are filtered against the outbox
    // anyway (below), but a delete that lands first also keeps storage from
    // serving the row to every other machine for one more round.
    await sync.drainDeletes();
    const pulled = await sync.pullAll(opts);
    // A pull this recent already ran the whole routine — pushing and re-pulling
    // the shared views again would just burn egress. The browser reconnects
    // every 1.5s while a link is flapping, so this is the common path.
    if (pulled === THROTTLED) return;
    if (pulled) {
      sync.applying = true;
      try {
        // A row whose delete storage has not confirmed yet is still in what it
        // serves; adopting it would resurrect what the user deleted here.
        workflows.applySyncedAll(pulled.workflows.filter((w) => !sync.isPendingDelete('workflow', w.id)));
        workflows.applySyncedSteps(pulled.steps.filter((s) => !sync.isPendingDelete('step', s.id)));
        recipes.applySyncedRecipes(pulled.recipes.filter((r) => !sync.isPendingDelete('recipe', r.id)));
        recipes.applyStats(pulled.recipeStats);
        for (const row of pulled.sessions) {
          if (!row.deletedAt && sync.isPendingDelete('session', row.id)) continue;
          // A soft-deleted row is a tombstone to adopt, not a session: adopting it as
          // one is what made a delete on another machine come straight back here.
          if (row.deletedAt) sessions.applyRemoteDelete(row.id, row.deletedAt);
          else sessions.adoptSynced(row);
        }
        const remote = pulled.settings as UserUiSettings | null;
        // Merged before the applying flag drops, so the union is pushed once below.
        const local = store.loadSettings();
        if (remote && (remote.updatedAt ?? 0) > (local?.updatedAt ?? 0)) {
          // Field merge, not a whole-blob replace: remote still wins per field it
          // carries, but a client that predates a setting can't erase it by simply
          // omitting it from its payload. The trade-off is that clearing a key now
          // needs an explicit value — an omission no longer unsets anything.
          const { settings: merged, changed } = keepClosedTabs(local, { ...local, ...remote }, Date.now());
          // Newer than what was pulled, so the other machines take the repair pushed
          // below. Counted from the remote's time: this clock may be behind it.
          if (changed) merged.updatedAt = (remote.updatedAt ?? 0) + 1;
          store.saveSettings(merged);
          broadcast({ type: 'settings', settings: merged });
        }
        // Stage (never apply) a divergent remote allowlist. Ordering is
        // load-bearing: this has to run before the push block below, or a fresh
        // machine's first pull would upload its empty list over the populated row
        // it is about to ask the user about. reviewRemote never mutates entries,
        // so it cannot push from inside this applying window.
        guard.reviewRemote(pulled.guardAllowlist);
        // Same ordering requirement, same never-mutates guarantee.
        mcp.reviewRemote(pulled.mcpConnections);
        projectKeys.merge(pulled.projectKeys);
        // Adopted sessions may name checkouts this machine has but has never opened.
        projectKeys.learnAll(sessions.list().map((s) => s.cwd));
        // Apply after key merge/learn so slug->key resolution is as complete as possible.
        // Stage, never write. `reviewRemote` touches no file, so it is safe
        // inside this applying window for the same reason the two above are.
        memory.reviewRemote(pulled.memory ?? {});
      } finally {
        sync.applying = false;
      }
      // Everything pulled is now on disk, so the delta cursors it advanced are
      // safe to keep across a restart.
      sync.commitCursors();
    }
    // Push local state up so a fresh storage server (or a migrated install)
    // becomes complete without waiting for each item to change locally.
    if (sync.enabled) {
      sync.pushWorkflows(workflows.list());
      sync.pushSteps(workflows.listOwnStepVersions());
      sync.pushRecipes(recipes.listOwnRecipeVersions());
      sync.pushSessions(sessions.list().filter((s) => !isLocalOnly(s.id)));
      sync.pushProjectKeys(projectKeys.all());
      sync.pushMemory(memory.collectAll());
      const local = store.loadSettings();
      if (local) sync.pushSettings(local);
      pushGuard();
      pushMcp();
    }
    // Populate other users' published workflows + step library on connect/reconnect.
    await refreshShared();
    await refreshSharedSteps();
    await refreshSharedRecipes();
    // A fresh machine mints its signing key on its first sync, after the `hello`
    // that would have shown it: announce it once, so the fingerprint the user
    // compares between machines is on screen without a reconnect.
    const own = ownSigningKey();
    if (own !== announcedSigningKey) {
      announcedSigningKey = own;
      broadcast({ type: 'syncSigning', info: workflowCommands.syncSigningInfo(ctx, own) });
    }
  };
  let announcedSigningKey = ownSigningKey();
  let clerkToken: string | null = null;

  const ctx: UserContext = {
    userId,
    store,
    auth,
    openaiAuth,
    openaiUsage,
    guard,
    mcp,
    memory,
    sessions,
    workflows,
    goals,
    recipes,
    usage,
    spendHistory,
    genAi,
    pushNotifier,
    projectKeys,
    sockets,
    presence,
    broadcast,
    get clerkToken() {
      return clerkToken;
    },
    set clerkToken(token: string | null) {
      const first = !clerkToken && !!token;
      clerkToken = token;
      if (first) sync.tokenArrived();
      if (token) genAi.tokenArrived();
    },
    sync,
    syncNow,
    refreshShared,
    refreshSharedSteps,
    refreshSharedRecipes,
    touchedAt: Date.now(),
    presentSession,
    lockReason,
    putAside,
    forkLockedSession,
  };
  // Wired after ctx exists, since the command layer takes the whole context. A
  // work tree cut for a session starts detached on purpose — this is where it gets
  // the branch, once the title the branch should carry is known. Fire-and-forget:
  // failing to name a branch must never disturb the turn that is already running.
  sessions.onAutoNamed = (session, title) => {
    if (!findWorktree(store.loadProjects(), session.cwd)) return;
    void devRuntime.run(() => worktreeCommands.nameWorktreeBranch(ctx, session.cwd, title)).catch((err) => {
      console.warn('[worktrees] branch naming failed:', err);
    });
  };
  // After ctx exists — their async broadcasts reference ctx-bound state (sync token).
  usage.start();
  openaiUsage.start();
  // Runs that ended while this machine was off reach their sessions now.
  genAi.start();
  startSlimming(store, sessions);
  return ctx;
}
