import { create } from 'zustand';
import { isImageGenerationTool } from '@lines/shared';
import type {
  OnScreen,
  AuthStatus,
  ClientMessage,
  ClipSound,
  ClosedTabs,
  BridgeInfo,
  ContextBreakdown,
  GrepResponse,
  GuardAllowEntry,
  GuardAllowlistReview,
  McpConnection,
  McpConnectionInput,
  McpConnectionsReview,
  McpServerStatusInfo,
  MemoryReview,
  ModelOption,
  PermissionMode,
  PlanChatEventData,
  PlanComment,
  Project,
  ProjectColor,
  ProjectKeyMap,
  ProjectSessionPrefs,
  PromptAttachment,
  PresenceViewer,
  PromptMention,
  ReasoningEffort,
  RecipeDef,
  RewindPrompt,
  ServerMessage,
  SessionMeta,
  SessionSearchResponse,
  ShareCaps,
  ShareProfile,
  ShareScope,
  StepDef,
  StorageStatus,
  SyncPending,
  SyncSigningInfo,
  TranscriptEvent,
  ClaudeCliStatus,
  CodexCliStatus,
  WhisperModelDownload,
  TtsStatus,
  VoicePipelineStatus,
  VoiceRuntimeStatus,
  WhisperStatus,
  UpdateStatus,
  SpendHistoryBlob,
  UsageSnapshot,
  SessionGroup,
  SessionLayout,
  SessionTabRef,
  UserUiSettings,
  WorkerStatus,
  WorkflowDef,
} from '@lines/shared';
import {
  isLinesSession,
  aiPermissionJudgeModel,
  allSessionGroups,
  APP_PROTOCOL_VERSION,
  DEFAULT_MODEL,
  isReasoningEffort,
  isSessionInterruptible,
  isSessionMuted,
  normalizeClosedTabs,
  normalizePlanComments,
  resolveModelId,
  worktreePaths,
  type Annotation,
} from '@lines/shared';
import { canConnectMachine, connectMachine, releaseMachine, send, sendToMachine, switchDevice } from './ws';
import { inboxCount, inboxEntries, type InboxEntry } from './lib/inbox';
import { linesOn, opensOnTalk } from './lib/lines';
import { onPageFocus, pageFocused } from './lib/pageFocus';
import { clearRefusalFor, refusalFor, setRefusalFor, type ConnectRefusals } from './lib/connectRefusal';
import {
  clearSent,
  failSending,
  finishSending,
  progressSending,
  removeSending,
  startSending,
  type SendingPrompt,
  type SendingPrompts,
} from './lib/sendingPrompts';
import {
  alertTarget,
  emptyMachine,
  emptyView,
  machineView,
  inProject,
  mergeMachineSessions,
  prunableDraftIds,
  sessionsOnMachine,
  shouldClaimSelection,
  type MachineSlice,
} from './lib/machines';
import { planQuoteSessionIds, prunePlanQuotes } from './lib/planQuote';
import { paneSessionIds, prunePanes } from './lib/sessionPane';

/**
 * The `access` block a guest's `hello` carries. Named here rather than inlined so
 * selectors below and the components that read them share one shape.
 */
export interface GuestAccess {
  scope: ShareScope;
  caps: ShareCaps;
  sessionIds?: string[];
  ownerProfile: ShareProfile | null;
  deviceId: string | null;
}
import type { AlertSound } from './lib/alerts';
import type { ConversationPhase } from './lib/conversationMachine';
import type { ChecklistMode } from './lib/speechSelector';
import type { ConversationAsk } from './lib/conversationAsk';
import {
  countRunning,
  loadAlertSound,
  loadAlertsEnabled,
  maybeAlert,
  persistAlertSound,
  persistAlertsEnabled,
  playSound,
  primeAudio,
  requestNotifyPermission,
  setBadge,
} from './lib/alerts';
import { setBridgeOwnerId } from './lib/clerk';
import { ensurePushSubscription, removePushSubscription } from './lib/push';
import { mergeTranscriptPage } from './lib/transcriptPage';
import { rememberDeviceId } from './lib/storage';
import { isPhoneDevice, isPhoneNow } from './lib/layout';
import { viewOf, type Level, type PhoneView } from './lib/phoneLayers';
import { updateFavicon } from './lib/favicon';
import {
  compareSessions,
  SESSION_SORT_KEY,
  sessionRowMeta,
  tracksSeen,
  type SessionSort,
} from './lib/format';
import type { MentionValue } from './lib/mentions';
import { annotatedSessionIds, pruneAnnotations, restoreAnnotations, setCloseUpStore } from './lib/annotations';
import { draftOf, joinDrafts } from './lib/promptDraft';
import {
  closeAlone,
  joinedTabs,
  loadClosedTabs,
  loadSessionTabs,
  loadSessionTabsSync,
  loadTabsJoined,
  keptSessionTabs,
  mergeTabs,
  normalizeSessionTabs,
  noteVisibleTab,
  nthTab,
  pinSessionTab,
  sameSessionTabs,
  saveClosedTabs,
  saveSessionTabs,
  saveSessionTabsSync,
  saveTabsJoined,
  fileTabId,
  stampTabs,
  steppedTab,
  tabAfterClose,
  tabFile,
  assetTabRef,
  isAssetTab,
  type AssetTabHow,
  withPlacement,
  tabsHaveNews,
  withoutOtherSessions,
  withSessionTab,
  type TabsState,
} from './lib/sessionTabs';
import { applyKubiPreviewProgress, applyKubiPreviewResult } from './lib/kubiPreview';
import { addKubiRequest, dropKubiRequest, kubiRequestClaimed, kubiShotDone } from './lib/kubiRequests';
import { applyKubiRunnerStatus } from './lib/kubiRunner';
import { KUBI_WORKER } from './lib/kubiWorker';
import { sitsElsewhere } from './lib/e2ee';
import { chatCovered } from './lib/fullPreview';
import { assetsEnabledNow } from './lib/gen';
import { useDevices } from './lib/devices';
import { coloredGroups, type ColoredGroup } from './lib/sessionGroups';
import { placedGroup, shownTabs, sortTabs, tabUnits, type TabUnit } from './lib/tabGroups';
import { flipSidePanels, type HidPanels } from './lib/sidePanels';

const ACTIVE_PROJECT_KEY = 'lines.activeProject';
const NEW_SESSION_DEFAULTS_KEY = 'lines.newSessionDefaults';
const SIDEBAR_MODE_KEY = 'lines.sidebarMode';
/** Desktop only, per device: the projects panel hidden (⌘B, its edge, the rail's tab). */
const SIDEBAR_COLLAPSED_KEY = 'lines.sidebarCollapsed';
const HIDE_IGNORED_KEY = 'lines.hideIgnored';
const LAST_SESSION_BY_PROJECT_KEY = 'lines.lastSessionByProject';
const SEEN_SESSION_STATUS_KEY = 'lines.seenSessionStatus';
const AUTO_CONTINUE_KEY = 'lines.autoContinueInterrupted';
const PLAN_REJECT_WRITES_KEY = 'lines.planModeRejectWrites';
const PLAN_AI_READ_CHECK_KEY = 'lines.planModeAiReadCheck';
const AI_PERMISSION_JUDGE_KEY = 'lines.aiPermissionJudge';
const AI_PERMISSION_JUDGE_MODEL_KEY = 'lines.aiPermissionJudgeModel';
const PARALLEL_AWARENESS_KEY = 'lines.parallelAwareness';
const SHARE_CLAUDE_NOTES_KEY = 'lines.shareClaudeNotes';
const SUGGESTED_REPLIES_KEY = 'lines.suggestedReplies';
const CLAUDE_CODE_MODE_KEY = 'lines.claudeCodeMode';
const PLAN_REASONING_EFFORT_KEY = 'lines.planReasoningEffort';
const SMART_ROUTING_KEY = 'lines.smartRouting';
const DISMISSED_CHECKOUTS_KEY = 'lines.dismissedCheckouts';
const GEN_STARS_KEY = 'lines.genStars';
const GEN_RECENT_KEY = 'lines.genRecent';
const CLIP_SOUND_KEY = 'lines.clipSound';
const SESSION_GROUPS_KEY = 'lines.sessionGroups';
const TAB_GROUPS_CACHE_KEY = 'lines.tabGroups';
/** Groups folded in the tab strip, per browser. The sidebar has its own (`lines.collapsedGroups`). */
const FOLDED_TAB_GROUPS_KEY = 'lines.foldedTabGroups';
const SESSION_ORDER_KEY = 'lines.sessionOrder';
const SESSION_PREFS_KEY = 'lines.sessionPrefs';
/** Legacy browser-wide new-session prefs, read only as `prefsFor`'s fallback. */
const LEGACY_NEW_SESSION_CHOICE_KEY = 'lines.lastNewSessionChoice';
const LEGACY_NEW_SESSION_WORKTREE_KEY = 'lines.newSessionWorktree';
const VOICE_LANGUAGE_KEY = 'lines.voiceLanguage';
const VOICE_TRANSLATE_KEY = 'lines.voiceTranslate';
const CONVERSATION_SETTINGS_KEY = 'lines.conversation';
const DRAFTS_KEY = 'lines.drafts';
const PLAN_COMMENTS_KEY = 'lines.planComments';

export type SidebarMode = 'sessions' | 'files';

/**
 * Conversation mode's own settings. Per device, not synced: the pause that suits
 * a quiet desk does not suit a phone on the street, and the voice is a matter
 * of the speaker in hand.
 */
export interface ConversationSettings {
  /** Seconds of quiet that end what you are saying (one of CONVERSATION_PAUSES). */
  pauseSeconds: number;
  /** How much checklist progress is read aloud: nothing, the agent's own plan, or every step. */
  checklistMode: ChecklistMode;
  /** Kokoro voice id; the bridge's default when unset. */
  voice?: string;
  /** Playback speed (one of TTS_SPEEDS). */
  speed: number;
  /** Say a short "On it." the moment a spoken message is sent, before the agent answers. */
  acknowledge: boolean;
}

const DEFAULT_CONVERSATION_SETTINGS: ConversationSettings = {
  pauseSeconds: 0.9,
  checklistMode: 'all',
  speed: 1,
  acknowledge: true,
};

function loadConversationSettings(): ConversationSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(CONVERSATION_SETTINGS_KEY) ?? 'null') as
      | (Partial<ConversationSettings> & { checklist?: boolean })
      | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_CONVERSATION_SETTINGS;
    // The earlier on/off switch: off stays off; on now reads every step.
    const { checklist, ...rest } = raw;
    return { ...DEFAULT_CONVERSATION_SETTINGS, ...(checklist === false ? { checklistMode: 'off' as const } : {}), ...rest };
  } catch {
    return DEFAULT_CONVERSATION_SETTINGS;
  }
}

/** What the conversation panel shows; written by the conversation engine only. */
/** What conversation mode is reading aloud, as it is on screen: a reply block's text, or a checklist step. */
export interface ConversationReading {
  piece?: string;
  step?: string;
  /** The tool call a checklist line reads about: the row holding it is the one marked. */
  tool?: string;
}

export interface ConversationUi {
  /** The session the mode is bound to (follows the selected session). */
  sessionId: string | null;
  /** When the mode was entered (ms epoch): turns from then on are spoken ones. */
  since: number;
  phase: ConversationPhase;
  /** Two lines at most: what you said, or what is being read out. */
  caption: string;
  /** Whose voice the orb follows. */
  source: 'user' | 'agent' | null;
  muted: boolean;
  /** Spoken answers fall back to the browser's own voices. */
  browserVoice: boolean;
  /** What is being read aloud right now, marked in the transcript; null when nothing is. */
  reading: ConversationReading | null;
  /** What the agent is waiting on, shown as the answer card; null when nothing. */
  ask: ConversationAsk | null;
  /** Which of a multi-question ask is being answered. */
  askIndex: number;
  /** The user may answer it (a guest needs the approve capability). */
  canAnswer: boolean;
  error: string | null;
}

/** What the sidebar search looks through: every session of the project, the
 *  selected session only, or the project's files. */
export type SidebarSearchScope = 'all' | 'session' | 'files';

/**
 * The sidebar search, open over the session list. `null` = closed, and the
 * sidebar shows its normal list. One query serves every scope, so flipping the
 * scope re-runs what was typed rather than starting over.
 */
export interface SidebarSearchState {
  query: string;
  scope: SidebarSearchScope;
  /** Session-scope results. File results live in `fileSearch`. */
  results: SessionSearchResponse | null;
  /** What `results` answered (query + scope + ids). Anything else on screen is
   *  stale — see searchKey. */
  resultsFor: string;
  loading: boolean;
  error: string | null;
}

/** The Files scope's match flags and results. Kept apart from the session
 *  results so switching scope back and forth shows each one's last answer. */
export interface FileSearchState {
  caseSensitive: boolean;
  regex: boolean;
  wholeWord: boolean;
  results: GrepResponse | null;
  /** What `results` answered (query + roots + flags), like SidebarSearchState's. */
  resultsFor: string;
  loading: boolean;
  error: string | null;
}

/** A session-search hit the transcript should scroll to and highlight. */
export interface TranscriptJump {
  sessionId: string;
  seq: number;
  toolUseId?: string;
  query: string;
  /** Bumped per click, so jumping to the same hit twice still scrolls. */
  nonce: number;
}

/** Browser<->bridge link health. 'offline' = navigator.onLine false; 'reconnecting' = socket down but network up. */
export type ConnectionStatus = 'connected' | 'reconnecting' | 'offline';

/** A prompt held locally while the socket is down, auto-sent on reconnect (session-memory only, lost on reload). */
export interface QueuedPrompt {
  id: string;
  sessionId: string;
  text: string;
  attachments?: PromptAttachment[];
  /** Display-only @mention badges; the expansion is already baked into `text`. */
  mentions?: PromptMention[];
  annotations?: Annotation[];
  queuedAt: number;
}

function loadSidebarMode(): SidebarMode {
  return localStorage.getItem(SIDEBAR_MODE_KEY) === 'files' ? 'files' : 'sessions';
}

/** On by default: `.env` and build output are noise until you ask for them. */
function loadHideIgnored(): boolean {
  return localStorage.getItem(HIDE_IGNORED_KEY) !== 'false';
}

/** On unless explicitly turned off, matching the bridge-side default. */
function loadAutoContinueInterrupted(): boolean {
  return localStorage.getItem(AUTO_CONTINUE_KEY) !== 'false';
}

/** Off unless explicitly turned on, matching the bridge-side default. */
function loadPlanModeRejectWrites(): boolean {
  return localStorage.getItem(PLAN_REJECT_WRITES_KEY) === 'true';
}

/** Off unless explicitly turned on, matching the bridge-side default. */
function loadPlanModeAiReadCheck(): boolean {
  return localStorage.getItem(PLAN_AI_READ_CHECK_KEY) === 'true';
}

/** Off unless explicitly turned on, matching the bridge-side default. */
function loadAiPermissionJudge(): boolean {
  return localStorage.getItem(AI_PERMISSION_JUDGE_KEY) === 'true';
}

/** The saved judge model when it is a current Claude model, otherwise the default. */
function loadAiPermissionJudgeModel(): string {
  return aiPermissionJudgeModel(localStorage.getItem(AI_PERMISSION_JUDGE_MODEL_KEY) ?? undefined);
}

/** On unless explicitly turned off, matching the bridge-side default. */
function loadParallelAwareness(): boolean {
  return localStorage.getItem(PARALLEL_AWARENESS_KEY) !== 'false';
}

/** On unless explicitly turned off, matching the bridge-side default. */
function loadShareClaudeNotes(): boolean {
  return localStorage.getItem(SHARE_CLAUDE_NOTES_KEY) !== 'false';
}

/** On unless explicitly turned off, matching the bridge-side default. */
function loadSuggestedReplies(): boolean {
  return localStorage.getItem(SUGGESTED_REPLIES_KEY) !== 'false';
}

/** Off unless explicitly turned on, matching the bridge-side default. */
function loadClaudeCodeMode(): boolean {
  return localStorage.getItem(CLAUDE_CODE_MODE_KEY) === 'true';
}

function loadVoiceLanguage(): string {
  return localStorage.getItem(VOICE_LANGUAGE_KEY) ?? 'auto';
}

/** Last session the user selected in each project, project path -> session id. */
function readLastSessions(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LAST_SESSION_BY_PROJECT_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** A legacy browser-wide sidebar pref, JSON-encoded as `useLocalStorage` kept it. */
function readLegacyPref(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
  } catch {
    return null;
  }
}

/**
 * Read once: these keys are never written any more, so the snapshot stays exact
 * and `prefsFor` can run inside store selectors without touching localStorage.
 */
const LEGACY_PREFS = {
  sort: readLegacyPref(SESSION_SORT_KEY),
  newSessionChoice: readLegacyPref(LEGACY_NEW_SESSION_CHOICE_KEY),
  worktree: readLegacyPref(LEGACY_NEW_SESSION_WORKTREE_KEY),
};

function isSessionSort(v: unknown): v is SessionSort {
  return v === 'status' || v === 'activity' || v === 'created' || v === 'manual';
}

/**
 * One project's sidebar session prefs with every field resolved: its own
 * `sessionPrefs` entry, else the legacy browser-wide value, else the default.
 * An invalid stored sort reads as `status`. The legacy values are no longer set
 * while a project is active, so a user sees no change until they pick
 * something per project. The legacy sidebar mode is the synced `sidebarMode`
 * setting, so it comes from state rather than the snapshot.
 */
/** See `UiState.replaceOnCreate`. */
export interface ReplaceOnCreate {
  sessionId: string;
  /** The session's own fresh work tree, removed with it. */
  worktree?: { project: string; path: string };
}

export function prefsFor(
  state: Pick<UiState, 'sessionPrefs' | 'sidebarMode'>,
  groupKey: string | null,
): Required<ProjectSessionPrefs> {
  const own = groupKey ? state.sessionPrefs[groupKey] : undefined;
  const { sort: legacySort, newSessionChoice: legacyChoice, worktree: legacyWorktree } = LEGACY_PREFS;
  return {
    sidebarMode: own?.sidebarMode === 'files' || own?.sidebarMode === 'sessions' ? own.sidebarMode : state.sidebarMode,
    sort: isSessionSort(own?.sort) ? own.sort : isSessionSort(legacySort) ? legacySort : 'status',
    newSessionChoice:
      typeof own?.newSessionChoice === 'string'
        ? own.newSessionChoice
        : typeof legacyChoice === 'string'
          ? legacyChoice
          : '',
    worktree:
      typeof own?.worktree === 'boolean' ? own.worktree : typeof legacyWorktree === 'boolean' ? legacyWorktree : false,
  };
}

/** The persisted `seenSessionStatus` map, so a reload does not re-light every tab. */
function readSeenSessionStatus(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SEEN_SESSION_STATUS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeSeenSessionStatus(seen: Record<string, string>) {
  localStorage.setItem(SEEN_SESSION_STATUS_KEY, JSON.stringify(seen));
}

function writeLastSession(projectPath: string, sessionId: string) {
  const last = readLastSessions();
  if (last[projectPath] === sessionId) return;
  last[projectPath] = sessionId;
  localStorage.setItem(LAST_SESSION_BY_PROJECT_KEY, JSON.stringify(last));
}

// ---------------------------------------------------------------------------
// Composer drafts — unsent prompt text (plus its @mention pills) per session, so
// a reload or a bridge restart never eats what the user was typing.
// ---------------------------------------------------------------------------

function loadDrafts(): Record<string, MentionValue> {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const out: Record<string, MentionValue> = {};
    for (const [id, v] of Object.entries(parsed)) {
      const d = v as Partial<MentionValue>;
      if (typeof d?.text === 'string') out[id] = { text: d.text, ranges: Array.isArray(d.ranges) ? d.ranges : [] };
    }
    return out;
  } catch {
    return {};
  }
}

/** The stored draft for a session, or an empty one. */
export function readDraft(sessionId: string): MentionValue {
  return loadDrafts()[sessionId] ?? { text: '', ranges: [] };
}

/** Persist a draft; an empty one is removed rather than stored. */
export function writeDraft(sessionId: string, value: MentionValue) {
  const drafts = loadDrafts();
  if (value.text) drafts[sessionId] = value;
  else delete drafts[sessionId];
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

/** Every session id with a stored draft, so the caller can decide which may go. */
function draftSessionIds(): string[] {
  return Object.keys(loadDrafts());
}

/**
 * Delete exactly the named drafts.
 *
 * Takes the ids to *remove*, not the ids to keep. It used to take the live set and
 * drop everything else, which is correct for one machine and destructive for two:
 * a draft belonging to a machine whose link is not open has no live session to
 * match, so an unscoped pass deletes text the user typed and never sent.
 */
function pruneDrafts(doomedSessionIds: Set<string>) {
  if (doomedSessionIds.size === 0) return;
  const drafts = loadDrafts();
  let changed = false;
  for (const id of doomedSessionIds) {
    if (drafts[id]) {
      delete drafts[id];
      changed = true;
    }
  }
  if (changed) localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

/**
 * A streaming side-chat answer arrives as live-only 'partial' events, each with
 * the whole text so far. Keep only the newest per question, and none once the
 * question has its answer or error — otherwise every partial of every answer
 * would stay in memory until the next reload.
 */
function withoutStalePlanChatPartials(events: TranscriptEvent[]): TranscriptEvent[] {
  const newestPartial = new Map<string, number>();
  const settled = new Set<string>();
  events.forEach((e, i) => {
    if (e.kind !== 'plan-chat') return;
    const d = e.data as PlanChatEventData;
    if (d.role === 'partial') newestPartial.set(d.askId, i);
    else if (d.role === 'answer' || d.role === 'error') settled.add(d.askId);
  });
  if (newestPartial.size === 0) return events;
  return events.filter((e, i) => {
    if (e.kind !== 'plan-chat') return true;
    const d = e.data as PlanChatEventData;
    if (d.role !== 'partial') return true;
    return !settled.has(d.askId) && newestPartial.get(d.askId) === i;
  });
}

// ---------------------------------------------------------------------------
// Plan comments — notes the user attached to passages of a plan while reviewing
// it, before deciding. Persisted for the same reason composer drafts are: the
// plan card is unmounted and remounted freely (the transcript windows its tail),
// so component-local state would lose a half-finished review to a scroll.
//
// Keyed by session *and* requestId: a session can hold several plan rounds, and
// comments belong to the plan they were written against, never to the next one.
// ---------------------------------------------------------------------------

type PlanCommentStore = Record<string, Record<string, PlanComment[]>>;

function loadPlanComments(): PlanCommentStore {
  try {
    const raw = localStorage.getItem(PLAN_COMMENTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const out: PlanCommentStore = {};
    for (const [sessionId, byRequest] of Object.entries(parsed)) {
      if (!byRequest || typeof byRequest !== 'object') continue;
      for (const [requestId, list] of Object.entries(byRequest as Record<string, unknown>)) {
        // Same gate the server runs on the wire payload, so what is stored can
        // never be wider than what would survive being sent.
        const comments = normalizePlanComments(list);
        if (comments.length) (out[sessionId] ??= {})[requestId] = comments;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** The stored comments for one plan card, or an empty list. */
export function readPlanComments(sessionId: string, requestId: string): PlanComment[] {
  return loadPlanComments()[sessionId]?.[requestId] ?? [];
}

/** Persist a card's comments; an empty list removes the entry rather than storing it. */
export function writePlanComments(sessionId: string, requestId: string, comments: PlanComment[]) {
  const all = loadPlanComments();
  if (comments.length) (all[sessionId] ??= {})[requestId] = comments;
  else {
    delete all[sessionId]?.[requestId];
    if (all[sessionId] && Object.keys(all[sessionId]).length === 0) delete all[sessionId];
  }
  localStorage.setItem(PLAN_COMMENTS_KEY, JSON.stringify(all));
}

/** Delete exactly the named sessions' comments. Same rule as pruneDrafts. */
function prunePlanComments(doomedSessionIds: Set<string>) {
  if (doomedSessionIds.size === 0) return;
  const all = loadPlanComments();
  let changed = false;
  for (const id of doomedSessionIds) {
    if (all[id]) {
      delete all[id];
      changed = true;
    }
  }
  if (changed) localStorage.setItem(PLAN_COMMENTS_KEY, JSON.stringify(all));
}

// ---------------------------------------------------------------------------
// Draft attachments — staged but unsent files, per session. IndexedDB (not
// localStorage) because base64 file/image data routinely runs tens of MB,
// well past typical 5-10MB localStorage quotas.
// ---------------------------------------------------------------------------

const DRAFT_ATTACHMENTS_DB = 'lines-drafts';
const DRAFT_ATTACHMENTS_STORE = 'attachments';

function openDraftAttachmentsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DRAFT_ATTACHMENTS_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DRAFT_ATTACHMENTS_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readStaged<T>(key: string): Promise<T | undefined> {
  try {
    const db = await openDraftAttachmentsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_ATTACHMENTS_STORE, 'readonly');
      const req = tx.objectStore(DRAFT_ATTACHMENTS_STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

/** The staged attachments for a session, or none. */
export const readDraftAttachments = async (sessionId: string): Promise<PromptAttachment[]> => (await readStaged<PromptAttachment[]>(sessionId)) ?? [];

/** Persist staged attachments; an empty list deletes the entry rather than storing one. */
export const writeDraftAttachments = (sessionId: string, attachments: PromptAttachment[]): Promise<void> =>
  writeStaged(sessionId, attachments.length ? attachments : null);

/** The close-ups of a session's waiting annotations are beside them. */
const closeUpsKey = (sessionId: string) => `annotations:${sessionId}`;
setCloseUpStore({
  read: async (sessionId) => (await readStaged<Record<string, string>>(closeUpsKey(sessionId))) ?? {},
  write: (sessionId, pictures) => writeStaged(closeUpsKey(sessionId), Object.keys(pictures).length ? pictures : null),
});

async function writeStaged(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDraftAttachmentsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_ATTACHMENTS_STORE, 'readwrite');
      const store = tx.objectStore(DRAFT_ATTACHMENTS_STORE);
      if (value === null) store.delete(key);
      else store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // best-effort — losing a staged attachment on a write failure isn't fatal
  }
}

/** Delete exactly the named sessions' staged attachments. Same rule as pruneDrafts. */
async function pruneDraftAttachments(doomedSessionIds: Set<string>): Promise<void> {
  if (doomedSessionIds.size === 0) return;
  try {
    const db = await openDraftAttachmentsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_ATTACHMENTS_STORE, 'readwrite');
      const store = tx.objectStore(DRAFT_ATTACHMENTS_STORE);
      for (const id of doomedSessionIds) for (const key of [id, closeUpsKey(id)]) store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // best-effort
  }
}

export interface NewSessionDefaults {
  model: string;
  permissionMode: PermissionMode;
  /** Absent = new sessions run at the provider's own effort. */
  reasoningEffort?: ReasoningEffort;
}

function loadNewSessionDefaults(): NewSessionDefaults {
  const fallback: NewSessionDefaults = { model: DEFAULT_MODEL, permissionMode: 'auto' };
  try {
    const raw = localStorage.getItem(NEW_SESSION_DEFAULTS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      model: typeof parsed.model === 'string' ? resolveModelId(parsed.model) : fallback.model,
      // 'default' and 'acceptEdits' no longer have a segment, so a profile that
      // saved one would open Settings to an unselected row. Folded in here rather
      // than run as a migration: this is the only reader of the stored value.
      permissionMode:
        typeof parsed.permissionMode === 'string' &&
        parsed.permissionMode !== 'default' &&
        parsed.permissionMode !== 'acceptEdits'
          ? parsed.permissionMode
          : fallback.permissionMode,
      ...(isReasoningEffort(parsed.reasoningEffort)
        ? { reasoningEffort: parsed.reasoningEffort }
        : {}),
    };
  } catch {
    return fallback;
  }
}

/** Global plan-mode effort. Absent = plan turns run at the session's own effort. */
function loadPlanReasoningEffort(): ReasoningEffort | undefined {
  const raw = localStorage.getItem(PLAN_REASONING_EFFORT_KEY);
  return isReasoningEffort(raw) ? raw : undefined;
}

function loadSmartRouting(): UserUiSettings['smartRouting'] {
  try {
    const raw = localStorage.getItem(SMART_ROUTING_KEY);
    const parsed = raw ? (JSON.parse(raw) as UserUiSettings['smartRouting']) : undefined;
    return parsed && typeof parsed === 'object' && parsed.mode ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Selected session from the current URL, so a reload keeps its route. */
function sessionIdFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/session\/([^/]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function loadClipSound(): ClipSound {
  try {
    const { volume, muted } = JSON.parse(localStorage.getItem(CLIP_SOUND_KEY) ?? '{}') as Partial<ClipSound>;
    return { volume: typeof volume === 'number' && volume >= 0 && volume <= 1 ? volume : 1, muted: muted === true };
  } catch {
    return { volume: 1, muted: false };
  }
}

function loadStringList(key: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

function loadKeyedMap<T>(key: string): Record<string, T> {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function loadTabGroups(): SessionGroup[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TAB_GROUPS_CACHE_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((g): g is SessionGroup => typeof g?.id === 'string' && typeof g?.name === 'string');
  } catch {
    return [];
  }
}

/**
 * The key a project's sidebar groups are stored under: its project key, so the
 * groups follow the repo across machines, or its path when it has none yet —
 * the same fallback `sessionsInProject` matches unkeyed checkouts by.
 */
export function groupKeyOf(projectKeys: ProjectKeyMap, projectPath: string): string {
  return projectKeys[projectPath] ?? projectPath;
}

/** The selected project's `groupKeyOf`, or null with no project open. */
export function activeGroupKey(state: Pick<UiState, 'activeProject' | 'projectKeys'>): string | null {
  return state.activeProject ? groupKeyOf(state.projectKeys, state.activeProject) : null;
}

/** What the left sidebar shows for the selected project (see `prefsFor`). */
export function selectSidebarMode(state: UiState): SidebarMode {
  return prefsFor(state, activeGroupKey(state)).sidebarMode;
}

const NO_LAYOUT_MAP = {};

/**
 * The sidebar layout of the machine in front of the user: the owner's (from
 * `guestLayouts`) on a shared machine, this user's own settings otherwise.
 */
export function sidebarLayout(state: {
  access: unknown;
  primaryDeviceId: string | null;
  guestLayouts: Record<string, SessionLayout>;
  sessionGroups: Record<string, SessionGroup[]>;
  sessionOrder: Record<string, string[]>;
}): { sessionGroups: Record<string, SessionGroup[]>; sessionOrder: Record<string, string[]> } {
  if (!state.access) return { sessionGroups: state.sessionGroups, sessionOrder: state.sessionOrder };
  const layout = state.guestLayouts[state.primaryDeviceId ?? ''];
  return {
    sessionGroups: layout?.sessionGroups ?? NO_LAYOUT_MAP,
    sessionOrder: layout?.sessionOrder ?? NO_LAYOUT_MAP,
  };
}

/**
 * Every group this browser knows of — the machine on screen's, each shared machine's
 * owner's and, given `machines`, those of the user's other machines — for the mute
 * check. Group ids are UUIDs, so one flat list resolves any session.
 */
export function knownSessionGroups(state: {
  sessionGroups: Record<string, SessionGroup[]>;
  guestLayouts: Record<string, SessionLayout>;
  machines?: Record<string, MachineSlice>;
}): SessionGroup[] {
  return [
    ...allSessionGroups(state),
    ...Object.values(state.guestLayouts).flatMap((layout) => allSessionGroups(layout)),
    ...Object.values(state.machines ?? {}).flatMap(({ settings }) => allSessionGroups(settings)),
  ];
}

/** The `groupKey` of the groups that exist in the tab strip only (`UiState.tabGroups`). No project has it. */
export const TAB_GROUPS_KEY = '';

/** A group as the tab strip has it: with the key its project's groups are stored under. */
export interface TabGroup extends ColoredGroup {
  groupKey: string;
}

const groupIndexes = new WeakMap<Record<string, SessionGroup[]>, Map<string, TabGroup>>();

/** A machine's groups by id. Kept per layout, so the same one gives the same objects. */
function groupIndex(layout: Record<string, SessionGroup[]>): Map<string, TabGroup> {
  let index = groupIndexes.get(layout);
  if (!index) {
    index = new Map(
      Object.entries(layout).flatMap(([groupKey, groups]) =>
        coloredGroups(groups).map((g): [string, TabGroup] => [g.id, { ...g, groupKey }]),
      ),
    );
    groupIndexes.set(layout, index);
  }
  return index;
}

const tabGroupLayouts = new WeakMap<SessionGroup[], Record<string, SessionGroup[]>>();

/** The strip's own groups by id, kept per list as `groupIndex` does. */
function tabGroupIndex(groups: SessionGroup[]): Map<string, TabGroup> {
  let layout = tabGroupLayouts.get(groups);
  if (!layout) {
    layout = { [TAB_GROUPS_KEY]: groups };
    tabGroupLayouts.set(groups, layout);
  }
  return groupIndex(layout);
}

type GroupedState = Pick<
  UiState,
  | 'sessions'
  | 'sessionMachine'
  | 'machines'
  | 'primaryDeviceId'
  | 'access'
  | 'sessionGroups'
  | 'sessionOrder'
  | 'guestLayouts'
  | 'tabGroups'
>;

/**
 * The group a tab stands in, or null for a loose one: where the user put it, else its
 * session's own. An archived session's tab is loose.
 */
export function tabGroupOf(state: GroupedState, tab: SessionTabRef): TabGroup | null {
  if (state.sessions[tab.id]?.archived) return null;
  const mine = (id: string) => tabGroupIndex(state.tabGroups).get(id) ?? groupIndex(state.sessionGroups).get(id);
  return placedGroup(tab.tabGroup, mine, sessionGroupOf(state, tab));
}

/**
 * The group a tab's session is in, wherever the user put the tab. Read from the session's own machine
 * and no other: one that has not been heard of since could still list a group deleted
 * here. Only a machine this browser knows no groups of is judged by the ones it has.
 */
function sessionGroupOf(state: GroupedState, tab: SessionTabRef): TabGroup | null {
  const session: SessionMeta | undefined = state.sessions[tab.id];
  const groupId = session ? (session.archived ? undefined : session.groupId) : tab.groupId;
  if (!groupId) return null;
  const deviceId = state.sessionMachine[tab.id] ?? tab.deviceId;
  const layout =
    deviceId === undefined || state.primaryDeviceId === null || deviceId === state.primaryDeviceId
      ? sidebarLayout(state).sessionGroups
      : (state.guestLayouts[deviceId]?.sessionGroups ??
        state.machines[deviceId]?.settings?.sessionGroups ??
        state.sessionGroups);
  return groupIndex(layout).get(groupId) ?? null;
}

/** The open tabs there is anything to draw for: a folder or an asset only for a user with Gen AI. */
export function drawnTabs(tabs: SessionTabRef[], genEnabled: boolean): SessionTabRef[] {
  return genEnabled ? tabs : tabs.filter((t) => !isAssetTab(t));
}

/** The tab strip as it is drawn: loose tabs and groups. */
export function stripUnits(state: GroupedState & Pick<UiState, 'sessionTabs'>): TabUnit[] {
  return tabUnits(drawnTabs(state.sessionTabs, assetsEnabledNow()), (tab) => tabGroupOf(state, tab)?.id);
}

/** The tabs there are to see in the strip, left to right: not those hidden in a folded group. */
function shownSessionTabs(state: UiState): SessionTabRef[] {
  const shown = shownTabs(stripUnits(state), state.foldedTabGroups, visibleTabId(state));
  return shown.map((id) => state.sessionTabs.find((t) => t.id === id)!);
}

/**
 * The key of the groups a session can be moved between: its project's, on the machine on
 * screen. Null when it has none there, as another machine's session or a shared one.
 */
export function sessionGroupKey(
  state: Pick<UiState, 'access' | 'sessionMachine' | 'primaryDeviceId' | 'projects' | 'projectKeys'>,
  session: SessionMeta,
): string | null {
  if (state.access && state.access.scope !== 'machine') return null;
  // A bridge spoken to directly has no device id: '' for a session's machine, null here.
  const primary = state.primaryDeviceId ?? '';
  if ((state.sessionMachine[session.id] ?? primary) !== primary) return null;
  const project = state.projects.find((p) => inProject(session, state.projectKeys, p));
  return project ? groupKeyOf(state.projectKeys, project.path) : null;
}

type RegroupState = GroupedState & Pick<UiState, 'projects' | 'projectKeys'>;

/**
 * Whether grouping a tab is the user's own affair, told to no machine: its session is on a
 * machine shared with them, or has no groups to go between on the one on screen.
 */
export function groupsLocally(state: RegroupState, tab: SessionTabRef): boolean {
  const primary = state.primaryDeviceId ?? '';
  const deviceId = state.sessionMachine[tab.id] ?? tab.deviceId ?? primary;
  if (state.machines[deviceId]?.view.access || (deviceId === primary && state.access)) return true;
  const session: SessionMeta | undefined = state.sessions[tab.id];
  return session ? sessionGroupKey(state, session) === null : deviceId !== primary;
}

/**
 * The groups a session's tab can be put in. One grouped locally: any of the user's own,
 * and its session's. Any other: its project's, and the strip's own.
 */
export function groupsForTab(state: RegroupState, tab: SessionTabRef): TabGroup[] {
  const strip = [...tabGroupIndex(state.tabGroups).values()];
  const mine = [...groupIndex(state.sessionGroups).values()];
  if (groupsLocally(state, tab)) {
    const own = sessionGroupOf(state, tab);
    return [...(own && !mine.some((g) => g.id === own.id) ? [own] : []), ...mine, ...strip];
  }
  const session: SessionMeta | undefined = state.sessions[tab.id];
  const key = session && sessionGroupKey(state, session);
  return key ? [...mine.filter((g) => g.groupKey === key), ...strip] : [];
}

/**
 * Whether taking a tab to `group` (null: out of the one it is in) moves only the tab
 * (`placeTab`), and not its session (`moveSessionToGroup`).
 */
export function movesTabOnly(state: RegroupState, tab: SessionTabRef, group: string | null): boolean {
  if (groupsLocally(state, tab)) return true;
  if (group !== null) return state.tabGroups.some((g) => g.id === group);
  return tabGroupOf(state, tab)?.id !== sessionGroupOf(state, tab)?.id;
}

/**
 * The machine of the user's own that the strip's groups are saved on: the one on screen,
 * else of those connected the one whose settings are the newest. Never a shared one.
 */
function tabGroupsMachine(state: Pick<UiState, 'machines' | 'primaryDeviceId'>): MachineSlice | null {
  const shared = new Set(useDevices.getState().devices?.filter((d) => d.shared).map((d) => d.id));
  const up = Object.values(state.machines).filter(
    (m) => m.bootstrapped && !m.view.access && !shared.has(m.deviceId) && m.connectionStatus === 'connected' && !m.machineOffline,
  );
  const age = (m: MachineSlice) => m.settings?.updatedAt ?? 0;
  return (
    up.find((m) => m.deviceId === (state.primaryDeviceId ?? '')) ??
    up.reduce<MachineSlice | null>((best, m) => (best && age(best) >= age(m) ? best : m), null)
  );
}

/**
 * Whether the strip's own groups can be changed now. With none of the user's machines
 * connected they cannot: the next `hello` would undo it. Somebody with no machine of their
 * own keeps them in this browser.
 */
export function canEditTabGroups(state: Pick<UiState, 'machines' | 'primaryDeviceId'>): boolean {
  if (tabGroupsMachine(state)) return true;
  const { devices } = useDevices.getState();
  const known = Object.values(state.machines).some((m) => m.bootstrapped && !m.view.access);
  return !known && devices !== null && devices.every((d) => d.shared);
}

function pickActive(projects: Project[], current: string | null): string | null {
  if (current && projects.some((p) => p.path === current)) return current;
  return projects[0]?.path ?? null;
}

/**
 * Coerce a wire project list to `Project[]`. `hello` carries no protocol
 * version, so a tab left open across the upgrade — or an old bridge — would
 * otherwise feed bare path strings straight into the tab list and render
 * `[object Object]`.
 */
function toProjects(raw: (Project | string)[]): Project[] {
  return raw.map((p) => (typeof p === 'string' ? { path: p } : p));
}

/**
 * Cheap identity of the session/project half of a `hello`.
 *
 * Two *different* bridge states alternating (the flicker) produce two signatures;
 * one bridge announcing itself twice produces one, and the reducer can then leave
 * `sessions`, `transcriptLoaded` and `contextBreakdowns` alone. Deliberately not a
 * hash of the whole message: the volatile fields (usage, worker/storage health) are
 * applied on every `hello` regardless, so including them would defeat this.
 */
function helloSignature(sessions: SessionMeta[], projects: Project[]): string {
  const ids = sessions.map((s) => `${s.id}:${s.updatedAt ?? s.createdAt}`).join(',');
  return `${ids}|${projects.map((p) => p.path).join(',')}`;
}

/** `seen` plus `ids`, or `seen` itself when nothing is new — no pointless re-render. */
function withSeen(seen: Set<string>, ids: string[]): Set<string> {
  const fresh = ids.filter((id) => !seen.has(id));
  if (fresh.length === 0) return seen;
  const next = new Set(seen);
  for (const id of fresh) next.add(id);
  return next;
}

/** Machines, owned or shared with this user, whose bridge accepts push registration. */
function pushMachines(state: { machines: Record<string, MachineSlice> }): string[] {
  return Object.values(state.machines)
    .filter((m) => m.push)
    .map((m) => m.deviceId);
}

/**
 * Hand this device's push subscription to each machine. Every machine, not only
 * the primary: each bridge pushes for the sessions it hosts, the same "not
 * scoped to the machine in front of you" rule `maybeAlert` follows. A guest link
 * registers too; that bridge pushes only for the sessions the grant reaches.
 */
async function registerPushWith(deviceIds: string[]): Promise<void> {
  if (!deviceIds.length) return;
  const reg = await ensurePushSubscription();
  if (!reg) return;
  for (const id of deviceIds) sendToMachine(id, { type: 'registerPush', ...reg });
}

/** Unsubscribe this device and tell the machines. One that is offline keeps the
 *  row until its next push is answered 410, which removes it there. */
async function unregisterPushFrom(deviceIds: string[]): Promise<void> {
  const endpoint = await removePushSubscription();
  if (!endpoint) return;
  for (const id of deviceIds) sendToMachine(id, { type: 'unregisterPush', endpoint });
}

/** The open project with this path, if any — what `sessionsInProject` wants. */
/**
 * Whether a device id is the machine the UI is on.
 *
 * A direct local bridge has no device id at all, so before anything is chosen the
 * empty key *is* the primary — otherwise a local install would never update the
 * scalars the banners read.
 */
function isPrimary(state: { primaryDeviceId: string | null }, deviceId: string): boolean {
  return deviceId === (state.primaryDeviceId ?? '');
}

/** Whether a machine can be moved to as it is: it is on screen, or has loaded over a link that is up. */
function isLive(
  state: { primaryDeviceId: string | null; machines: Record<string, MachineSlice> },
  deviceId: string,
): boolean {
  const slice = state.machines[deviceId];
  return isPrimary(state, deviceId) || (!!slice?.bootstrapped && slice.connectionStatus === 'connected');
}

/** What the header's sync dot shows. See SyncIndicator. */
export type SyncIndicatorState =
  /** Cloud reachable, nothing waiting. */
  | 'synced'
  /** Cloud reachable and the outbox is draining. */
  | 'syncing'
  /** Cloud out of reach (or signed out) with local writes waiting for it. */
  | 'pending'
  /** Cloud out of reach (or signed out), nothing waiting. */
  | 'paused';

export interface SyncIndicator {
  state: SyncIndicatorState;
  cloud: NonNullable<StorageStatus['cloud']>;
  /** When a non-ok `cloud` state began. */
  since: number | null;
  lastSyncedAt: number | null;
  /** Null from a bridge older than `StorageStatus.pending`. */
  pending: SyncPending | null;
  pendingTotal: number;
}

/**
 * The sync dot's reading of a `storageStatus`. An older bridge sends neither
 * `cloud` nor `pending`, so `available` stands in for the first and the second
 * reads as nothing waiting.
 */
export function syncIndicator(status: StorageStatus): SyncIndicator {
  const cloud = status.cloud ?? (status.available === false ? 'unreachable' : 'ok');
  const pending = status.pending ?? null;
  const pendingTotal = pending ? Object.values(pending).reduce((sum, n) => sum + n, 0) : 0;
  const state: SyncIndicatorState =
    cloud === 'ok' ? (pendingTotal > 0 ? 'syncing' : 'synced') : pendingTotal > 0 ? 'pending' : 'paused';
  return {
    state,
    cloud,
    since: cloud === 'ok' ? null : status.since ?? null,
    lastSyncedAt: status.lastSyncedAt ?? null,
    pending,
    pendingTotal,
  };
}

export function projectAt(projects: Project[], path: string | null): Project | null {
  return path ? projects.find((p) => p.path === path) ?? null : null;
}

/**
 * Sessions that belong to the given project — every one of its roots, since a
 * session started in an extra root belongs to the tab that spans it.
 *
 * Matching is by project key when that checkout has one, so a session created
 * on another machine — where the same repo sits at a different absolute path —
 * still lands in this project. Unkeyed checkouts (no git remote) fall back to
 * exact path equality, which is the old behaviour.
 *
 * `projectPaths`, not `projectRoots`: a work-tree session belongs to this tab
 * (attribution) without the tab's sessions gaining any right to write there. A
 * keyed work tree already matched through the shared key; the path list is what
 * covers a repo with no origin, where there is no key to share.
 */
export function sessionsInProject(
  sessions: Record<string, SessionMeta>,
  projectKeys: ProjectKeyMap,
  project: Project | null,
): SessionMeta[] {
  if (!project) return [];
  return Object.values(sessions).filter((s) => inProject(s, projectKeys, project));
}

/**
 * Which tracked session states (see `tracksSeen`: actionable, or a recent finish)
 * the user has already seen, session id -> the `sessionRowMeta` label that was
 * acknowledged. Drives the project tab dot: a tab only lights for those states
 * when they are missing from this map.
 *
 * Two rules make "seen" mean what it should. Opening a project acknowledges
 * everything tracked in it — the sidebar spells those out, so they are seen
 * by definition. And an entry is dropped the moment its session leaves a tracked
 * state, so the same session needing the user — or finishing — *again* later
 * reads as new rather than staying silently acknowledged.
 *
 * The map is persisted, so entries for sessions not in `sessions` are kept: on
 * load the list is empty until `hello` lands, and a session on another machine
 * is out of scope here, not gone. Only a session present here can drop its entry.
 *
 * Membership comes from `sessionsInProject` — the one sanctioned check — rather
 * than a second inline copy of the rules, so the tab dot cannot drift from what
 * the sidebar lists.
 */
function reconcileSeenStatus(
  seen: Record<string, string>,
  sessions: Record<string, SessionMeta>,
  projectKeys: ProjectKeyMap,
  activeProject: Project | null,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [id, label] of Object.entries(seen)) {
    if (!sessions[id]) next[id] = label;
  }
  const inActive = new Set(
    sessionsInProject(sessions, projectKeys, activeProject).map((s) => s.id),
  );
  for (const s of Object.values(sessions)) {
    if (s.archived) continue;
    const meta = sessionRowMeta(s);
    const { label } = meta;
    if (!tracksSeen(meta)) continue; // no entry — a later relapse counts as unseen
    if (inActive.has(s.id) || seen[s.id] === label) next[s.id] = label;
  }
  return next;
}

function sameStringMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * Top row of the user's sidebar sort among the project's non-archived sessions,
 * if any.
 *
 * Archived sessions are skipped so auto-selection never lands on a row the
 * sidebar hides in its "Archived (N)" group. `completed` needs no separate
 * check — the server always archives alongside it (see `lib/format.ts`).
 */
function latestSessionIn(
  sessions: Record<string, SessionMeta>,
  projectKeys: ProjectKeyMap,
  project: Project,
  groups: SessionGroup[],
  /** The project's sidebar sort (see `prefsFor`). */
  sort: SessionSort,
  /** The project's manual order, read only when that is the sort. */
  order?: string[],
): SessionMeta | undefined {
  return sessionsInProject(sessions, projectKeys, project)
    .filter((s) => !s.archived && !isSessionMuted(s, groups))
    .sort(compareSessions(sort, order))[0];
}

/**
 * The project's last selected session, when it still belongs here and is not
 * archived — the same auto-selection rule `latestSessionIn` keeps. A stale entry
 * is left in place rather than pruned: the session may simply sit on a machine
 * whose `hello` has not landed yet, and the next selection overwrites it anyway.
 */
function rememberedSessionIn(
  sessions: Record<string, SessionMeta>,
  projectKeys: ProjectKeyMap,
  project: Project,
  groups: SessionGroup[],
): SessionMeta | undefined {
  const id = readLastSessions()[project.path];
  if (!id) return undefined;
  return sessionsInProject(sessions, projectKeys, project).find(
    (s) => s.id === id && !s.archived && !isSessionMuted(s, groups),
  );
}

/** What a composer is handed: a rewound prompt replaces its draft, a starter goes in front of it. */
type ComposerPrefill = RewindPrompt | { text: string; starters: string[] };

interface UiState {
  connectionStatus: ConnectionStatus;
  /**
   * Whether a `hello` has landed, i.e. whether this store holds a machine's real
   * state or just its initial emptiness. Distinct from `connectionStatus`: the
   * socket opens a beat before `hello` arrives, and rendering the app in that gap
   * shows a fully-built UI containing nothing, which reads as data loss.
   *
   * Sticky once true — a reconnect must not blank the app, because the cached
   * state is still the right thing to show while the link comes back.
   */
  bootstrapped: boolean;
  /**
   * Present only when this browser is talking to somebody else's machine: what
   * we may do there, and whose it is. Null on your own machine.
   *
   * The UI narrows from this and the shared `MESSAGE_AUTHZ`/caps table rather
   * than from hand-written conditionals, so a capability the bridge would refuse
   * is not offered in the first place.
   */
  access: GuestAccess | null;
  /**
   * Who else is watching each session, keyed by session id. Ephemeral: the bridge
   * holds it in memory and re-sends on every change, so there is nothing to
   * reconcile or persist here.
   */
  presence: Record<string, PresenceViewer[]>;
  /**
   * Per-machine state, keyed by device id ('' for a direct local bridge).
   *
   * `connectionStatus`, `machineOffline`, `bootstrapped`, `workerStatus` and
   * `storageStatus` are kept as scalars *derived from the primary machine* rather
   * than replaced: ConnectionBanner/WorkerBanner/UpdateBanner have a documented
   * "exactly one renders at a time" precedence, and making them per-machine-aware
   * wholesale would rewrite that rule mid-flight. A non-primary machine's health
   * belongs on the session row and header instead.
   */
  machines: Record<string, MachineSlice>;
  /** The machine the UI is on; null before one is chosen. */
  primaryDeviceId: string | null;
  /**
   * Which machine hosts each session, stamped by the reducer from the link a
   * frame arrived on.
   *
   * Deliberately not a field on SessionMeta: that blob syncs to Postgres, and
   * which machine a session is running on is not a property of its persisted
   * metadata — it is a property of this client's current connections.
   */
  sessionMachine: Record<string, string>;
  /**
   * Everyone this client has learned a name for, by user id.
   *
   * The third source of display identity, alongside Clerk (for yourself) and
   * `access.ownerProfile` (for the host). Fed by presence, whose viewer entries
   * carry server-attested profiles — which is what lets a *historical* prompt
   * whose recorded actor has no name render correctly as soon as that person is
   * seen in the session. Grows only; a name once learned is never unlearned.
   */
  profiles: Record<string, ShareProfile>;
  /**
   * The relay says no bridge is attached for this machine — it is asleep, off, or
   * not running Lines. Distinct from a failed socket: the socket is fine, the
   * machine behind it is not, and waiting cannot fix that. It is what lets the
   * connecting screen state the problem instead of guessing after six seconds.
   */
  machineOffline: boolean;
  /**
   * A control message the socket could not carry (delete, archive, …). Surfaced
   * because a dropped one used to be a `console.warn` and nothing else, which is
   * how "delete did nothing" stayed invisible.
   */
  actionError: string | null;
  /**
   * Fingerprint of the last applied `hello` payload. A repeated `hello` — which the
   * relay produces whenever it replays a channel `open` to a (re)attaching bridge —
   * carries the same one, and applying it again is what replaced `sessions`
   * wholesale and blanked the transcript cache on a loop.
   */
  helloSignature: string | null;
  /**
   * Every session id this browser has been told about. A session that leaves the
   * map and comes back (a sync round-trip, a duplicate snapshot) must never look
   * new again, or it steals the selection from the one the user is looking at.
   */
  seenSessionIds: Set<string>;
  /**
   * The user asked for a session and its upsert has not arrived yet. Auto-select is
   * gated on this rather than on `createdAt`: that timestamp is stamped on the
   * *bridge* machine, so hosted the comparison was against a foreign clock.
   */
  pendingCreate: boolean;
  /** Local example to put in the new chat's composer without sending a prompt. */
  pendingChatDraft?: { name: string; cwd: string; text: string };
  /**
   * The session a `pendingCreate` just handed the selection to, waiting for its
   * composer to take focus (see takeComposerFocus). Same create intent, so the
   * composer no longer guesses "new" from `createdAt` either.
   */
  focusComposerFor: string | null;
  /** Prompts waiting for the socket to come back, flushed FIFO after the next `hello`. */
  queuedPrompts: QueuedPrompt[];
  /** Big prompts whose bytes are still leaving the browser, per session (see lib/sendingPrompts). */
  sendingPrompts: SendingPrompts;
  sessions: Record<string, SessionMeta>;
  workflows: WorkflowDef[];
  /** Other users' published workflows — read-only, runnable/duplicable but not editable. */
  sharedWorkflows: WorkflowDef[];
  /** This user's own published steps (library heads). */
  steps: StepDef[];
  /** Other users' published steps — the library to compose from. */
  sharedSteps: StepDef[];
  /** Exact immutable step versions this user's workflows pin (for display/diff). */
  pinnedSteps: StepDef[];
  /** Fetched version histories, keyed `${ownerId}/${stepId}`; populated on demand per popover open. */
  stepVersions: Record<string, StepDef[]>;
  /** This user's own recipe heads (published or not). */
  recipes: RecipeDef[];
  /** Other users' published recipes — the browsable corpus. */
  sharedRecipes: RecipeDef[];
  /** Fetched recipe histories, keyed `${ownerId}/${recipeId}`; populated per popover open. */
  recipeVersions: Record<string, RecipeDef[]>;
  /** Public run counts keyed `${ownerId}/${recipeId}`. Server pushes partial maps, so this only ever grows/merges. */
  recipeStats: Record<string, number>;
  /** In-flight recipe screenshot uploads by uploadId, resolved to a `url` or an `error`. */
  recipeUploads: Record<string, { name: string; url?: string; error?: string }>;
  models: ModelOption[];
  recentDirs: string[];
  /** Open projects, shown as tabs. Each spans a primary path plus any extra roots. */
  projects: Project[];
  /** cwd -> machine-independent project identity; see ProjectKeyMap. */
  projectKeys: ProjectKeyMap;
  /** Unresolvable cwds the user marked as "not my project"; hidden from the link hint. */
  dismissedCheckouts: string[];
  /** User-made sidebar groups per project (see `groupKeyOf`); synced through settings. */
  sessionGroups: Record<string, SessionGroup[]>;
  /** Groups of the tab strip only, for tabs of any machine (`SessionTabRef.tabGroup`); synced through settings. */
  tabGroups: SessionGroup[];
  /** Hand-placed session order per project, for the `manual` sort; synced through settings. */
  sessionOrder: Record<string, string[]>;
  /**
   * The owner's sidebar layout on each machine shared with this user, by device
   * id — what `sidebarLayout` shows while one of them is the primary. Never
   * mixed into `sessionGroups`/`sessionOrder`, which are this user's own.
   */
  guestLayouts: Record<string, SessionLayout>;
  /** Sidebar sort, new-session choice, worktree toggle and sidebar mode per project; read through `prefsFor`. */
  sessionPrefs: Record<string, ProjectSessionPrefs>;
  /** Project whose sessions are shown; new sessions run here. */
  activeProject: string | null;
  /** Actionable session states the user has already looked at; see reconcileSeenStatus. */
  seenSessionStatus: Record<string, string>;
  transcripts: Record<string, TranscriptEvent[]>;
  /** Sessions whose on-disk transcript has been requested/loaded. */
  transcriptLoaded: Record<string, boolean>;
  /** First seq on disk per session, from a paged load. Present only while older
   *  history may still be unfetched; see transcriptHasMore. Not persisted. */
  transcriptFloor: Record<string, number>;
  /** ms epoch of the last event seen per session (not persisted) — wedged-agent detection. */
  lastEventAt: Record<string, number>;
  /** A rewind, a new chat's example or a connection starter awaiting the composer on the requesting tab. */
  composerPrefill: Record<string, ComposerPrefill>;
  /** Live `/context` breakdown per session from the last hover fetch. Ephemeral:
   *  the detail is only meaningful while the session has a live query. */
  contextBreakdowns: Record<string, { breakdown: ContextBreakdown | null; at: number; loading: boolean }>;
  selectedSessionId: string | null;
  folderPickPending: boolean;
  /**
   * Project the in-flight folder pick adds a root to; null means the pick opens a
   * new project. `folderPicked` is answered only on the socket that asked, so the
   * intent can live here instead of on the wire.
   */
  folderPickTarget: string | null;
  /**
   * A `createSession` whose work tree is still being checked out. `worktree add`
   * on a big repo can outlive `CREATE_INTENT_TTL_MS`, so the flag both disables the
   * button (a second click would cut a second work tree) and re-arms the create
   * intent when the `projects` broadcast shows the new path.
   */
  worktreePending: boolean;
  /** Model/mode applied to newly created sessions; persisted in localStorage. */
  newSessionDefaults: NewSessionDefaults;
  /** Play a chime + desktop notification when a session finishes or needs input. */
  alertsEnabled: boolean;
  alertSound: AlertSound;
  notifyPermission: NotificationPermission;
  /** File the preview modal is showing; null when closed. */
  filePreview: { path: string; display: string; line?: number; col?: number; raw?: boolean } | null;
  /** Claude-plan usage snapshot from the bridge; null when unavailable (API-key users). */
  usage: UsageSnapshot | null;
  /** ChatGPT-plan usage snapshot; null when no OpenAI account is connected, or
   *  when codex's access token is stale and the reading could not be taken. */
  openaiUsage: UsageSnapshot | null;
  /** The primary machine's day-resolution spend ledger; null until the first
   *  `hello` from it, and on a bridge too old to send one. Machine-local by
   *  construction — see `SpendHistoryBlob`. */
  spendHistory: SpendHistoryBlob | null;
  /** In-flight turns' estimated spend so far, by session id, from `turnSpend`.
   *  Transient and never part of `totalCostUsd`: dropped when the turn settles
   *  and the billed figure replaces it. */
  turnSpend: Record<string, { costUsd: number; tokens: number }>;
  /** App login state from the bridge; null until the first `hello`. */
  auth: AuthStatus | null;
  /** Bridge->storage/Supabase link health; null until first `hello`. Read through `syncIndicator` for the header's sync dot. */
  storageStatus: StorageStatus | null;
  /** Bridge->worker link health; null until first `hello`, and on a bridge too
   *  old to send it. `connected: false` shows the worker banner. */
  workerStatus: WorkerStatus | null;
  /** Desktop update the primary machine is offering; null until the first `hello`.
   *  `state: 'available'` shows the update banner. */
  updateStatus: UpdateStatus | null;
  /** The primary machine's signing-key fingerprint and the machines its account
   *  trusts (Settings → Sync); null until an owner `hello`, and from a bridge
   *  too old to send it. */
  syncSigning: SyncSigningInfo | null;
  /** Which bridge we're talking to; null until the first hello, and on a bridge
   *  too old to send it. */
  bridge: BridgeInfo | null;
  /** The Claude Code CLI the primary machine runs turns with; null until the
   *  first hello, on a bridge too old to send it, and on a guest connection.
   *  Shown in Settings -> Updates. Never carries the binary's path. */
  claudeCli: ClaudeCliStatus | null;
  /** Whether the primary bridge has a TypeSafe key for smart routing; null
   *  until the first hello and on a bridge too old to say. */
  smartRoutingAvailable: boolean | null;
  /** The Codex CLI on that same machine, on the same terms as `claudeCli`: an
   *  OpenAI model cannot run a turn without it, so the picker and the Updates
   *  pane both read this rather than waiting for a turn to fail. */
  codexCli: CodexCliStatus | null;
  /** Voice input's whisper.cpp on that same machine, for the Updates pane. The
   *  composer reads the *session's* machine slice instead — see Composer. */
  whisper: WhisperStatus | null;
  /** The primary bridge's own model download, for the same pane. */
  whisperModelDownload: WhisperModelDownload | null;
  /** The bridge speaks a contract this client doesn't. Hosted builds ship ahead
   *  of installed bridges, so this is the expected steady state after a deploy,
   *  not an error — the UI degrades rather than throwing. Shows SkewBanner, which
   *  outranks the worker/storage/update pills. Primary machine only, like
   *  `bridge` and `updateStatus`. */
  protocolSkew: boolean;
  /** Authorize URL of the in-progress login, set once the server answers authStartLogin. */
  authorizeUrl: string | null;
  /** Last login failure, shown inline in the login modal. */
  authError: string | null;
  loginModalOpen: boolean;
  /** OpenAI (ChatGPT) account state from the bridge; null until the first `hello`,
   *  and on a bridge too old to send it. */
  agyQuota?: UsageSnapshot;
  antigravity?: {requestId?: string; version:string;reason:string};
  openaiAuth: AuthStatus | null;
  /** Device code of the in-progress OpenAI login, set once the server answers
   *  openaiStartLogin. Null means "not started yet", which is what the modal's
   *  first screen keys off. */
  openaiUserCode: string | null;
  openaiVerificationUrl: string | null;
  /** Last OpenAI login failure, shown inline in its modal. */
  openaiAuthError: string | null;
  /** Only ever opened by an explicit Connect click — never auto-opened the way the
   *  Claude modal is. A user with a Claude account is not missing anything. */
  openaiLoginModalOpen: boolean;
  /**
   * Auto-mode guard allowlist. Server-authoritative and never cached in
   * localStorage: it arrives in every `hello`, and a cached copy would be a stale
   * second source of truth for a security-relevant list. Also deliberately absent
   * from `pushSettings()` — the bridge writes entries on its own (permission
   * cards), so a whole-blob settings save would clobber them.
   */
  guardAllowlist: GuardAllowEntry[];
  /** A remote allowlist awaiting accept/reject; null when there is nothing to review. */
  guardReview: GuardAllowlistReview | null;
  guardReviewOpen: boolean;
  /** `detectedAt` of a review the user dismissed with Escape, so a reconnect doesn't re-pop it. */
  guardReviewDismissedAt: number | null;
  /**
   * Agent-memory writes a pull wants to make to the host's disk, awaiting
   * accept/reject. Server-authoritative like the allowlist review beside it, and
   * for a sharper reason: these files are read into every session's prompt on
   * that machine, so nothing may be applied without the user seeing it.
   */
  memoryReview: MemoryReview | null;
  memoryReviewOpen: boolean;
  /** `detectedAt` of a memory review dismissed with Escape. Same rule as the guard's. */
  memoryReviewDismissedAt: number | null;
  /**
   * Why the machine refused this browser's channel, when it did.
   *
   * Load-bearing rather than cosmetic: a machine refuses any relayed browser that
   * cannot present a pinned key — from its first launch, not only once something
   * is enrolled — and the only place to enrol one used to be inside the app shell,
   * which never loads, because the channel was refused. Without this a new
   * browser spins forever with no way forward.
   *
   * One slot per machine that refused: the window links to several machines,
   * only the one that refused may show its refusal (see refusalFor), and one
   * machine's refusal never replaces another's.
   */
  e2eeRefusals: ConnectRefusals;
  /**
   * User-managed MCP servers. Server-authoritative and never cached in
   * localStorage, for the same two reasons as the guard allowlist — and one more:
   * the bridge holds header values this client has never seen, so it is also
   * deliberately absent from `pushSettings()`.
   */
  mcpConnections: McpConnection[];
  /** A remote connection list awaiting accept/reject; null when there is nothing to review. */
  mcpReview: McpConnectionsReview | null;
  mcpReviewOpen: boolean;
  /** `detectedAt` of a review dismissed with Escape, so a reconnect doesn't re-pop it. */
  mcpReviewDismissedAt: number | null;
  /** Last MCP status read, per session id. Last-known on purpose: a session with
   *  no live query cannot be asked, and blank would read as "all fine". */
  mcpStatus: Record<string, McpServerStatusInfo[]>;
  /**
   * In-flight or just-finished OAuth handshakes, keyed by server name. Holds the
   * authorization URL to offer, or why the handshake could not start — including
   * "this SDK build no longer exposes the OAuth methods", which is why the text
   * is whatever the server sent rather than a string chosen here.
   */
  mcpAuth: Record<
    string,
    {
      pending?: boolean;
      authUrl?: string;
      /** With `authUrl`: Lines cannot tell when this sign-in finishes, so the user dismisses it. */
      unconfirmed?: boolean;
      alreadyAuthorized?: boolean;
      error?: string;
      ok?: boolean;
    }
  >;
  /**
   * Legacy browser-wide sidebar mode, still synced: the fallback for a project
   * with no `sessionPrefs` entry. Read the current one with `selectSidebarMode`.
   */
  sidebarMode: SidebarMode;
  /** Desktop: the projects panel is hidden, the rail and the tabs kept. Per device, never synced. */
  projectsHidden: boolean;
  /** The session whose pane is open on screen, its plan or its design (PaneSplit, while open). */
  designSession: string | null;
  /** The session whose design covers the display (lib/fullPreview.ts); clearing it leaves Preview. In memory. */
  previewSession: string | null;
  /** Sessions whose chat is hidden beside their open pane. In memory: forgotten when the pane closes. */
  chatHidden: Record<string, true>;
  /** What ⌘\ hid last, until something is shown by hand. */
  panelsHid: HidPanels | null;
  sidebarSearch: SidebarSearchState | null;
  fileSearch: FileSearchState;
  /** Bumped when the search is opened, so its input takes focus even when the
   *  search was already open. */
  searchFocus: number;
  /** Files with an unsaved edit in some open editor. Local-only, never synced:
   *  the drafts themselves live in the editor's component state. */
  dirtyFiles: Record<string, true>;
  /** The last file saved from an editor, so file search can re-run a query
   *  whose line numbers the save may have shifted. */
  lastFileSave: { path: string; at: number } | null;
  transcriptJump: TranscriptJump | null;
  /** Keep gitignored files out of the file tree and the Cmd+P palette. Persisted
   *  in localStorage, local-only (never synced — it is a per-browser view choice). */
  hideIgnored: boolean;
  /** Let the bridge resume a turn that died with the app, instead of waiting for the Continue banner. */
  autoContinueInterrupted: boolean;
  /** In plan mode, deny non-read calls instead of raising a card. Global. */
  planModeRejectWrites: boolean;
  /** In plan mode, ask Claude Haiku about shell commands the classifier can't place. Global. */
  planModeAiReadCheck: boolean;
  /** Let an AI judge decide allow/deny cards in Assist, Manual and Plan. Global. */
  aiPermissionJudge: boolean;
  /** Claude model the AI permission judge runs on. Global. */
  aiPermissionJudgeModel: string;
  /** Warn when two running sessions edit the same files. Global. */
  parallelAwareness: boolean;
  /** Give GPT and Gemini the user's rules, notes and own skills that Claude has. Global. */
  shareClaudeNotes: boolean;
  /** Offer short replies under the agent's last message. Global. */
  suggestedReplies: boolean;
  /** Request and show short versions of replies and plans. */
  quickReplies: boolean;
  /** Experimental: run Claude queries with Code Mode on. Global. */
  claudeCodeMode: boolean;
  /** Dictation language: `auto` or an ISO 639-1 code. Synced with the settings. */
  voiceLanguage: string;
  /** Turn dictation in any language into English text. */
  voiceTranslate: boolean;
  /** Each machine's Kokoro TTS status, by device id, as last answered. */
  ttsStatus: Record<string, TtsStatus>;
  /** Each machine's local speech pipeline status, by device id. */
  voiceStatus: Record<string, VoicePipelineStatus>;
  /** Each machine's local voice runtime install, by device id (owners only are told). */
  voiceRuntime: Record<string, VoiceRuntimeStatus>;
  /** Conversation mode, while it is on; null when off. */
  conversation: ConversationUi | null;
  conversationSettings: ConversationSettings;
  /** Effort every session's plan-mode turns run at. Global, like codex's own
   *  `plan_mode_reasoning_effort`. Undefined = the session's own effort. */
  planReasoningEffort?: ReasoningEffort;
  /** Per-turn model/effort routing through JEV. Global, synced with the settings. */
  smartRouting?: UserUiSettings['smartRouting'];
  /**
   * Open session tabs, in strip order (see lib/sessionTabs.ts). The active tab is
   * `selectedSessionId`. A tab whose machine is unreachable stays, drawn from its
   * cached labels; only closing it or deleting its session removes it.
   */
  sessionTabs: SessionTabRef[];
  /**
   * Desktop: the file whose tab is active, shown in the card instead of the
   * selected session. Null while a session tab is the active one. Selecting a
   * session clears it.
   */
  activeFileTab: string | null;
  /**
   * Desktop: the id of the folder or asset tab that is active (`folder:…`, `asset:…`),
   * shown in the card the same way. Never set together with `activeFileTab`.
   */
  activeAssetTab: string | null;
  /**
   * The asset library is what the side panel shows (a phone: its middle layer), over
   * whatever view the project was left in. Per device, and no `SidebarMode`: assets
   * belong to no project.
   */
  assetsOpen: boolean;
  /** A folder to come to in the library, from a run's card. `seq` tells two asks apart. */
  assetsAt: { folder: string | null; seq: number } | null;
  /** Gen AI models the user starred, and the last ones used, newest first. Synced. */
  genStars: string[];
  genRecent: string[];
  /** How loud clips play, in every preview. Synced. */
  clipSound: ClipSound;
  /** Groups folded in the tab strip, by id. This browser's own, apart from the sidebar's. */
  foldedTabGroups: string[];
  /** This device's "Sync open tabs across devices" switch. */
  sessionTabsSync: boolean;
  /** Bumped by the tab strip's "+"; the sidebar answers with a new session. */
  newSessionRequest: number;
  /**
   * The last session completed or archived (`finish`), or deleted (`leave`), from its
   * tab's menu; the sidebar picks what to show next. A new object per request.
   */
  sessionExitRequest: { sessionId: string; kind: 'finish' | 'leave' } | null;
  /**
   * The inbox is open: on a desktop beside the logo, on a phone over everything. There
   * it lies on top of `phoneView`, which stays what it was and is gone back to.
   */
  inboxOpen: boolean;
  /** The coordinator whose conversation the open panel shows; null for the list. */
  linesTalk: string | null;
  /**
   * What a phone shows in front (lib/phoneLayers.ts). Null until the phone shell
   * first mounts, kept while the phone is turned sideways, and ignored on a desktop.
   */
  phoneView: PhoneView | null;
  /**
   * Phone: the session a move to another machine or project let go of. Its layer
   * keeps its edge in sight, and going forward opens it again (`sessionAhead`).
   */
  phoneLetGo: string | null;
  /**
   * Phone: the machine being opened. It connects first; its `hello` is what moves
   * the app to it, so the machine on screen is always a loaded one.
   */
  phoneOpening: { deviceId: string; since: number; sessionId?: string } | null;

  /** `deviceId` is the link the frame arrived on — '' for a direct bridge. */
  applyServerMessage: (msg: ServerMessage, deviceId?: string) => void;
  setConnectionStatus: (status: ConnectionStatus, deviceId?: string) => void;
  /** Point the UI at a machine; its slice becomes the source of the legacy scalars. */
  setPrimaryMachine: (deviceId: string) => void;
  /** A control message could not be delivered; null clears the notice. */
  setActionError: (message: string | null) => void;
  /**
   * The user asked for a new session. Read by the `sessionUpsert` reducer, which
   * hands selection to the first session id it has never seen — see `pendingCreate`.
   */
  markSessionCreatePending: (replaces?: ReplaceOnCreate | null, draft?: UiState['pendingChatDraft']) => void;
  /**
   * A fresh session the pending create stands in for (the new-session view's
   * worktree switch re-creates it elsewhere): deleted once the new one claims the
   * selection, along with its untouched work tree when it had one.
   */
  replaceOnCreate: ReplaceOnCreate | null;
  /** Relay control frames — the machine's bridge attached or went away. */
  setMachineOffline: (offline: boolean, deviceId?: string) => void;
  /**
   * Drop back to "nothing loaded yet". Called when the socket is repointed at a
   * different machine: everything held here describes the old one, and showing it
   * under the new machine's name would be a lie until its `hello` replaces it.
   */
  clearBootstrap: () => void;
  enqueuePrompt: (p: QueuedPrompt) => void;
  /** Return and clear the queue atomically; caller re-sends the drained prompts. */
  drainQueuedPrompts: () => QueuedPrompt[];
  /** Discard one locally queued prompt before it is sent. */
  removeQueuedPrompt: (id: string) => void;
  startSendingPrompt: (sessionId: string, row: Omit<SendingPrompt, 'progress' | 'phase'>) => void;
  updateSendingProgress: (sessionId: string, id: string, progress: number, phase: 'encrypting' | 'sending') => void;
  /** The frame left the browser: the row shows "Sent" until the bridge answers. */
  finishSendingPrompt: (sessionId: string, id: string) => void;
  failSendingPrompt: (sessionId: string, id: string) => void;
  removeSendingPrompt: (sessionId: string, id: string) => void;
  /**
   * Hand a prompt that did not make it back to its session's draft: the
   * composer if it is mounted (via `lines:prompt-restored`), storage otherwise.
   */
  restorePrompt: (rejected: Extract<ClientMessage, { type: 'prompt' }>) => void;
  selectSession: (id: string | null) => void;
  /**
   * Open `id` as a tab, after the open ones of its group, else at the end of the
   * strip. Never selects it: a ⌘-click
   * opens a background tab. Already open: it keeps its place (and a kept open
   * pins a preview). `preview` opens it as the strip's one preview tab,
   * replacing the current preview.
   */
  openSessionTab: (id: string, opts?: { preview?: boolean }) => void;
  /** Keep a preview tab: it stops being replaced by the next plain click. */
  pinSessionTab: (id: string) => void;
  /** Put the tabs in the order of `ids`, after `moved` (a tab, or a group) was moved. */
  arrangeSessionTabs: (ids: string[], moved: string) => void;
  /**
   * Move a session to a group of its project, or out of one (null). Its tab goes beside
   * the group's others, or where `ids` has it. False when it could not be sent.
   */
  moveSessionToGroup: (sessionId: string, groupId: string | null, ids?: string[]) => boolean;
  /**
   * Put a tab in a group of the user's strip, or in none (null), and leave its session
   * where it is: no machine is told. Its place is as in `moveSessionToGroup`. False when
   * the tab is not open.
   */
  placeTab: (id: string, groupId: string | null, ids?: string[]) => boolean;
  /** Fold a group in the tab strip, or open it. */
  toggleTabGroup: (groupId: string) => void;
  /** Close every open tab of a group. */
  closeTabGroup: (groupId: string) => void;
  /** Make a tab the active one: its machine, its project, then the session. */
  activateSessionTab: (id: string) => void;
  /**
   * Close a tab. Closing the active one lands on the tab last visible before it, else on
   * its neighbour (right, else left): one hidden in a folded group only when all are;
   * `alone` opens nothing in its place, as a phone closes a session.
   */
  closeSessionTab: (id: string, opts?: { alone?: boolean }) => void;
  /** Close every session tab but the selected one. File tabs stay. */
  closeOtherSessionTabs: () => void;
  /**
   * Close whatever the user is looking at (desktop Cmd+W): the file preview
   * overlay first, else the active tab. False when there is nothing to close.
   */
  closeVisibleTab: () => boolean;
  /**
   * Activate the tab one step left (-1) or right (+1) of the visible one,
   * wrapping at the ends (⌘⇧[ / ⌘⇧]). False when there is nothing to activate.
   */
  stepSessionTab: (delta: 1 | -1) => boolean;
  /** Activate the `n`th tab, 9 being the last (⌘1–⌘9). False when there is none. */
  activateNthSessionTab: (n: number) => boolean;
  /** Open a tab again at `at` in the strip, where it was: taking back what closed it. */
  reopenSessionTab: (tab: SessionTabRef, at: number) => void;
  /** Refresh the labels a tab keeps for when its machine is unreachable. */
  noteSessionTabLabels: (id: string, labels: Omit<SessionTabRef, 'id'>) => void;
  setSessionTabsSync: (on: boolean) => void;
  /** Ask the sidebar for a new session in the active project (the tab strip's "+"). */
  requestNewSession: () => void;
  /** Ask the sidebar to move on from a session just finished or deleted (the tab menu). */
  requestSessionExit: (sessionId: string, kind: 'finish' | 'leave') => void;
  /**
   * Land on a session from a notification click: its machine, then its project
   * tab, then the session itself. `selectSession` alone left the UI on another
   * machine or tab, so the click read as "only focused Lines".
   */
  openSessionFromAlert: (id: string) => void;
  /**
   * `openSessionFromAlert`, and on a phone the session's layer comes forward. Kept
   * apart from it because closing a tab opens the next one that way too, and
   * closing or archiving a session must not jump into another. A session whose
   * machine has no link connects to it first (see `openMachine`). A chat hidden
   * beside its Design pane, or under a full-screen Preview, comes back: what the
   * click is about is in it. An open inbox closes. The coordinator opens in the inbox's
   * panel instead, unless it is asked for `asSession`.
   */
  showSession: (id: string, opts?: { asSession?: boolean }) => void;
  /** Desktop: hide or show the projects panel. */
  setProjectsHidden: (hidden: boolean) => void;
  setDesignSession: (id: string | null) => void;
  setPreviewSession: (id: string | null) => void;
  /** Hide or show a session's chat beside its Design pane. */
  setChatHidden: (id: string, hidden: boolean) => void;
  /** ⌘\: hide whichever side panels are open, or bring them back. */
  toggleSidePanels: () => void;
  /** Opens on the conversation with Lines while it is at work or has something new, else on the list. */
  setInboxOpen: (open: boolean) => void;
  setLinesTalk: (id: string | null) => void;
  /** Phone: bring a view to the front. Under an open inbox, which stays. */
  setPhoneView: (view: PhoneView) => void;
  /** Phone: bring a layer to the front; the session's opens the one it was left on. */
  showLayer: (level: Level) => void;
  /**
   * Phone: go to a machine, and then to `sessionId` there. One with no live link
   * connects first and is moved to once it has answered (`phoneOpening`).
   */
  openMachine: (deviceId: string, sessionId?: string) => void;
  /** Phone: stop waiting for the machine being opened. */
  cancelOpening: () => void;
  /** Phone: move to the machine being opened now, so the full connecting screen helps with it. */
  helpOpening: () => void;
  /** Fetch the live `/context` breakdown for a session (hover-triggered). */
  requestContextBreakdown: (sessionId: string) => void;
  /** Consume a session's rewind prefill — returns it and clears it, so the text is
   *  handed to the composer exactly once and a remount cannot re-apply it. */
  takeComposerPrefill: (sessionId: string) => ComposerPrefill | null;
  /** Put a starter's prompt in front of the session's draft; `starters` are the prompts it may replace there. */
  fillComposer: (sessionId: string, text: string, starters: string[]) => void;
  /** Clear `focusComposerFor` once the composer has focused itself. */
  takeComposerFocus: () => void;
  /** Ask this session's composer to take focus (it clears the request itself). */
  requestComposerFocus: (sessionId: string) => void;
  /**
   * Register/settle a recipe screenshot upload. The `recipeImageUploaded` reply
   * carries only an uploadId, so the sender records the file name here first;
   * `null` drops a consumed entry.
   */
  trackRecipeUpload: (uploadId: string, entry: { name?: string; url?: string; error?: string } | null) => void;
  setActiveProject: (path: string | null) => void;
  setFolderPickPending: (pending: boolean) => void;
  /** Aim the next folder pick at a project (adds a root) or at nothing (opens a project). */
  setFolderPickTarget: (project: string | null) => void;
  setWorktreePending: (pending: boolean) => void;
  setNewSessionDefaults: (defaults: NewSessionDefaults) => void;
  /** Hide (or restore) an unresolvable checkout in the link hint. */
  setCheckoutDismissed: (cwd: string, dismissed: boolean) => void;
  /** The project's groups in display order; empty when it has none. */
  groupsFor: (groupKey: string) => SessionGroup[];
  /** Appends a group and returns its id. */
  createGroup: (groupKey: string, name: string) => string;
  renameGroup: (groupKey: string, groupId: string, name: string) => void;
  /** Member sessions keep their dangling `groupId` and read as ungrouped. */
  deleteGroup: (groupKey: string, groupId: string) => void;
  moveGroup: (groupKey: string, from: number, to: number) => void;
  toggleGroupMuted: (groupKey: string, groupId: string) => void;
  setGroupColor: (groupKey: string, groupId: string, color: ProjectColor) => void;
  /** Replace the project's manual order (session ids, first on top). */
  setSessionOrder: (groupKey: string, ids: string[]) => void;
  /** Merge into one project's session prefs. Synced through settings, except for a guest. */
  setSessionPrefs: (groupKey: string, patch: ProjectSessionPrefs) => void;
  setAlertsEnabled: (on: boolean) => Promise<void>;
  setAlertSound: (sound: AlertSound) => void;
  testAlertSound: () => void;
  openFilePreview: (raw: string, opts?: { raw?: boolean }) => void;
  /**
   * A file link clicked in the transcript (`path`, `path:line`, `path:line:col`):
   * on desktop with a project open it becomes a file tab in the strip, as a
   * pick in the Files tree does; on a phone, or with the preview already up,
   * it opens the full-screen preview.
   */
  openFileLink: (raw: string) => void;
  closeFilePreview: () => void;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  openOpenaiLoginModal: () => void;
  /** Also cancels the bridge's poll loop — see the implementation. */
  closeOpenaiLoginModal: () => void;
  /** Allowlist an entry (validated client-side first, with the same shared rules). */
  addGuardAllow: (entry: GuardAllowEntry) => void;
  removeGuardAllow: (entry: GuardAllowEntry) => void;
  /** Resolve the pending review: accept installs the remote list, reject keeps this one. */
  resolveGuardReview: (accept: boolean) => void;
  openGuardReview: () => void;
  /** Leaves the review pending (the Settings banner stays) and remembers the dismissal. */
  closeGuardReview: () => void;
  /** Resolve the staged memory pull: accept writes those files on the host. */
  resolveMemoryReview: (accept: boolean) => void;
  /** Leaves the memory review pending and remembers the dismissal. */
  closeMemoryReview: () => void;
  /** Set when a machine refuses this browser's channel; cleared per machine (enroll, join link, its `hello`). */
  setE2eeRefusal: (deviceId: string, reason: string) => void;
  /** Clear `deviceId`'s refusal only; another machine's stays. */
  clearE2eeRefusal: (deviceId: string) => void;
  /** Add a connection. `headers` and `oauthClientSecret` are secret values; they go up and never come back. */
  addMcpConnection: (
    connection: McpConnectionInput,
    headers?: Record<string, string>,
    oauthClientSecret?: string,
  ) => void;
  updateMcpConnection: (
    id: string,
    connection: McpConnectionInput,
    headers?: Record<string, string>,
    oauthClientSecret?: string,
  ) => void;
  removeMcpConnection: (id: string) => void;
  /** Resolve the pending review: accept installs the remote list, reject keeps this one. */
  resolveMcpReview: (accept: boolean) => void;
  openMcpReview: () => void;
  /** Leaves the review pending (the Settings banner stays) and remembers the dismissal. */
  closeMcpReview: () => void;
  /**
   * Ask one session how its MCP servers are doing; the reply lands in `mcpStatus`.
   *
   * `warm` lets the bridge bring the session's query up if it has none, which is
   * the only way to get a reading for a session that has never run a turn. Pass
   * it on an explicit Refresh, not when the pane merely opens — it spawns a CLI
   * child.
   */
  requestMcpStatus: (sessionId: string, warm?: boolean) => void;
  /** Start an OAuth handshake for one server, using a session's live query. */
  authorizeMcpConnection: (sessionId: string, name: string) => void;
  /** Clear a finished/failed authorization notice for one server. */
  clearMcpAuth: (name: string) => void;
  setSidebarMode: (mode: SidebarMode) => void;
  /** Open the sidebar search (on the session list) and focus its input;
   *  `scope` switches it too, as Cmd/Ctrl+Shift+F does for Files. */
  openSidebarSearch: (scope?: SidebarSearchScope) => void;
  /** `null` closes the search and restores the session list. */
  setSidebarSearch: (patch: Partial<SidebarSearchState> | null) => void;
  setFileSearch: (patch: Partial<FileSearchState>) => void;
  setFileDirty: (path: string, dirty: boolean) => void;
  noteFileSaved: (path: string) => void;
  /** Select `sessionId` and ask its transcript to scroll to the event at `seq`. */
  jumpToTranscript: (sessionId: string, seq: number, toolUseId?: string) => void;
  clearTranscriptJump: () => void;
  setAutoContinueInterrupted: (on: boolean) => void;
  setPlanModeRejectWrites: (on: boolean) => void;
  setPlanModeAiReadCheck: (on: boolean) => void;
  setAiPermissionJudge: (on: boolean) => void;
  setAiPermissionJudgeModel: (model: string) => void;
  setParallelAwareness: (on: boolean) => void;
  setShareClaudeNotes: (on: boolean) => void;
  setSuggestedReplies: (on: boolean) => void;
  setQuickReplies: (on: boolean) => void;
  claimQuickRepliesHint: () => boolean;
  setClaudeCodeMode: (on: boolean) => void;
  setVoiceLanguage: (code: string) => void;
  setVoiceTranslate: (on: boolean) => void;
  setTtsStatus: (deviceId: string, status: TtsStatus) => void;
  setVoiceStatus: (deviceId: string, status: VoicePipelineStatus) => void;
  setVoiceRuntime: (deviceId: string, status: VoiceRuntimeStatus) => void;
  setConversation: (ui: ConversationUi | null) => void;
  setConversationSettings: (patch: Partial<ConversationSettings>) => void;
  /** `null` clears it back to per-session effort. */
  setPlanReasoningEffort: (effort: ReasoningEffort | null) => void;
  setSmartRouting: (routing: UserUiSettings['smartRouting']) => void;
  /** Save this user's TypeSafe key on the primary machine. Write-only. */
  setTypesafeKey: (key: string) => void;
  clearTypesafeKey: () => void;
  setHideIgnored: (on: boolean) => void;
  setAssetsOpen: (open: boolean, at?: string | null) => void;
  /**
   * Open a folder's or an asset's tab: `preview` (a plain click) in the strip's preview
   * tab, `keep` in one of its own, `background` without showing it. `from` is the tab it
   * was opened from: that one is in use, so it stays.
   */
  openAssetTab: (tab: { folder: string } | { asset: string }, how?: AssetTabHow, opts?: { name?: string; from?: string }) => void;
  /** The tab on another asset, in its place (stepping through a folder). */
  turnAssetTab: (from: string, asset: string, name?: string) => void;
  /** Close the tabs of folders and assets that are gone, and take on the new names of the others. */
  settleAssetTabs: (nameOf: (tab: { folder?: string; asset?: string }) => string | null) => void;
  toggleGenStar: (model: string) => void;
  noteGenModel: (model: string) => void;
  /** `keep` false: the slider is still being dragged. */
  setClipSound: (sound: ClipSound, keep?: boolean) => void;
  /** Open `path` as a tab (desktop: in the strip) and show it; `at` jumps to a line. */
  openFileTab: (path: string, at?: { line?: number; col?: number }) => void;
  /** The line an `openFileTab` asked to land on; `seq` tells two jumps to the same line apart. */
  fileTabJump: { path: string; line?: number; col?: number; seq: number } | null;
  /** The file tree's cut/copy clipboard. In memory only, shared by every tree. */
  fileClipboard: { paths: string[]; mode: 'cut' | 'copy' } | null;
  setFileClipboard: (clip: { paths: string[]; mode: 'cut' | 'copy' } | null) => void;
  /** Before the tree moves or deletes `paths`: ask about unsaved edits to any
   *  open file at or under them. True when nothing is lost or the user agreed. */
  confirmDiscardUnder: (paths: string[]) => boolean;
  /** A rename or move in the tree: open file tabs at or under `from` follow it to `to`. */
  retargetFilePaths: (from: string, to: string) => void;
  /** A delete in the tree: close the file tabs at or under `paths`, edits dropped. */
  dropFilePaths: (paths: string[]) => void;
  /** Folders a tree edit changed, so every other open tree (another root, the
   *  preview modal's) refetches them too. `origin` is the tree that did it. */
  treeChange: { dirs: string[]; origin: string; seq: number } | null;
  noteTreeChanged: (dirs: string[], origin: string) => void;
}

/** `p` is `base` or somewhere below it. */
function isAtOrUnder(base: string, p: string): boolean {
  return p === base || p.startsWith(base + '/');
}

/**
 * Ask before an action unmounts the editor holding an unsaved edit to `path`.
 * True when there is nothing to lose or the user agreed to lose it.
 */
function confirmDiscard(state: Pick<UiState, 'dirtyFiles'>, path: string | null | undefined): boolean {
  if (!path || !state.dirtyFiles[path]) return true;
  return window.confirm(`Discard unsaved changes to ${path.split('/').pop() ?? path}?`);
}

/**
 * The session a phone's top layer holds, and going forward leads to: the selected
 * one, else the one a move elsewhere let go of while its tab is still open.
 */
export function sessionAhead(
  state: Pick<UiState, 'selectedSessionId' | 'phoneLetGo' | 'sessionTabs'>,
): string | null {
  const { selectedSessionId, phoneLetGo, sessionTabs } = state;
  if (selectedSessionId) return selectedSessionId;
  return phoneLetGo && sessionTabs.some((t) => t.id === phoneLetGo) ? phoneLetGo : null;
}

/**
 * Whether the user is looking at the selected session, rather than having it
 * selected: on a phone it can sit under the list or the inbox, or aside from it, and
 * on a desktop its chat can be hidden beside its open pane, or under a Preview.
 */
export function sessionInFront(
  state: Pick<UiState, 'phoneView' | 'inboxOpen' | 'designSession' | 'chatHidden' | 'previewSession'>,
): boolean {
  if (chatCovered(state)) return false;
  return state.phoneView === null || !isPhoneNow() || (state.phoneView === 'session' && !state.inboxOpen);
}

/**
 * The session somebody is looking at right now: in front, in a window with the focus,
 * and neither a file's tab nor the documentation over it. It has its own card up, or
 * its end in sight, so nothing else has to point at it.
 */
export function sessionOnScreen(
  state: Pick<UiState, 'selectedSessionId' | 'activeFileTab' | 'activeAssetTab'> & Parameters<typeof sessionInFront>[0],
): string | null {
  if (!pageFocused() || !sessionInFront(state) || window.location.pathname.startsWith('/docs')) return null;
  return (state.activeFileTab || state.activeAssetTab) && !isPhoneNow() ? null : state.selectedSessionId;
}

/** The coordinator whose conversation somebody is looking at, in the panel over whatever session is there. */
export function linesOnScreen(state: Pick<UiState, 'inboxOpen' | 'linesTalk'>): string | null {
  return state.inboxOpen && pageFocused() ? state.linesTalk : null;
}

/** What a message to the coordinator `linesId` may mean by "this": sent along with it. */
export function onScreenFor(linesId: string): OnScreen {
  const { selectedSessionId, activeProject } = useStore.getState();
  return {
    ...(selectedSessionId && selectedSessionId !== linesId ? { sessionId: selectedSessionId } : {}),
    ...(activeProject ? { project: activeProject } : {}),
  };
}

/** What the inbox lists, from what this browser holds: see lib/inbox.ts. */
export function inboxOf(
  state: Pick<UiState, 'sessions' | 'sessionMachine' | 'machines' | 'primaryDeviceId' | 'sessionGroups' | 'guestLayouts'>,
): InboxEntry[] {
  const { sessions, sessionMachine, machines } = state;
  const primary = state.primaryDeviceId ?? '';
  const machineOf = (id: string) => sessionMachine[id] ?? primary;
  return inboxEntries({
    sessions,
    groups: knownSessionGroups(state),
    isShared: (id) => !!machines[machineOf(id)]?.view.access,
    // The machine on screen is listed through a dropped link, as the sidebar lists it.
    isAway: (id) => {
      if (machineOf(id) === primary) return false;
      const slice = machines[machineOf(id)];
      return slice?.connectionStatus !== 'connected' || slice.machineOffline;
    },
  });
}

/** The id of the tab on screen: the active file, folder or asset tab, else the selected session. */
export function visibleTabId(state: Pick<UiState, 'activeFileTab' | 'activeAssetTab' | 'selectedSessionId'>): string | null {
  return state.activeFileTab ? fileTabId(state.activeFileTab) : (state.activeAssetTab ?? state.selectedSessionId);
}

/** How long a "the user asked for a new session" intent stays live. */
const CREATE_INTENT_TTL_MS = 15_000;
let createIntentTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Tab ids in the order they were last visible, most recent first: where closing
 * the active tab lands. In memory and per device only; kept by a subscriber below.
 */
let tabRecency: string[] = [];

/**
 * A clicked file reference as a path to open: a trailing `:line(:col)` split
 * off, a relative path resolved against the selected session's cwd. Absolute
 * and ~-rooted paths pass through (the server expands ~). Null when a relative
 * path has no session to resolve against.
 */
export function resolveFileLink(
  state: Pick<UiState, 'selectedSessionId' | 'sessions'>,
  raw: string,
): { resolved: string; rawPath: string; line?: number; col?: number } | null {
  // Split off a trailing :line(:col); the path itself never ends in a digit-only segment.
  const m = raw.match(/^(.*?)(?::(\d+)(?::(\d+))?)?$/);
  const rawPath = m?.[1] ?? raw;
  const line = m?.[2] ? Number(m[2]) : undefined;
  const col = m?.[3] ? Number(m[3]) : undefined;
  const cwd = state.selectedSessionId ? state.sessions[state.selectedSessionId]?.cwd : undefined;
  let resolved = rawPath;
  if (!rawPath.startsWith('/') && !rawPath.startsWith('~')) {
    if (!cwd) return null; // no base to resolve against
    resolved = `${cwd}/${rawPath.replace(/^\.\//, '')}`;
  }
  // A folder is itself, however it was written.
  return { resolved: resolved.replace(/(.)\/+$/, '$1'), rawPath, line, col };
}

export const useStore = create<UiState>((set, get) => {
  // --- Settings: one blob per machine -----------------------------------------
  /** By device id, the time on a save the machine has not answered yet. */
  const savesInFlight: Record<string, number> = {};

  /** Hold a machine's settings blob: what is applied while it is on screen, and saves build on. */
  const holdSettings = (deviceId: string, settings: UserUiSettings) =>
    set((state) => {
      const slice = state.machines[deviceId];
      return slice ? { machines: { ...state.machines, [deviceId]: { ...slice, settings } } } : {};
    });

  /**
   * Save a blob to one machine. Dated later than the one it holds, whatever this
   * device's clock says: the bridge drops an older one without a word.
   */
  const saveSettings = (
    deviceId: string,
    settings: UserUiSettings,
    deliver: (msg: ClientMessage) => boolean,
  ): boolean => {
    const slice = get().machines[deviceId];
    const updatedAt = Math.max(Date.now(), (slice?.settings?.updatedAt ?? 0) + 1);
    const blob = { ...settings, updatedAt };
    if (!deliver({ type: 'saveSettings', settings: blob })) return false;
    // Held at once, so a save right after this one builds on it and not on the last answer.
    // Not on somebody else's machine: that one refuses it, and its settings are its owner's.
    if (slice && !slice.view.access) {
      savesInFlight[deviceId] = updatedAt;
      holdSettings(deviceId, blob);
    }
    return true;
  };

  /** Mirror the current UI settings to the bridge (and through it, the storage server). */
  const pushSettings = () => {
    const s = get();
    const deviceId = s.primaryDeviceId ?? '';
    saveSettings(
      deviceId,
      {
        // The blob is saved whole: what this build knows nothing of goes back as it came,
        // and so do the shared tabs on a device that keeps its own.
        ...s.machines[deviceId]?.settings,
        newSessionDefaults: s.newSessionDefaults,
        sidebarMode: s.sidebarMode,
        autoContinueInterrupted: s.autoContinueInterrupted,
        planModeRejectWrites: s.planModeRejectWrites,
        planModeAiReadCheck: s.planModeAiReadCheck,
        aiPermissionJudge: s.aiPermissionJudge,
        aiPermissionJudgeModel: s.aiPermissionJudgeModel,
        parallelAwareness: s.parallelAwareness,
        shareClaudeNotes: s.shareClaudeNotes,
        suggestedReplies: s.suggestedReplies,
        quickReplies: s.quickReplies,
        claudeCodeMode: s.claudeCodeMode,
        voiceLanguage: s.voiceLanguage,
        voiceTranslate: s.voiceTranslate,
        planReasoningEffort: s.planReasoningEffort,
        smartRouting: s.smartRouting,
        alertsEnabled: s.alertsEnabled,
        alertSound: s.alertSound,
        dismissedCheckouts: s.dismissedCheckouts,
        // Only once there is something to keep: nobody without Gen AI gets a trace of it.
        ...(s.genStars.length || s.machines[deviceId]?.settings?.genStars ? { genStars: s.genStars } : {}),
        ...(s.genRecent.length ? { genRecent: s.genRecent } : {}),
        ...(s.clipSound.volume < 1 || s.clipSound.muted || s.machines[deviceId]?.settings?.clipSound ? { clipSound: s.clipSound } : {}),
        sessionGroups: s.sessionGroups,
        ...(s.tabGroups.length || s.machines[deviceId]?.settings?.tabGroups ? { tabGroups: s.tabGroups } : {}),
        sessionOrder: s.sessionOrder,
        sessionPrefs: s.sessionPrefs,
        ...(sharesTabs() ? tabFields() : {}),
      },
      send,
    );
  };

  // --- Session tabs: one list on every device ---------------------------------
  /** Tabs change in bursts (a ⌘-click run, closing a few): one save per burst. */
  const TABS_PUSH_MS = 1200;
  let closedTabs: ClosedTabs = loadClosedTabs();
  /** This device has joined the shared list once; until then a phone's old tabs are its own. */
  let tabsJoined = loadTabsJoined();
  let tabsPushTimer: ReturnType<typeof setTimeout> | null = null;

  /** The hidden Design worker is a window of this browser too, with no tabs of its own to speak for. */
  const syncsTabs = () => get().sessionTabsSync && !get().access && !KUBI_WORKER;
  /** Whether this device's list goes into the blob. A phone waits for one to join. */
  const sharesTabs = () => syncsTabs() && (tabsJoined || !isPhoneDevice());
  const tabFields = () => ({ sessionTabs: keptSessionTabs(get().sessionTabs), closedTabs });
  const tabsIn = (blob: UserUiSettings | null | undefined): TabsState => ({
    tabs: normalizeSessionTabs(blob?.sessionTabs),
    closed: normalizeClosedTabs(blob?.closedTabs, Date.now()),
  });

  const keepTabs = (tabs: SessionTabRef[], closed: ClosedTabs) => {
    closedTabs = closed;
    if (!KUBI_WORKER) {
      saveSessionTabs(tabs);
      saveClosedTabs(closed);
    }
    set({ sessionTabs: tabs });
  };

  /**
   * Send the list to the machine on screen, when that says something new: its blob as
   * it is, with only the tabs replaced. Past `send`, which would tell the user of a
   * failure: nobody pressed anything, and nothing is lost. The machine's next `hello`
   * is joined with this list, and finds what it lacks.
   */
  const pushTabs = () => {
    if (tabsPushTimer) clearTimeout(tabsPushTimer);
    tabsPushTimer = null;
    const deviceId = get().primaryDeviceId ?? '';
    const slice = get().machines[deviceId];
    if (!sharesTabs() || !slice?.bootstrapped || slice.connectionStatus !== 'connected' || slice.machineOffline) return;
    if (!tabsHaveNews({ tabs: get().sessionTabs, closed: closedTabs }, tabsIn(slice.settings))) return;
    saveSettings(deviceId, { ...slice.settings, ...tabFields() }, (msg) => sendToMachine(deviceId, msg));
  };
  const pushTabsSoon = () => {
    if (!sharesTabs()) return;
    if (tabsPushTimer) clearTimeout(tabsPushTimer);
    tabsPushTimer = setTimeout(pushTabs, TABS_PUSH_MS);
  };

  /** Store and persist what this device's user made of the tabs, `moved` being the one dragged. */
  const commitTabs = (next: SessionTabRef[], moved?: string) => {
    const before = { tabs: get().sessionTabs, closed: closedTabs };
    if (sameSessionTabs(next, before.tabs)) return;
    const { tabs, closed } = stampTabs(before, next, Date.now(), moved);
    // A device that keeps its own list closes nothing for the others either.
    keepTabs(tabs, get().sessionTabsSync ? closed : {});
    // Not for the preview, which moves with every plain click, nor for a new name.
    if (tabsHaveNews({ tabs, closed }, before)) pushTabsSoon();
  };

  /**
   * The open tabs with `id` where `ids` has it, else beside the others of the group it
   * goes to, and placed as `tabGroup` says (see `withPlacement`).
   */
  const movedTabs = (id: string, groupId: string | null, ids: string[] | undefined, tabGroup?: string): SessionTabRef[] => {
    const state = get();
    let tabs = state.sessionTabs;
    const tab = tabs.find((t) => t.id === id);
    // Dragging a tab is choosing to keep it.
    if (ids) tabs = pinSessionTab(sortTabs(tabs, ids), id);
    else if (tab && groupId) {
      const rest = tabs.filter((t) => t !== tab);
      const last = rest.filter((t) => tabGroupOf(state, t)?.id === groupId).at(-1);
      const at = last ? rest.indexOf(last) + 1 : 0;
      if (at) tabs = [...rest.slice(0, at), tab, ...rest.slice(at)];
    }
    return tabs.map((t) => (t.id === id ? withPlacement(t, tabGroup) : t));
  };

  /** Join the list the machine on screen keeps with this device's own (see `mergeTabs`). */
  const joinTabs = (blob: UserUiSettings | null | undefined) => {
    if (!syncsTabs()) return;
    const { sessions, selectedSessionId: selected, activeFileTab: file, activeAssetTab: asset } = get();
    let ours = get().sessionTabs;
    if (!tabsJoined) {
      if (isPhoneDevice()) {
        if (!blob?.sessionTabs) return;
        ours = joinedTabs(ours, selected);
      }
      tabsJoined = true;
      saveTabsJoined();
    }
    const { tabs, closed, push } = mergeTabs({ tabs: ours, closed: closedTabs }, tabsIn(blob), {
      now: Date.now(),
      onScreen: isPhoneNow() ? selected : visibleTabId(get()),
      archivedAt: (id) => (sessions[id]?.archived ? sessions[id].archivedAt : undefined),
    });
    const had = get().sessionTabs;
    keepTabs(sameSessionTabs(tabs, had) && tabs.every((t, i) => t.at === had[i].at) ? had : tabs, closed);
    // Closed elsewhere behind a file or an asset: gone from the card too, as when it is closed here.
    if ((file || asset) && selected && had.some((t) => t.id === selected) && !tabs.some((t) => t.id === selected)) {
      set({ selectedSessionId: null });
    }
    if (push) pushTabsSoon();
  };
  const rejoinTabs = () => joinTabs(get().machines[get().primaryDeviceId ?? '']?.settings);

  /**
   * The tab to land on once `ids` close, `on` among them and on screen: one there is to
   * see, else one hidden in a folded group. With nothing selected the next ⌘W would close
   * the window over the tabs still open.
   */
  const tabAfter = (ids: string[], on: string): string | null => {
    const state = get();
    const left = (tabs: SessionTabRef[]) => tabs.filter((t) => t.id === on || !ids.includes(t.id));
    const visited = tabRecency.filter((id) => !ids.includes(id));
    return (
      tabAfterClose(left(shownSessionTabs(state)), visited, on) ??
      tabAfterClose(left(drawnTabs(state.sessionTabs, assetsEnabledNow())), visited, on)
    );
  };

  const closeSessions = (ids: string[]) => {
    const state = get();
    const on = visibleTabId(state);
    const next = on && ids.includes(on) ? tabAfter(ids, on) : null;
    commitTabs(state.sessionTabs.filter((t) => !ids.includes(t.id)));
    if (on && ids.includes(on)) {
      if (next) get().activateSessionTab(next);
      else get().selectSession(null);
      return;
    }
    // The selected session closed behind an active file or asset tab: forget it, so the
    // card does not fall back to a session whose tab is gone.
    if (state.selectedSessionId && ids.includes(state.selectedSessionId)) set({ selectedSessionId: null });
  };

  // --- Transcript event coalescing ------------------------------------------
  // Live events arrive one socket frame at a time, and every `set()` here costs a
  // full buildTranscript pass plus a React reconcile of the whole transcript. So
  // frames buffer and land as ONE `set()` per animation frame. A hidden tab gets
  // no animation frames at all, which is the point: its backlog accumulates in a
  // plain array and commits as a single render on refocus instead of replaying as
  // N sequential renders.
  //
  // Contract: nothing outside `applyServerMessage` may read `transcripts` and
  // expect it settled. Every non-'event' message flushes first (see below).
  const pendingEvents = new Map<string, TranscriptEvent[]>();
  let flushFrame: number | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const isSdkStream = (e: TranscriptEvent) =>
    e.kind === 'sdk' && (e.data as { type?: string } | null)?.type === 'stream_event';

  const flushPendingEvents = () => {
    if (flushFrame != null) {
      cancelAnimationFrame(flushFrame);
      flushFrame = null;
    }
    if (flushTimer != null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (pendingEvents.size === 0) return;
    const batches = [...pendingEvents];
    pendingEvents.clear();
    set((state) => {
      const transcripts = { ...state.transcripts };
      const lastEventAt = { ...state.lastEventAt };
      const now = Date.now();
      let changed = false;
      for (const [sessionId, batch] of batches) {
        const existing = transcripts[sessionId] ?? [];
        // One Set per flush instead of a linear scan per event: duplicates happen
        // (history replay racing live events) and the scan was O(n·k).
        const seen = new Set(existing.map((e) => e.seq));
        const fresh: TranscriptEvent[] = [];
        // A complete (non-stream) SDK message supersedes the deltas that built up
        // to it. Applied once over the batch, at its *last* complete message —
        // which subsumes every earlier one, exactly as the per-event rule did.
        let lastComplete = -1;
        for (const event of batch) {
          if (seen.has(event.seq)) continue;
          seen.add(event.seq);
          if (event.kind === 'sdk' && !isSdkStream(event)) lastComplete = fresh.length;
          fresh.push(event);
        }
        if (fresh.length === 0) continue;
        // A parallel call can finish before the image. Keep its stream start until
        // the matching durable tool pair arrives or the turn ends.
        const finished = new Set<string>();
        let ended = -1;
        for (const event of fresh) {
          if (event.kind !== 'sdk') continue;
          const msg = event.data as { type?: string; message?: { content?: unknown } } | null;
          if (msg?.type === 'result') ended = event.seq;
          if (msg?.type === 'assistant' && Array.isArray(msg.message?.content)) {
            for (const block of msg.message.content) if (block?.type === 'tool_use') finished.add(block.id);
          }
        }
        const keep = (event: TranscriptEvent) => {
          if (!isSdkStream(event)) return true;
          const msg = event.data as { _engine?: string; event?: { content_block?: { id?: string; name?: string } } };
          const block = msg.event?.content_block;
          return msg._engine === 'codex' && event.seq > ended && !!block?.id && !finished.has(block.id) && isImageGenerationTool(block.name ?? '');
        };
        const base = lastComplete >= 0 ? existing.filter(keep) : existing;
        const tail =
          lastComplete >= 0 ? fresh.filter((e, i) => i >= lastComplete || keep(e)) : fresh;
        const merged = [...base, ...tail];
        transcripts[sessionId] = fresh.some((e) => e.kind === 'plan-chat')
          ? withoutStalePlanChatPartials(merged)
          : merged;
        lastEventAt[sessionId] = now;
        changed = true;
      }
      if (!changed) return state;
      return { transcripts, lastEventAt };
    });
  };

  const scheduleFlush = () => {
    if (flushFrame != null || flushTimer != null) return;
    if (typeof requestAnimationFrame === 'function') {
      flushFrame = requestAnimationFrame(() => {
        flushFrame = null;
        flushPendingEvents();
      });
    } else {
      // Fallback for an environment with no rAF at all — the buffer must still drain.
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flushPendingEvents();
      }, 16);
    }
  };

  if (typeof document !== 'undefined') {
    // rAF stays parked while hidden; refocus is where the backlog commits.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) flushPendingEvents();
    });
  }

  /** Apply the settings of the machine on screen (its hello, another device's save, a switch to it) without re-sending. */
  const applySettings = (s: UserUiSettings) => {
    set((state) => ({
      newSessionDefaults: s.newSessionDefaults ?? state.newSessionDefaults,
      sidebarMode: s.sidebarMode ?? state.sidebarMode,
      autoContinueInterrupted: s.autoContinueInterrupted ?? state.autoContinueInterrupted,
      planModeRejectWrites: s.planModeRejectWrites ?? state.planModeRejectWrites,
      planModeAiReadCheck: s.planModeAiReadCheck ?? state.planModeAiReadCheck,
      aiPermissionJudge: s.aiPermissionJudge ?? state.aiPermissionJudge,
      aiPermissionJudgeModel: s.aiPermissionJudgeModel
        ? aiPermissionJudgeModel(s.aiPermissionJudgeModel)
        : state.aiPermissionJudgeModel,
      parallelAwareness: s.parallelAwareness ?? state.parallelAwareness,
      shareClaudeNotes: s.shareClaudeNotes ?? state.shareClaudeNotes,
      suggestedReplies: s.suggestedReplies ?? state.suggestedReplies,
      quickReplies: s.quickReplies !== false,
      claudeCodeMode: s.claudeCodeMode ?? state.claudeCodeMode,
      voiceLanguage: s.voiceLanguage ?? state.voiceLanguage,
      voiceTranslate: s.voiceTranslate ?? state.voiceTranslate,
      planReasoningEffort: s.planReasoningEffort ?? state.planReasoningEffort,
      smartRouting: s.smartRouting ?? state.smartRouting,
      alertsEnabled: s.alertsEnabled ?? state.alertsEnabled,
      alertSound: (s.alertSound as AlertSound | undefined) ?? state.alertSound,
      dismissedCheckouts: s.dismissedCheckouts ?? state.dismissedCheckouts,
      genStars: s.genStars ?? state.genStars,
      genRecent: s.genRecent ?? state.genRecent,
      clipSound: s.clipSound ?? state.clipSound,
      sessionGroups: s.sessionGroups ?? state.sessionGroups,
      tabGroups: s.tabGroups ?? state.tabGroups,
      sessionOrder: s.sessionOrder ?? state.sessionOrder,
      sessionPrefs: s.sessionPrefs ?? state.sessionPrefs,
    }));
    // Keep the offline caches current so a cold start matches the server.
    if (s.newSessionDefaults) localStorage.setItem(NEW_SESSION_DEFAULTS_KEY, JSON.stringify(s.newSessionDefaults));
    if (s.sidebarMode) localStorage.setItem(SIDEBAR_MODE_KEY, s.sidebarMode);
    if (s.autoContinueInterrupted != null) localStorage.setItem(AUTO_CONTINUE_KEY, String(s.autoContinueInterrupted));
    if (s.planModeRejectWrites != null) localStorage.setItem(PLAN_REJECT_WRITES_KEY, String(s.planModeRejectWrites));
    if (s.planModeAiReadCheck != null) localStorage.setItem(PLAN_AI_READ_CHECK_KEY, String(s.planModeAiReadCheck));
    if (s.aiPermissionJudge != null) localStorage.setItem(AI_PERMISSION_JUDGE_KEY, String(s.aiPermissionJudge));
    if (s.aiPermissionJudgeModel) localStorage.setItem(AI_PERMISSION_JUDGE_MODEL_KEY, s.aiPermissionJudgeModel);
    if (s.parallelAwareness != null) localStorage.setItem(PARALLEL_AWARENESS_KEY, String(s.parallelAwareness));
    if (s.shareClaudeNotes != null) localStorage.setItem(SHARE_CLAUDE_NOTES_KEY, String(s.shareClaudeNotes));
    if (s.suggestedReplies != null) localStorage.setItem(SUGGESTED_REPLIES_KEY, String(s.suggestedReplies));
    if (s.claudeCodeMode != null) localStorage.setItem(CLAUDE_CODE_MODE_KEY, String(s.claudeCodeMode));
    if (s.voiceLanguage) localStorage.setItem(VOICE_LANGUAGE_KEY, s.voiceLanguage);
    if (s.voiceTranslate != null) localStorage.setItem(VOICE_TRANSLATE_KEY, String(s.voiceTranslate));
    if (s.planReasoningEffort) localStorage.setItem(PLAN_REASONING_EFFORT_KEY, s.planReasoningEffort);
    if (s.smartRouting) localStorage.setItem(SMART_ROUTING_KEY, JSON.stringify(s.smartRouting));
    if (s.alertsEnabled != null) persistAlertsEnabled(s.alertsEnabled);
    if (s.alertSound) persistAlertSound(s.alertSound as AlertSound);
    if (s.genStars) localStorage.setItem(GEN_STARS_KEY, JSON.stringify(s.genStars));
    if (s.genRecent) localStorage.setItem(GEN_RECENT_KEY, JSON.stringify(s.genRecent));
    if (s.clipSound) localStorage.setItem(CLIP_SOUND_KEY, JSON.stringify(s.clipSound));
    if (s.dismissedCheckouts) {
      localStorage.setItem(DISMISSED_CHECKOUTS_KEY, JSON.stringify(s.dismissedCheckouts));
    }
    if (s.sessionGroups) localStorage.setItem(SESSION_GROUPS_KEY, JSON.stringify(s.sessionGroups));
    if (s.tabGroups) localStorage.setItem(TAB_GROUPS_CACHE_KEY, JSON.stringify(s.tabGroups));
    if (s.sessionOrder) localStorage.setItem(SESSION_ORDER_KEY, JSON.stringify(s.sessionOrder));
    if (s.sessionPrefs) localStorage.setItem(SESSION_PREFS_KEY, JSON.stringify(s.sessionPrefs));
    joinTabs(s);
  };

  /**
   * Write one map of the primary machine's layout. On somebody else's machine
   * that is the owner's layout, kept apart from ours and saved on their bridge
   * (`saveSessionLayout`); on our own it is our settings, as for any preference.
   */
  const setGuestLayout = (patch: SessionLayout) => {
    const s = get();
    const id = s.primaryDeviceId ?? '';
    set({ guestLayouts: { ...s.guestLayouts, [id]: { ...s.guestLayouts[id], ...patch } } });
    sendToMachine(id, { type: 'saveSessionLayout', layout: patch });
  };

  /**
   * Write the strip's own groups. Not by `pushSettings`: that goes to the machine on
   * screen, which may be somebody else's.
   */
  const setTabGroups = (update: (groups: SessionGroup[]) => SessionGroup[]) => {
    if (!canEditTabGroups(get())) return;
    const home = tabGroupsMachine(get());
    // What that machine holds may be newer than what is shown, while another is on screen.
    const tabGroups = update(home?.settings?.tabGroups ?? get().tabGroups);
    localStorage.setItem(TAB_GROUPS_CACHE_KEY, JSON.stringify(tabGroups));
    set({ tabGroups });
    if (home) saveSettings(home.deviceId, { ...home.settings, tabGroups }, (msg) => sendToMachine(home.deviceId, msg));
  };

  /**
   * Replace one project's group list, cache it, and push the settings blob. The groups'
   * colours are written down with it, so none of them moves on when one is added or goes.
   */
  const setGroups = (groupKey: string, change: (groups: SessionGroup[]) => SessionGroup[]) => {
    const update = (groups: SessionGroup[]) => coloredGroups(change(coloredGroups(groups)));
    if (groupKey === TAB_GROUPS_KEY) return setTabGroups(update);
    if (get().access) {
      const sessionGroups = { ...sidebarLayout(get()).sessionGroups };
      const next = update(sessionGroups[groupKey] ?? []);
      if (next.length) sessionGroups[groupKey] = next;
      else delete sessionGroups[groupKey];
      setGuestLayout({ sessionGroups });
      return;
    }
    const sessionGroups = { ...get().sessionGroups };
    const next = update(sessionGroups[groupKey] ?? []);
    if (next.length) sessionGroups[groupKey] = next;
    else delete sessionGroups[groupKey];
    localStorage.setItem(SESSION_GROUPS_KEY, JSON.stringify(sessionGroups));
    set({ sessionGroups });
    pushSettings();
  };

  // --- Phone shell -----------------------------------------------------------
  /**
   * The phone's layers are up. A list there is a screen of its own, so nothing
   * but the user opens a session: not a project change, not a reconnect.
   */
  const onPhone = () => get().phoneView !== null && isPhoneNow();

  /** A machine that will not just open: move to it as it is, and let the full connecting screen say why. */
  const takeOver = (deviceId: string) => {
    set({ phoneOpening: null });
    rememberDeviceId(deviceId);
    switchDevice(deviceId);
    // One that loaded earlier on this page still reads as loaded; its link is what needs the help.
    set({ bootstrapped: false });
  };

  return {
  connectionStatus: 'reconnecting',
  bootstrapped: false,
  machineOffline: false,
  access: null,
  presence: {},
  profiles: {},
  machines: {},
  primaryDeviceId: null,
  sessionMachine: {},
  actionError: null,
  helloSignature: null,
  seenSessionIds: new Set<string>(),
  pendingCreate: false,
  replaceOnCreate: null,
  queuedPrompts: [],
  sendingPrompts: {},
  sessions: {},
  workflows: [],
  sharedWorkflows: [],
  steps: [],
  sharedSteps: [],
  pinnedSteps: [],
  stepVersions: {},
  recipes: [],
  sharedRecipes: [],
  recipeVersions: {},
  recipeStats: {},
  recipeUploads: {},
  models: [],
  recentDirs: [],
  projects: [],
  projectKeys: {},
  dismissedCheckouts: loadStringList(DISMISSED_CHECKOUTS_KEY),
  sessionGroups: loadKeyedMap<SessionGroup[]>(SESSION_GROUPS_KEY),
  tabGroups: loadTabGroups(),
  sessionOrder: loadKeyedMap<string[]>(SESSION_ORDER_KEY),
  guestLayouts: {},
  sessionPrefs: loadKeyedMap<ProjectSessionPrefs>(SESSION_PREFS_KEY),
  activeProject: localStorage.getItem(ACTIVE_PROJECT_KEY),
  seenSessionStatus: readSeenSessionStatus(),
  transcripts: {},
  transcriptLoaded: {},
  transcriptFloor: {},
  lastEventAt: {},
  composerPrefill: {},
  focusComposerFor: null,
  contextBreakdowns: {},
  selectedSessionId: sessionIdFromUrl(),
  folderPickPending: false,
  folderPickTarget: null,
  worktreePending: false,
  newSessionDefaults: loadNewSessionDefaults(),
  alertsEnabled: loadAlertsEnabled(),
  alertSound: loadAlertSound(),
  notifyPermission: 'Notification' in window ? Notification.permission : 'denied',
  filePreview: null,
  usage: null,
  openaiUsage: null,
  spendHistory: null,
  turnSpend: {},
  auth: null,
  storageStatus: null,
  workerStatus: null,
  updateStatus: null,
  syncSigning: null,
  bridge: null,
  claudeCli: null,
  smartRoutingAvailable: null,
  codexCli: null,
  whisper: null,
  whisperModelDownload: null,
  protocolSkew: false,
  authorizeUrl: null,
  authError: null,
  loginModalOpen: false,
  openaiAuth: null,
  openaiUserCode: null,
  openaiVerificationUrl: null,
  openaiAuthError: null,
  openaiLoginModalOpen: false,
  guardAllowlist: [],
  guardReview: null,
  guardReviewOpen: false,
  guardReviewDismissedAt: null,
  memoryReview: null,
  memoryReviewOpen: false,
  memoryReviewDismissedAt: null,
  e2eeRefusals: {},
  mcpConnections: [],
  mcpReview: null,
  mcpReviewOpen: false,
  mcpReviewDismissedAt: null,
  mcpStatus: {},
  mcpAuth: {},
  sidebarMode: loadSidebarMode(),
  projectsHidden: localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true',
  designSession: null,
  previewSession: null,
  chatHidden: {},
  panelsHid: null,
  sidebarSearch: null,
  fileSearch: {
    caseSensitive: false,
    regex: false,
    wholeWord: false,
    results: null,
    resultsFor: '',
    loading: false,
    error: null,
  },
  searchFocus: 0,
  dirtyFiles: {},
  fileClipboard: null,
  treeChange: null,
  lastFileSave: null,
  transcriptJump: null,
  hideIgnored: loadHideIgnored(),
  autoContinueInterrupted: loadAutoContinueInterrupted(),
  planModeRejectWrites: loadPlanModeRejectWrites(),
  planModeAiReadCheck: loadPlanModeAiReadCheck(),
  aiPermissionJudge: loadAiPermissionJudge(),
  aiPermissionJudgeModel: loadAiPermissionJudgeModel(),
  parallelAwareness: loadParallelAwareness(),
  shareClaudeNotes: loadShareClaudeNotes(),
  suggestedReplies: loadSuggestedReplies(),
  quickReplies: true,
  claudeCodeMode: loadClaudeCodeMode(),
  voiceLanguage: loadVoiceLanguage(),
  voiceTranslate: localStorage.getItem(VOICE_TRANSLATE_KEY) === 'true',
  ttsStatus: {},
  voiceStatus: {},
  voiceRuntime: {},
  conversation: null,
  conversationSettings: loadConversationSettings(),
  planReasoningEffort: loadPlanReasoningEffort(),
  smartRouting: loadSmartRouting(),
  sessionTabs: loadSessionTabs(),
  activeFileTab: null,
  activeAssetTab: null,
  assetsOpen: false,
  assetsAt: null,
  genStars: loadStringList(GEN_STARS_KEY),
  genRecent: loadStringList(GEN_RECENT_KEY),
  clipSound: loadClipSound(),
  fileTabJump: null,
  foldedTabGroups: loadStringList(FOLDED_TAB_GROUPS_KEY),
  sessionTabsSync: loadSessionTabsSync(),
  newSessionRequest: 0,
  sessionExitRequest: null,
  inboxOpen: false,
  linesTalk: null,
  phoneView: null,
  phoneLetGo: null,
  phoneOpening: null,

  setConnectionStatus: (status, deviceId) =>
    set((state) => {
      const id = deviceId ?? state.primaryDeviceId ?? '';
      const slice = { ...(state.machines[id] ?? emptyMachine(id)), connectionStatus: status };
      return {
        machines: { ...state.machines, [id]: slice },
        // Derived, not replaced: the banners keep their existing precedence, which
        // is scoped to the machine the user is looking at.
        ...(isPrimary(state, id) ? { connectionStatus: status } : {}),
      };
    }),
  setPrimaryMachine: (deviceId) => {
    // Already the machine in front of the user: nothing to re-derive, and
    // re-deriving anyway would be destructive. The device list refreshes on
    // its own schedule and re-runs the gate's effect with the same machine,
    // and this now projects a whole `view` — so a no-op here is what keeps a
    // refresh from reverting the globals to that machine's last `hello`.
    if (get().primaryDeviceId === deviceId) return;
    // A tab just closed is news for the machine being left.
    if (tabsPushTimer) pushTabs();
    set((state) => {
      const slice = state.machines[deviceId] ?? emptyMachine(deviceId);
      const selected = state.selectedSessionId;
      const hosted = selected !== null && (state.sessionMachine[selected] ?? deviceId) === deviceId;
      // Re-derive every scalar from the machine now in front of the user, so the
      // banners describe it rather than whichever machine spoke last.
      return {
        primaryDeviceId: deviceId,
        machines: { ...state.machines, [deviceId]: slice },
        // The same projection the `hello` reducer makes for the primary machine,
        // so a switch swaps projects, library, usage and account state in one go
        // and without waiting for a round trip. Held per machine precisely so
        // this is possible; see MachineView.
        ...slice.view,
        // Only once that machine has said `hello`. Before it, an empty project
        // list is "not asked yet", and choosing against it would throw away the
        // project this browser remembers across a reload — which is exactly the
        // state the very first switch of a session runs in.
        activeProject: slice.bootstrapped
          ? pickActive(slice.view.projects, state.activeProject)
          : state.activeProject,
        // A session the new machine does not host must not stay selected — the
        // view would be pointed at another computer's session while every control
        // around it describes this one, and App.tsx re-activates a selected
        // session's project, which would drag the tab back across with it.
        selectedSessionId: hosted ? selected : null,
        ...(selected && !hosted ? { phoneLetGo: selected } : {}),
        connectionStatus: slice.connectionStatus,
        machineOffline: slice.machineOffline,
        bootstrapped: slice.bootstrapped,
        workerStatus: slice.worker,
        storageStatus: slice.storage,
        updateStatus: slice.update,
        bridge: slice.bridge,
        claudeCli: slice.claudeCli,
        codexCli: slice.codexCli,
        whisper: slice.whisper,
        // Only meaningful once that machine has said `hello`: before it, a null
        // `bridge` is "not asked yet", not a pre-versioning bridge, and reading it
        // as skew would flash the pill on every machine switch.
        protocolSkew: slice.bootstrapped && slice.bridge?.appProtocol !== APP_PROTOCOL_VERSION,
      };
    });
    // Its settings, which waited in its slice while another machine was on screen.
    const { settings } = get().machines[deviceId];
    if (settings) applySettings(settings);
    else set({ quickReplies: true });
  },
  setMachineOffline: (offline, deviceId) =>
    set((state) => {
      const id = deviceId ?? state.primaryDeviceId ?? '';
      const slice = { ...(state.machines[id] ?? emptyMachine(id)), machineOffline: offline };
      return {
        machines: { ...state.machines, [id]: slice },
        ...(isPrimary(state, id) ? { machineOffline: offline } : {}),
      };
    }),
  setActionError: (message) => set({ actionError: message }),
  markSessionCreatePending: (replaces, draft) => {
    if (createIntentTimer) clearTimeout(createIntentTimer);
    // Expires on its own: a create that never lands (the socket dropped, the bridge
    // refused) must not leave an intent behind for an unrelated session to consume.
    // A replacement waiting on a work tree outlives it: the `projects` re-arm
    // below restarts the clock once the tree lands.
    createIntentTimer = setTimeout(() => {
      createIntentTimer = null;
      set((state) => ({
        pendingCreate: false,
        pendingChatDraft: undefined,
        replaceOnCreate: state.worktreePending ? state.replaceOnCreate : null,
      }));
    }, CREATE_INTENT_TTL_MS);
    // `undefined` re-arms the current intent (see the `projects` handler) and
    // keeps its replacement; a fresh create says what it replaces, or null.
    set(replaces === undefined
      ? { pendingCreate: true }
      : { pendingCreate: true, replaceOnCreate: replaces, pendingChatDraft: draft });
  },
  // Also clears machineOffline: it describes the machine we are leaving, and a
  // stale "offline" would put the escalated copy up before the new one is tried.
  // The hello fingerprint and the seen-id set go with it — they describe the old
  // machine's sessions, and keeping them would make the new machine's first `hello`
  // look like a duplicate.
  clearBootstrap: () =>
    set({
      bootstrapped: false,
      machineOffline: false,
      // Goes with the rest: it describes the machine we are leaving, and carrying
      // a guest's narrowed access onto a machine we own would hide our own UI.
      access: null,
      // Whoever was watching was watching the *previous* machine's sessions.
      presence: {},
      // Names are keyed by user id, which is machine-independent, so they stay
      // valid across a switch and are worth keeping.
      helloSignature: null,
      seenSessionIds: new Set<string>(),
      pendingCreate: false,
      pendingChatDraft: undefined,
      replaceOnCreate: null,
      focusComposerFor: null,
      // Goes with `pendingCreate` for the same reason: it describes a create in
      // flight on the machine we are leaving, and leaving it set would keep the
      // new machine's New session button disabled.
      worktreePending: false,
    }),
  enqueuePrompt: (p) => set((state) => ({ queuedPrompts: [...state.queuedPrompts, p] })),
  removeQueuedPrompt: (id) =>
    set((state) => ({ queuedPrompts: state.queuedPrompts.filter((q) => q.id !== id) })),
  startSendingPrompt: (sessionId, row) =>
    set((state) => ({ sendingPrompts: startSending(state.sendingPrompts, sessionId, row) })),
  updateSendingProgress: (sessionId, id, progress, phase) =>
    set((state) => ({ sendingPrompts: progressSending(state.sendingPrompts, sessionId, id, progress, phase) })),
  finishSendingPrompt: (sessionId, id) =>
    set((state) => ({ sendingPrompts: finishSending(state.sendingPrompts, sessionId, id) })),
  failSendingPrompt: (sessionId, id) =>
    set((state) => ({ sendingPrompts: failSending(state.sendingPrompts, sessionId, id) })),
  removeSendingPrompt: (sessionId, id) =>
    set((state) => ({ sendingPrompts: removeSending(state.sendingPrompts, sessionId, id) })),
  restorePrompt: (rejected) => {
    const current = readDraft(rejected.sessionId);
    const draft = draftOf(rejected);
    writeDraft(rejected.sessionId, joinDrafts(draft, current));
    const restored = new CustomEvent('lines:prompt-restored', { detail: rejected, cancelable: true });
    window.dispatchEvent(restored);
    if (!restored.defaultPrevented) {
      restoreAnnotations(rejected.sessionId, draft.annotations);
      void readDraftAttachments(rejected.sessionId).then((existing) =>
        writeDraftAttachments(rejected.sessionId, [...(rejected.attachments ?? []), ...existing]));
    }
  },
  drainQueuedPrompts: () => {
    const queued = get().queuedPrompts;
    if (queued.length) set({ queuedPrompts: [] });
    return queued;
  },
  // Picking a session is choosing it over any file tab that was showing.
  selectSession: (id) => {
    const file = get().activeFileTab;
    if (file && !confirmDiscard(get(), file)) return;
    set({ selectedSessionId: id, activeFileTab: null, activeAssetTab: null });
  },
  openSessionTab: (id, opts) => {
    const state = get();
    const session: SessionMeta | undefined = state.sessions[id];
    let project: string | undefined;
    if (session?.cwd) {
      const s = session;
      project = state.projects.find((p) => inProject(s, state.projectKeys, p))?.path ?? s.cwd;
    }
    const group = tabGroupOf(state, state.sessionTabs.find((t) => t.id === id) ?? { id });
    const beside = group ? state.sessionTabs.filter((t) => tabGroupOf(state, t)?.id === group.id).at(-1) : undefined;
    commitTabs(
      withSessionTab(
        state.sessionTabs,
        {
          id,
          ...(session ? { name: session.name } : {}),
          ...(project ? { project: project.split('/').filter(Boolean).pop() ?? project } : {}),
          ...(state.sessionMachine[id] !== undefined ? { deviceId: state.sessionMachine[id] } : {}),
          ...(group ? { groupId: group.id } : {}),
          ...(opts?.preview ? { preview: true as const } : {}),
        },
        beside?.id,
      ),
    );
  },
  pinSessionTab: (id) => commitTabs(pinSessionTab(get().sessionTabs, id)),
  arrangeSessionTabs: (ids, moved) => {
    const tabs = sortTabs(get().sessionTabs, ids);
    // Dragging a tab is choosing to keep it.
    if (tabs.some((t) => t.id === moved)) return commitTabs(pinSessionTab(tabs, moved), moved);
    // One tab of a group is timed, which is enough for the order to travel: timing them all
    // would open the ones closed on another device meanwhile.
    const first = tabs.find((t) => !t.preview && tabGroupOf(get(), t)?.id === moved);
    commitTabs(tabs, first?.id);
  },
  moveSessionToGroup: (sessionId, groupId, ids) => {
    // Its tab goes with it again, wherever the user had put that.
    commitTabs(movedTabs(sessionId, groupId, ids), sessionId);
    // The order goes first: a tab that comes to stand first in a group takes it along, and
    // on another device the group would jump to where the tab was.
    pushTabs();
    return send({ type: 'setSessionGroup', sessionId, groupId });
  },
  placeTab: (id, groupId, ids) => {
    const state = get();
    const tab = state.sessionTabs.find((t) => t.id === id);
    if (!tab) return false;
    const session: SessionMeta | undefined = state.sessions[id];
    const own = session ? session.groupId : tab.groupId;
    // Back in its session's own group, or out of all with none to go back to: it follows that again.
    const follows = groupId === null ? !own : groupId === sessionGroupOf(state, tab)?.id;
    commitTabs(pinSessionTab(movedTabs(id, groupId, ids, follows ? undefined : (groupId ?? '')), id), id);
    return true;
  },
  toggleTabGroup: (groupId) => {
    const was = get().foldedTabGroups;
    const foldedTabGroups = was.includes(groupId) ? was.filter((id) => id !== groupId) : [...was, groupId];
    localStorage.setItem(FOLDED_TAB_GROUPS_KEY, JSON.stringify(foldedTabGroups));
    set({ foldedTabGroups });
  },
  closeTabGroup: (groupId) => {
    const state = get();
    closeSessions(state.sessionTabs.filter((t) => tabGroupOf(state, t)?.id === groupId).map((t) => t.id));
  },
  activateSessionTab: (id) => {
    const state = get();
    const tab = state.sessionTabs.find((t) => t.id === id);
    const file = tab ? tabFile(tab) : null;
    if (file) {
      if (state.activeFileTab === file) return;
      if (state.activeFileTab && !confirmDiscard(state, state.activeFileTab)) return;
      // A file on another machine is read through that machine: switch the
      // view to it first, as a session tab from there does.
      const fileDevice = tab?.deviceId;
      if (fileDevice && state.primaryDeviceId && fileDevice !== state.primaryDeviceId) {
        switchDevice(fileDevice);
      }
      set({ activeFileTab: file, activeAssetTab: null });
      return;
    }
    if (tab && isAssetTab(tab)) {
      if (state.activeAssetTab === id) return;
      if (state.activeFileTab && !confirmDiscard(state, state.activeFileTab)) return;
      set({ activeAssetTab: id, activeFileTab: null });
      return;
    }
    if (state.selectedSessionId === id) {
      if (state.activeFileTab || state.activeAssetTab) get().selectSession(id);
      return;
    }
    // A known session goes through the alert path: it switches machine and
    // project first, which a tab from another machine needs. An unknown one —
    // its machine unreachable — is still selected, so its tab shows as active
    // and the main pane can say why there is nothing to show.
    if (get().sessions[id]) get().openSessionFromAlert(id);
    else get().selectSession(id);
  },
  closeSessionTab: (id, opts) => {
    const state = get();
    const closing = state.sessionTabs.find((t) => t.id === id);
    const file = closing ? tabFile(closing) : null;
    if (opts?.alone && !file) {
      const { tabs, selected } = closeAlone(state.sessionTabs, id, state.selectedSessionId);
      commitTabs(tabs);
      if (selected !== state.selectedSessionId) set({ selectedSessionId: selected });
      return;
    }
    if (file) {
      if (state.dirtyFiles[file] && !confirmDiscard(state, file)) return;
      if (state.dirtyFiles[file]) {
        const rest = { ...state.dirtyFiles };
        delete rest[file];
        set({ dirtyFiles: rest });
      }
      const wasActive = state.activeFileTab === file;
      const next = wasActive ? tabAfter([id], id) : null;
      commitTabs(state.sessionTabs.filter((t) => t.id !== id));
      if (!wasActive) return;
      set({ activeFileTab: null });
      if (next) get().activateSessionTab(next);
      return;
    }
    if (closing && isAssetTab(closing)) {
      const wasActive = state.activeAssetTab === id;
      const next = wasActive ? tabAfter([id], id) : null;
      commitTabs(state.sessionTabs.filter((t) => t.id !== id));
      if (!wasActive) return;
      set({ activeAssetTab: null });
      if (next) get().activateSessionTab(next);
      return;
    }
    closeSessions([id]);
  },
  closeOtherSessionTabs: () => commitTabs(withoutOtherSessions(get().sessionTabs, get().selectedSessionId)),
  closeVisibleTab: () => {
    const state = get();
    if (state.filePreview) {
      // Handled even if the user keeps an unsaved edit at the discard prompt.
      state.closeFilePreview();
      return true;
    }
    const id = visibleTabId(state);
    if (!id || !state.sessionTabs.some((t) => t.id === id)) return false;
    state.closeSessionTab(id, { alone: onPhone() });
    return true;
  },
  stepSessionTab: (delta) => {
    const state = get();
    const id = steppedTab(shownSessionTabs(state), visibleTabId(state), delta);
    if (!id) return false;
    state.activateSessionTab(id);
    return true;
  },
  activateNthSessionTab: (n) => {
    const state = get();
    const id = nthTab(shownSessionTabs(state), n);
    if (!id) return false;
    state.activateSessionTab(id);
    return true;
  },
  reopenSessionTab: (tab, at) => {
    const tabs = get().sessionTabs;
    if (tabs.some((t) => t.id === tab.id)) return;
    // The strip has room for one preview, and it went to another session meanwhile.
    if (tab.preview && tabs.some((t) => t.preview)) return;
    commitTabs([...tabs.slice(0, at), tab, ...tabs.slice(at)]);
  },
  noteSessionTabLabels: (id, labels) => {
    const tabs = get().sessionTabs;
    const at = tabs.findIndex((t) => t.id === id);
    if (at < 0) return;
    const merged = { ...tabs[at], ...labels };
    if (sameSessionTabs([merged], [tabs[at]])) return;
    commitTabs([...tabs.slice(0, at), merged, ...tabs.slice(at + 1)]);
  },
  setSessionTabsSync: (on) => {
    saveSessionTabsSync(on);
    set({ sessionTabsSync: on });
    // Switching on joins the two lists. What was closed here meanwhile was closed
    // for this device alone, so none of it closes anywhere else.
    closedTabs = {};
    saveClosedTabs({});
    rejoinTabs();
  },
  requestNewSession: () => set((state) => ({ newSessionRequest: state.newSessionRequest + 1 })),
  requestSessionExit: (sessionId, kind) => set({ sessionExitRequest: { sessionId, kind } }),
  openSessionFromAlert: (id) => {
    const state = get();
    const target = alertTarget({
      sessionId: id,
      sessions: state.sessions,
      sessionMachine: state.sessionMachine,
      machines: state.machines,
      primaryDeviceId: state.primaryDeviceId,
      projects: state.projects,
      projectKeys: state.projectKeys,
    });
    if (target?.switchMachine) {
      // What the machine switcher's pick does: remembered too, or the device
      // gate re-chooses the old machine on its next refresh.
      rememberDeviceId(target.deviceId);
      switchDevice(target.deviceId);
    }
    // Before selecting: the session belongs to this tab, so `setActiveProject`
    // keeps whatever is selected there only if it is already this session —
    // selecting afterwards is what guarantees it.
    if (target?.projectPath && target.projectPath !== get().activeProject) {
      get().setActiveProject(target.projectPath);
    }
    get().selectSession(id);
  },
  setProjectsHidden: (hidden) => {
    if (get().projectsHidden === hidden) return;
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(hidden));
    set({ projectsHidden: hidden, ...(hidden ? {} : { panelsHid: null }) });
  },
  setDesignSession: (id) => set({ designSession: id }),
  setPreviewSession: (id) => {
    if (get().previewSession !== id) set({ previewSession: id });
  },
  setChatHidden: (id, hidden) => {
    const { chatHidden } = get();
    if (!!chatHidden[id] === hidden) return;
    if (hidden) {
      set({ chatHidden: { ...chatHidden, [id]: true } });
      return;
    }
    const { [id]: _shown, ...rest } = chatHidden;
    set({ chatHidden: rest, panelsHid: null });
  },
  toggleSidePanels: () => {
    const { projectsHidden, designSession, chatHidden, panelsHid } = get();
    const { open, hid } = flipSidePanels(
      { projects: !projectsHidden, chat: designSession ? !chatHidden[designSession] : null },
      panelsHid,
    );
    get().setProjectsHidden(!open.projects);
    if (designSession && open.chat !== null) get().setChatHidden(designSession, !open.chat);
    set({ panelsHid: hid });
  },
  showSession: (id, opts) => {
    const state = get();
    if (isLinesSession(state.sessions[id]) && !opts?.asSession) {
      set({ inboxOpen: true, linesTalk: id });
      return;
    }
    state.setPreviewSession(null);
    state.setChatHidden(id, false);
    if (state.phoneView === null) {
      set({ inboxOpen: false });
      state.openSessionFromAlert(id);
      return;
    }
    const deviceId = state.sessionMachine[id] ?? state.sessionTabs.find((t) => t.id === id)?.deviceId;
    if (onPhone() && deviceId !== undefined && !isLive(state, deviceId)) {
      state.openMachine(deviceId, id);
      return;
    }
    state.openSessionFromAlert(id);
    get().cancelOpening();
    // One update: a layer that comes forward as the inbox goes is put in place, not slid there.
    set({ phoneView: 'session', inboxOpen: false });
  },
  setInboxOpen: (open) => {
    const { inboxOpen, sessions, sessionMachine, primaryDeviceId } = get();
    if (inboxOpen === open) return;
    const lines = open ? linesOn(sessions, sessionMachine, primaryDeviceId ?? '') : null;
    set({ inboxOpen: open, linesTalk: opensOnTalk(lines) ? lines!.id : null });
  },
  setLinesTalk: (id) => {
    if (get().linesTalk !== id) set({ linesTalk: id });
  },
  setPhoneView: (view) => {
    if (get().phoneView !== view) set({ phoneView: view });
    // Back to the session: the machine being opened is no longer wanted.
    if (view === 'session') get().cancelOpening();
  },
  showLayer: (level) => {
    const ahead = sessionAhead(get());
    if (level < 2) get().setPhoneView(viewOf(level));
    else if (ahead && ahead === get().selectedSessionId) get().setPhoneView('session');
    else if (ahead) get().showSession(ahead);
  },
  openMachine: (deviceId, sessionId) => {
    const since = get().phoneOpening?.deviceId === deviceId ? get().phoneOpening!.since : Date.now();
    get().cancelOpening();
    // What the sessions' layer holds is picked under it: the machine's list again, not the assets.
    set({ phoneView: 'sessions', inboxOpen: false, assetsOpen: false });
    if (isPrimary(get(), deviceId)) return;
    if (isLive(get(), deviceId)) {
      rememberDeviceId(deviceId);
      switchDevice(deviceId);
      return;
    }
    if (refusalFor(get().e2eeRefusals, deviceId) || !canConnectMachine(deviceId)) {
      takeOver(deviceId);
      return;
    }
    set({ phoneOpening: { deviceId, since, ...(sessionId ? { sessionId } : {}) } });
    void connectMachine(deviceId);
  },
  cancelOpening: () => {
    const opening = get().phoneOpening;
    if (!opening) return;
    set({ phoneOpening: null });
    releaseMachine(opening.deviceId);
  },
  helpOpening: () => {
    const opening = get().phoneOpening;
    if (opening) takeOver(opening.deviceId);
  },
  setFolderPickPending: (pending) => set({ folderPickPending: pending }),
  setFolderPickTarget: (project) => set({ folderPickTarget: project }),
  setWorktreePending: (pending) => set({ worktreePending: pending }),

  openFilePreview: (raw, opts) => {
    const state = get();
    const link = resolveFileLink(state, raw);
    if (!link) return;
    const { resolved, rawPath, line, col } = link;
    // The modal's editor is keyed by path; another file replaces it.
    const open = state.filePreview?.path;
    if (open && open !== resolved && !confirmDiscard(state, open)) return;
    set({ filePreview: { path: resolved, display: rawPath, line, col, raw: opts?.raw } });
  },
  openFileLink: (raw) => {
    const state = get();
    const link = resolveFileLink(state, raw);
    if (!link || isPhoneNow() || !state.activeProject || state.filePreview) {
      get().openFilePreview(raw);
      return;
    }
    get().openFileTab(link.resolved, { line: link.line, col: link.col });
  },
  closeFilePreview: () => {
    if (!confirmDiscard(get(), get().filePreview?.path)) return;
    set({ filePreview: null });
  },

  openLoginModal: () => set({ loginModalOpen: true, authError: null }),
  closeLoginModal: () => set({ loginModalOpen: false, authorizeUrl: null, authError: null }),

  openOpenaiLoginModal: () => set({ openaiLoginModalOpen: true, openaiAuthError: null }),
  closeOpenaiLoginModal: () => {
    // Tell the bridge to stop polling OpenAI: a device-code flow nobody is
    // watching would otherwise poll until the code expired.
    if (get().openaiUserCode) send({ type: 'openaiCancelLogin' });
    set({
      openaiLoginModalOpen: false,
      openaiUserCode: null,
      openaiVerificationUrl: null,
      openaiAuthError: null,
    });
  },

  // Intent messages, not a list save: the bridge is the only writer of the list
  // and echoes the whole thing back on `guardAllowlist`.
  addGuardAllow: (entry) => send({ type: 'addGuardAllow', entry }),
  removeGuardAllow: (entry) => send({ type: 'removeGuardAllow', entry }),
  resolveGuardReview: (accept) => {
    // Closed optimistically; the server's `guardAllowlistReview: null` confirms it
    // (and closes any other tab showing the same modal).
    set({ guardReviewOpen: false });
    send({ type: 'reviewGuardAllowlist', accept });
  },
  openGuardReview: () => set({ guardReviewOpen: true }),
  closeGuardReview: () =>
    set((state) => ({
      guardReviewOpen: false,
      guardReviewDismissedAt: state.guardReview?.detectedAt ?? state.guardReviewDismissedAt,
    })),
  resolveMemoryReview: (accept) => {
    // Closed optimistically, exactly like the allowlist review; the server's
    // `memoryReview: null` confirms it and closes the modal in other tabs.
    set({ memoryReviewOpen: false });
    send({ type: 'reviewMemory', accept });
  },
  closeMemoryReview: () =>
    set((state) => ({
      memoryReviewOpen: false,
      memoryReviewDismissedAt: state.memoryReview?.detectedAt ?? state.memoryReviewDismissedAt,
    })),
  setE2eeRefusal: (deviceId, reason) => {
    set((s) => {
      const next = setRefusalFor(s.e2eeRefusals, deviceId, reason);
      return next === s.e2eeRefusals ? {} : { e2eeRefusals: next };
    });
    // Waiting will not open it: its enrol or invite form will.
    if (get().phoneOpening?.deviceId === deviceId) takeOver(deviceId);
  },
  clearE2eeRefusal: (deviceId) =>
    set((s) => {
      const next = clearRefusalFor(s.e2eeRefusals, deviceId);
      return next === s.e2eeRefusals ? {} : { e2eeRefusals: next };
    }),

  // Intent messages, not a list save, for the same reason the guard's are — and
  // one more: the bridge holds header values this client cannot round-trip.
  addMcpConnection: (connection, headers, oauthClientSecret) =>
    send({ type: 'addMcpConnection', connection, headers, oauthClientSecret }),
  updateMcpConnection: (id, connection, headers, oauthClientSecret) =>
    send({ type: 'updateMcpConnection', id, connection, headers, oauthClientSecret }),
  removeMcpConnection: (id) => send({ type: 'removeMcpConnection', id }),
  resolveMcpReview: (accept) => {
    // Closed optimistically; the server's `mcpConnectionsReview: null` confirms it
    // (and closes any other tab showing the same modal).
    set({ mcpReviewOpen: false });
    send({ type: 'reviewMcpConnections', accept });
  },
  openMcpReview: () => set({ mcpReviewOpen: true }),
  closeMcpReview: () =>
    set((state) => ({
      mcpReviewOpen: false,
      mcpReviewDismissedAt: state.mcpReview?.detectedAt ?? state.mcpReviewDismissedAt,
    })),
  requestMcpStatus: (sessionId, warm) =>
    send({ type: 'mcpServerStatus', sessionId, ...(warm ? { warm: true } : {}) }),
  authorizeMcpConnection: (sessionId, name) => {
    set((state) => ({ mcpAuth: { ...state.mcpAuth, [name]: { pending: true } } }));
    send({ type: 'authorizeMcpConnection', sessionId, name });
  },
  clearMcpAuth: (name) =>
    set((state) => {
      const next = { ...state.mcpAuth };
      delete next[name];
      return { mcpAuth: next };
    }),

  setSidebarMode: (mode) => {
    const key = activeGroupKey(get());
    if (key) {
      get().setSessionPrefs(key, { sidebarMode: mode });
      return;
    }
    // No project open: nothing to key it by, so the browser-wide value it falls back to.
    localStorage.setItem(SIDEBAR_MODE_KEY, mode);
    set({ sidebarMode: mode });
    pushSettings();
  },
  openSidebarSearch: (scope) => {
    // The search lives over the session list; the file tree has no room for it.
    if (selectSidebarMode(get()) !== 'sessions') get().setSidebarMode('sessions');
    get().setSidebarSearch(scope ? { scope } : {});
    set((state) => ({ searchFocus: state.searchFocus + 1 }));
  },
  setSidebarSearch: (patch) =>
    set((state) => {
      if (patch === null) return { sidebarSearch: null };
      const base: SidebarSearchState = state.sidebarSearch ?? {
        query: '',
        scope: 'all',
        results: null,
        resultsFor: '',
        loading: false,
        error: null,
      };
      return { sidebarSearch: { ...base, ...patch } };
    }),
  setFileSearch: (patch) => set((state) => ({ fileSearch: { ...state.fileSearch, ...patch } })),
  setFileDirty: (path, dirty) =>
    set((state) => {
      if (!!state.dirtyFiles[path] === dirty) return state;
      const dirtyFiles = { ...state.dirtyFiles };
      if (dirty) dirtyFiles[path] = true;
      else delete dirtyFiles[path];
      return { dirtyFiles };
    }),
  noteFileSaved: (path) => set({ lastFileSave: { path, at: Date.now() } }),
  jumpToTranscript: (sessionId, seq, toolUseId) => {
    const query = get().sidebarSearch?.query ?? '';
    if (get().selectedSessionId !== sessionId) get().selectSession(sessionId);
    set((state) => ({
      transcriptJump: {
        sessionId,
        seq,
        toolUseId,
        query,
        nonce: (state.transcriptJump?.nonce ?? 0) + 1,
      },
    }));
  },
  clearTranscriptJump: () => set({ transcriptJump: null }),

  setHideIgnored: (on) => {
    localStorage.setItem(HIDE_IGNORED_KEY, String(on));
    set({ hideIgnored: on });
  },

  setAutoContinueInterrupted: (on) => {
    localStorage.setItem(AUTO_CONTINUE_KEY, String(on));
    set({ autoContinueInterrupted: on });
    pushSettings();
  },

  setPlanModeRejectWrites: (on) => {
    localStorage.setItem(PLAN_REJECT_WRITES_KEY, String(on));
    set({ planModeRejectWrites: on });
    pushSettings();
  },

  setPlanModeAiReadCheck: (on) => {
    localStorage.setItem(PLAN_AI_READ_CHECK_KEY, String(on));
    set({ planModeAiReadCheck: on });
    pushSettings();
  },

  setAiPermissionJudge: (on) => {
    localStorage.setItem(AI_PERMISSION_JUDGE_KEY, String(on));
    set({ aiPermissionJudge: on });
    pushSettings();
  },

  setAiPermissionJudgeModel: (model) => {
    const id = aiPermissionJudgeModel(model);
    localStorage.setItem(AI_PERMISSION_JUDGE_MODEL_KEY, id);
    set({ aiPermissionJudgeModel: id });
    pushSettings();
  },

  setVoiceLanguage: (code) => {
    localStorage.setItem(VOICE_LANGUAGE_KEY, code);
    set({ voiceLanguage: code });
    pushSettings();
  },

  setVoiceTranslate: (on) => {
    localStorage.setItem(VOICE_TRANSLATE_KEY, String(on));
    set({ voiceTranslate: on });
    pushSettings();
  },

  setTtsStatus: (deviceId, status) => set((s) => ({ ttsStatus: { ...s.ttsStatus, [deviceId]: status } })),

  setVoiceStatus: (deviceId, status) => set((s) => ({ voiceStatus: { ...s.voiceStatus, [deviceId]: status } })),

  setVoiceRuntime: (deviceId, status) => set((s) => ({ voiceRuntime: { ...s.voiceRuntime, [deviceId]: status } })),

  setConversation: (ui) => set({ conversation: ui }),

  setConversationSettings: (patch) => {
    const next = { ...get().conversationSettings, ...patch };
    localStorage.setItem(CONVERSATION_SETTINGS_KEY, JSON.stringify(next));
    set({ conversationSettings: next });
  },

  setShareClaudeNotes: (on) => {
    localStorage.setItem(SHARE_CLAUDE_NOTES_KEY, String(on));
    set({ shareClaudeNotes: on });
    pushSettings();
  },

  setParallelAwareness: (on) => {
    localStorage.setItem(PARALLEL_AWARENESS_KEY, String(on));
    set({ parallelAwareness: on });
    pushSettings();
  },

  setSuggestedReplies: (on) => {
    localStorage.setItem(SUGGESTED_REPLIES_KEY, String(on));
    set({ suggestedReplies: on });
    pushSettings();
  },

  setQuickReplies: (on) => {
    set({ quickReplies: on });
    pushSettings();
  },

  claimQuickRepliesHint: () => {
    const { primaryDeviceId, machines, quickReplies, access } = get();
    const deviceId = primaryDeviceId ?? '';
    const machine = machines[deviceId];
    if (!quickReplies || access || !machine?.bootstrapped || machine.settings?.quickRepliesHintSeen) return false;
    // Store just the dismissal against this machine's latest settings, including
    // any save still in flight. A disconnected browser can try again on reconnect.
    return saveSettings(deviceId, { ...machine.settings, quickRepliesHintSeen: true }, send);
  },

  setClaudeCodeMode: (on) => {
    localStorage.setItem(CLAUDE_CODE_MODE_KEY, String(on));
    set({ claudeCodeMode: on });
    pushSettings();
  },

  setPlanReasoningEffort: (effort) => {
    if (effort) localStorage.setItem(PLAN_REASONING_EFFORT_KEY, effort);
    else localStorage.removeItem(PLAN_REASONING_EFFORT_KEY);
    set({ planReasoningEffort: effort ?? undefined });
    pushSettings();
  },

  setSmartRouting: (routing) => {
    if (routing) localStorage.setItem(SMART_ROUTING_KEY, JSON.stringify(routing));
    else localStorage.removeItem(SMART_ROUTING_KEY);
    set({ smartRouting: routing });
    pushSettings();
  },

  // No optimistic flip: the bridge may refuse the key, and its
  // `smartRoutingAvailable` broadcast updates every tab, this one included.
  setTypesafeKey: (key) => {
    send({ type: 'setTypesafeKey', key });
  },

  clearTypesafeKey: () => {
    send({ type: 'clearTypesafeKey' });
  },

  setAssetsOpen: (assetsOpen, at) => {
    // Opened from anywhere but the panel itself, which may be hidden.
    if (assetsOpen && !onPhone()) get().setProjectsHidden(false);
    set((s) => ({ assetsOpen, ...(at !== undefined ? { assetsAt: { folder: at, seq: (s.assetsAt?.seq ?? 0) + 1 } } : {}) }));
  },
  openAssetTab: (tab, how = 'preview', opts = {}) => {
    const state = get();
    if (how !== 'background' && state.activeFileTab && !confirmDiscard(state, state.activeFileTab)) return;
    const ref = assetTabRef(tab, opts.name);
    const base = opts.from ? pinSessionTab(state.sessionTabs, opts.from) : state.sessionTabs;
    commitTabs(withSessionTab(base, how === 'preview' ? { ...ref, preview: true as const } : ref));
    if (how !== 'background') set({ activeAssetTab: ref.id, activeFileTab: null });
  },
  turnAssetTab: (from, asset, name) => {
    const state = get();
    const ref = assetTabRef({ asset }, name);
    if (from === ref.id) return;
    commitTabs(
      state.sessionTabs.filter((t) => t.id !== ref.id).map((t) => (t.id === from ? { ...ref, ...(t.preview ? { preview: true as const } : {}) } : t)),
    );
    if (state.activeAssetTab === from) set({ activeAssetTab: ref.id });
  },
  settleAssetTabs: (nameOf) => {
    const tabs = get().sessionTabs;
    for (const t of tabs) if (isAssetTab(t) && nameOf(t) === null) get().closeSessionTab(t.id);
    const named = get().sessionTabs.map((t) => {
      const name = isAssetTab(t) ? nameOf(t) : null;
      return name && name !== t.name ? { ...t, name } : t;
    });
    commitTabs(named);
  },
  toggleGenStar: (model) => {
    const has = get().genStars.includes(model);
    const genStars = has ? get().genStars.filter((m) => m !== model) : [model, ...get().genStars].slice(0, 50);
    localStorage.setItem(GEN_STARS_KEY, JSON.stringify(genStars));
    set({ genStars });
    pushSettings();
  },
  noteGenModel: (model) => {
    if (get().genRecent[0] === model) return;
    const genRecent = [model, ...get().genRecent.filter((m) => m !== model)].slice(0, 8);
    localStorage.setItem(GEN_RECENT_KEY, JSON.stringify(genRecent));
    set({ genRecent });
    pushSettings();
  },
  setClipSound: (clipSound, keep = true) => {
    set({ clipSound });
    if (!keep) return;
    localStorage.setItem(CLIP_SOUND_KEY, JSON.stringify(clipSound));
    pushSettings();
  },
  openFileTab: (path, at) => {
    const project = get().activeProject;
    if (!project) return;
    // Only the active tab's editor is mounted; switching away unmounts it.
    const active = get().activeFileTab;
    if (active && active !== path && !confirmDiscard(get(), active)) return;
    // A jump into the open file reloads its editor: unsaved edits would go.
    if (active === path && at?.line && !confirmDiscard(get(), path)) return;
    // The file gets its own tab in the strip, at the end like any new tab, and
    // becomes the active one.
    const state0 = get();
    commitTabs(
      withSessionTab(state0.sessionTabs, {
        id: fileTabId(path),
        file: path,
        name: path.split('/').pop() ?? path,
        project: project.split('/').filter(Boolean).pop() ?? project,
        ...(state0.primaryDeviceId ? { deviceId: state0.primaryDeviceId } : {}),
      }),
    );
    set((s) => ({
      activeFileTab: path,
      activeAssetTab: null,
      fileTabJump: { path, ...(at?.line ? { line: at.line } : {}), ...(at?.col ? { col: at.col } : {}), seq: (s.fileTabJump?.seq ?? 0) + 1 },
    }));
  },

  setFileClipboard: (clip) => set({ fileClipboard: clip }),
  noteTreeChanged: (dirs, origin) =>
    set((s) => ({ treeChange: { dirs, origin, seq: (s.treeChange?.seq ?? 0) + 1 } })),

  confirmDiscardUnder: (paths) => {
    const dirty = Object.keys(get().dirtyFiles).filter((f) => paths.some((p) => isAtOrUnder(p, f)));
    if (!dirty.length) return true;
    if (dirty.length === 1) return confirmDiscard(get(), dirty[0]);
    return window.confirm(`Discard unsaved changes to ${dirty.length} files?`);
  },

  retargetFilePaths: (from, to) => {
    const move = (p: string | null | undefined): string | null =>
      p && isAtOrUnder(from, p) ? to + p.slice(from.length) : null;
    const state = get();
    commitTabs(
      state.sessionTabs.map((t) => {
        const next = move(tabFile(t));
        return next ? { ...t, id: fileTabId(next), file: next, name: next.split('/').pop() ?? next } : t;
      }),
    );
    set((s) => {
      // The editor remounts on the new path and reloads from disk.
      const dirtyFiles = Object.fromEntries(Object.entries(s.dirtyFiles).filter(([f]) => !move(f)));
      return {
        dirtyFiles,
        activeFileTab: move(s.activeFileTab) ?? s.activeFileTab,
        fileTabJump: s.fileTabJump && move(s.fileTabJump.path) ? null : s.fileTabJump,
      };
    });
  },

  dropFilePaths: (paths) => {
    const gone = (p: string | null | undefined) => !!p && paths.some((base) => isAtOrUnder(base, p));
    // Already confirmed by the caller (confirmDiscardUnder): drop the edits first
    // so closing does not ask again.
    set((s) => ({ dirtyFiles: Object.fromEntries(Object.entries(s.dirtyFiles).filter(([f]) => !gone(f))) }));
    for (const tab of get().sessionTabs.filter((t) => gone(tabFile(t)))) get().closeSessionTab(tab.id);
  },

  setAlertsEnabled: async (on) => {
    persistAlertsEnabled(on);
    if (on) {
      primeAudio();
      const permission = await requestNotifyPermission();
      set({ alertsEnabled: true, notifyPermission: permission });
      if (permission === 'granted') void registerPushWith(pushMachines(get()));
    } else {
      set({ alertsEnabled: false });
      void unregisterPushFrom(pushMachines(get()));
    }
    pushSettings();
  },

  setAlertSound: (sound) => {
    persistAlertSound(sound);
    set({ alertSound: sound });
    pushSettings();
  },

  testAlertSound: () => {
    primeAudio();
    playSound(get().alertSound);
  },

  setNewSessionDefaults: (defaults) => {
    localStorage.setItem(NEW_SESSION_DEFAULTS_KEY, JSON.stringify(defaults));
    set({ newSessionDefaults: defaults });
    pushSettings();
  },

  groupsFor: (groupKey) => sidebarLayout(get()).sessionGroups[groupKey] ?? [],

  createGroup: (groupKey, name) => {
    const id = crypto.randomUUID();
    setGroups(groupKey, (groups) => [...groups, { id, name }]);
    return id;
  },

  renameGroup: (groupKey, groupId, name) => {
    setGroups(groupKey, (groups) => groups.map((g) => (g.id === groupId ? { ...g, name } : g)));
  },

  deleteGroup: (groupKey, groupId) => {
    setGroups(groupKey, (groups) => groups.filter((g) => g.id !== groupId));
  },

  moveGroup: (groupKey, from, to) => {
    if (from === to) return;
    setGroups(groupKey, (groups) => {
      if (from < 0 || from >= groups.length || to < 0 || to >= groups.length) return groups;
      const next = [...groups];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  },

  toggleGroupMuted: (groupKey, groupId) => {
    setGroups(groupKey, (groups) =>
      groups.map((g) => (g.id === groupId ? { ...g, muted: g.muted ? undefined : true } : g)),
    );
  },

  setGroupColor: (groupKey, groupId, color) => {
    setGroups(groupKey, (groups) => groups.map((g) => (g.id === groupId ? { ...g, color } : g)));
  },

  setSessionOrder: (groupKey, ids) => {
    if (get().access) {
      setGuestLayout({ sessionOrder: { ...sidebarLayout(get()).sessionOrder, [groupKey]: ids } });
      return;
    }
    const sessionOrder = { ...get().sessionOrder, [groupKey]: ids };
    localStorage.setItem(SESSION_ORDER_KEY, JSON.stringify(sessionOrder));
    set({ sessionOrder });
    pushSettings();
  },

  setSessionPrefs: (groupKey, patch) => {
    const state = get();
    const sessionPrefs = { ...state.sessionPrefs, [groupKey]: { ...state.sessionPrefs[groupKey], ...patch } };
    localStorage.setItem(SESSION_PREFS_KEY, JSON.stringify(sessionPrefs));
    set({ sessionPrefs });
    // A guest's primary link is the host, which refuses `saveSettings` (owner
    // only) — and the blob is the host's anyway. Theirs stay in this browser.
    if (!state.access) pushSettings();
  },

  setCheckoutDismissed: (cwd, dismissed) => {
    const next = get().dismissedCheckouts.filter((p) => p !== cwd);
    if (dismissed) next.push(cwd);
    localStorage.setItem(DISMISSED_CHECKOUTS_KEY, JSON.stringify(next));
    set({ dismissedCheckouts: next });
    pushSettings();
  },

  trackRecipeUpload: (uploadId, entry) => {
    set((state) => {
      const recipeUploads = { ...state.recipeUploads };
      const prev = recipeUploads[uploadId];
      if (entry) recipeUploads[uploadId] = { ...prev, ...entry, name: entry.name ?? prev?.name ?? '' };
      else delete recipeUploads[uploadId];
      return { recipeUploads };
    });
  },

  requestContextBreakdown: (sessionId) => {
    const prev = get().contextBreakdowns[sessionId];
    if (prev?.loading) return; // one request in flight per session
    set((state) => ({
      contextBreakdowns: {
        ...state.contextBreakdowns,
        [sessionId]: { breakdown: prev?.breakdown ?? null, at: prev?.at ?? 0, loading: true },
      },
    }));
    send({ type: 'contextBreakdown', sessionId });
  },

  takeComposerPrefill: (sessionId) => {
    const prefill = get().composerPrefill[sessionId];
    if (!prefill) return null;
    set((state) => {
      const composerPrefill = { ...state.composerPrefill };
      delete composerPrefill[sessionId];
      return { composerPrefill };
    });
    return prefill;
  },
  fillComposer: (sessionId, text, starters) =>
    set((state) => ({
      composerPrefill: { ...state.composerPrefill, [sessionId]: { text, starters } },
    })),
  takeComposerFocus: () => set({ focusComposerFor: null }),
  requestComposerFocus: (sessionId) => set({ focusComposerFor: sessionId }),

  setActiveProject: (path) => {
    if (path) localStorage.setItem(ACTIVE_PROJECT_KEY, path);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
    const phone = onPhone();
    set((state) => {
      let selected = state.selectedSessionId;
      const current = selected ? state.sessions[selected] : undefined;
      // A tab activated before the server's `projects` echo lands (open-recent, a
      // fresh folder pick) isn't in the list yet — treat it as a bare single root
      // so its existing sessions still get picked up.
      const project = path ? projectAt(state.projects, path) ?? { path } : null;
      if (!project) {
        selected = null;
      } else {
        // Keep a selection that already belongs here — including an archived
        // one, so deep-linking to it survives a tab switch. Membership is
        // key-aware, matching what the sidebar lists.
        const inProject =
          // The coordinator is in no project. Only a tab that is really switched to leaves it.
          (isLinesSession(current) && path === state.activeProject) ||
          current != null &&
          sessionsInProject(state.sessions, state.projectKeys, project).some((s) => s.id === current.id);
        // Otherwise switching tabs lands where the user last was in that project,
        // or on its latest active session when that one is gone or archived.
        if (!inProject && phone) selected = null;
        else if (!inProject) {
          selected =
            rememberedSessionIn(state.sessions, state.projectKeys, project, knownSessionGroups(state))?.id ??
            latestSessionIn(
              state.sessions,
              state.projectKeys,
              project,
              knownSessionGroups(state),
              prefsFor(state, groupKeyOf(state.projectKeys, project.path)).sort,
              sidebarLayout(state).sessionOrder[groupKeyOf(state.projectKeys, project.path)],
            )?.id ??
            null;
        }
      }
      return {
        activeProject: path,
        selectedSessionId: selected,
        ...(!selected && state.selectedSessionId ? { phoneLetGo: state.selectedSessionId } : {}),
      };
    });
  },

  applyServerMessage: (msg, deviceId) => {
    /** The link this frame arrived on. '' is a direct bridge. */
    const from = deviceId ?? get().primaryDeviceId ?? '';
    // The machine a phone is opening has answered: move to it, as a pick on the
    // desktop's rail does. Before anything reads whose frame this is, so its
    // `hello` lands as that of the machine on screen.
    const opening = msg.type === 'hello' && get().phoneOpening?.deviceId === from ? get().phoneOpening : null;
    if (opening) {
      set({ phoneOpening: null });
      rememberDeviceId(from);
      switchDevice(from);
    }
    /** Is this the machine whose state the banners and account UI describe? */
    const fromPrimary = from === (get().primaryDeviceId ?? '');
    // Any handler that reads or replaces `transcripts` — 'transcript', 'hello',
    // 'sessionDeleted' — must see a settled array, so drain the coalescing buffer
    // before anything but another 'event'.
    if (msg.type !== 'event') flushPendingEvents();
    switch (msg.type) {
      case 'hello': {
        const incoming: Record<string, SessionMeta> = {};
        for (const s of msg.sessions) incoming[s.id] = s;
        // Everything this machine says about its own projects, library and
        // account, folded against what it said last time — never against the
        // globals, which describe whichever machine is in front of the user.
        const view = machineView(msg, get().machines[from]?.view ?? emptyView());
        const signature = helloSignature(msg.sessions, view.projects);
        // A duplicate `hello` has to be inert. The bridge sends a full snapshot per
        // channel `open`, and the relay replays `open` for every live channel each
        // time a bridge attaches — so a takeover delivers one to a browser that never
        // reconnected. Re-applying it replaced `sessions` and blanked the transcript
        // and breakdown caches, which reloaded transcripts and fed the next round.
        const repeat = signature === get().helloSignature && fromPrimary;
        set((state) => {
          // Fold this machine's sessions in rather than replacing the map: with two
          // links open, a wholesale replace means whichever machine said hello last
          // wins and the other's sessions disappear from the sidebar.
          const merged = mergeMachineSessions({
            sessions: state.sessions,
            sessionMachine: state.sessionMachine,
            deviceId: from,
            incoming: Object.values(incoming),
          });
          const slice: MachineSlice = {
            ...(state.machines[from] ?? emptyMachine(from)),
            bootstrapped: true,
            machineOffline: false,
            connectionStatus: 'connected',
            worker: msg.worker ?? null,
            storage: msg.storage ?? null,
            update: msg.update ?? null,
            bridge: msg.bridge ?? null,
            claudeCli: msg.claudeCli ?? null,
            codexCli: msg.codexCli ?? null,
            whisper: msg.whisper ?? null,
            scope: msg.access?.scope ?? 'owner',
            ownerProfile: msg.access?.ownerProfile ?? null,
            // Absent on a bridge older than the field, which reads as "not
            // local" — the fail-closed direction for a control that opens a
            // dialog on the host's screen.
            local: msg.local ?? false,
            // Same fail-closed reading as `local`: absent means "no evidence of
            // encryption", which is what an older bridge honestly offers.
            encrypted: msg.encrypted ?? false,
            // Guest links too: the bridge scopes a guest's pushes to their grant.
            push: msg.pushAvailable === true,
            settings: msg.settings ?? null,
            view,
          };
          return {
          machines: { ...state.machines, [from]: slice },
          sessionMachine: merged.sessionMachine,
          bootstrapped: fromPrimary ? true : state.bootstrapped,
          // A `hello` is proof the bridge is there, whatever the relay last said.
          machineOffline: fromPrimary ? false : state.machineOffline,
          helloSignature: fromPrimary ? signature : state.helloSignature,
          seenSessionIds: withSeen(state.seenSessionIds, Object.keys(incoming)),
          ...(repeat ? {} : { sessions: merged.sessions }),
          // The owner state this machine described, onto the globals — but only
          // when it *is* the machine in front of the user. Every field of a
          // `MachineView` is named after its global counterpart, so the spread is
          // the whole projection and `setPrimaryMachine` can make the identical
          // one on a switch. A shared machine's thin hello (empty projects, no
          // account, a narrowed `access`) used to land here and blank the
          // primary's UI until its next hello put it back.
          ...(fromPrimary ? { ...view, activeProject: pickActive(view.projects, state.activeProject) } : {}),
          // Gated on `fromPrimary`, like `update`/`bridge`/`claudeCli` below and
          // for the same reason: the ledger is machine-local and a guest `hello`
          // never carries one, so an ungated read would let a second machine wipe
          // the primary's history the moment it says hello.
          spendHistory: fromPrimary ? msg.spendHistory ?? state.spendHistory : state.spendHistory,
          // Banner scalars, so they follow their `bridge`/`update` neighbours
          // rather than the machine that happened to speak last;
          // `setPrimaryMachine` re-derives both from the new machine's slice.
          storageStatus: fromPrimary ? msg.storage ?? null : state.storageStatus,
          // Absent on a bridge older than this field — degrades to "no strip".
          workerStatus: fromPrimary ? msg.worker ?? null : state.workerStatus,
          // Gated on `fromPrimary`, unlike its neighbours: a guest `hello` never
          // carries `update`, so an ungated read would let a second machine's
          // hello wipe a pending update off the primary.
          updateStatus: fromPrimary ? msg.update ?? null : state.updateStatus,
          // Gated on `fromPrimary`, like `update` above and for the same reason:
          // these two describe the bridge the banners speak about, so a second
          // machine's hello must not retag them (and SkewBanner reads both, which
          // only reads straight if they move together).
          bridge: fromPrimary ? msg.bridge ?? null : state.bridge,
          // Gated on `fromPrimary` like `update` and `bridge` above: a guest
          // `hello` never carries it, so an ungated read would blank the pane
          // the moment a second machine says hello.
          claudeCli: fromPrimary ? msg.claudeCli ?? null : state.claudeCli,
          smartRoutingAvailable: fromPrimary ? msg.smartRoutingAvailable ?? null : state.smartRoutingAvailable,
          codexCli: fromPrimary ? msg.codexCli ?? null : state.codexCli,
          whisper: fromPrimary ? msg.whisper ?? null : state.whisper,
          whisperModelDownload: fromPrimary ? msg.whisperModelDownload ?? null : state.whisperModelDownload,
          // Per machine, like the slice: the session's host is the one that speaks.
          ttsStatus: msg.tts ? { ...state.ttsStatus, [from]: msg.tts } : state.ttsStatus,
          voiceStatus: msg.voice ? { ...state.voiceStatus, [from]: msg.voice } : state.voiceStatus,
          voiceRuntime: msg.voiceRuntime ? { ...state.voiceRuntime, [from]: msg.voiceRuntime } : state.voiceRuntime,
          // Gated like `update`: it describes the machine in front of the user —
          // its key, and whom its account trusts — and a guest hello has none.
          syncSigning: fromPrimary ? msg.syncSigning ?? null : state.syncSigning,
          // `access` rides the view spread above, gated with the rest of the
          // owner state: it says whose machine the UI is describing, and a shared
          // machine's hello setting it globally is what flipped the sidebar into
          // its guest layout while the user was looking at their own machine.
          //
          // `profiles` stays ungated on purpose — it is keyed by user id, so it
          // names people rather than describing a machine, and a guest row needs
          // the host's name whichever machine is primary.
          profiles: msg.access?.ownerProfile
            ? { ...state.profiles, [msg.access.ownerProfile.userId]: msg.access.ownerProfile }
            : state.profiles,
          // Absent `bridge` means a bridge older than this field — treat as skew.
          protocolSkew: fromPrimary
            ? msg.bridge?.appProtocol !== APP_PROTOCOL_VERSION
            : state.protocolSkew,
          // Logged out? Open the login flow — but only on the first hello with
          // that news, so reconnects don't reopen a dismissed modal.
          // Never on somebody else's machine. A guest's hello reports
          // `loggedIn: false` because the host's Claude account is none of their
          // business — but that is "not your concern", not "you must sign in",
          // and turns there run on the host's token either way. Prompting a guest
          // to connect an account would be asking them to fix something they
          // cannot see and do not own.
          // Gated on "no provider connected", not on Claude alone: an OpenAI-only
          // user is signed in to something and must not be nagged to sign in to
          // Claude on every launch.
          //
          // The four auto-open flags below stay global — a modal is a property of
          // the window, not of a machine — but every one of them is gated on
          // `fromPrimary` as well: a background machine must never raise a dialog
          // about an account the user is not currently looking at.
          loginModalOpen: !fromPrimary
            ? state.loginModalOpen
            : msg.access
              ? false
              : state.loginModalOpen ||
                (!msg.auth.loggedIn &&
                  !msg.openaiAuth?.loggedIn &&
                  (!msg.antigravity || !!msg.antigravity.reason) &&
                  state.auth?.loggedIn !== false),
          // Same "auto-open on genuinely new news" rule as the login modal: a
          // review the user already dismissed must not reopen on every reconnect,
          // but a divergence they have not seen has to reach them unprompted.
          guardReviewOpen:
            state.guardReviewOpen ||
            (fromPrimary &&
              msg.guardAllowlistReview != null &&
              msg.guardAllowlistReview.detectedAt !== state.guardReviewDismissedAt),
          // Same auto-open-on-genuinely-new-news rule as the allowlist review.
          memoryReviewOpen:
            state.memoryReviewOpen ||
            (fromPrimary &&
              msg.memoryReview != null &&
              msg.memoryReview.detectedAt !== state.memoryReviewDismissedAt),
          // Same auto-open-on-new-news rule as the allowlist review above.
          mcpReviewOpen:
            state.mcpReviewOpen ||
            (fromPrimary &&
              msg.mcpConnectionsReview != null &&
              msg.mcpConnectionsReview.detectedAt !== state.mcpReviewDismissedAt),
          // Transcripts may have missed events while the socket was down, so the
          // open session reloads (SessionView re-sends loadTranscript on `hello`).
          // Keep the cached events until that reply lands — the `transcript`
          // handler below merges and dedupes by seq — because blanking them here
          // made every reconnect re-render from empty and re-download megabytes,
          // which on a large transcript stalls the main thread into another
          // heartbeat timeout: reconnect loop. Skipped entirely on a repeat, where
          // there is by definition nothing new to reload.
          ...(repeat ? {} : { transcriptLoaded: {}, transcriptFloor: {}, contextBreakdowns: {} }),
          };
        });
        const sessions = get().sessions;
        const { selectedSessionId } = get();
        if (selectedSessionId && !sessions[selectedSessionId]) {
          set({ selectedSessionId: null });
        }
        // A cold launch at `/` restores the tab but nothing ever picked a session
        // for it — `projects` only arrives on change. Run the tab's own pick
        // (remembered, else top sidebar row). Not while a create is pending: its
        // claim hands the selection to the new session instead. Nor on a phone
        // past that launch: it was left with no session open, and stays that way.
        {
          const { activeProject, pendingCreate } = get();
          if (fromPrimary && activeProject && !get().selectedSessionId && !pendingCreate && !onPhone()) {
            get().setActiveProject(activeProject);
          }
        }
        // Scoped to THIS machine's sessions. Unscoped, one machine's hello deletes
        // the drafts of another machine's sessions — unsent text the user typed,
        // which nothing can recover. See prunableDraftIds for the exact rule.
        const live = new Set(Object.keys(incoming));
        const doomed = prunableDraftIds({
          draftIds: [...new Set([...draftSessionIds(), ...paneSessionIds(), ...planQuoteSessionIds(), ...annotatedSessionIds()])],
          sessionMachine: get().sessionMachine,
          deviceId: from,
          live,
        });
        pruneDrafts(new Set(doomed));
        prunePlanComments(new Set(doomed));
        prunePlanQuotes(new Set(doomed));
        pruneAnnotations(new Set(doomed));
        prunePanes(doomed);
        void pruneDraftAttachments(new Set(doomed));
        // Owner connections only: a guest's hello carries no account-wide field,
        // and adopting somebody else's machine id here would stamp this user's
        // own library with it.
        if (!msg.access) setBridgeOwnerId(msg.userId ?? null);
        // What the machine holds is in its slice by now, whatever was on its way to it.
        delete savesInFlight[from];
        if (fromPrimary && msg.settings) applySettings(msg.settings);
        // No settings there yet, or another machine's sessions: the tabs still go by both.
        else rejoinTabs();
        if (fromPrimary && !msg.settings) set({ quickReplies: true });
        // Somebody else's machine: its owner's sidebar layout, kept per machine.
        // A session share sends none, and its list stays flat.
        if (msg.access) {
          const guestLayouts = { ...get().guestLayouts };
          if (msg.sessionLayout) guestLayouts[from] = msg.sessionLayout;
          else delete guestLayouts[from];
          set({ guestLayouts });
        }
        // Every hello, not just the first: `registerPush` is an idempotent
        // upsert, and this is how a newly linked machine — or one whose file was
        // lost — picks up this device's subscription.
        if (get().alertsEnabled && get().machines[from]?.push) void registerPushWith([from]);
        break;
      }
      case 'settings': {
        // The answer to a save this device has followed with another: older than what
        // is held, so it only says what other devices did to the tabs.
        const overtaken = (msg.settings.updatedAt ?? 0) < (savesInFlight[from] ?? 0);
        if (!overtaken) {
          delete savesInFlight[from];
          holdSettings(from, msg.settings);
        }
        if (!fromPrimary) break;
        if (overtaken) joinTabs(msg.settings);
        else applySettings(msg.settings);
        break;
      }
      case 'sessionLayout':
        set((state) => ({ guestLayouts: { ...state.guestLayouts, [from]: msg.layout } }));
        break;
      case 'smartRoutingAvailable':
        // Gated like the hello field: it describes the primary machine's key.
        if (fromPrimary) set({ smartRoutingAvailable: msg.available });
        break;
      case 'guardAllowlist':
        set({ guardAllowlist: msg.entries });
        break;
      case 'guardAllowlistReview':
        set((state) => ({
          guardReview: msg.review,
          guardReviewOpen:
            msg.review != null && msg.review.detectedAt !== state.guardReviewDismissedAt,
        }));
        break;
      case 'memoryReview':
        set((state) => ({
          memoryReview: msg.review,
          memoryReviewOpen:
            msg.review != null && msg.review.detectedAt !== state.memoryReviewDismissedAt,
        }));
        break;
      case 'mcpConnections': {
        // `?? []`, matching the hello reducer: a bridge that omits the field (or
        // sends it null) must not put `undefined` where the settings list maps
        // over rows and reads `.enabled` off each one.
        const mcpConnections = msg.connections ?? [];
        // Per machine, like `projects`: the list on screen is the primary's, and
        // a switch back to a machine restores its list from the slice.
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, mcpConnections } } },
          }));
        }
        if (fromPrimary) set({ mcpConnections });
        break;
      }
      case 'syncSigning':
        if (fromPrimary) set({ syncSigning: msg.info });
        break;
      case 'mcpConnectionsReview':
        set((state) => ({
          mcpReview: msg.review,
          mcpReviewOpen:
            msg.review != null && msg.review.detectedAt !== state.mcpReviewDismissedAt,
        }));
        break;
      case 'mcpServerStatus':
        set((state) => ({
          mcpStatus: { ...state.mcpStatus, [msg.sessionId]: msg.servers },
        }));
        break;
      // Several sessions at once, after a connection edit reached their live
      // queries — so the pane reflects an add or a toggle without a refresh.
      case 'mcpStatuses':
        set((state) => ({ mcpStatus: { ...state.mcpStatus, ...msg.statuses } }));
        break;
      // The session's agent drawing in its Kubi document, or a phone wanting pictures of
      // it (see lib/kubiRequests.ts): queued outside the store, since only the session's
      // open Design pane reads it.
      case 'kubiDesignRequest':
      case 'kubiPreviewRequest':
      case 'kubiLooksRequest':
        // The Design worker of another of the user's machines may be linked to this one too.
        addKubiRequest(msg.sessionId, msg.request, KUBI_WORKER && !sitsElsewhere(from));
        break;
      case 'kubiDesignClaimed':
        kubiRequestClaimed(msg.requestId, msg.tabId);
        break;
      case 'kubiDesignCancel':
        dropKubiRequest(msg.requestId);
        break;
      case 'kubiRunnerStatus':
        applyKubiRunnerStatus(msg.status, msg.forSession, msg.configured);
        break;
      // Pictures of the designs, for a phone (lib/kubiPreview.ts).
      case 'kubiPreviewShotDone':
        kubiShotDone(msg.shotId, msg.ok, msg.error);
        break;
      case 'kubiPreviewProgress':
        applyKubiPreviewProgress(msg.sessionId, { done: msg.done, total: msg.total });
        break;
      case 'kubiPreviewResult':
        applyKubiPreviewResult(msg.sessionId, msg);
        break;
      case 'mcpAuthStarted':
        set((state) => ({
          mcpAuth: {
            ...state.mcpAuth,
            // Three outcomes, and already-authorized is a success: the CLI holds
            // a token for this server, so there is no URL to offer and nothing
            // failed.
            [msg.name]: msg.authUrl
              ? { authUrl: msg.authUrl, unconfirmed: msg.unconfirmed }
              : msg.alreadyAuthorized
                ? { alreadyAuthorized: true }
                : { error: msg.error },
          },
        }));
        break;
      // Shown on the connection's row, in the same place a failed sign-in is.
      case 'mcpConnectionError':
        set((state) => ({ mcpAuth: { ...state.mcpAuth, [msg.name]: { error: msg.error } } }));
        break;
      case 'mcpAuthCompleted':
        set((state) => ({
          mcpAuth: {
            ...state.mcpAuth,
            [msg.name]: msg.ok ? { ok: true } : { error: msg.error },
          },
          // The exchange re-reads status as its last step, so adopt it rather
          // than making the pane ask again.
          mcpStatus: msg.servers
            ? { ...state.mcpStatus, [msg.sessionId]: msg.servers }
            : state.mcpStatus,
        }));
        break;
      // Both describe one machine, and since a machine share receives them too
      // (see `mayReceive`) they can arrive from a machine that is not on screen:
      // the slice always takes them, the globals only from the primary.
      case 'projectKeys': {
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: {
              ...state.machines,
              [from]: { ...slice, view: { ...slice.view, projectKeys: msg.projectKeys } },
            },
          }));
        }
        if (fromPrimary) set({ projectKeys: msg.projectKeys });
        break;
      }
      case 'projects': {
        const projects = toProjects(msg.projects);
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, projects } } },
          }));
        }
        if (!fromPrimary) break;
        const before = new Set(get().projects.flatMap(worktreePaths));
        const grew = projects.flatMap(worktreePaths).some((p) => !before.has(p));
        set({ projects });
        // The work tree the pending create asked for has landed, so the create
        // intent is re-armed here: the server broadcasts `projects` immediately
        // before creating the session, and a slow `worktree add` can otherwise
        // outlive CREATE_INTENT_TTL_MS and leave the selection behind.
        if (get().worktreePending && grew) {
          set({ worktreePending: false });
          get().markSessionCreatePending();
        }
        // Re-validate the active tab (it may have just been closed). On a phone
        // that is all it does: the session in front is not the project's to change.
        const active = pickActive(projects, get().activeProject);
        if (onPhone()) {
          if (active) localStorage.setItem(ACTIVE_PROJECT_KEY, active);
          else localStorage.removeItem(ACTIVE_PROJECT_KEY);
          set({ activeProject: active });
        } else {
          get().setActiveProject(active);
        }
        break;
      }
      case 'sessionUpsert': {
        const prev = get().sessions[msg.session.id];
        const draft = get().pendingChatDraft;
        const replacing = get().pendingCreate ? get().replaceOnCreate : null;
        // Auto-select on explicit intent, not on a clock. `createdAt` is stamped on
        // the bridge machine: hosted, that is a different computer, and a bridge
        // clock even slightly ahead made every upsert look "just created" — so any
        // session re-entering the map stole the selection. `seenSessionIds` is the
        // other half: a session this browser already knows is never new again.
        // Plus the machine: a session created on a machine the user is not
        // looking at must never pull their view across to it.
        const claim = shouldClaimSelection({
          fromPrimary,
          pendingCreate: get().pendingCreate,
          chat: draft ? { draft, session: msg.session } : undefined,
          alreadySeen: get().seenSessionIds.has(msg.session.id),
        });
        set((state) => {
          // Safety net for a dropped `turnSpend: null`: a session no longer
          // running has no in-flight estimate.
          let turnSpend = state.turnSpend;
          if (turnSpend[msg.session.id] && !isSessionInterruptible(msg.session.status)) {
            turnSpend = { ...turnSpend };
            delete turnSpend[msg.session.id];
          }
          return {
            turnSpend,
            sessions: { ...state.sessions, [msg.session.id]: msg.session },
            // Stamped from the link it arrived on, so `send` can route this
            // session's messages back to the machine that actually hosts it.
            sessionMachine: { ...state.sessionMachine, [msg.session.id]: from },
            seenSessionIds: withSeen(state.seenSessionIds, [msg.session.id]),
            // A queue (or steer) change means the bridge took a prompt in.
            sendingPrompts:
              (prev?.queued?.length ?? 0) !== (msg.session.queued?.length ?? 0) ||
              (prev?.steering?.length ?? 0) !== (msg.session.steering?.length ?? 0)
                ? clearSent(state.sendingPrompts, msg.session.id)
                : state.sendingPrompts,
            pendingCreate: claim ? false : state.pendingCreate,
            pendingChatDraft: claim ? undefined : state.pendingChatDraft,
            composerPrefill: claim && draft
              ? { ...state.composerPrefill, [msg.session.id]: { text: draft.text, attachments: [] } }
              : state.composerPrefill,
            replaceOnCreate: claim ? null : state.replaceOnCreate,
            selectedSessionId: claim ? msg.session.id : state.selectedSessionId,
            focusComposerFor: claim ? msg.session.id : state.focusComposerFor,
            // In the same update: its composer takes the focus as it mounts, and a
            // layer that is not in front cannot hold any.
            phoneView: claim && state.phoneView ? 'session' : state.phoneView,
            inboxOpen: claim ? false : state.inboxOpen,
          };
        });
        // Completed or archived on another device, or taken back there: its tab goes, or
        // comes, here too. The blob with the tabs says nothing of it.
        if (prev && !!prev.archived !== !!msg.session.archived) rejoinTabs();
        // Creating a session is a deliberate open: its tab is kept, so it never
        // overwrites the preview tab (say, another machine's session just viewed).
        // The selection effect's later preview open leaves an open tab as is.
        if (claim) get().openSessionTab(msg.session.id);
        // The session the claim stood in for goes once its replacement is on
        // screen, so the view never falls back to "nothing selected" meanwhile.
        if (replacing && get().selectedSessionId === msg.session.id && replacing.sessionId !== msg.session.id) {
          send({ type: 'deleteSession', sessionId: replacing.sessionId });
          if (replacing.worktree) send({ type: 'removeWorktree', ...replacing.worktree });
        }
        maybeAlert(prev, msg.session, {
          enabled: get().alertsEnabled,
          sound: get().alertSound,
          selectedSessionId:
            msg.session.id === linesOnScreen(get())
              ? msg.session.id
              : sessionInFront(get())
                ? get().selectedSessionId
                : null,
          muted: isSessionMuted(msg.session, knownSessionGroups(get())),
          onClickNotification: () => get().showSession(msg.session.id),
        });
        break;
      }
      case 'contextBreakdown':
        set((state) => ({
          contextBreakdowns: {
            ...state.contextBreakdowns,
            [msg.sessionId]: { breakdown: msg.breakdown, at: Date.now(), loading: false },
          },
        }));
        break;
      case 'sessionDeleted':
        // A deleted session takes its tab with it. Unreachable is not deleted:
        // those tabs stay.
        if (get().sessionTabs.some((t) => t.id === msg.sessionId)) {
          commitTabs(get().sessionTabs.filter((t) => t.id !== msg.sessionId));
        }
        set((state) => {
          const sessions = { ...state.sessions };
          delete sessions[msg.sessionId];
          const transcripts = { ...state.transcripts };
          delete transcripts[msg.sessionId];
          const lastEventAt = { ...state.lastEventAt };
          delete lastEventAt[msg.sessionId];
          const contextBreakdowns = { ...state.contextBreakdowns };
          delete contextBreakdowns[msg.sessionId];
          const transcriptFloor = { ...state.transcriptFloor };
          delete transcriptFloor[msg.sessionId];
          return {
            sessions,
            transcripts,
            lastEventAt,
            contextBreakdowns,
            transcriptFloor,
            selectedSessionId:
              state.selectedSessionId === msg.sessionId ? null : state.selectedSessionId,
          };
        });
        break;
      // Per machine, like `projects`: a machine share receives the host's library
      // too (see `mayReceive`), and it must not overwrite the globals while
      // another machine is on screen.
      case 'workflows': {
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, workflows: msg.workflows } } },
          }));
        }
        if (fromPrimary) set({ workflows: msg.workflows });
        break;
      }
      case 'sharedWorkflows': {
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: {
              ...state.machines,
              [from]: { ...slice, view: { ...slice.view, sharedWorkflows: msg.workflows } },
            },
          }));
        }
        if (fromPrimary) set({ sharedWorkflows: msg.workflows });
        break;
      }
      case 'steps':
        set({ steps: msg.steps });
        break;
      case 'sharedSteps':
        set({ sharedSteps: msg.sharedSteps, pinnedSteps: msg.pinnedSteps });
        break;
      case 'stepVersions':
        set((state) => ({
          stepVersions: { ...state.stepVersions, [`${msg.ownerId}/${msg.stepId}`]: msg.versions },
        }));
        break;
      case 'recipes':
        set({ recipes: msg.recipes });
        break;
      case 'sharedRecipes':
        set({ sharedRecipes: msg.sharedRecipes });
        break;
      case 'recipeVersions':
        set((state) => ({
          recipeVersions: { ...state.recipeVersions, [`${msg.ownerId}/${msg.recipeId}`]: msg.versions },
        }));
        break;
      case 'recipeStats':
        // Partial by contract — a replace would blank every count the push omits.
        set((state) => ({ recipeStats: { ...state.recipeStats, ...msg.stats } }));
        break;
      case 'recipeImageUploaded':
        set((state) => ({
          recipeUploads: {
            ...state.recipeUploads,
            [msg.uploadId]: { ...state.recipeUploads[msg.uploadId], name: state.recipeUploads[msg.uploadId]?.name ?? '', url: msg.url },
          },
        }));
        break;
      case 'recipeRun':
        // Deterministic selection: the run's session id, rather than leaning on
        // `sessionUpsert`'s just-created heuristic (which a slow spawn loses).
        set((state) => ({
          selectedSessionId: msg.sessionId,
          phoneView: state.phoneView ? 'session' : state.phoneView,
          inboxOpen: false,
        }));
        break;
      case 'event': {
        // Buffered, not applied: flushPendingEvents does the dedupe, the
        // supersede rule and the single `set()` one animation frame from now.
        const batch = pendingEvents.get(msg.sessionId);
        if (batch) batch.push(msg.event);
        else pendingEvents.set(msg.sessionId, [msg.event]);
        scheduleFlush();
        // The bridge is answering for this session, so a prompt shown as "Sent"
        // has arrived; its own bubble (or the queue row) takes over.
        if (get().sendingPrompts[msg.sessionId]) {
          set((state) => ({ sendingPrompts: clearSent(state.sendingPrompts, msg.sessionId) }));
        }
        break;
      }
      case 'transcript':
        set((state) => {
          const merged = mergeTranscriptPage(state.transcripts[msg.sessionId] ?? [], msg.events, msg.page);
          // A paged reply records the file's floor so SessionView can backfill
          // toward it; a complete one (or an older bridge, which ignores `page`)
          // clears it.
          const transcriptFloor = { ...state.transcriptFloor };
          if (msg.page) transcriptFloor[msg.sessionId] = msg.page.floor;
          else delete transcriptFloor[msg.sessionId];
          // Seed the last-activity clock from history, but never move it backwards.
          const lastTs = merged.length > 0 ? merged[merged.length - 1].ts : 0;
          const lastEventAt = Math.max(state.lastEventAt[msg.sessionId] ?? 0, lastTs);
          return {
            transcripts: { ...state.transcripts, [msg.sessionId]: merged },
            transcriptLoaded: { ...state.transcriptLoaded, [msg.sessionId]: true },
            transcriptFloor,
            ...(lastEventAt > 0
              ? { lastEventAt: { ...state.lastEventAt, [msg.sessionId]: lastEventAt } }
              : {}),
          };
        });
        break;
      case 'transcriptTruncated':
        // Dropped locally rather than re-fetched: `case 'transcript'` above MERGES
        // by seq with whatever is in state, so a plain reload would fold the stale
        // tail straight back in. The buffer was already drained at the top of
        // applyServerMessage, so no pending batch can resurrect it either.
        set((state) => {
          const existing = state.transcripts[msg.sessionId];
          if (!existing) return state;
          return {
            transcripts: {
              ...state.transcripts,
              [msg.sessionId]: existing.filter((e) => e.seq < msg.seq),
            },
          };
        });
        break;
      case 'rewound':
        // Stashed, not applied: the composer for this session picks it up (and
        // clears it) via takeComposerPrefill.
        set((state) => ({
          composerPrefill: { ...state.composerPrefill, [msg.sessionId]: msg.prompt },
        }));
        break;
      // Per machine, like `projects`: a machine share receives the host's plan
      // windows too (see `mayReceive`), and they must not overwrite the chip of
      // the machine on screen.
      case 'usage': {
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, usage: msg.usage } } },
          }));
        }
        if (fromPrimary) set({ usage: msg.usage });
        break;
      }
      case 'openaiUsage': {
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, openaiUsage: msg.usage } } },
          }));
        }
        if (fromPrimary) set({ openaiUsage: msg.usage });
        break;
      }
      case 'turnSpend':
        set((state) => {
          const turnSpend = { ...state.turnSpend };
          if (msg.spend) turnSpend[msg.sessionId] = msg.spend;
          else delete turnSpend[msg.sessionId];
          return { turnSpend };
        });
        break;
      case 'spendDay':
        // Whole-row replace, never a merge: the bridge sends the day as it now
        // stands, so a message dropped while the tab was asleep self-heals on
        // the next turn. Ignored from anything but the primary — the ledger
        // describes one machine and must not be crossed with another's.
        if (fromPrimary) {
          set((state) => ({
            spendHistory: {
              v: 1,
              tz: state.spendHistory?.tz ?? '',
              days: { ...state.spendHistory?.days, [msg.day]: msg.spend },
            },
          }));
        }
        break;
      case 'authStatus':
        // Success closes the modal; a logout (or dead refresh token) reopens it.
        set(
          msg.auth.loggedIn || get().access
            ? { auth: msg.auth, loginModalOpen: false, authorizeUrl: null, authError: null }
            : { auth: msg.auth, loginModalOpen: true },
        );
        break;
      case 'presence':
        set((state) => {
          const profiles = { ...state.profiles };
          for (const viewer of msg.viewers) {
            // Only entries that actually carry a label: an all-null profile is no
            // better than not knowing, and would shadow a good one learned later.
            if (viewer.profile && (viewer.profile.name || viewer.profile.email)) {
              profiles[viewer.userId] = viewer.profile;
            }
          }
          return { presence: { ...state.presence, [msg.sessionId]: msg.viewers }, profiles };
        });
        break;
      case 'storageStatus':
        set((state) => ({
          machines: {
            ...state.machines,
            [from]: { ...(state.machines[from] ?? emptyMachine(from)), storage: msg.storage },
          },
          // Only the machine in front of the user drives the banner, whose
          // "exactly one at a time" precedence is scoped to it by design.
          ...(fromPrimary ? { storageStatus: msg.storage } : {}),
        }));
        break;
      case 'workerStatus':
        set((state) => ({
          machines: {
            ...state.machines,
            [from]: { ...(state.machines[from] ?? emptyMachine(from)), worker: msg.worker },
          },
          ...(fromPrimary ? { workerStatus: msg.worker } : {}),
        }));
        break;
      case 'cliStatus':
        // Same per-machine shape `workerStatus` uses: the slice for the machine
        // it came from, and the top-level copy only when that machine is the one
        // the UI is pointed at.
        set((state) => ({
          machines: {
            ...state.machines,
            [from]: {
              ...(state.machines[from] ?? emptyMachine(from)),
              claudeCli: msg.claudeCli,
              codexCli: msg.codexCli,
              whisper: msg.whisper ?? null,
            },
          },
          ...(fromPrimary
            ? { claudeCli: msg.claudeCli, codexCli: msg.codexCli, whisper: msg.whisper ?? null }
            : {}),
        }));
        break;
      case 'whisperModelDownload':
        // Primary only, like the pane that shows it.
        if (fromPrimary) set({ whisperModelDownload: msg.status });
        break;
      case 'updateStatus':
        set((state) => ({
          machines: {
            ...state.machines,
            [from]: { ...(state.machines[from] ?? emptyMachine(from)), update: msg.status },
          },
          ...(fromPrimary ? { updateStatus: msg.status } : {}),
        }));
        break;
      case 'authLoginStarted':
        set({ authorizeUrl: msg.authorizeUrl, authError: null });
        break;
      case 'authError':
        set({ authError: msg.message });
        break;
      case 'antigravityChecked': {
        const slice = get().machines[from];
        if (!slice) break;
        const { version, reason, requestId } = msg;
        const patch = {
          antigravity: { version, reason, requestId },
          ...(reason ? { agyQuota: undefined } : {}),
        };
        set(state => ({
          machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, ...patch } } },
          ...(fromPrimary ? patch : {}),
        }));
        break;
      }
      case 'agyQuota': {
        const slice = get().machines[from];
        if (slice) {
          set((state) => ({
            machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, agyQuota: msg.usage } } },
          }));
        }
        if (fromPrimary) set({ agyQuota: msg.usage });
        break;
      }
      case 'openaiAuthStatus':
        // Success closes the modal. A disconnect deliberately does NOT open it —
        // unlike the Claude case, there is no turn this app cannot run without it
        // unless the user picked an OpenAI model, and that refusal says so itself.
        set((state) => {
          const slice = state.machines[from];
          return {
            // What the model menu of a chat on that machine reads.
            ...(slice
              ? { machines: { ...state.machines, [from]: { ...slice, view: { ...slice.view, openaiAuth: msg.auth } } } }
              : {}),
            ...(fromPrimary || !slice ? { openaiAuth: msg.auth } : {}),
            ...(msg.auth.loggedIn
              ? { openaiLoginModalOpen: false, openaiUserCode: null, openaiVerificationUrl: null, openaiAuthError: null }
              : {}),
          };
        });
        break;
      case 'openaiLoginStarted':
        set({
          openaiUserCode: msg.userCode,
          openaiVerificationUrl: msg.verificationUrl,
          openaiAuthError: null,
        });
        break;
      case 'openaiAuthError':
        // The code is spent either way: a failure ends the flow server-side, so
        // clearing it puts the modal back on its "Connect" screen.
        set({ openaiAuthError: msg.message, openaiUserCode: null });
        break;
      case 'folderPicked':
        // Cleared even when the pick was cancelled (no `path`), so a stale target
        // can't turn the next plain "Browse…" into an add-root.
        set({ folderPickPending: false, folderPickTarget: null });
        break;
      case 'error':
        if (msg.rejectedPrompt) get().restorePrompt(msg.rejectedPrompt);
        console.error('[server]', msg.message);
        // Surfaced, not just logged: a server refusal is the only description of
        // what would have been lost (a dirty work tree, a branch that isn't merged),
        // and it used to be console-only — which is how "Remove did nothing" stayed
        // invisible. Also retires the same silence for compactContext/addGuardAllow.
        set({
          actionError: msg.message,
          worktreePending: false,
          replaceOnCreate: null,
          pendingCreate: get().pendingChatDraft ? false : get().pendingCreate,
          pendingChatDraft: undefined,
        });
        break;
    }
    // The row in the open sessions that led to this machine. Gone from it since:
    // its list is where that ends.
    if (opening?.sessionId && get().sessions[opening.sessionId]) {
      if (get().phoneView === 'sessions' && !get().inboxOpen) get().showSession(opening.sessionId);
      // Gone on to look at something else meanwhile: ready behind it, not in front.
      else get().openSessionFromAlert(opening.sessionId);
    }
  },
  };
});

// Derived state, maintained here rather than at each mutation site: session
// status, project membership and which project is open all move independently,
// and every one of them can change what counts as "seen".
useStore.subscribe((state, prev) => {
  if (
    state.sessions === prev.sessions &&
    state.projectKeys === prev.projectKeys &&
    state.projects === prev.projects &&
    state.activeProject === prev.activeProject &&
    state.sessionMachine === prev.sessionMachine &&
    state.primaryDeviceId === prev.primaryDeviceId
  ) {
    return;
  }
  const next = reconcileSeenStatus(
    state.seenSessionStatus,
    // Scoped to the machine in front of the user, exactly as the sidebar is: a
    // project tab must not pulse for a session its own list no longer shows.
    sessionsOnMachine(state.sessions, state.sessionMachine, state.primaryDeviceId ?? ''),
    state.projectKeys,
    // Extra roots widen membership, so the open project's own shape matters here.
    projectAt(state.projects, state.activeProject),
  );
  // Bail on no-op writes: this listener would otherwise re-enter on its own set.
  if (!sameStringMap(next, state.seenSessionStatus)) {
    writeSeenSessionStatus(next);
    useStore.setState({ seenSessionStatus: next });
  }
});

// The tab-visit history `closeSessionTab` walks back through, recorded off the
// two fields that decide the visible tab rather than at every call site that
// sets them. Ids without a tab count too: the session may get one later.
useStore.subscribe((state, prev) => {
  const visible = visibleTabId(state);
  const was = visibleTabId(prev);
  if (visible === was || !visible) return;
  tabRecency = noteVisibleTab(tabRecency, visible);
});

// A phone's let-go session is one to go back to only until another is picked.
useStore.subscribe((state) => {
  if (state.phoneLetGo && state.selectedSessionId) useStore.setState({ phoneLetGo: null });
});

// What `setActiveProject` returns to: recorded here, off the one field, rather
// than at every call site that selects a session.
useStore.subscribe((state, prev) => {
  if (state.selectedSessionId === prev.selectedSessionId || !state.selectedSessionId) return;
  const project = projectAt(state.projects, state.activeProject);
  if (!project) return;
  const id = state.selectedSessionId;
  if (sessionsInProject(state.sessions, state.projectKeys, project).some((s) => s.id === id)) {
    writeLastSession(project.path, id);
  }
});

/** Everything `inboxOf` and `sessionOnScreen` read off the store, and what runs. */
const MARKED_BY = [
  'sessions',
  'sessionMachine',
  'machines',
  'primaryDeviceId',
  'sessionGroups',
  'guestLayouts',
  'selectedSessionId',
  'activeFileTab',
  'activeAssetTab',
  'phoneView',
  'inboxOpen',
  'linesTalk',
  'designSession',
  'previewSession',
  'chatHidden',
] as const satisfies readonly (keyof UiState)[];

/** The browser tab's icon and title, and the app's badge: the same count as the logo's. */
function showMarks(): void {
  const state = useStore.getState();
  const count = inboxCount(inboxOf(state), sessionOnScreen(state), linesOnScreen(state));
  setBadge(count.waiting);
  updateFavicon({ ...count, running: countRunning(state.sessions) > 0 });
}
useStore.subscribe((state, prev) => {
  if (MARKED_BY.some((key) => state[key] !== prev[key])) showMarks();
});
// A session on screen counts from the moment nobody looks at it any more.
if (typeof window !== 'undefined') onPageFocus(showMarks);
