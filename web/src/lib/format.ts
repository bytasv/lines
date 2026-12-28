import {
  ASSET_DELETE_TOOL,
  GEN_KINDS,
  GEN_PROPOSE_TOOL,
  hasEstimatedSpend,
  isSessionActive,
  isSessionMuted,
  packageStepReady,
  resolveStepContent,
} from '@lines/shared';
import type { GenKind, GenModel, ModelOption, ModelSpendMap, SessionGroup, SessionMeta, SessionSort, SessionStatus, StepContent, WorkflowDef, WorkflowStep } from '@lines/shared';
import { START_SESSION_TOOL } from './startSession.ts';

const STATUS_META: Record<SessionStatus, { color: string; label: string }> = {
  idle: { color: 'gray', label: 'idle' },
  running: { color: 'blue', label: 'running' },
  done: { color: 'green', label: 'done' },
  'waiting-permission': { color: 'yellow', label: 'needs permission' },
  // A workflow step's clean park reads like done: it doesn't need the user. Label
  // stays distinct from 'done' — the rank maps below key on it.
  'waiting-approval': { color: 'green', label: 'step finished' },
  error: { color: 'red', label: 'error' },
};

/** Interrupted turns have no `SessionStatus` of their own — they stay `idle`. */
const INTERRUPTED_META = { color: 'yellow', label: 'interrupted' };

/** A settled turn whose CLI process still owns background tasks — see
 *  `SessionMeta.backgroundTasks`. Not a status: the turn really is over. */
const BACKGROUND_WORK_META = { color: 'blue', label: 'background work' };

/** The agent drew designs the user has not had on screen (`SessionMeta.unseenDesigns`).
 *  Plan ready's violet, steady: something to look at, nothing waiting on the user. */
const DESIGN_READY_META = { color: 'violet', label: 'design ready' };

/** Archived sessions keep their last `status` (so unarchive restores it), but the
 *  row always reads as completed. Label must stay distinct — both ranks key on it. */
const ARCHIVED_META = { color: 'green', label: 'completed' };

/**
 * Dot color + badge label for a sidebar session row. Archived wins over
 * everything. Otherwise precedence mirrors the banner order in `SessionView`: a
 * pending permission first, then an interrupted-but-continuable turn, then the
 * plain status mapping.
 */
export function sessionRowMeta(session: SessionMeta): {
  color: string;
  label: string;
  /** Interrupted sessions are `idle`, but must still read as actionable. */
  actionable: boolean;
} {
  if (session.archived) return { ...ARCHIVED_META, actionable: false };
  if (session.status === 'waiting-permission') {
    return { ...waitingPermissionMeta(session.pendingPermissionTool), actionable: true };
  }
  // Same guard as the Continue banner — keep the two in step.
  if (session.interruptedAt && !isSessionActive(session.status) && session.status !== 'error') {
    return { ...INTERRUPTED_META, actionable: true };
  }
  // Below the two above on purpose: both of those need the user, and this does
  // not. Deliberately not actionable either — a background task is informational,
  // so a project tab shows it as a steady live dot, never a pulsing one. It also beats a workflow park
  // (`waiting-approval`, only ever set by one): the main thread ending its turn
  // while a background agent works is not a step ready for approval.
  if (
    session.backgroundTasks?.length &&
    (!isSessionActive(session.status) || session.status === 'waiting-approval')
  ) {
    return { ...BACKGROUND_WORK_META, actionable: false };
  }
  if (
    session.unseenDesigns?.length &&
    (session.status === 'idle' || session.status === 'done' || session.status === 'waiting-approval')
  ) {
    return { ...DESIGN_READY_META, actionable: false };
  }
  const meta = STATUS_META[session.status] ?? STATUS_META.idle;
  const { status } = session;
  return {
    ...meta,
    actionable:
      status !== 'idle' && status !== 'running' && status !== 'done' && status !== 'waiting-approval',
  };
}

/**
 * Where a started multi-step workflow is: the current step, 1-based, of how
 * many. Null for no workflow, one not started yet, or a single step.
 */
export function workflowStepProgress(session: SessionMeta): { step: number; total: number } | null {
  const wf = session.workflow;
  if (!wf?.started || wf.stepStatuses.length < 2) return null;
  const total = wf.stepStatuses.length;
  return { step: Math.min(Math.max(wf.stepIndex, 0), total - 1) + 1, total };
}

/**
 * What a session row's or tab's status adds after the status itself: the tool
 * waited on, the error, that an interrupted turn can continue, that a finished
 * one or some designs have not been looked at, or a running workflow's step and whose turn it is.
 * Null when there is nothing to add, as for a question or a plan: "needs answer"
 * and "plan ready" already say what the tool's name would.
 */
export function sessionStatusDetail(
  session: SessionMeta,
  opts: { actorName?: string | null; finished?: boolean } = {},
): string | null {
  if (session.archived) return null;
  if (sessionRowMeta(session).label === DESIGN_READY_META.label) {
    return `${session.unseenDesigns?.length} not seen yet`;
  }
  if (opts.finished) return null;
  if (session.status === 'waiting-permission') {
    const tool = session.pendingPermissionTool;
    return !tool || tool === 'AskUserQuestion' || tool === 'ExitPlanMode' || tool === START_SESSION_TOOL || tool === GEN_PROPOSE_TOOL
      ? null
      : tool === ASSET_DELETE_TOOL
        ? 'delete assets'
        : tool;
  }
  if (session.status === 'error') return session.errorMessage ?? null;
  if (session.interruptedAt && !isSessionActive(session.status)) return 'can continue';
  if (session.status === 'done') return 'not seen yet';
  const progress = workflowStepProgress(session);
  const parts = [
    progress && isSessionActive(session.status) ? `Step ${progress.step}/${progress.total}` : null,
    opts.actorName ?? null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** Every step of the session's workflow reached 'done' — see workflows advance():
 *  the last step is marked done with no further stepIndex bump, so there is no
 *  stored "finished" flag to read. */
export function isWorkflowFinished(session: SessionMeta): boolean {
  const wf = session.workflow;
  return (
    !!wf?.started && wf.stepStatuses.length > 0 && wf.stepStatuses.every((s) => s === 'done')
  );
}

/**
 * Whether the session reads as a finished workflow (a check, "Workflow finished")
 * rather than by its own state: not while it needs the user, has designs to look
 * at, or was completed by hand.
 */
export function readsWorkflowFinished(session: SessionMeta): boolean {
  if (session.completed || !isWorkflowFinished(session)) return false;
  const { actionable, label } = sessionRowMeta(session);
  return !actionable && label !== DESIGN_READY_META.label;
}

/**
 * The step index a failure banner may offer to skip, or null when skipping isn't
 * on the table. Mirrors WorkflowEngine.retryIfFailed's gate — the failed step has
 * to be the one parked at waiting-approval, with no advance in flight — so the
 * button never appears for a click `approve` would refuse.
 */
export function skippableFailedStep(
  session: SessionMeta,
  resolve: (step: WorkflowStep) => StepContent | undefined,
): number | null {
  const wf = session.workflow;
  if (!wf?.stepFailure || wf.advancing) return null;
  const i = wf.stepIndex;
  const step = wf.def?.steps[i];
  if (wf.def && step && !packageStepReady(wf, wf.def, resolve(step))) return null;
  return wf.stepStatuses[i] === 'waiting-approval' ? i : null;
}

/**
 * The step a manual provider switch would hand the workflow back to, or null when
 * there is none (no workflow, not started, or already finished).
 *
 * A switch is one-shot: the model is the user's for now, and the next step entry
 * re-applies the model that step names (WorkflowEngine.runStep). That is what the
 * confirm dialog has to say out loud — and `inherits` is what decides whether it
 * also has to say the step will restart from the previous step's output, since a
 * step already marked `freshStart` would have done exactly that anyway.
 *
 * Which step is next follows the stepper's own reading: a step parked for
 * approval or already done hands over to the one after it; anything else (pending,
 * running) is still the current step's turn to come.
 *
 * A `StepRef` whose content this client cannot resolve reads as inheriting — the
 * cautious answer, since the caveat is a warning and omitting it is the lie.
 */
export function stepAfterProviderSwitch(
  session: SessionMeta,
  workflow: WorkflowDef,
  lookup: (ownerId: string, stepId: string, version: number) => StepContent | undefined,
): { index: number; model: string; inherits: boolean } | null {
  const wf = session.workflow;
  if (!wf?.started || isWorkflowFinished(session)) return null;
  const current = wf.stepStatuses[wf.stepIndex];
  const index = current === 'done' || current === 'waiting-approval' ? wf.stepIndex + 1 : wf.stepIndex;
  const step = workflow.steps[index];
  if (!step) return null;
  const content = resolveStepContent(step, lookup);
  // The model the step will really take back: this run's override, if it set one.
  const model = wf.stepOverrides?.[index]?.model ?? content?.model ?? '';
  return { index, model, inherits: !content?.freshStart };
}

/**
 * Label + badge color for a `waiting-permission` session, keyed off the tool
 * that triggered the pause. `AskUserQuestion` and the new-session offer read as a
 * question and `ExitPlanMode` as a plan-ready state; every other tool is a plain permission
 * ask (the existing yellow default).
 */
export function waitingPermissionMeta(tool?: string): { label: string; color: string } {
  switch (tool) {
    case 'ExitPlanMode':
      return { label: 'plan ready', color: 'violet' };
    case 'AskUserQuestion':
    case START_SESSION_TOOL:
    case GEN_PROPOSE_TOOL:
      return { label: 'needs answer', color: 'teal' };
    default:
      return { label: 'needs permission', color: 'yellow' };
  }
}

/**
 * Which actionable state wins when a project tab can only show one dot, most
 * urgent first. Built from the same tables `sessionRowMeta` reads so a tab dot
 * can never drift from the sidebar dot it points at.
 */
const PROJECT_STATUS_ORDER = [
  waitingPermissionMeta('ExitPlanMode'), // plan ready       — violet
  waitingPermissionMeta('AskUserQuestion'), // needs answer     — teal
  waitingPermissionMeta(undefined), // needs permission — yellow
  INTERRUPTED_META, // interrupted      — yellow
  STATUS_META.error, // error            — red
];

/** Live work a project tab shows as a steady dot below anything actionable. Live
 *  state, not an event — it carries no "seen" semantics. */
const PROJECT_LIVE_ORDER = [STATUS_META.running, BACKGROUND_WORK_META];

/** Finished work, designs to look at first, that a project tab shows as a steady dot,
 *  last in priority, only while unseen and within `RECENT_FINISH_MS`. */
const PROJECT_RECENT_ORDER = [DESIGN_READY_META, STATUS_META.done, STATUS_META['waiting-approval']];

/** How long a finished session may still light its project tab, or stay in the inbox, if unseen. */
export const RECENT_FINISH_MS = 24 * 60 * 60 * 1000;

const PROJECT_LIVE_LABELS = new Set(PROJECT_LIVE_ORDER.map((m) => m.label));
const PROJECT_RECENT_LABELS = new Set(PROJECT_RECENT_ORDER.map((m) => m.label));

/** Keyed on label — all are distinct, so a rename propagates for free. */
const PROJECT_STATUS_RANK = new Map(
  [...PROJECT_STATUS_ORDER, ...PROJECT_LIVE_ORDER, ...PROJECT_RECENT_ORDER].map((m, i) => [
    m.label,
    i,
  ]),
);

/**
 * Whether a session state is acknowledged by opening its project — the store's
 * `seenSessionStatus` only keeps entries for these. Actionable states and recent
 * finishes; live work is never "seen", it simply lasts as long as it runs.
 */
export function tracksSeen(meta: { label: string; actionable: boolean }): boolean {
  return meta.actionable || PROJECT_RECENT_LABELS.has(meta.label);
}

export type { SessionSort };

/** Legacy browser-wide sort key: read only, as the fallback for a project with no `sessionPrefs` entry. */
export const SESSION_SORT_KEY = 'lines.sessionSort';

/**
 * Sidebar row order for `status` mode, most urgent first: the running turn, then
 * the states that need the user in the tab-dot order above, then everything
 * settled. Built from the same tables `sessionRowMeta` and `projectStatusMeta`
 * read, so the list order can never drift from the dot that points at it.
 */
const SESSION_SORT_ORDER = [
  STATUS_META.running,
  ...PROJECT_STATUS_ORDER,
  BACKGROUND_WORK_META,
  DESIGN_READY_META,
  STATUS_META['waiting-approval'],
  STATUS_META.done,
  ARCHIVED_META,
  STATUS_META.idle,
];

/** Keyed on label, exactly as `PROJECT_STATUS_RANK` is — all labels are distinct. */
const SESSION_SORT_RANK = new Map(SESSION_SORT_ORDER.map((m, i) => [m.label, i]));

/**
 * The closest thing to a last-activity clock: `updatedAt` is stamped by every
 * `SessionManager.upsert`, and `adoptSynced` deliberately does not restamp, so it
 * already means "last change made here or synced from elsewhere". Falls back to
 * `createdAt` for a session that has not been upserted since it was made.
 */
function lastActivityAt(session: SessionMeta): number {
  return session.updatedAt ?? session.createdAt;
}

/** The sidebar's activity clock, for the time a session row shows. */
export function sessionActivityAt(session: SessionMeta): number {
  return lastActivityAt(session);
}

const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/**
 * How long ago, as short as a row's corner allows: `now`, `4m`, `3h`, `2d`,
 * `1w`, and past four weeks the date itself (`12 Oct`) — counting weeks stops
 * meaning much.
 */
export function formatAgo(at: number, now: number = Date.now()): string {
  const ms = Math.max(0, now - at);
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  return shortDate.format(at);
}

/**
 * Comparator for a sidebar session list. `status` ranks by urgency and tie-breaks
 * on activity; a label missing from the rank table (a future `SessionStatus`)
 * sorts last rather than being guessed at — the same rule `projectStatusMeta`
 * applies by skipping.
 */
export function compareSessions(
  mode: SessionSort,
  /** `manual` only: the project's hand-placed order (see `UserUiSettings.sessionOrder`). */
  order?: readonly string[],
): (a: SessionMeta, b: SessionMeta) => number {
  if (mode === 'manual') {
    // Sessions not placed yet — new since the order was last written — go on top,
    // newest first, the way a new session lands in every other mode too.
    const at = new Map((order ?? []).map((id, i) => [id, i]));
    return (a, b) => {
      const ia = at.get(a.id);
      const ib = at.get(b.id);
      if (ia === undefined || ib === undefined) {
        return ia === ib ? b.createdAt - a.createdAt : ia === undefined ? -1 : 1;
      }
      return ia - ib;
    };
  }
  if (mode === 'created') return (a, b) => b.createdAt - a.createdAt;
  if (mode === 'activity') return (a, b) => lastActivityAt(b) - lastActivityAt(a);
  return (a, b) => {
    const rank = (s: SessionMeta) =>
      SESSION_SORT_RANK.get(sessionRowMeta(s).label) ?? SESSION_SORT_ORDER.length;
    return rank(a) - rank(b) || lastActivityAt(b) - lastActivityAt(a);
  };
}

/**
 * The one dot a project tab shows across its sessions, or `null` for the plain
 * folder icon. Three tiers, in priority order:
 *
 * 1. An unseen actionable state — pulses, most urgent first.
 * 2. Live work (`running`, `background work`) — steady, regardless of `seen`.
 * 3. An unseen finish (`design ready`, `done`, `step finished`) whose last activity falls within
 *    `RECENT_FINISH_MS` of `now` — steady.
 *
 * `seen` is the store's `seenSessionStatus` map — session id to the label the
 * user has already looked at. Matching actionable or finished states are
 * skipped, so visiting a project quiets its tab until some session reaches a
 * state the user hasn't seen yet.
 *
 * Archived sessions, and sessions in a muted group (resolved in `groups`), are
 * skipped; `completed` needs no guard of its own because
 * the server always sets it alongside `archived`. `idle`, and any label missing
 * from the rank table (a future `SessionStatus`), is skipped rather than guessed at.
 */
export function projectStatusMeta(
  sessions: SessionMeta[],
  seen: Record<string, string>,
  now: number,
  groups?: readonly SessionGroup[],
): { color: string; label: string; pulse: boolean } | null {
  let best: { color: string; label: string; pulse: boolean } | null = null;
  let bestRank = Infinity;
  for (const session of sessions) {
    if (session.archived || isSessionMuted(session, groups)) continue;
    const meta = sessionRowMeta(session);
    const live = PROJECT_LIVE_LABELS.has(meta.label);
    if (!live) {
      if (!tracksSeen(meta) || seen[session.id] === meta.label) continue;
      if (!meta.actionable && lastActivityAt(session) < now - RECENT_FINISH_MS) continue;
    }
    const rank = PROJECT_STATUS_RANK.get(meta.label);
    if (rank == null || rank >= bestRank) continue;
    best = { color: meta.color, label: meta.label, pulse: meta.actionable };
    bestRank = rank;
    if (rank === 0) break;
  }
  return best;
}

/**
 * What a machine is doing right now, for the machine list and picker: how many
 * of its sessions are mid-turn, and how many are waiting on the user.
 *
 * Derived from the sessions the client already holds rather than reported by the
 * bridge, and counted through `sessionRowMeta` so a machine's summary and its
 * session rows can never disagree about what "actionable" means. Archived and
 * muted sessions are skipped, exactly as `projectStatusMeta` skips them.
 *
 * Takes a plain array: `format.ts` never imports the store, and per-machine
 * grouping belongs to the caller.
 */
export function machineActivity(
  sessions: SessionMeta[],
  groups?: readonly SessionGroup[],
): { running: number; actionable: number } {
  let running = 0;
  let actionable = 0;
  for (const session of sessions) {
    if (session.archived || isSessionMuted(session, groups)) continue;
    if (session.status === 'running') running++;
    else if (sessionRowMeta(session).actionable) actionable++;
  }
  return { running, actionable };
}

/** Compact token count: `840`, `12.3k`, `1.05M`, `29.98B`. */
export function formatTokens(n: number): string {
  if (n < 1000) return `${Math.round(n)}`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  return `${(n / 1_000_000_000).toFixed(2)}B`;
}

const usdAmount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A spend figure, marked when it is an estimate rather than money the provider
 * reported: `~$1.23` against `$1.23`.
 *
 * A visible prefix rather than a dimmed style or a tooltip. Dimmed is already
 * the ambient colour at every one of these sites, so dimming would say nothing;
 * a tooltip does not exist on touch. The tilde is what carries the distinction
 * everywhere, and the usage card spells out once what it means.
 *
 * Always two decimals and grouped thousands, at every site, so no readout disagrees
 * with another.
 */
export function formatSpendUsd(usd: number, estimated: boolean): string {
  return `${estimated ? '~' : ''}$${usdAmount.format(usd)}`;
}

/** ISO 4217 currencies with no minor unit — the set Claude Code divides by 1, not 100. */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

/**
 * Money the API sends in minor units (cents for USD), e.g. Claude's extra usage.
 * `currency` defaults to USD; an unknown code falls back to a bare number.
 */
export function formatMinorCurrency(minor: number, currency = 'USD'): string {
  const code = currency.toUpperCase();
  const major = ZERO_DECIMAL_CURRENCIES.has(code) ? minor : minor / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(major);
  } catch {
    return `${major.toFixed(ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2)} ${code}`;
  }
}

/**
 * A spend figure with the in-flight turn's live estimate (`turnSpend`) added on.
 * Anything that includes the estimate is an estimate, so `estimated` follows the
 * live part as well as the base. `usd` is undefined only when there is neither a
 * base nor a live figure — callers render nothing then, never `$0.00`.
 */
export function withLiveSpend(
  baseUsd: number | undefined,
  live: { costUsd: number } | undefined,
  baseEstimated: boolean,
): { usd: number | undefined; estimated: boolean } {
  return {
    usd: baseUsd == null && live == null ? undefined : (baseUsd ?? 0) + (live?.costUsd ?? 0),
    estimated: baseEstimated || live != null,
  };
}

/**
 * What of a session's spend went on generations, by what they made. `null`: by a model
 * that is no longer offered, or not read yet. Empty when nothing was generated.
 */
export function genSpendByKind(spend: ModelSpendMap | undefined, models: readonly Pick<GenModel, 'slug' | 'kind'>[]): { kind: GenKind | null; usd: number }[] {
  const sums = new Map<GenKind | null, number>();
  for (const [id, { costUsd }] of Object.entries(spend ?? {})) {
    if (!id.startsWith('wiro:') || costUsd <= 0) continue;
    const kind = models.find((m) => m.slug === id.slice('wiro:'.length))?.kind ?? null;
    sums.set(kind, (sums.get(kind) ?? 0) + costUsd);
  }
  return [...GEN_KINDS, null].flatMap((kind) => (sums.has(kind) ? [{ kind, usd: sums.get(kind)! }] : []));
}

/** What the turn running now, or the last one, cost: "this turn ~$0.12". Null with neither. */
export function turnCostLabel(session: SessionMeta, live: { costUsd: number } | undefined): string | null {
  if (live) return `this turn ${formatSpendUsd(live.costUsd, true)}`;
  if (session.lastCostUsd == null) return null;
  return `last turn ${formatSpendUsd(session.lastCostUsd, hasEstimatedSpend(session.costByModel))}`;
}

/** Human-friendly duration for step/session scale: `Xs` under a minute,
 *  `Xm Ys` under an hour, else `Xh Ym`. */
export function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) return `${totalMin}m ${totalSec % 60}s`;
  const hours = Math.floor(totalMin / 60);
  return `${hours}h ${totalMin % 60}m`;
}

/** Time until a limit resets, in its two largest units: `40m`, `3h 12m`, `6d 23h`. */
export function formatTimeLeft(ms: number): string {
  const totalMin = Math.max(1, Math.round(ms / 60_000));
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  if (hours < 24) return `${hours}h ${totalMin % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A model's name for a spend row. The model list knows the current ones; a retired
 * one or a dated snapshot is read from its id (`claude-opus-5-5` is `Opus 5.5`),
 * and an id of any other shape shows as itself.
 */
export function modelName(id: string, models: readonly ModelOption[]): string {
  const plain = id.replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  const listed = models.find((m) => m.id === id) ?? models.find((m) => m.id === plain);
  if (listed) return listed.label;
  const claude = /^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})?)$/.exec(plain);
  if (claude) return `${capitalized(claude[1])} ${claude[2].replace('-', '.')}`;
  const gpt = /^gpt-(\d+(?:\.\d+)?)((?:-[a-z]+)*)$/.exec(plain);
  if (gpt) return [`GPT-${gpt[1]}`, ...gpt[2].split('-').filter(Boolean).map(capitalized)].join(' ');
  return id;
}

/** A session's status in words, as its sidebar row and its pill in replies show it. */
export function sessionStatusWords(session: SessionMeta): string {
  if (session.archived) return session.completed ? 'Completed' : 'Archived';
  const { label } = sessionRowMeta(session);
  if (readsWorkflowFinished(session)) return 'Workflow finished';
  return label.charAt(0).toUpperCase() + label.slice(1);
}
