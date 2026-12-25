/**
 * The session's Design pane: one Kubi document in an iframe beside the
 * conversation, its document controls in the session header (layout "A · Right
 * split"). Lines is the host — Kubi shows only its canvas and editing controls,
 * in Lines' colours, and speaks `kubi-embed/1` (lib/kubiEmbed.ts) to report its
 * document, page, mode and save state.
 *
 * The badge beside the save state is the spike's proof that designing writes no
 * application files: the bridge's read-only `kubiGuard` check of the session's
 * folder against a baseline taken when the pane opened. Anything it cannot tell
 * shows as "Can't check", never as clean.
 *
 * Dev-only: the pane exists only when `VITE_KUBI_URL` names a Kubi origin other
 * than Lines' own, and only on `localhost`-to-`localhost` does Kubi's sign-in
 * work inside the frame.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  CloseButton,
  Code,
  Loader,
  Popover,
  ScrollArea,
  Group,
  Menu,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  useComputedColorScheme,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconChevronDown,
  IconCode,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlugConnected,
  IconExternalLink,
  IconLayoutBoard,
  IconLayoutSidebar,
  IconLink,
  IconPlus,
  IconRefresh,
  IconUnlink,
} from '@tabler/icons-react';
import {
  isDesignProjectId,
  isLinesCapturePath,
  narrowComponentsResult,
  type KubiLinesCapture,
  narrowCanvasResult,
  narrowDeleteResult,
  narrowRenderResult,
  type KubiDesignTarget,
  type KubiGuardResult,
  type KubiPreviewFrame,
  type KubiPreviewInput,
  type KubiPreviewResult,
  type KubiPreviewShot,
  type KubiRenderInput,
  type KubiRunnerStatus,
  type SessionMeta,
  isSessionInterruptible,
  KUBI_PREVIEW_HEIGHT_MAX,
  KUBI_PREVIEW_VIEW,
  KUBI_PREVIEW_WIDTH_MAX,
  KUBI_STILL_CONNECTING,
} from '@lines/shared';
import { readAppTokens } from '../lib/appTokens';
import { readCapture } from '../lib/captureBytes';
import { mintKubiToken } from '../lib/clerk';
import { isPreviewing } from '../lib/fullPreview';
import { MOD, overlayOpen } from '../lib/platform';
import {
  isFromKubi,
  isKubiChromeShortcut,
  kubiEmbedSrc,
  kubiFrame,
  kubiNewDocumentSrc,
  kubiOrigin,
  kubiProjectUrl,
  parseKubiFrames,
  parseKubiMessage,
  parseKubiProjectUrl,
  parseShownFrame,
  readKubiChromePref,
  themeTokensFrom,
  writeKubiChromePref,
  type KubiErrorCode,
  type KubiErrorReason,
  type KubiFeature,
  type KubiMode,
  type KubiPage,
  type KubiSaveState,
  type KubiToLines,
  type LinesToKubi,
} from '../lib/kubiEmbed';
import {
  dropKubiRequest,
  kubiShotAnswered,
  markKubiClaimed,
  TAB_ID,
  useKubiRequests,
  useKubiRequestSessionIds,
} from '../lib/kubiRequests';
import { framesToTake } from '../lib/kubiPreview';
import { KUBI_WORKER, KUBI_WORKER_CLAIM_DELAY_MS } from '../lib/kubiWorker';
import {
  dismissKubiSelection,
  kubiSelectionMention,
  focusKubiLayers,
  setKubiLayerFocus,
  setKubiSelection,
  useKubiSelection,
} from '../lib/kubiSelection';
import { kubiNoteLabel, removeKubiNote, useKubiNotes } from '../lib/kubiNotes';
import { isKubiConfigured, useKubiRunner } from '../lib/kubiRunner';
import {
  attachKubiSlot,
  closeKubiHost,
  dropKubiHost,
  publishKubiDesign,
  useKubiHost,
  useKubiHostDesign,
  useKubiHostIds,
} from '../lib/kubiHosts';
import { kubiDesignedAt, kubiPrep, markKubiDesigned, NOT_PREPARING, type KubiPrep } from '../lib/kubiPrep';
import { kubiCover } from '../lib/kubiCover';
import { buildTranscript } from '../lib/transcript';
import { useStore } from '../store';
import { buildExpandedPrompt } from '../lib/mentions';
import { fileRequest, send } from '../ws';
import { CAPTURE_MODE } from '../lib/captureMode';
import { captureLinesPage } from '../lib/linesCapture';
import { connectRetryDelay } from '../lib/kubiConnectRetry';
import { openRetryDelay } from '../lib/kubiOpenRetry';
import { useIsGuestOnSession, useSessionMachine } from '../lib/can';
import { listShares, SHARES_CHANGED_EVENT, SHARING_ENABLED } from '../lib/shares';
import { fullGuestEmails, membersAfter, membersDiff, readSentMembers, writeSentMembers } from '../lib/kubiMembers';
import classes from './KubiPane.module.css';
import { PanelEdge } from './PanelEdge';

/** How long closing waits for Kubi to confirm its last save. */
const FLUSH_TIMEOUT_MS = 5000;
/** Quiet time after a save-state change before the files are re-checked. */
const GUARD_RECHECK_MS = 800;
export const CONVERSATION_DEFAULT_PX = 372;
const CONVERSATION_MIN_PX = 300;
const PANE_MIN_PX = 360;

/**
 * The Kubi origin: `VITE_KUBI_URL` when set, else (dev server only) whatever
 * Kubi's Tilt resource published, from `/__kubi` (see kubiDiscovery in
 * vite.config.ts). Null, and the pane absent, when neither names one.
 */
let discovered: string | null | undefined;
let discovery: Promise<void> | null = null;
const discoveryListeners = new Set<() => void>();

function configuredKubiOrigin(): string | null {
  // A capture frame never has a pane: it must not claim agent work (lib/captureMode.ts).
  if (typeof window === 'undefined' || CAPTURE_MODE) return null;
  const env = import.meta.env.VITE_KUBI_URL as string | undefined;
  if (env) return kubiOrigin(env, window.location.origin);
  return discovered ? kubiOrigin(discovered, window.location.origin) : null;
}

function discoverKubi(): void {
  if (discovery || import.meta.env.VITE_KUBI_URL || !import.meta.env.DEV) return;
  discovery = fetch('/__kubi', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<{ url?: unknown }>) : { url: null }))
    .then(({ url }) => {
      discovered = typeof url === 'string' ? url : null;
    })
    .catch(() => {
      discovered = null;
    })
    .finally(() => discoveryListeners.forEach((l) => l()));
}

/** The Kubi origin, re-rendering once dev discovery answers. */
export function useKubiOrigin(): string | null {
  const [origin, setOrigin] = useState(configuredKubiOrigin);
  useEffect(() => {
    const update = () => setOrigin(configuredKubiOrigin());
    discoveryListeners.add(update);
    discoverKubi();
    update();
    return () => {
      discoveryListeners.delete(update);
    };
  }, []);
  return origin;
}

type GuardView = KubiGuardResult | { state: 'checking'; files: [] };

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** Kubi's show/hide-panels shortcut, as the header's tooltip names it. */
const CHROME_SHORTCUT = IS_MAC ? '⌘.' : 'Ctrl+.';

/** How long a linked document may take to open before a relayed call gives up. */
const OPEN_TIMEOUT_MS = 60_000;
const OPEN_TIMEOUT_TEXT = 'Kubi did not open the linked document within a minute.';
/** How long Kubi's empty editor may take to load when creating a document. */
const NEW_TIMEOUT_MS = 30_000;
/** One Kubi request (create, read); a render gets {@link RENDER_TIMEOUT_MS}. */
const REPLY_TIMEOUT_MS = 30_000;
const RENDER_TIMEOUT_MS = 120_000;
/** A capture import uploads fonts and images into the project, so it gets longer. */
const IMPORT_TIMEOUT_MS = 180_000;
/** One `showFrame`: Kubi gives a frame 20 s to settle (FRAME_SETTLE_MS there), then answers as it is. */
const SHOW_FRAME_TIMEOUT_MS = 30_000;
/** One photograph: the bridge gives the shell 15 s (KUBI_SHOT_MS). */
const SHOT_TIMEOUT_MS = 20_000;
/** How long pictures wait for the repo's live components to connect; then they are taken without. */
const PICTURES_CONNECT_MS = 60_000;
/**
 * What one list_components call keeps back from its relay budget for the
 * catalogue after waiting for the live components to connect. The wait itself
 * takes the rest: a cold kubi-connect builds the repo's components for minutes,
 * and the bridge asks again while the answer starts with KUBI_STILL_CONNECTING.
 */
const LIVE_CONNECT_MARGIN_MS = 15_000;
/** All a relayed call may take before the bridge gives up on it (KUBI_DONE_MS, 4 min), less a margin. */
const RELAY_BUDGET_MS = 225_000;

/**
 * The capture the bridge holds for this request, parsed: Kubi's CLI output, of
 * which the import needs the snapshot and the font files.
 */
async function fetchCapture(
  captureId: string,
): Promise<{ snapshot: unknown; fonts?: Record<string, string>; images?: Record<string, string> }> {
  const all = await readCapture(captureId);
  const parsed = JSON.parse(new TextDecoder().decode(all)) as { snapshot?: unknown; fonts?: unknown; images?: unknown };
  if (!parsed || typeof parsed !== 'object' || !parsed.snapshot) throw new Error('The capture holds no snapshot.');
  // Kubi checks both maps itself; these are only passed through.
  const map = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, string>) : undefined);
  const fonts = map(parsed.fonts);
  const images = map(parsed.images);
  return { snapshot: parsed.snapshot, ...(fonts ? { fonts } : {}), ...(images ? { images } : {}) };
}

const SIGNED_OUT =
  'Kubi is signed out in this browser. Ask the user to sign in to Kubi (the Design pane links to it), reload the pane, then call again.';
const PANE_CLOSED = 'The Design pane was closed before Kubi finished.';

/** "Onboarding design" from `/…/onboarding`: what a document made here is called by default. */
/** A new document's name: the session's title once it has one, else the repo's. */
function defaultDocumentName(cwd: string, sessionName?: string): string {
  const title = sessionName?.trim();
  if (title && !/^new session$/i.test(title)) return title.slice(0, 120);
  const base = cwd.split(/[\\/]/).filter(Boolean).pop() ?? 'Session';
  return `${base.charAt(0).toUpperCase()}${base.slice(1)} design`;
}

function newRequestId(): string {
  return crypto.randomUUID().replace(/[^A-Za-z0-9_-]/g, '');
}

type KubiReply = { ok: boolean; data?: unknown; error?: string };

/** What the Kubi editor says about the repo's runner for this document (`runnerStatus`). */
export type EditorRunnerView = Omit<Extract<KubiToLines, { type: 'runnerStatus' }>, 'type'>;

export interface KubiDesign {
  sessionId: string;
  origin: string;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
  /** What the frame loads: the linked document, Kubi's empty editor while one is created, or nothing. */
  src: string | null;
  /** Bumped by Reload, so the same `src` loads again. */
  frameKey: number;
  /** Linked document id: the session's synced link. */
  projectId: string | null;
  projectName: string | null;
  pages: KubiPage[];
  pageId: string | null;
  mode: KubiMode;
  saveState: KubiSaveState | null;
  problem: 'signedOut' | KubiErrorCode | null;
  /**
   * Set on a Full-access guest's pane: the document is the owner's. It only
   * opens the linked one (never creates, links or unlinks), runs none of the
   * agent's calls and none of the runner (both are the owner's).
   */
  guest: DesignGuest | null;
  guard: GuardView | null;
  ready: boolean;
  /** A document is being created here. */
  creating: boolean;
  /** What a relayed agent call is doing right now, for the header. */
  activity: string | null;
  /** The desktop shell is photographing this pane for a phone: nothing may lie over the frame. */
  picturing: boolean;
  /** Why the last manual create failed, for the empty pane. */
  createError: string | null;
  /** The user unlinked the document: the empty pane offers to link or create one. */
  unlinked: boolean;
  /** The editor's view of the repo's runner (linked, trusted, live), once Kubi reports it. */
  editorRunner: EditorRunnerView | null;
  /**
   * The current page has nothing on it (an untouched seed frame counts as
   * nothing). Null until Kubi reports it: an older Kubi keeps today's cover.
   */
  empty: boolean | null;
  /** The live catalogue as Kubi last reported it. */
  liveComponents: { hash: string; count: number; failed: number } | null;
  /** Why connecting the live components failed, until a retry. */
  connectError: string | null;
  /** Try connecting the live components again (after a failure). */
  retryConnect: () => void;
  post: (msg: LinesToKubi) => void;
  /** Ask Kubi to save now; resolves true once it says saved, false on error or timeout. */
  flush: () => Promise<boolean>;
  recheck: () => void;
  link: (projectId: string) => void;
  unlink: () => void;
  /** Create an empty document here and link it (the pane's own button). */
  createDocument: () => void;
  reload: () => void;
  /** The frame finished loading (kept for the save-on-unmount request). */
  onFrameLoad: () => void;
  /** Kubi's page has loaded in the frame (its app may still be starting). */
  frameLoaded: boolean;
  /** Kubi's panels (its chrome) are shown; null until the editor says. They start hidden. */
  chromeVisible: boolean | null;
  /** Show or hide Kubi's panels, as Cmd/Ctrl + `.` does. */
  toggleChrome: () => void;
}

/** Who owns the session a guest's pane shows, by name for its notices. */
export interface DesignGuest {
  ownerName: string;
}

/** A guest's pane (null on your own session): the session's host is somebody else's machine. */
function useDesignGuest(sessionId: string): DesignGuest | null {
  const guest = useIsGuestOnSession(sessionId);
  const remote = useSessionMachine(sessionId);
  const access = useStore((s) => s.access);
  const owner = remote.ownerProfile ?? access?.ownerProfile ?? null;
  const ownerName = owner?.name ?? owner?.email ?? 'The owner';
  return useMemo(() => (guest || remote.ownerProfile ? { ownerName } : null), [guest, remote.ownerProfile, ownerName]);
}

/** How often the owner's pane re-reads its shares for the document's members (new grants arrive without an event here). */
const MEMBERS_SYNC_MS = 60_000;
/** A `members` Kubi never answered stops blocking the next one after this long. */
const MEMBERS_REPLY_MS = 30_000;

/**
 * Everything the header controls and the frame share. Runs in the session's
 * host (KubiHosts), which outlives the session view: it is mounted when the pane
 * opens and goes when the pane is closed (or left alone) with nothing in flight,
 * so the guard baseline is taken on every fresh open.
 *
 * Also where the session's agent draws: relayed `render_design` / `read_design`
 * calls (lib/kubiRequests.ts) are claimed here, run against the frame one at a
 * time, and answered to the bridge. A call with no document linked creates one
 * first, in this same frame, and links it.
 */
export function useKubiDesign(session: SessionMeta, origin: string, visible = true): KubiDesign {
  const sessionId = session.id;
  // Kept alive off screen (KubiHosts): it still runs the agent's calls, but the keyboard is another session's.
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const cwd = session.cwd;
  const projectId = session.design?.projectId ?? null;
  const parent = window.location.origin;
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const scheme = useComputedColorScheme('dark');
  // Read when a frame is created, never a dependency: a scheme change reaches a
  // loaded frame as a `theme` message, not as a reload.
  const schemeRef = useRef(scheme);
  schemeRef.current = scheme;
  // The user's last choice for Kubi's panels, read when a frame is created (they start hidden).
  const chromePref = useRef(readKubiChromePref());
  const [src, setSrc] = useState<string | null>(() =>
    projectId ? kubiEmbedSrc(origin, projectId, parent, scheme, chromePref.current) : null,
  );
  const [chromeVisible, setChromeVisible] = useState<boolean | null>(null);
  const chromeVisibleRef = useRef(chromeVisible);
  chromeVisibleRef.current = chromeVisible;
  const [frameKey, setFrameKey] = useState(0);
  const [ready, setReady] = useState(false);
  const [frameLoaded, setFrameLoaded] = useState(false);
  // For the "did not open" error: what the frame got to, so a failure says where it stopped.
  const srcRef = useRef(src);
  srcRef.current = src;
  const frameLoadedRef = useRef(frameLoaded);
  frameLoadedRef.current = frameLoaded;
  const authTrail = useRef('not asked');
  const [projectName, setProjectName] = useState<string | null>(session.design?.name ?? null);
  const [pages, setPages] = useState<KubiPage[]>([]);
  const [pageId, setPageId] = useState<string | null>(null);
  const [mode, setMode] = useState<KubiMode>('design');
  const [saveState, setSaveState] = useState<KubiSaveState | null>(null);
  const [problem, setProblem] = useState<KubiDesign['problem']>(null);
  const [guard, setGuard] = useState<GuardView | null>(null);
  const [creating, setCreating] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const [picturing, setPicturing] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editorRunner, setEditorRunner] = useState<EditorRunnerView | null>(null);
  const [liveComponents, setLiveComponents] = useState<{ hash: string; count: number; failed: number } | null>(null);
  const [content, setContent] = useState<{ pageId: string; layers: number } | null>(null);
  /** The page Kubi last reported, and a canvas note's layers waiting for theirs to open. */
  const pageIdRef = useRef<string | null>(null);
  const pendingFocus = useRef<{ pageId: string; nodeIds: string[] } | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const runner = useKubiRunner(sessionId);
  // A Full-access guest's pane: the owner's document, none of the owner's machinery.
  const guest = useDesignGuest(sessionId);
  const isGuest = guest !== null;
  const guestRef = useRef(isGuest);
  guestRef.current = isGuest;
  // What the open document's Kubi handles beyond the base protocol (`ready.features`).
  const [features, setFeatures] = useState<KubiFeature[]>([]);
  const [openProjectId, setOpenProjectId] = useState<string | null>(null);
  /** A `members` sent and not yet answered: what it asked, and what was recorded before it. */
  const membersPending = useRef<{ projectId: string; diff: { add: string[]; remove: string[] }; sent: string[]; at: number } | null>(null);
  const flushWaiter = useRef<((ok: boolean) => void) | null>(null);

  /**
   * What the frame has said, readable from the async work below without stale
   * closures: whether a document is open (and which), whether Kubi's empty editor
   * waits for a create, and any problem. `notify` wakes every waiter.
   */
  const frameState = useRef({
    ready: false,
    loadedProjectId: null as string | null,
    needsProject: false,
    problem: null as KubiDesign['problem'],
    /** Why, when Kubi says so with an `error`; read only beside `problem`. */
    reason: null as KubiErrorReason | null,
    projectName: session.design?.name ?? null,
    features: [] as KubiFeature[],
  });
  const linked = useRef(projectId);
  linked.current = projectId;
  const creatingRef = useRef(false);
  const waiters = useRef(new Set<() => void>());
  const replies = useRef(new Map<string, (reply: KubiReply) => void>());
  const closed = useRef(false);
  const notify = useCallback(() => {
    for (const w of [...waiters.current]) w();
  }, []);
  /** Load the frame again, forgetting at once what the old one said, so a wait right after sees only the new one. */
  const reopenFrame = useCallback(() => {
    frameState.current = { ...frameState.current, ready: false, loadedProjectId: null, problem: null };
    setFrameKey((k) => k + 1);
  }, []);

  // The live-components state, readable from the waits below (runComponents);
  // each change wakes them.
  const runnerRef = useRef(runner);
  const editorRunnerRef = useRef(editorRunner);
  const connectErrorRef = useRef(connectError);
  useEffect(() => {
    runnerRef.current = runner;
    editorRunnerRef.current = editorRunner;
    connectErrorRef.current = connectError;
    notify();
  }, [runner, editorRunner, connectError, notify]);
  /** What Lines already asked Kubi for: the login code it approved, and the document it linked the runner to. */
  const approvedCode = useRef<string | null>(null);
  const usedFor = useRef<string | null>(null);
  /** The automatic retries of a connect Kubi failed (kubiConnectRetry): how many ran, and the pending one. */
  const connectAttempts = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopConnectRetry = useCallback(() => {
    connectAttempts.current = 0;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  }, []);

  const post = useCallback(
    (msg: LinesToKubi) => {
      frameRef.current?.contentWindow?.postMessage(kubiFrame(msg), origin);
    },
    [origin],
  );

  // A canvas note's chip selects its layers again (lib/kubiSelection.ts › focusKubiLayers): page
  // first, the layers once Kubi says that page is open.
  useEffect(() => {
    setKubiLayerFocus(sessionId, (selection) => {
      const nodeIds = selection.items.map((i) => i.id);
      if (pageIdRef.current === selection.pageId) {
        pendingFocus.current = null;
        post({ type: 'selectLayers', nodeIds });
        return;
      }
      pendingFocus.current = { pageId: selection.pageId, nodeIds };
      post({ type: 'selectPage', pageId: selection.pageId });
    });
    return () => setKubiLayerFocus(sessionId, null);
  }, [sessionId, post]);

  /** The frame's problem with Kubi's reason, for an error or the log: `load-failed: timeout`. */
  const frameProblem = () => {
    const { problem, reason } = frameState.current;
    return problem !== 'signedOut' && reason ? `${problem}: ${reason}` : problem;
  };
  /** Resolve once `done()` holds; reject on timeout, on a signed-out Kubi, or when the pane closes. */
  const waitFor = useCallback(
    (done: () => boolean, ms: number, timeoutMessage: string): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const check = () => {
          let error: string | null = null;
          if (closed.current) error = PANE_CLOSED;
          else if (frameState.current.problem === 'signedOut') error = SIGNED_OUT;
          else if (frameState.current.problem) error = `Kubi could not open the document (${frameProblem()}).`;
          else if (!done()) return;
          waiters.current.delete(check);
          clearTimeout(timer);
          if (error) reject(new Error(error));
          else resolve();
        };
        timer = setTimeout(() => {
          waiters.current.delete(check);
          reject(new Error(timeoutMessage));
        }, ms);
        waiters.current.add(check);
        check();
      }),
    [],
  );

  /** Post one request to Kubi and wait for its `reply`. */
  const ask = useCallback(
    (msg: Extract<LinesToKubi, { requestId: string }>, ms: number): Promise<KubiReply> =>
      new Promise<KubiReply>((resolve, reject) => {
        if (closed.current) {
          reject(new Error(PANE_CLOSED));
          return;
        }
        const timer = setTimeout(() => {
          replies.current.delete(msg.requestId);
          reject(new Error('Kubi did not answer in time. Ask the user whether the Design pane shows a problem.'));
        }, ms);
        replies.current.set(msg.requestId, (reply) => {
          clearTimeout(timer);
          replies.current.delete(msg.requestId);
          resolve(reply);
        });
        post(msg);
      }),
    [post],
  );

  // The guard: a baseline when the pane opens, then a comparison on demand.
  const guardSeq = useRef(0);
  const runGuard = useCallback(
    (baseline: boolean) => {
      const seq = ++guardSeq.current;
      setGuard((g) => (baseline || !g ? { state: 'checking', files: [] } : g));
      fileRequest('kubiGuard', { paths: [cwd], baseline })
        .then(({ status, body }) => {
          if (seq !== guardSeq.current) return;
          const result = body as KubiGuardResult | undefined;
          setGuard(
            status === 200 && result && (result.state === 'clean' || result.state === 'changed' || result.state === 'unknown')
              ? result
              : { state: 'unknown', files: [], reason: status === 400 ? 'bridge too old — restart it' : `error ${status}` },
          );
        })
        .catch((err: unknown) => {
          if (seq === guardSeq.current) {
            setGuard({ state: 'unknown', files: [], reason: err instanceof Error ? err.message : 'request failed' });
          }
        });
    },
    [cwd],
  );
  useEffect(() => {
    runGuard(true);
  }, [runGuard]);
  // Which repo this session is in, and whether its runner is up (kubiRunner.ts).
  // The runner is the owner's (`needs: 'owner'`): a guest's pane never asks for it.
  useEffect(() => {
    if (isGuest) return;
    send({ type: 'kubiRunner', sessionId, action: 'ensure', web: origin });
  }, [sessionId, isGuest]);
  const recheck = useCallback(() => runGuard(false), [runGuard]);
  // Each save settles into a re-check, once things go quiet.
  useEffect(() => {
    if (saveState === null || saveState === 'saving') return;
    const t = setTimeout(recheck, GUARD_RECHECK_MS);
    return () => clearTimeout(t);
  }, [saveState, recheck]);

  const sendTheme = useCallback(() => {
    const tokens = readAppTokens();
    post({ type: 'theme', scheme: tokens.colorScheme, tokens: themeTokensFrom(tokens.vars) });
  }, [post]);

  // Persist the link once Kubi names the document. The bridge ignores an
  // unchanged link, so a reload of the same document writes nothing.
  // A guest's pane only opens the owner's link, never writes it.
  const persist = useCallback(
    (id: string, name: string) => {
      if (guestRef.current) return;
      send({ type: 'setSessionDesign', sessionId, design: { projectId: id, name } });
    },
    [sessionId],
  );

  // The link moved to a document the frame is not showing (linked by hand, from
  // another tab, or unlinked): follow it. Creating one here moves the link to
  // the document the frame already opened, which needs no reload.
  useEffect(() => {
    if (projectId) {
      if (projectId !== frameState.current.loadedProjectId) {
        setSrc(kubiEmbedSrc(origin, projectId, parent, schemeRef.current, chromePref.current));
      }
    } else if (!creatingRef.current) {
      setSrc(null);
    }
  }, [projectId, origin, parent]);

  // A new frame is a new handshake: forget what the last one said. Not reset on
  // the frame's load event, since Kubi may say `ready` before that fires.
  useEffect(() => {
    frameState.current = { ...frameState.current, ready: false, loadedProjectId: null, needsProject: false, problem: null };
    usedFor.current = null;
    stopConnectRetry();
    authTrail.current = 'not asked';
    setKubiSelection(sessionId, null);
    setReady(false);
    setFrameLoaded(false);
    setChromeVisible(null);
    setSaveState(null);
    setPages([]);
    setPageId(null);
    pageIdRef.current = null;
    setContent(null);
    setProblem(null);
    setFeatures([]);
    setOpenProjectId(null);
    membersPending.current = null;
    notify();
  }, [src, frameKey, notify, sessionId, stopConnectRetry]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFromKubi(event, origin, frameRef.current?.contentWindow ?? null)) return;
      const msg = parseKubiMessage(event.data);
      if (!msg) return;
      switch (msg.type) {
        case 'ready':
          frameState.current = {
            ...frameState.current,
            ready: true,
            loadedProjectId: msg.projectId,
            needsProject: false,
            problem: null,
            projectName: msg.projectName,
            features: msg.features ?? [],
          };
          setReady(true);
          setProblem(null);
          setProjectName(msg.projectName);
          setPages(msg.pages);
          setPageId(msg.pageId);
          pageIdRef.current = msg.pageId;
          setMode(msg.mode);
          setFeatures(msg.features ?? []);
          setOpenProjectId(msg.projectId);
          persist(msg.projectId, msg.projectName);
          sendTheme();
          break;
        case 'membersResult': {
          const pending = membersPending.current;
          membersPending.current = null;
          if (!pending) break;
          writeSentMembers(localStorage, pending.projectId, membersAfter(pending.sent, pending.diff, msg.failed));
          // A guest with no Kubi account yet (`no-account`) is added the next time this pane is ready.
          if (msg.failed.length) console.warn('[kubi] document members not updated', msg.failed);
          break;
        }
        case 'needsProject':
          frameState.current = { ...frameState.current, needsProject: true, problem: null };
          sendTheme();
          break;
        case 'needsAuth':
          // Kubi signs in with a token from Lines' `kubi` template, minted fresh for each ask and sent
          // only to Kubi's exact origin (`post`). Its API trades it for Kubi's own session.
          authTrail.current = 'asked for a token';
          void mintKubiToken().then((minted) => {
            authTrail.current =
              'token' in minted ? 'token sent' : `no token${'error' in minted ? `: ${minted.error}` : ''}`;
            post(
              'token' in minted
                ? { type: 'auth', token: minted.token }
                : { type: 'auth', token: null, ...('error' in minted ? { error: minted.error } : {}) },
            );
          });
          break;
        case 'components':
          setLiveComponents({ hash: msg.hash, count: msg.count, failed: msg.failed });
          break;
        case 'content':
          setContent({ pageId: msg.pageId, layers: msg.layers });
          break;
        case 'runnerStatus': {
          const { type: _type, ...view } = msg;
          setEditorRunner(view);
          break;
        }
        case 'selection': {
          const ids = msg.items.map((i) => i.id);
          setKubiSelection(
            sessionId,
            msg.items.length ? { pageId: msg.pageId, items: msg.items } : null,
            msg.items.length ? () => post({ type: 'selectLayers', nodeIds: ids }) : undefined,
          );
          break;
        }
        case 'reply':
          replies.current.get(msg.requestId)?.({ ok: msg.ok, data: msg.data, error: msg.error });
          break;
        case 'page':
          setPageId(msg.pageId);
          pageIdRef.current = msg.pageId;
          // A canvas note's layers, waiting for their page to open.
          if (pendingFocus.current?.pageId === msg.pageId) {
            post({ type: 'selectLayers', nodeIds: pendingFocus.current.nodeIds });
            pendingFocus.current = null;
          }
          break;
        case 'pages':
          setPages(msg.pages);
          break;
        case 'mode':
          setMode(msg.mode);
          break;
        case 'chrome':
          // Toggled from Lines' header, or with Cmd/Ctrl + `.` inside Kubi: remembered either way.
          setChromeVisible(msg.visible);
          chromePref.current = msg.visible;
          writeKubiChromePref(msg.visible);
          break;
        case 'shortcut': {
          if (!visibleRef.current) break;
          const { toggleSidePanels, setProjectsHidden, projectsHidden, previewSession } = useStore.getState();
          if (previewSession) break; // the panels are under the Preview
          if (msg.name === 'panels') toggleSidePanels();
          else setProjectsHidden(!projectsHidden);
          break;
        }
        case 'projectName':
          frameState.current = { ...frameState.current, projectName: msg.projectName };
          setProjectName(msg.projectName);
          if (linked.current) persist(linked.current, msg.projectName);
          break;
        case 'saveState':
          setSaveState(msg.state);
          if (msg.state !== 'saving' && flushWaiter.current) {
            flushWaiter.current(msg.state === 'saved');
            flushWaiter.current = null;
          }
          break;
        case 'signedOut':
          frameState.current = { ...frameState.current, problem: 'signedOut' };
          setProblem('signedOut');
          break;
        case 'error':
          frameState.current = { ...frameState.current, problem: msg.code, reason: msg.reason ?? null };
          setProblem(msg.code);
          // The desktop app keeps this in its log, the hidden Design worker's too.
          console.warn(`[kubi] could not open the document (${frameProblem()})`);
          break;
      }
      notify();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin, persist, sendTheme, notify, sessionId, post]);

  // Follow Lines' theme live.
  useEffect(() => {
    if (ready) sendTheme();
  }, [scheme, ready, sendTheme]);

  const flush = useCallback((): Promise<boolean> => {
    if (!ready) return Promise.resolve(true);
    flushWaiter.current?.(false);
    return new Promise<boolean>((resolve) => {
      const t = setTimeout(() => {
        flushWaiter.current = null;
        setSaveState('error');
        resolve(false);
      }, FLUSH_TIMEOUT_MS);
      flushWaiter.current = (ok) => {
        clearTimeout(t);
        resolve(ok);
      };
      post({ type: 'flush' });
    });
  }, [ready, post]);

  // Leaving the session or the page with the pane up: ask for a save on the way
  // out. Nothing can wait for the answer here; the Design toggle's close does.
  // The window is kept from the frame's load because the iframe ref is already
  // detached by the time an unmount cleanup runs. Anything still waiting on the
  // frame fails now rather than at its timeout.
  const frameWindow = useRef<Window | null>(null);
  useEffect(() => {
    closed.current = false;
    const pending = replies.current;
    return () => {
      closed.current = true;
      // No pane, no canvas to point at: the composer drops the chip.
      setKubiSelection(sessionId, null);
      frameWindow.current?.postMessage(kubiFrame({ type: 'flush' }), origin);
      for (const resolve of [...pending.values()]) resolve({ ok: false, error: PANE_CLOSED });
      notify();
    };
  }, [origin, notify, sessionId]);
  const onFrameLoad = useCallback(() => {
    frameWindow.current = frameRef.current?.contentWindow ?? null;
    setFrameLoaded(true);
  }, []);

  /**
   * The document to work in: the one open, the linked one once it opens, or a new
   * one created in this frame (Kubi's empty editor, then `createProject`) and
   * linked when Kubi opens it.
   */
  /** Where the frame got to, for an error: loaded or not, what Kubi said, and the sign-in. */
  const describeFrame = () => {
    const f = frameState.current;
    const parts = [
      !srcRef.current ? 'no frame' : frameLoadedRef.current ? 'page loaded' : 'page not loaded',
      f.ready ? `ready on ${f.loadedProjectId ?? 'no document'}` : 'Kubi not ready',
    ];
    if (f.needsProject) parts.push('Kubi asked for a document');
    if (f.problem) parts.push(`problem: ${frameProblem()}`);
    parts.push(`sign-in: ${authTrail.current}`);
    return parts.join(', ');
  };
  const documentOpen = () => frameState.current.ready && frameState.current.loadedProjectId !== null;
  /**
   * Wait for the linked document to open, loading the frame again when that can help: after a failed load
   * (`load-failed`, on the delays of lib/kubiOpenRetry.ts), and once when Kubi said nothing for a minute.
   * Nobody sees the hidden Design worker's pane to press Reload. A reload starts only while a whole
   * wait still fits in the call's time.
   */
  const openLinked = useCallback(
    async (target: string): Promise<void> => {
      const started = Date.now();
      const fits = (delay: number) => Date.now() - started + delay + OPEN_TIMEOUT_MS <= RELAY_BUDGET_MS;
      // No frame at all (the link came back after a reconnect dropped it): load the document.
      const load = () => {
        if (!srcRef.current) setSrc(kubiEmbedSrc(origin, target, parent, schemeRef.current, chromePref.current));
      };
      load();
      // Left by an earlier load, which this call did not wait for: start from a fresh frame.
      if (frameState.current.problem === 'load-failed') reopenFrame();
      let retries = 0;
      /** Where the frame was when a minute passed and it was reloaded. */
      let before: string | null = null;
      for (;;) {
        try {
          await waitFor(documentOpen, OPEN_TIMEOUT_MS, OPEN_TIMEOUT_TEXT);
          return;
        } catch (err) {
          // Closed, or unlinked meanwhile: nothing to load again.
          if (closed.current || !linked.current) throw err;
          if (err instanceof Error && err.message === OPEN_TIMEOUT_TEXT) {
            if (before !== null) {
              throw new Error(
                `Kubi did not open the linked document, even after Lines reloaded the Design pane (before: ${before}; ` +
                  `after: ${describeFrame()}). Tell the user what the Design pane shows.`,
              );
            }
            if (!fits(0)) throw err;
            // Once more on a fresh frame: one that lost its document or its sign-in (after a long time
            // in the background, a deploy, a dropped connection) comes back on a reload.
            before = describeFrame();
            load();
            reopenFrame();
            continue;
          }
          const delay = openRetryDelay(frameState.current.problem, retries);
          if (delay === null || !fits(delay)) throw err;
          retries++;
          // Kubi tries again by itself too: stop waiting as soon as the failure is no longer the frame's state.
          const failed = () => !closed.current && frameState.current.problem === 'load-failed';
          await new Promise<void>((resolve) => {
            const done = () => {
              waiters.current.delete(check);
              clearTimeout(timer);
              resolve();
            };
            const check = () => {
              if (!failed()) done();
            };
            const timer = setTimeout(done, delay);
            waiters.current.add(check);
          });
          if (failed()) reopenFrame();
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [origin, parent, waitFor, reopenFrame],
  );
  /** The wait for the linked document under way, which every caller shares. */
  const opening = useRef<Promise<void> | null>(null);
  // A creation under way, which every caller shares: the pane's own (on open) and the agent's first call.
  const creation = useRef<Promise<{ projectId: string; created: boolean }> | null>(null);
  const ensureProject = useCallback(
    async (name: string): Promise<{ projectId: string; created: boolean }> => {
      if (documentOpen()) return { projectId: frameState.current.loadedProjectId!, created: false };
      if (linked.current) {
        // One recovery for every caller, so two calls do not reload each other's frame.
        const opened = opening.current ?? openLinked(linked.current);
        opening.current = opened;
        try {
          await opened;
        } finally {
          if (opening.current === opened) opening.current = null;
        }
        return { projectId: frameState.current.loadedProjectId!, created: false };
      }
      if (creation.current) return creation.current;
      // Kubi's empty editor in the frame, then `createProject` there, then the new document open.
      const made = (async (): Promise<{ projectId: string; created: boolean }> => {
        creatingRef.current = true;
        setCreating(true);
        setSrc(kubiNewDocumentSrc(origin, parent, schemeRef.current, chromePref.current));
        try {
          await waitFor(() => frameState.current.needsProject, NEW_TIMEOUT_MS, 'Kubi did not load in the Design pane.');
          const reply = await ask({ type: 'createProject', requestId: newRequestId(), name }, REPLY_TIMEOUT_MS);
          if (!reply.ok) throw new Error(reply.error || 'Kubi could not create the document.');
          const id = (reply.data as { projectId?: unknown } | undefined)?.projectId;
          if (!isDesignProjectId(id)) throw new Error('Kubi created a document but did not say which.');
          await waitFor(
            () => frameState.current.ready && frameState.current.loadedProjectId === id,
            OPEN_TIMEOUT_MS,
            'Kubi created the document but did not open it.',
          );
          return { projectId: id, created: true };
        } catch (err) {
          // Signed out: keep Kubi's own sign-in message on screen. Anything else
          // goes back to the empty pane, which says what failed.
          if (frameState.current.problem !== 'signedOut' && !linked.current) setSrc(null);
          throw err;
        } finally {
          creatingRef.current = false;
          setCreating(false);
        }
      })();
      creation.current = made;
      try {
        return await made;
      } finally {
        if (creation.current === made) creation.current = null;
      }
    },
    [origin, parent, waitFor, ask, openLinked],
  );

  const documentName = () => frameState.current.projectName ?? session.design?.name ?? 'Untitled';

  const runRender = useCallback(
    async (input: KubiRenderInput) => {
      setActivity(`Drawing “${input.name}”…`);
      const { projectId: id, created } = await ensureProject(input.document ?? defaultDocumentName(cwd, session.name));
      const { name, html, css, width, target } = input;
      const reply = await ask(
        { type: 'renderDesign', requestId: newRequestId(), name, html, css, width, target },
        RENDER_TIMEOUT_MS,
      );
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not draw the design.');
      const result = narrowRenderResult({
        ...(reply.data as object | undefined),
        projectId: id,
        documentName: documentName(),
        created,
      });
      if (!result) throw new Error('Kubi drew the design but answered without saying what it drew.');
      if (html.includes('<kubi-component')) markKubiDesigned(id);
      return result;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd],
  );

  const runRead = useCallback(async (opts: { nodeIds?: string[]; code?: boolean; depth?: number; query?: string } = {}) => {
    if (!linked.current && !frameState.current.loadedProjectId) {
      throw new Error('No Kubi document is linked to this session yet. Draw something with render_design first: its first call creates the document.');
    }
    setActivity('Reading the design…');
    const { projectId: id } = await ensureProject(defaultDocumentName(cwd, session.name));
    const reply = await ask({ type: 'getCanvas', requestId: newRequestId(), ...opts }, REPLY_TIMEOUT_MS);
    if (!reply.ok) throw new Error(reply.error || 'Kubi could not read the canvas.');
    const result = narrowCanvasResult({ ...(reply.data as object | undefined), projectId: id, documentName: documentName() });
    if (!result) throw new Error('Kubi answered the canvas read with something Lines could not read.');
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureProject, ask, cwd]);

  const runCapture = useCallback(
    async (input: { name: string; captureId: string; target: KubiDesignTarget; document?: string }) => {
      setActivity(`Capturing “${input.name}”…`);
      const { projectId: id, created } = await ensureProject(input.document ?? defaultDocumentName(cwd, session.name));
      const { snapshot, fonts, images } = await fetchCapture(input.captureId);
      const reply = await ask(
        {
          type: 'importSnapshot',
          requestId: newRequestId(),
          name: input.name,
          snapshot,
          ...(fonts ? { fonts } : {}),
          ...(images ? { images } : {}),
          target: input.target,
        },
        IMPORT_TIMEOUT_MS,
      );
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not import the capture.');
      const result = narrowRenderResult({
        ...(reply.data as object | undefined),
        projectId: id,
        documentName: documentName(),
        created,
      });
      if (!result) throw new Error('Kubi imported the capture but answered without saying what landed.');
      markKubiDesigned(id);
      return result;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd],
  );

  const runCaptureLines = useCallback(
    async (input: KubiLinesCapture) => {
      if (!isLinesCapturePath(input.path)) throw new Error('That is not a page of this Lines app.');
      setActivity(`Capturing “${input.name}”…`);
      const { projectId: id, created } = await ensureProject(input.document ?? defaultDocumentName(cwd, session.name));
      // What the user really sees: their own window, unless the agent asked otherwise.
      const width = input.width ?? Math.round(window.innerWidth);
      const height = input.height ?? Math.round(window.innerHeight);
      const captured = await captureLinesPage({
        kubiOrigin: origin,
        path: input.path,
        width,
        height,
        ...(input.selector ? { selector: input.selector } : {}),
        ...(input.waitFor ? { waitFor: input.waitFor } : {}),
        ...(input.steps ? { steps: input.steps } : {}),
        ...(input.colorScheme ? { colorScheme: input.colorScheme } : {}),
      });
      const reply = await ask(
        {
          type: 'importSnapshot',
          requestId: newRequestId(),
          name: input.name,
          snapshot: captured.snapshot,
          fonts: captured.fonts,
          images: captured.images,
          target: input.target,
        },
        IMPORT_TIMEOUT_MS,
      );
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not import the capture.');
      const data = (reply.data ?? {}) as { warnings?: unknown };
      const result = narrowRenderResult({
        ...data,
        warnings: [
          `Captured at ${width}×${height}px${input.width === undefined ? ' (the user\'s own window)' : ''}.`,
          // Lines' own breakpoint (useIsPhone, 48em): below it the page is the phone UI.
          ...(width < 769 ? ["Below 769px Lines renders its phone layout: this is the phone UI, not the desktop one the user sees."] : []),
          ...captured.warnings,
          ...(Array.isArray(data.warnings) ? data.warnings : []),
        ],
        projectId: id,
        documentName: documentName(),
        created,
      });
      if (!result) throw new Error('Kubi imported the capture but answered without saying what landed.');
      markKubiDesigned(id);
      return result;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd, origin],
  );

  /** The document has the repo's live components: its runner linked, trusted in this browser and serving. */
  const liveConnected = useCallback(() => {
    const e = editorRunnerRef.current;
    return !!e && e.linked && e.trusted && e.serving;
  }, []);
  /** Why the live components cannot connect now, or null while they still may. */
  const liveBlocked = useCallback((): string | null => {
    const r = runnerRef.current;
    if (r?.state === 'failed') return `kubi-connect stopped for ${r.root}: ${r.message ?? 'its log is under the Live badge in the Design pane'}.`;
    if (connectErrorRef.current) return connectErrorRef.current;
    const e = editorRunnerRef.current;
    // A retry is still coming: keep waiting rather than report the failure it may heal.
    if (e?.error && !(e.linked && e.trusted) && !retryTimer.current) return e.error;
    return null;
  }, []);

  /** The live catalogue, after an optional wait for builds (new definitions, or a rebuild after a sync). */
  const runComponents = useCallback(
    async (q: { names?: string[]; wait?: { names?: string[]; afterHash?: string; timeoutMs?: number } }) => {
      // The islands live in a document: with none linked yet, this makes the session's one.
      const started = Date.now();
      await ensureProject(defaultDocumentName(cwd, session.name));
      // Lines connects the repo's runner by itself (the effect below): wait for
      // that here, so the agent never has to ask the user to connect anything.
      if (!liveConnected()) {
        setActivity('Connecting the repo’s live components…');
        await waitFor(
          () => liveConnected() || liveBlocked() !== null,
          Math.max(5_000, RELAY_BUDGET_MS - (Date.now() - started) - LIVE_CONNECT_MARGIN_MS),
          `${KUBI_STILL_CONNECTING} the repo's live components are not connected yet ` +
            `(kubi-connect: ${runnerRef.current?.state ?? 'not started'}; a first start builds the components). ` +
            'The Design pane shows the progress; call list_components again to keep waiting. Do not ask the user to ' +
            'connect anything: Lines does that itself.',
        );
        const blocked = liveConnected() ? null : liveBlocked();
        if (blocked) {
          throw new Error(
            `Lines could not connect the repo's live components: ${blocked} Tell the user what failed; do not ask ` +
              'them to press Connect or confirm anything, Lines connects by itself once the cause is fixed.',
          );
        }
      }
      setActivity(q.wait ? 'Waiting for the islands to build…' : 'Reading the live components…');
      let waited: Record<string, unknown> = {};
      if (q.wait) {
        const budget = RELAY_BUDGET_MS - (Date.now() - started) - 10_000;
        if (budget < 5_000) {
          throw new Error(
            `${KUBI_STILL_CONNECTING} connecting the live components used up this call’s time: call list_components with wait: true again.`,
          );
        }
        const timeoutMs = Math.min(q.wait.timeoutMs ?? 90_000, 120_000, budget);
        const reply = await ask({ type: 'waitForComponents', requestId: newRequestId(), ...q.wait, timeoutMs }, timeoutMs + 10_000);
        if (!reply.ok) throw new Error(reply.error || 'The islands did not finish building.');
        waited = (reply.data ?? {}) as Record<string, unknown>;
      }
      const reply = await ask({ type: 'getComponents', requestId: newRequestId(), ...(q.names ? { names: q.names } : {}) }, REPLY_TIMEOUT_MS);
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not list the live components.');
      const data = (reply.data ?? {}) as Record<string, unknown>;
      const result = narrowComponentsResult({ ...data, ready: waited.ready, failed: waited.failed, missing: waited.missing });
      if (!result) throw new Error('Kubi answered the component list with something Lines could not read.');
      return result;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd],
  );

  const runCopyIsland = useCallback(
    async (q: { nodeId: string; name: string; target?: KubiDesignTarget }) => {
      setActivity(`Copying the island into “${q.name}”…`);
      const { projectId: id } = await ensureProject(defaultDocumentName(cwd, session.name));
      const reply = await ask({ type: 'copyIsland', requestId: newRequestId(), ...q }, 60_000);
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not copy the island.');
      const result = narrowRenderResult({ ...(reply.data as object | undefined), projectId: id, documentName: documentName(), created: false });
      if (!result) throw new Error('Kubi copied the island but answered without saying what landed.');
      markKubiDesigned(id);
      return result;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd],
  );

  const runSetIslandProps = useCallback(
    async (q: { nodeId: string; props?: Record<string, unknown>; story?: string }) => {
      setActivity('Switching the island’s state…');
      await ensureProject(defaultDocumentName(cwd, session.name));
      const reply = await ask({ type: 'setIslandProps', requestId: newRequestId(), ...q }, REPLY_TIMEOUT_MS);
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not change the island.');
      return reply.data;
    },
    [ensureProject, ask, cwd],
  );

  const runDelete = useCallback(
    async (nodeIds: string[]) => {
      if (!linked.current && !frameState.current.loadedProjectId) {
        throw new Error('No Kubi document is linked to this session, so there is nothing to delete.');
      }
      setActivity(`Deleting ${nodeIds.length} layer${nodeIds.length === 1 ? '' : 's'}…`);
      const { projectId: id } = await ensureProject(defaultDocumentName(cwd, session.name));
      const reply = await ask({ type: 'deleteLayers', requestId: newRequestId(), nodeIds }, REPLY_TIMEOUT_MS);
      if (!reply.ok) throw new Error(reply.error || 'Kubi could not delete the layers.');
      const result = narrowDeleteResult({ ...(reply.data as object | undefined), projectId: id, documentName: documentName() });
      if (!result) throw new Error('Kubi answered the delete with something Lines could not read.');
      return result;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd],
  );

  /**
   * Pictures of the page's designs for a phone. Only the desktop app's hidden
   * Design worker is ever asked (lib/kubiWorker.ts): Kubi plays the frames one at a
   * time, and for each this says where it is on the page and waits until the shell
   * has photographed it, so nothing moves meanwhile.
   */
  const runPreview = useCallback(
    async (requestId: string, { layers = [], all = false, have = [] }: KubiPreviewInput): Promise<KubiPreviewResult> => {
      const started = Date.now();
      if (!linked.current) return { problem: 'noDocument' };
      setActivity('Taking pictures of the designs…');
      setPicturing(true);
      /** Have the shell size this window, and photograph part of it. */
      const shoot = (shot: KubiPreviewShot) => {
        const shotId = newRequestId();
        const answered = kubiShotAnswered(shotId, SHOT_TIMEOUT_MS);
        send({ type: 'kubiPreviewShot', sessionId, requestId, tabId: TAB_ID, shotId, shot });
        return answered;
      };
      const list = async (nodeIds?: string[]) => {
        const reply = await ask({ type: 'listFrames', requestId: newRequestId(), ...(nodeIds ? { nodeIds } : {}) }, REPLY_TIMEOUT_MS);
        const listed = reply.ok ? parseKubiFrames(reply.data) : null;
        if (!listed) throw new Error(reply.error || 'Kubi could not list the designs.');
        return listed;
      };
      let playing = false;
      try {
        // Signed out, failed or out of date when it was last used: nobody sees this window to reload it.
        const { problem, ready, features } = frameState.current;
        if (problem || (ready && !features.includes('preview'))) {
          reopenFrame();
        }
        const { projectId: id } = await ensureProject(defaultDocumentName(cwd, session.name)).catch((err: unknown) => {
          if (closed.current || frameState.current.problem) throw err;
          // Its own words are for the agent, and at length.
          throw new Error('Kubi did not open the document.');
        });
        // An older Kubi would not even answer.
        playing = frameState.current.features.includes('preview');
        if (!playing) return { problem: 'oldKubi' };
        const asked = layers.length ? await list(layers) : null;
        const page = all || !asked ? await list() : asked;
        const held = new Map(asked?.frames.map((f) => [f.id, f.layers]));
        // Kubi lists only so many of a page's frames: the ones asked for may be past them.
        const past = asked && asked !== page ? asked.frames.filter((f) => !page.frames.some((p) => p.id === f.id)) : [];
        const listed = framesToTake([...page.frames, ...past], held);
        const wanted = listed.filter((f) => !have.includes(f.id));
        const warnings: string[] = [];

        // Live components come from the repo's kubi-connect, which may only be starting.
        if (wanted.some((f) => f.live) && !liveConnected()) {
          await waitFor(() => runnerRef.current !== null, 5_000, '').catch(() => undefined);
          const root = runnerRef.current?.root;
          if (root && isKubiConfigured(root)) {
            await waitFor(() => liveConnected() || liveBlocked() !== null, PICTURES_CONNECT_MS, '').catch(() => undefined);
          }
          if (!liveConnected()) warnings.push('The live components were not connected, so the pictures may be missing some.');
        }

        const frames: KubiPreviewFrame[] = [];
        for (const frame of listed) {
          const about = { id: frame.id, name: frame.name, width: Math.max(1, frame.width), height: 1, layers: held.get(frame.id) ?? [], failed: [] };
          const index = wanted.indexOf(frame);
          if (index < 0) {
            frames.push(about);
            continue;
          }
          try {
            if (closed.current) throw new Error(PANE_CLOSED);
            if (Date.now() - started > RELAY_BUDGET_MS - SHOW_FRAME_TIMEOUT_MS) throw new Error('There was no time left for it.');
            // Never narrower than a desktop window, however narrow the design: live components would switch to
            // their phone layout, which is not what Kubi shows.
            const view = {
              width: Math.min(Math.max(KUBI_PREVIEW_VIEW.width, frame.width), KUBI_PREVIEW_WIDTH_MAX),
              height: KUBI_PREVIEW_VIEW.height,
            };
            // To the px: a zoomed window rounds.
            const fits = () => Math.abs(window.innerWidth - view.width) <= 1 && Math.abs(window.innerHeight - view.height) <= 1;
            if (!fits()) {
              await shoot({ view });
              for (let i = 0; i < 40 && !fits(); i++) await new Promise((r) => setTimeout(r, 50));
            }
            // A design taller than the page comes in parts, each moved up into view.
            for (let top = 0; ; ) {
              const reply = await ask({ type: 'showFrame', requestId: newRequestId(), nodeId: frame.id, offset: top }, SHOW_FRAME_TIMEOUT_MS);
              const shown = reply.ok ? parseShownFrame(reply.data) : null;
              const box = frameRef.current?.getBoundingClientRect();
              if (!shown || !box) throw new Error(reply.error || 'Kubi could not play it.');
              const [x, y] = [Math.round(box.left) + shown.x, Math.round(box.top)];
              const width = Math.min(shown.width, view.width - x);
              const height = Math.min(shown.height, KUBI_PREVIEW_HEIGHT_MAX);
              const part = Math.min(Math.round(box.height), height - top);
              await shoot({
                view,
                take: { frame: { id: frame.id, name: frame.name, width, height }, index, total: wanted.length, top, rect: { x, y, width, height: part } },
              });
              top += part;
              if (top < height) continue;
              frames.push({ ...about, width, height, failed: shown.failed });
              break;
            }
          } catch (err) {
            if (closed.current || frameState.current.problem) throw err;
            frames.push({ ...about, error: err instanceof Error ? err.message : String(err) });
          }
        }
        return {
          projectId: id,
          documentName: documentName(),
          pageId: page.pageId,
          pageName: page.pageName,
          frames,
          more: page.total - listed.length,
          warnings,
        };
      } catch (err) {
        if (frameState.current.problem === 'signedOut') return { problem: 'signedOut' };
        throw err;
      } finally {
        // The canvas back, for the agent's next call.
        if (playing) await ask({ type: 'showFrame', requestId: newRequestId(), nodeId: null, offset: 0 }, REPLY_TIMEOUT_MS).catch(() => undefined);
        setPicturing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureProject, ask, cwd, sessionId, reopenFrame],
  );

  // Relayed agent calls: claim each once, then run the granted ones in order.
  const requests = useKubiRequests(sessionId);
  const running = useRef(false);
  // The desktop Design worker leaves a new call to a window the user sees for a moment.
  const [claimTick, setClaimTick] = useState(0);
  useEffect(() => {
    // The agent's calls are the owner's (`kubiDesignClaim` is owner-only): a guest's pane never claims one.
    if (isGuest) return;
    let recheck: number | null = null;
    for (const q of requests) {
      if (q.claimed) continue;
      // Nobody but the worker takes pictures, so there is nobody to leave those for.
      const wait = KUBI_WORKER && q.request.op !== 'preview' ? q.receivedAt + KUBI_WORKER_CLAIM_DELAY_MS - Date.now() : 0;
      if (wait > 0) {
        recheck = recheck === null ? wait : Math.min(recheck, wait);
        continue;
      }
      markKubiClaimed(q.request.requestId);
      send({ type: 'kubiDesignClaim', sessionId, requestId: q.request.requestId, tabId: TAB_ID });
    }
    const timer = recheck === null ? null : window.setTimeout(() => setClaimTick((t) => t + 1), recheck + 20);
    const cleanup = () => {
      if (timer !== null) window.clearTimeout(timer);
    };
    const next = requests.find((q) => q.granted);
    if (!next || running.current) return cleanup;
    running.current = true;
    const { request } = next;
    void (async () => {
      try {
        const data =
          request.op === 'render'
            ? await runRender(request.input)
            : request.op === 'capture'
              ? await runCapture(request.input)
              : request.op === 'captureLines'
                ? await runCaptureLines(request.input)
                : request.op === 'components'
                  ? await runComponents(request)
                  : request.op === 'copyIsland'
                    ? await runCopyIsland(request)
                    : request.op === 'setIslandProps'
                      ? await runSetIslandProps(request)
              : request.op === 'delete'
                ? await runDelete(request.nodeIds)
                : request.op === 'preview'
                  ? await runPreview(request.requestId, request.input)
                : await runRead({ nodeIds: request.nodeIds, code: request.code, depth: request.depth, query: request.query });
        send({ type: 'kubiDesignResult', sessionId, requestId: request.requestId, tabId: TAB_ID, ok: true, data });
      } catch (err) {
        send({
          type: 'kubiDesignResult',
          sessionId,
          requestId: request.requestId,
          tabId: TAB_ID,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setActivity(null);
        running.current = false;
        dropKubiRequest(request.requestId);
      }
    })();
    return cleanup;
  }, [requests, sessionId, runRender, runRead, runCapture, runCaptureLines, runDelete, runComponents, runCopyIsland, runSetIslandProps, runPreview, claimTick, isGuest]);

  /**
   * Lines connects the repo's live components by itself — no click, no browser
   * tab. The runner is the one the bridge started for this session's repo, so
   * its device login is ours to approve: Kubi approves it as the signed-in user
   * (which needs the open document), then the runner is linked to this
   * document and trusted in this browser, which renders the repo's components.
   */
  const [connectTry, setConnectTry] = useState(0);
  useEffect(() => {
    if (isGuest || !runner || !ready) return;
    if (runner.state === 'login' && runner.loginCode) {
      if (approvedCode.current === runner.loginCode) return;
      const code = runner.loginCode;
      approvedCode.current = code;
      setConnectError(null);
      ask({ type: 'approveRunner', requestId: newRequestId(), code }, REPLY_TIMEOUT_MS)
        .then((reply) => {
          if (!reply.ok) setConnectError(reply.error || 'Kubi could not approve kubi-connect.');
        })
        .catch((err: unknown) => {
          if (!closed.current) setConnectError(err instanceof Error ? err.message : String(err));
        });
      return;
    }
    if (runner.state !== 'running' || (editorRunner?.linked && editorRunner.trusted)) return;
    const key = `${runner.root}|${frameState.current.loadedProjectId}`;
    if (usedFor.current === key) return;
    usedFor.current = key;
    post({ type: 'useRunner', repoRoot: runner.root, trust: true });
  }, [runner, ready, editorRunner, ask, post, connectTry, isGuest]);
  // A connect Kubi failed (its API stalled, say) is tried again by itself a few
  // times, so a transient failure heals without the user pressing Retry.
  useEffect(() => {
    const e = editorRunner;
    if (e?.linked && e.trusted && e.serving) {
      stopConnectRetry();
      return;
    }
    if (!usedFor.current || !e?.error || (e.linked && e.trusted) || retryTimer.current) return;
    const delay = connectRetryDelay(connectAttempts.current);
    if (delay === null) {
      notify(); // retries used up: the waits now see the error
      return;
    }
    connectAttempts.current += 1;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      if (closed.current) return;
      usedFor.current = null;
      setConnectTry((n) => n + 1);
    }, delay);
  }, [editorRunner, runner, connectTry, notify, stopConnectRetry]);
  useEffect(() => stopConnectRetry, [stopConnectRetry]);
  const retryConnect = useCallback(() => {
    if (guestRef.current) return;
    stopConnectRetry();
    approvedCode.current = null;
    usedFor.current = null;
    setConnectError(null);
    send({ type: 'kubiRunner', sessionId, action: 'ensure', web: origin });
    setConnectTry((n) => n + 1);
  }, [sessionId, stopConnectRetry]);

  const [unlinked, setUnlinked] = useState(false);
  const link = useCallback(
    (id: string) => {
      if (guestRef.current) return;
      setProblem(null);
      setCreateError(null);
      setUnlinked(false);
      persist(id, 'Untitled');
    },
    [persist],
  );
  const unlink = useCallback(() => {
    if (guestRef.current) return;
    setUnlinked(true);
    send({ type: 'setSessionDesign', sessionId, design: null });
    frameState.current = { ...frameState.current, ready: false, loadedProjectId: null, projectName: null };
    setSrc(null);
    setReady(false);
    setPages([]);
    setPageId(null);
    pageIdRef.current = null;
    setContent(null);
    setProjectName(null);
    setSaveState(null);
  }, [sessionId]);
  const createDocument = useCallback(() => {
    if (guestRef.current) return;
    setCreateError(null);
    setUnlinked(false);
    ensureProject(defaultDocumentName(cwd, session.name)).catch((err: unknown) => {
      if (frameState.current.problem !== 'signedOut') setCreateError(err instanceof Error ? err.message : String(err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureProject, cwd]);
  // Opening the pane with no document makes the session's one, behind the splash: the pane never
  // opens on an empty screen. Not after the user unlinked it (they pick another), nor after a failure.
  useEffect(() => {
    if (isGuest || projectId || unlinked || createError || creation.current) return;
    createDocument();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  const reload = useCallback(() => setFrameKey((k) => k + 1), []);

  /**
   * The owner's pane keeps the open document's members in step with the Full
   * grants on this session or its machine (lib/kubiMembers.ts): on `ready`, on
   * every grant change made here, and every so often for grants claimed since.
   * Only with a Kubi that announced `members`; an older one is skipped.
   */
  const ownerDeviceId = useStore((s) => s.sessionMachine[sessionId] ?? s.primaryDeviceId ?? null);
  const membersOn = features.includes('members');
  useEffect(() => {
    if (isGuest || !SHARING_ENABLED || !membersOn || !openProjectId || !ownerDeviceId) return;
    let cancelled = false;
    const sync = () => {
      listShares()
        .then(({ granted }) => {
          if (cancelled) return;
          const pending = membersPending.current;
          if (pending && Date.now() - pending.at < MEMBERS_REPLY_MS) return;
          const sent = readSentMembers(localStorage, openProjectId);
          const diff = membersDiff(fullGuestEmails(granted, ownerDeviceId, sessionId), sent);
          if (!diff) return;
          membersPending.current = { projectId: openProjectId, diff, sent, at: Date.now() };
          post({ type: 'members', projectId: openProjectId, ...diff });
        })
        .catch((err: unknown) => console.warn('[kubi] could not read shares for the document members', err));
    };
    sync();
    const timer = window.setInterval(sync, MEMBERS_SYNC_MS);
    window.addEventListener(SHARES_CHANGED_EVENT, sync);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(SHARES_CHANGED_EVENT, sync);
    };
  }, [isGuest, membersOn, openProjectId, ownerDeviceId, sessionId, post]);

  /** Kubi's panels: Kubi answers with `chrome`, which is what the header shows and Lines remembers. */
  const toggleChrome = useCallback(() => {
    if (!frameState.current.ready) return;
    post({ type: 'setChrome', visible: !(chromeVisibleRef.current ?? chromePref.current) });
  }, [post]);
  // Cmd/Ctrl + `.` with the focus in Lines. Inside the frame Kubi handles it itself (and says `chrome`).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!visibleRef.current || !isKubiChromeShortcut(e, IS_MAC) || !frameState.current.ready) return;
      e.preventDefault();
      toggleChrome();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleChrome]);

  return {
    sessionId,
    origin,
    frameRef,
    src,
    frameKey,
    projectId,
    projectName: projectName ?? session.design?.name ?? null,
    pages,
    pageId,
    mode,
    saveState,
    problem,
    guest,
    guard,
    ready,
    creating,
    activity,
    picturing,
    createError,
    unlinked,
    editorRunner,
    empty: content && content.pageId === pageId ? content.layers === 0 : null,
    liveComponents,
    connectError,
    retryConnect,
    post,
    flush,
    recheck,
    link,
    unlink,
    createDocument,
    reload,
    onFrameLoad,
    frameLoaded,
    chromeVisible,
    toggleChrome,
  };
}

const SAVE_LABEL: Record<KubiSaveState, string> = { saving: 'Saving…', saved: 'Saved', error: 'Not saved' };

function GuardBadge({ guard }: { guard: GuardView | null }) {
  if (!guard) return null;
  if (guard.state === 'checking') {
    return (
      <Badge size="sm" variant="light" color="gray">
        Checking files…
      </Badge>
    );
  }
  const design = guard.designFiles?.length
    ? `\n\nKubi definitions changed (design scaffolding, not the app):\n${guard.designFiles.join('\n')}`
    : '';
  const view =
    guard.state === 'clean'
      ? { color: 'green', label: 'No file changes', tip: `The application files are unchanged since Design opened.${design}` }
      : guard.state === 'changed'
        ? {
            color: 'yellow',
            label: 'Files changed',
            tip: `Changed since Design opened:\n${guard.files.join('\n')}${design}`,
          }
        : { color: 'gray', label: "Can't check", tip: `Could not check the application files${guard.reason ? `: ${guard.reason}` : '.'}` };
  return (
    <Tooltip label={view.tip} multiline maw={360} withArrow style={{ whiteSpace: 'pre-line' }}>
      <Badge size="sm" variant="light" color={view.color} data-testid="kubi-guard">
        {view.label}
      </Badge>
    </Tooltip>
  );
}

/**
 * Real full screen for Preview, which only a click may ask for. The whole page,
 * not the pane: modals are portalled to the body. Refused, Preview fills the window.
 */
function requestFullScreen(): void {
  fullScreenAskedAt = Date.now();
  document.documentElement
    .requestFullscreen?.()
    // Left again before it was granted.
    ?.then(() => {
      if (!useStore.getState().previewSession) leaveFullScreen();
    })
    .catch(() => undefined);
}

/** macOS animates a window into full screen; the desktop app loses track of one told to leave meanwhile. */
const FULL_SCREEN_SETTLE_MS = 1200;
let fullScreenAskedAt = 0;

/** Out of full screen, once the window has finished entering it, unless Preview is back by then. */
function leaveFullScreen(): void {
  const settle = Math.max(0, fullScreenAskedAt + FULL_SCREEN_SETTLE_MS - Date.now());
  window.setTimeout(() => {
    if (!document.fullscreenElement || useStore.getState().previewSession) return;
    document.exitFullscreen().catch(() => undefined);
  }, settle);
}

/** The header half that belongs to the pane: document, page, mode, save state, proof, open in Kubi. */
export function KubiHeaderControls({ design }: { design: KubiDesign }) {
  const page = design.pages.find((p) => p.id === design.pageId);
  const fullUrl = design.projectId ? kubiProjectUrl(design.origin, design.projectId) : null;
  return (
    <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
      <IconLayoutBoard size={15} style={{ flexShrink: 0 }} aria-label="Kubi" />
      {design.projectId ? (
        <Menu position="bottom-start" withinPortal>
          <Menu.Target>
            <UnstyledButton className={classes.docButton} aria-label="Document and page">
              <Text size="sm" fw={600} truncate style={{ minWidth: 0 }}>
                {design.projectName ?? 'Untitled'}
              </Text>
              {page && (
                <Text size="sm" c="dimmed" truncate style={{ minWidth: 0 }}>
                  / {page.name}
                </Text>
              )}
              <IconChevronDown size={12} style={{ flexShrink: 0 }} />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {design.pages.length > 0 && <Menu.Label>Pages</Menu.Label>}
            {design.pages.map((p) => (
              <Menu.Item
                key={p.id}
                fw={p.id === design.pageId ? 600 : undefined}
                onClick={() => design.post({ type: 'selectPage', pageId: p.id })}
              >
                {p.name}
              </Menu.Item>
            ))}
            {design.pages.length > 0 && !design.guest && <Menu.Divider />}
            {!design.guest && (
              <Menu.Item leftSection={<IconUnlink size={14} />} onClick={design.unlink}>
                Link another document
              </Menu.Item>
            )}
          </Menu.Dropdown>
        </Menu>
      ) : (
        <Text size="sm" c="dimmed">
          {design.creating ? 'Creating document…' : 'No document linked'}
        </Text>
      )}
      {design.ready && (
        <SegmentedControl
          size="xs"
          value={design.mode}
          onChange={(v) => {
            // Covered at once: Kubi says it is in Preview only once the design is drawn, which can
            // take seconds. It ignores the ask on an empty page, so that one waits for its answer.
            if (v === 'preview' && !design.empty) {
              useStore.getState().setPreviewSession(design.sessionId);
              requestFullScreen();
            }
            design.post({ type: 'setMode', mode: v as KubiMode });
          }}
          data={[
            { value: 'design', label: 'Design' },
            { value: 'preview', label: 'Preview' },
          ]}
          style={{ flexShrink: 0 }}
        />
      )}
      {design.ready && design.mode === 'design' && (
        <Tooltip label={`${design.chromeVisible ? 'Hide' : 'Show'} Kubi's panels (${CHROME_SHORTCUT})`} withArrow>
          <ActionIcon
            variant={design.chromeVisible ? 'light' : 'subtle'}
            color={design.chromeVisible ? undefined : 'gray'}
            size="sm"
            aria-label="Kubi's panels"
            aria-pressed={!!design.chromeVisible}
            onClick={design.toggleChrome}
            style={{ flexShrink: 0 }}
            data-testid="kubi-chrome-toggle"
          >
            <IconLayoutSidebar size={14} />
          </ActionIcon>
        </Tooltip>
      )}
      {design.problem === 'signedOut' ? (
        <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
          <Text size="xs" c="dimmed">
            Signed out of Kubi
          </Text>
          <Tooltip label="Reload after signing in to Kubi" withArrow>
            <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Reload Kubi" onClick={design.reload}>
              <IconRefresh size={13} />
            </ActionIcon>
          </Tooltip>
        </Group>
      ) : design.activity ? (
        <Text size="xs" c="dimmed" truncate style={{ minWidth: 0 }} data-testid="kubi-activity">
          {design.activity}
        </Text>
      ) : (
        design.saveState && (
          <Text
            size="xs"
            c={design.saveState === 'error' ? 'red' : 'dimmed'}
            style={{ flexShrink: 0 }}
            data-testid="kubi-save-state"
          >
            {SAVE_LABEL[design.saveState]}
          </Text>
        )
      )}
      <GuardBadge guard={design.guard} />
      {!design.guest && <LiveComponentsControl design={design} />}
      <BuildInCode sessionId={design.sessionId} />
      {fullUrl && (
        <Tooltip label="Open in Kubi" withArrow>
          <ActionIcon
            component="a"
            href={fullUrl}
            target="_blank"
            rel="noopener noreferrer"
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Open in Kubi"
          >
            <IconExternalLink size={14} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}

/**
 * No document yet. The way in is the chat — the agent creates the document with
 * its first design — or the button, which creates an empty one here. Linking an
 * existing document by its address stays as the fallback.
 */
function EmptyPane({ design }: { design: KubiDesign }) {
  const [linking, setLinking] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const id = parseKubiProjectUrl(value, design.origin);
    if (!id) {
      setError(`Paste a Kubi project link from ${design.origin}/projects/…`);
      return;
    }
    design.link(id);
  };
  return (
    <Stack className={classes.link} gap="sm">
      <Text fw={600}>Design this session in Kubi</Text>
      <Text size="sm" c="dimmed">
        Ask in the chat — “re-haul the onboarding UX” — and the agent draws it here, as layers you can edit. Or start
        with an empty document.
      </Text>
      <Group gap="xs">
        <Button size="sm" leftSection={<IconPlus size={14} />} onClick={design.createDocument} loading={design.creating}>
          Create a Kubi document
        </Button>
        {!linking && (
          <Button size="sm" variant="subtle" color="gray" leftSection={<IconLink size={14} />} onClick={() => setLinking(true)}>
            Link an existing one
          </Button>
        )}
      </Group>
      {design.createError && (
        <Text size="sm" c="red">
          {design.createError}
        </Text>
      )}
      {linking && (
        <Group gap="xs" wrap="nowrap" align="flex-start">
          <TextInput
            style={{ flex: 1 }}
            size="sm"
            placeholder={`${design.origin}/projects/…`}
            value={value}
            error={error}
            autoFocus
            onChange={(e) => {
              setValue(e.currentTarget.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
            aria-label="Kubi project link"
          />
          <Button size="sm" onClick={submit}>
            Link
          </Button>
        </Group>
      )}
      {linking && (
        <Anchor size="sm" href={new URL('/projects', design.origin).toString()} target="_blank" rel="noopener noreferrer">
          Open Kubi ↗
        </Anchor>
      )}
    </Stack>
  );
}

/**
 * A Full-access guest's pane when the owner's document is not theirs to open
 * yet: the owner has not opened Design here, or has not since sharing (their
 * pane is what makes the guest a member of the document).
 */
function GuestPane({ design }: { design: KubiDesign }) {
  const owner = design.guest?.ownerName ?? 'The owner';
  const notMember = !!design.projectId;
  return (
    <Stack className={classes.link} gap="sm" data-testid="kubi-guest-pane">
      <Text fw={600}>{notMember ? `${owner}’s Kubi document` : 'No design yet'}</Text>
      <Text size="sm" c="dimmed">
        {notMember
          ? `Ask ${owner} to open Design in this session once, so you're added to the document.`
          : `${owner} hasn't opened Design for this session yet.`}
      </Text>
      {notMember && (
        <Group gap="xs">
          <Button size="sm" variant="light" leftSection={<IconRefresh size={14} />} onClick={design.reload}>
            Try again
          </Button>
        </Group>
      )}
    </Stack>
  );
}

/** After this long without Kubi saying it is ready, the splash offers a reload and a look behind it. */
const SPLASH_SLOW_MS = 25_000;

/** The agent's Kubi preparation in this session's current turn (lib/kubiPrep.ts). */
function useKubiPrep(sessionId: string): KubiPrep {
  const events = useStore((s) => s.transcripts[sessionId]);
  const status = useStore((s) => s.sessions[sessionId]?.status);
  const live = !!status && isSessionInterruptible(status);
  return useMemo(() => {
    if (!live || !events?.length) return NOT_PREPARING;
    let start = events.length - 1;
    while (start > 0 && events[start].kind !== 'user') start--;
    const { items } = buildTranscript(events.slice(start));
    let from = items.length - 1;
    while (from > 0 && items[from].kind !== 'user') from--;
    return kubiPrep(items.slice(Math.max(from, 0)), live);
  }, [events, live]);
}

/** The splash's stages, in order: Kubi booting, then the agent getting the design ready. */
type SplashStage = 'kubi' | 'document' | 'setup' | 'connect' | 'build' | 'render';
const SPLASH_STAGES: { id: SplashStage; label: string }[] = [
  { id: 'kubi', label: 'Kubi' },
  { id: 'document', label: 'Document' },
  { id: 'setup', label: 'Components' },
  { id: 'connect', label: 'Live' },
  { id: 'build', label: 'Islands' },
  { id: 'render', label: 'Frames' },
];
/** The completion: each step left ticks done this fast, then the finished art holds, then the fade. */
const FINISH_STEP_MS = 260;
const FINISH_HOLD_MS = 650;

type StepState = 'done' | 'now' | 'todo' | 'failed';

/**
 * Over the frame until there is a canvas to work on: while Kubi boots (or
 * creates the session's document), and then for the agent's whole design pass —
 * it writes the repo's component setup, Lines connects its live components, the
 * islands build, the frames are drawn (lib/kubiPrep.ts) — until the agent hands
 * the design over (asks the user, or ends its turn). The art changes with each
 * stage, and the status says what the agent and the pane are doing.
 *
 * Done, it does not just vanish: the steps left tick done one by one, the art
 * finishes, then it fades onto Kubi. "Show canvas" and a problem (Kubi signed
 * out, a document it cannot open) lift it at once, so Kubi's own answer shows.
 */
function KubiSplash({
  design,
  prep,
  wanted,
  instant,
  onLift,
}: {
  design: KubiDesign;
  prep: KubiPrep;
  /** The splash should be up: Kubi is booting, or the agent is still preparing. */
  wanted: boolean;
  /** Going away now, without the completion (the user's "Show canvas", or a problem). */
  instant: boolean;
  onLift: () => void;
}) {
  const runner = useKubiRunner(design.sessionId);
  const [phase, setPhase] = useState<'shown' | 'finishing' | 'hidden'>(wanted ? 'shown' : 'hidden');
  /** While finishing: the last step index ticked done. */
  const [finished, setFinished] = useState(-1);
  const [slow, setSlow] = useState(false);
  const booting = !design.ready;

  const configured = !!runner && isKubiConfigured(runner.root);
  const editor = design.editorRunner;
  const liveUp = !!editor && editor.linked && editor.trusted && editor.serving;
  const liveStage: SplashStage =
    prep.stage === 'render'
      ? 'render'
      : prep.wroteSetup || (configured && runner.state !== 'off')
        ? liveUp
          ? 'build'
          : 'connect'
        : 'setup';
  const stage: SplashStage = !design.frameLoaded ? 'kubi' : booting ? 'document' : liveStage;
  // The whole road while the agent prepares; a plain open is Kubi, then the document.
  const liveRoad = prep.preparing ? SPLASH_STAGES : SPLASH_STAGES.slice(0, 2);
  const liveAt = liveRoad.findIndex((st) => st.id === stage);

  // What the completion runs through: the road as it stood when the splash was last wanted (the
  // handover itself turns the agent's road off, which must not shrink the steps on screen).
  const shownRoad = useRef({ road: liveRoad, at: liveAt });
  const live = phase === 'shown' && wanted;
  if (live) shownRoad.current = { road: liveRoad, at: liveAt };
  const { road, at } = live ? { road: liveRoad, at: liveAt } : shownRoad.current;

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  useEffect(() => {
    if (wanted) {
      setPhase('shown');
      return;
    }
    if (phaseRef.current !== 'shown') return;
    if (instant) {
      setPhase('hidden');
      return;
    }
    setFinished(shownRoad.current.at - 1);
    setPhase('finishing');
  }, [wanted, instant]);
  // The completion's ticks, then the hold, then the fade.
  useEffect(() => {
    if (phase !== 'finishing') return;
    if (instant) {
      setPhase('hidden');
      return;
    }
    const last = shownRoad.current.road.length - 1;
    const t =
      finished >= last
        ? setTimeout(() => setPhase('hidden'), FINISH_HOLD_MS)
        : setTimeout(() => setFinished((i) => i + 1), FINISH_STEP_MS);
    return () => clearTimeout(t);
  }, [phase, finished, instant]);

  useEffect(() => setSlow(false), [design.src, design.frameKey]);
  useEffect(() => {
    if (phase !== 'shown' || !booting) return;
    const t = setTimeout(() => setSlow(true), SPLASH_SLOW_MS);
    return () => clearTimeout(t);
  }, [phase, booting, design.src, design.frameKey]);

  const finishing = phase === 'finishing';
  const complete = finishing && finished >= road.length - 1;
  const artStage = complete ? 'done' : finishing ? (road[finished + 1]?.id ?? 'done') : stage;
  const connectError =
    design.connectError ??
    (runner?.state === 'failed' ? (runner.message ?? 'kubi-connect stopped.') : editor?.error && !editor.linked ? editor.error : null);
  const stepState = (i: number, id: SplashStage): StepState => {
    if (finishing) return i <= finished ? 'done' : i === finished + 1 ? 'now' : 'todo';
    if (i < at) return 'done';
    if (i > at) return 'todo';
    return id === 'connect' && connectError ? 'failed' : 'now';
  };
  const hint =
    stage === 'setup'
      ? 'Writing this repo’s component definitions (.kubi/)…'
      : stage === 'connect'
        ? runner?.state === 'starting'
          ? 'Starting kubi-connect — the first start builds it…'
          : runner?.state === 'login'
            ? 'Connecting this machine to Kubi…'
            : 'Linking live components to this document…'
        : stage === 'build'
          ? 'Building the islands from your code…'
          : stage === 'render'
            ? 'Drawing the frames…'
            : null;
  const title = complete
    ? 'Your design is ready'
    : finishing
      ? 'Finishing up…'
      : design.creating || !design.src
        ? 'Creating your Kubi document'
        : booting
          ? `Opening ${design.projectName ?? 'the design'}`
          : 'Getting your design ready';
  const up = phase !== 'hidden';
  return (
    <div className={up ? classes.splash : `${classes.splash} ${classes.splashGone}`} data-testid="kubi-splash" aria-hidden={!up}>
      <svg className={classes.splashArt} viewBox="0 0 168 120" data-stage={artStage} aria-hidden="true">
        <rect className={classes.artBoard} x="1" y="1" width="166" height="118" rx="10" pathLength={100} />
        <rect className={classes.artHeader} x="12" y="12" width="144" height="16" rx="5" pathLength={100} />
        <g className={classes.artFills}>
          <rect x="12" y="38" width="68" height="70" rx="7" />
          <rect x="88" y="38" width="68" height="32" rx="7" />
          <rect x="88" y="76" width="68" height="32" rx="7" />
        </g>
        <g className={classes.artBlocks}>
          <rect x="12" y="38" width="68" height="70" rx="7" pathLength={100} />
          <rect x="88" y="38" width="68" height="32" rx="7" pathLength={100} />
          <rect x="88" y="76" width="68" height="32" rx="7" pathLength={100} />
        </g>
        <g className={classes.artCode}>
          <rect x="20" y="48" width="40" height="3" rx="1.5" />
          <rect x="20" y="56" width="26" height="3" rx="1.5" />
          <rect x="20" y="64" width="34" height="3" rx="1.5" />
          <rect x="96" y="47" width="36" height="3" rx="1.5" />
          <rect x="96" y="55" width="22" height="3" rx="1.5" />
          <rect x="96" y="85" width="40" height="3" rx="1.5" />
          <rect x="96" y="93" width="24" height="3" rx="1.5" />
        </g>
        <g className={classes.artLink}>
          <path d="M167 60 H190" />
          <circle className={classes.artNode} cx="196" cy="60" r="5" />
          <circle className={classes.artPulse} cx="190" cy="60" r="2" />
        </g>
        <path className={classes.artCursor} d="M0 0 L0 13 L3.6 9.6 L6.4 15.4 L8.6 14.4 L5.8 8.8 L10.6 8.6 Z" />
        <g className={classes.artDone}>
          <circle cx="160" cy="112" r="13" />
          <path d="M153.5 112.5 L158 117 L166.5 108" pathLength={100} />
        </g>
      </svg>
      <Text fw={600} size="sm" ta="center" maw="80%" truncate="end" role="status">
        {title}
      </Text>
      <div className={classes.splashSteps}>
        {road.map((st, i) => (
          <span key={st.id} className={classes.splashStep} data-state={stepState(i, st.id)}>
            <span className={classes.splashDot} />
            {st.label}
          </span>
        ))}
      </div>
      {phase === 'shown' && prep.preparing && !booting && (
        <Stack gap={2} align="center" maw="80%">
          {prep.doing && (
            <Text size="xs" ta="center" truncate="end" maw="100%" data-testid="kubi-splash-doing">
              {prep.doing}
            </Text>
          )}
          {connectError && stage === 'connect' ? (
            <Group gap="xs" wrap="nowrap" justify="center">
              <Text size="xs" c="red" truncate="end">
                Live components could not connect: {connectError}
              </Text>
              <Button size="compact-xs" variant="light" onClick={design.retryConnect}>
                Retry
              </Button>
            </Group>
          ) : (
            (design.activity ?? hint) && (
              <Text size="xs" c="dimmed" ta="center" truncate="end" maw="100%">
                {design.activity ?? hint}
              </Text>
            )
          )}
          <Button size="compact-xs" variant="subtle" color="gray" mt={6} onClick={onLift}>
            Show canvas
          </Button>
        </Stack>
      )}
      {slow && booting && phase === 'shown' && (
        <Group gap="xs" mt={4}>
          <Text size="xs" c="dimmed">
            Kubi is taking longer than usual.
          </Text>
          <Button size="compact-xs" variant="subtle" leftSection={<IconRefresh size={12} />} onClick={design.reload}>
            Reload
          </Button>
          <Button size="compact-xs" variant="subtle" color="gray" onClick={onLift}>
            Show Kubi
          </Button>
        </Group>
      )}
    </div>
  );
}

/** Over a canvas with nothing on it: Lines' empty state, never a blank Kubi page or an empty frame. */
function EmptyCanvas({ onOpenBlank }: { onOpenBlank: () => void }) {
  return (
    <div className={classes.emptyCanvas}>
      <Stack className={classes.link} gap="sm" align="center">
        <Text fw={600}>Nothing designed yet</Text>
        <Text size="sm" c="dimmed" ta="center">
          Ask in the chat — “redesign the settings page” — and the agent draws it here, as layers you can edit.
        </Text>
        <Button size="compact-xs" variant="subtle" color="gray" onClick={onOpenBlank}>
          Open blank canvas
        </Button>
      </Stack>
    </div>
  );
}

/** The pane body: the Kubi frame under its splash, or the empty pane after an unlink or a failed create. */
export function KubiFrame({ design, previewing = false }: { design: KubiDesign; previewing?: boolean }) {
  const prep = useKubiPrep(design.sessionId);
  const [lifted, setLifted] = useState(false);
  useEffect(() => setLifted(false), [design.src, design.frameKey, prep.startedAt]);
  // "Open blank canvas": the user wants the empty canvas, to draw by hand.
  const [blankOpened, setBlankOpened] = useState(false);
  useEffect(() => setBlankOpened(false), [design.src, design.frameKey]);
  // A document designed in an earlier turn keeps its canvas in view; the turn that designs it holds.
  const designedAt = kubiDesignedAt(design.projectId);
  const designedBefore = designedAt !== null && prep.startedAt !== null && designedAt < prep.startedAt;
  const holding = prep.preparing && !designedBefore;
  const empty = !design.src && (design.unlinked || !!design.createError);
  // A guest's pane with nothing it may open: no link yet, or Kubi says they are not a member yet.
  const guestBlocked =
    !!design.guest && (!design.projectId || design.problem === 'forbidden' || design.problem === 'not-found');
  // An empty canvas skips the splash's "ready" completion: there is no design to hand over.
  const instant = lifted || !!design.problem || design.empty === true;
  const wanted = !empty && !(lifted || !!design.problem) && (!design.src || !design.ready || holding);
  const cover = kubiCover({ splashWanted: wanted, empty: design.empty, problem: !!design.problem, blankOpened });
  const splash = <KubiSplash design={design} prep={prep} wanted={wanted} instant={instant} onLift={() => setLifted(true)} />;
  return (
    <div className={classes.pane}>
      {/* The splash says the same while it is up. */}
      {!wanted && !design.picturing && !previewing && <LiveStatusBanner design={design} />}
      {design.src ? (
        <div className={classes.stage}>
          <iframe
            // A new document (or a reload) is a new frame and a new handshake.
            key={`${design.src}#${design.frameKey}`}
            ref={design.frameRef}
            className={classes.frame}
            src={design.src}
            title="Kubi design"
            onLoad={design.onFrameLoad}
            // No allow-top-navigation: Kubi can never navigate Lines.
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
            allow="clipboard-read; clipboard-write; local-network-access"
            referrerPolicy="strict-origin-when-cross-origin"
          />
          {guestBlocked ? (
            <div className={classes.guestCover}>
              <GuestPane design={design} />
            </div>
          ) : (
            !design.picturing && splash
          )}
          {!guestBlocked && !design.picturing && cover === 'empty' && <EmptyCanvas onOpenBlank={() => setBlankOpened(true)} />}
          {previewing && (design.mode !== 'preview' || guestBlocked || cover !== 'none') && <ExitPreview />}
        </div>
      ) : guestBlocked ? (
        <GuestPane design={design} />
      ) : empty ? (
        <EmptyPane design={design} />
      ) : (
        <div className={classes.stage}>{splash}</div>
      )}
    </div>
  );
}

/**
 * The edge between the conversation and the pane: the shared panel edge
 * (PanelEdge), the same control as the projects panel's. A click hides the
 * conversation, a drag resizes it, and letting go far enough left hides it. Its
 * hover line lies on the canvas's own left border (`.sheet`).
 */
export function DesignEdge({
  width,
  onWidth,
  onHide,
  containerRef,
}: {
  width: number;
  onWidth: (px: number) => void;
  onHide: () => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
}) {
  /** The widest the conversation may be: the pane keeps its minimum. Unknown before the body is laid out. */
  const maxWidth = () => {
    const body = containerRef.current;
    return body ? Math.max(CONVERSATION_MIN_PX, body.clientWidth - PANE_MIN_PX) : null;
  };
  const clamp = (w: number) =>
    Math.round(Math.min(Math.max(w, CONVERSATION_MIN_PX), maxWidth() ?? Number.POSITIVE_INFINITY));
  return (
    <PanelEdge
      className={classes.edge}
      width={width}
      min={CONVERSATION_MIN_PX}
      // For assistive tech only, so read as the body stands at this render.
      max={maxWidth() ?? width}
      label={`Conversation edge: click to hide the chat (${MOD}\\ hides both side panels), drag to resize`}
      testId="design-edge"
      onResize={(w) => onWidth(clamp(w))}
      onHide={onHide}
    />
  );
}

/** The pressed Design toggle. Pressing it closes the pane once Kubi confirms its save. */
export function DesignToggle({ open, closing, onClick }: { open: boolean; closing?: boolean; onClick: () => void }) {
  return (
    <Button
      size="compact-xs"
      variant={open ? 'light' : 'subtle'}
      color={open ? undefined : 'gray'}
      c={open ? undefined : 'dimmed'}
      aria-pressed={open}
      loading={closing}
      leftSection={<IconLayoutBoard size={13} />}
      onClick={onClick}
    >
      Design
    </Button>
  );
}

/**
 * Sessions whose Preview was left before Kubi had entered it. Kubi may still
 * enter it afterwards; it is then sent back to Design instead of covering the app.
 */
const leftEarly = new Set<string>();

/**
 * Full-screen Preview for the pane on screen: from the press on Preview, or from
 * Kubi entering it by itself, until it is left. There is one way out, whoever asks
 * (the button, Esc, the browser leaving full screen, an alert, the pane going
 * away): `previewSession` is cleared, which shows the shell again at once and puts
 * Kubi back in Design. The shell itself is never changed, so there is nothing to
 * restore.
 */
function useFullPreview(sessionId: string, design: KubiDesign | undefined): void {
  const covered = useStore((s) => s.previewSession === sessionId);
  const previewing = !!design && isPreviewing(design);
  // Something in the pane the user has to see, or no document any more.
  const blocked = !design?.ready || !!design.problem || design.picturing;
  const designRef = useRef(design);
  designRef.current = design;
  /** Kubi has entered Preview since the app was covered. */
  const entered = useRef(false);
  const leave = useCallback(() => {
    const { previewSession, setPreviewSession } = useStore.getState();
    if (previewSession === sessionId) setPreviewSession(null);
  }, [sessionId]);

  useLayoutEffect(() => {
    if (!covered) return;
    leftEarly.delete(sessionId);
    entered.current = !!designRef.current && isPreviewing(designRef.current);
    // The browser takes Esc for itself in full screen: this is how it is heard.
    const onFullscreen = () => {
      if (!document.fullscreenElement) leave();
    };
    // Esc with the focus outside the frame. Capture, and claimed: the hidden shell
    // has its own uses for the key (a running dictation would be discarded).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || overlayOpen()) return;
      e.preventDefault();
      leave();
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      window.removeEventListener('keydown', onKey, true);
      leave();
      if (!entered.current) leftEarly.add(sessionId);
      // Kubi's own Esc has already left Preview.
      if (!entered.current || designRef.current?.mode === 'preview') {
        designRef.current?.post({ type: 'setMode', mode: 'design' });
      }
      leaveFullScreen();
    };
  }, [covered, sessionId, leave]);

  useLayoutEffect(() => {
    if (!previewing) return;
    if (leftEarly.delete(sessionId)) {
      designRef.current?.post({ type: 'setMode', mode: 'design' });
      return;
    }
    entered.current = true;
    useStore.getState().setPreviewSession(sessionId);
    return leave;
  }, [previewing, sessionId, leave]);

  useLayoutEffect(() => {
    if (covered && blocked) leave();
  }, [covered, blocked, leave]);
}

/**
 * The way out while Kubi's own toolbar, which has one, is not there to use: Kubi is
 * still entering Preview, or a cover of Lines' lies over its frame.
 */
function ExitPreview() {
  return (
    <UnstyledButton
      className={classes.exitPreview}
      onClick={() => useStore.getState().setPreviewSession(null)}
      data-testid="kubi-exit-preview"
    >
      Exit preview
      <Text span inherit c="dimmed">
        Esc
      </Text>
    </UnstyledButton>
  );
}

/**
 * The open pane's whole session card: the conversation under its title | edge |
 * the pane, Kubi's controls over the canvas.
 */
export function KubiSplit({
  session,
  origin,
  headerLeft,
  headerActions,
  conversation,
  onClose,
}: {
  session: SessionMeta;
  origin: string;
  headerLeft: React.ReactNode;
  headerActions: React.ReactNode;
  conversation: React.ReactNode;
  onClose: () => void;
}) {
  // The editor itself lives in the session's host (KubiHosts), drawn over `slot`.
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const sessionId = session.id;
  useLayoutEffect(() => {
    attachKubiSlot(sessionId, origin, slot);
    return () => attachKubiSlot(sessionId, origin, null);
  }, [sessionId, origin, slot]);
  const design = useKubiHostDesign(sessionId) as KubiDesign | undefined;
  useFullPreview(sessionId, design);
  const [width, setWidth] = useState(CONVERSATION_DEFAULT_PX);
  // Per session, and it outlives a switch away and back; closing the pane forgets it.
  const chatShown = !useStore((s) => s.chatHidden[sessionId]);
  const setChatHidden = useStore((s) => s.setChatHidden);
  // On screen from here until unmounted: what ⌘\ hides, and whose alerts count as unseen.
  useLayoutEffect(() => {
    const { setDesignSession } = useStore.getState();
    setDesignSession(sessionId);
    return () => {
      if (useStore.getState().designSession === sessionId) setDesignSession(null);
    };
  }, [sessionId]);
  const [closing, setClosing] = useState(false);
  // A close that timed out or failed leaves "Not saved" up; the next press closes anyway.
  const [closeAnyway, setCloseAnyway] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const closed = () => {
    closeKubiHost(sessionId);
    setChatHidden(sessionId, false);
    onClose();
  };
  const close = async () => {
    if (closing) return;
    if (closeAnyway || !design?.ready) {
      design?.recheck();
      closed();
      return;
    }
    setClosing(true);
    const saved = await design.flush();
    setClosing(false);
    design.recheck();
    if (saved) closed();
    else setCloseAnyway(true);
  };

  return (
    <div ref={bodyRef} className={classes.split}>
      {chatShown && (
        <>
          <Stack gap={0} h="100%" style={{ width, flexShrink: 0, minWidth: 0 }}>
            <Group gap="xs" wrap="nowrap" className="lines-transcript-column lines-session-title">
              {headerLeft}
            </Group>
            {conversation}
          </Stack>
          <DesignEdge
            width={width}
            onWidth={setWidth}
            onHide={() => setChatHidden(sessionId, true)}
            containerRef={bodyRef}
          />
        </>
      )}
      <div key="pane" className={classes.column} data-beside-chat={chatShown || undefined}>
        <div className={classes.controls}>
          {design ? <KubiHeaderControls design={design} /> : <div style={{ flex: 1 }} />}
          <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }} ml="xs">
            <Tooltip
              label={closeAnyway ? 'Kubi did not confirm the save. Click to close anyway.' : 'Close Design'}
              withArrow
            >
              <span>
                <DesignToggle open closing={closing} onClick={() => void close()} />
              </span>
            </Tooltip>
            {headerActions}
          </Group>
        </div>
        {/* Mounted through every toggle: a new slot would re-attach the editor. */}
        <div className={classes.sheet}>
          <div ref={setSlot} className={classes.pane} data-testid="kubi-slot" />
        </div>
      </div>
    </div>
  );
}

/** How long the desktop Design worker keeps a session's pane up after its last relayed call. */
const KUBI_WORKER_KEEP_MS = 5 * 60_000;

/**
 * The desktop app's hidden Design worker (lib/kubiWorker.ts): its whole page.
 * Every session with a relayed Kubi call gets a pane here, filling the window,
 * kept up a few minutes after its last call so a design pass stays on one frame.
 * Calls a window the user sees has claimed never reach it.
 */
export function KubiWorker() {
  const origin = useKubiOrigin();
  const queued = useKubiRequestSessionIds();
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [served, setServed] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!queued.length) return;
    setServed((prev) => {
      const next = { ...prev };
      for (const id of queued) next[id] = Date.now();
      return next;
    });
  }, [queued]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setServed((prev) => {
        const keep = Object.entries(prev).filter(([, at]) => Date.now() - at < KUBI_WORKER_KEEP_MS);
        return keep.length === Object.keys(prev).length ? prev : Object.fromEntries(keep);
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const ids = Object.keys(served).sort().join(',');
  useLayoutEffect(() => {
    if (!origin || !slot || !ids) return;
    const list = ids.split(',');
    for (const id of list) attachKubiSlot(id, origin, slot);
    return () => {
      for (const id of list) attachKubiSlot(id, origin, null);
    };
  }, [ids, origin, slot]);
  return (
    <>
      <div ref={setSlot} className={classes.worker} data-testid="kubi-worker" />
      <KubiHosts />
    </>
  );
}

/** A host with no pane on screen and nothing in flight stays loaded this long, so coming back is instant. */
export const KUBI_HOST_IDLE_MS = 10 * 60_000;

/**
 * The Design panes kept alive (lib/kubiHosts.ts), mounted once at the app's root.
 * Each runs its session's editor and draws it over the session view's slot, or
 * keeps it loaded behind the app while the session is not on screen, so leaving
 * a session never interrupts the agent's design work in it.
 */
export function KubiHosts() {
  const ids = useKubiHostIds();
  return (
    <>
      {ids.map((id) => (
        <KubiHost key={id} sessionId={id} />
      ))}
    </>
  );
}

function KubiHost({ sessionId }: { sessionId: string }) {
  const entry = useKubiHost(sessionId);
  const session = useStore((s) => s.sessions[sessionId]);
  useEffect(() => {
    if (!session) dropKubiHost(sessionId);
  }, [session, sessionId]);
  if (!entry || !session) return null;
  // Keyed by origin: another Kubi is another editor.
  return <KubiHostFrame key={entry.origin} session={session} origin={entry.origin} slot={entry.slot} closed={entry.closed} />;
}

type HostRect = { top: number; left: number; width: number; height: number };

function KubiHostFrame({
  session,
  origin,
  slot,
  closed,
}: {
  session: SessionMeta;
  origin: string;
  slot: HTMLElement | null;
  closed: boolean;
}) {
  const sessionId = session.id;
  const visible = !!slot;
  const besideChat = !useStore((s) => s.chatHidden[sessionId]);
  const design = useKubiDesign(session, origin, visible);
  useLayoutEffect(() => publishKubiDesign(sessionId, design));

  // Work in flight: a relayed call queued or running, the agent's design pass, a document being made.
  const requests = useKubiRequests(sessionId);
  const prep = useKubiPrep(sessionId);
  const busy = requests.length > 0 || prep.preparing || design.creating;
  useEffect(() => {
    if (visible || busy) return;
    const timer = setTimeout(() => dropKubiHost(sessionId), closed ? 0 : KUBI_HOST_IDLE_MS);
    return () => clearTimeout(timer);
  }, [visible, busy, closed, sessionId]);

  // Over the slot while it is on screen; the last place it had while it is not.
  const [rect, setRect] = useState<HostRect | null>(null);
  useLayoutEffect(() => {
    if (!slot) return;
    const measure = () => {
      const r = slot.getBoundingClientRect();
      setRect((prev) =>
        prev && prev.top === r.top && prev.left === r.left && prev.width === r.width && prev.height === r.height
          ? prev
          : { top: r.top, left: r.left, width: r.width, height: r.height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    observer.observe(document.body);
    if (slot.parentElement) observer.observe(slot.parentElement);
    // A sidebar sliding in moves the slot without resizing it.
    window.addEventListener('resize', measure);
    window.addEventListener('transitionend', measure, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('transitionend', measure, true);
    };
  }, [slot]);
  // Full-screen Preview: the same box over the whole window, never another one (a moved frame reloads).
  const previewing = useStore((s) => s.previewSession === sessionId) && visible;
  const place = previewing ? { top: 0, left: 0, width: '100%', height: '100%' } : rect ?? { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };

  return (
    <div
      data-testid="kubi-host"
      data-session-id={sessionId}
      data-picturing={design.picturing || undefined}
      // Hidden, it stays laid out and in the viewport (behind the app, see-through), so the
      // browser keeps running it at full speed: an off-screen or display:none frame is throttled.
      aria-hidden={!visible}
      inert={!visible}
      style={{
        position: 'fixed',
        top: place.top,
        left: place.left,
        width: place.width,
        height: place.height,
        display: 'flex',
        flexDirection: 'column',
        // Fixed over the session card, which cannot clip it: the card's own corner (index.css),
        // and, beside the chat, the inside of the canvas's (`.sheet`).
        borderBottomRightRadius: previewing ? 0 : 12,
        borderTopLeftRadius: besideChat && !previewing ? 11 : undefined,
        overflow: 'hidden',
        // Previewing: over the app's own layers, under Mantine's modals (200).
        zIndex: previewing ? 150 : visible ? 1 : -1,
        // Stays visible under the hidden shell (index.css): the host's own visibility.
        visibility: 'visible',
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? undefined : 'none',
      }}
    >
      <KubiFrame design={design} previewing={previewing} />
    </div>
  );
}

/**
 * The Kubi selection in the composer: attached to the next message as an
 * @mention (see lib/kubiSelection.ts). Clicking it points the canvas back at
 * those layers; × leaves them out until the selection changes.
 */
export function KubiSelectionChip({
  sessionId,
  onAddNote,
}: {
  sessionId: string;
  /** Pin the typed text as a note on this selection (lib/kubiNotes.ts); shown when set. */
  onAddNote?: () => void;
}) {
  const view = useKubiSelection(sessionId);
  if (!view || !view.attached) return null;
  const { items } = view.selection;
  const first = items[0];
  const label = `${first.name || 'Layer'}${items.length > 1 ? ` +${items.length - 1}` : ''}`;
  return (
    <Group gap={6} px={10} pt={8} wrap="nowrap" data-testid="kubi-selection-chip">
      <Tooltip
        label={`Selected in Kubi — sent with your next message:\n${items.map((i) => `${i.name} (#${i.id})`).join('\n')}`}
        multiline
        maw={360}
        withArrow
        style={{ whiteSpace: 'pre-line' }}
      >
        <Badge
          variant="light"
          color="violet"
          leftSection={<IconLayoutBoard size={11} />}
          rightSection={
            <CloseButton
              size="xs"
              aria-label="Leave the Kubi selection out"
              onClick={(e) => {
                e.stopPropagation();
                dismissKubiSelection(sessionId);
              }}
            />
          }
          style={{ textTransform: 'none', cursor: view.focus ? 'pointer' : undefined, minWidth: 0 }}
          onClick={view.focus}
        >
          Kubi: {label}
        </Badge>
      </Tooltip>
      {onAddNote && (
        <Tooltip label={`Pin what you typed as a note on this selection; Send sends every note as one message (${IS_MAC ? '⌘↵' : 'Ctrl+Enter'})`}>
          <Button size="compact-xs" variant="subtle" color="violet" leftSection={<IconPlus size={11} />} onClick={onAddNote}>
            Add note
          </Button>
        </Tooltip>
      )}
    </Group>
  );
}

/**
 * The canvas notes waiting for Send (lib/kubiNotes.ts): numbered, truncated,
 * each with an ×. A click selects the note's layers in the pane again.
 */
export function KubiNoteChips({ sessionId }: { sessionId: string }) {
  const notes = useKubiNotes(sessionId);
  if (!notes.length) return null;
  return (
    <Group gap={6} px={10} pt={8} data-testid="kubi-note-chips">
      {notes.map((n, i) => (
        <Tooltip key={i} label={`${kubiNoteLabel(n.selection)}: ${n.note}`} multiline maw={360} withArrow>
          <Badge
            variant="light"
            color="violet"
            leftSection={<span>{i + 1}</span>}
            rightSection={
              <CloseButton
                size="xs"
                aria-label={`Remove note ${i + 1}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeKubiNote(sessionId, i);
                }}
              />
            }
            style={{ textTransform: 'none', cursor: 'pointer', maxWidth: 240 }}
            onClick={() => focusKubiLayers(sessionId, n.selection)}
          >
            {kubiNoteLabel(n.selection)}: {n.note}
          </Badge>
        </Tooltip>
      ))}
    </Group>
  );
}

/**
 * "Sync to code": the one way a Kubi design reaches the repo. Asks the session's
 * agent to implement the selected design (a copy the user and agent changed in
 * Kubi) in the components it came from, wait for the islands to rebuild, then
 * redraw the copy as the island in the same story/props, so the canvas shows the
 * code as it now is. An ordinary prompt with the selection attached (the same
 * mention the composer chip sends).
 */
function BuildInCode({ sessionId }: { sessionId: string }) {
  const view = useKubiSelection(sessionId);
  const selection = view?.selection ?? null;
  const build = () => {
    if (!selection) return;
    const mention = kubiSelectionMention(selection);
    const text =
      'Sync the selected Kubi design to code: read it with its generated code, implement it in the components it came from the way this codebase builds UI, wait for the islands to rebuild, then redraw it from the island in the same story and props.';
    send({
      type: 'prompt',
      sessionId,
      text: buildExpandedPrompt(text, [mention]),
      mentions: [{ kind: mention.kind, id: mention.id, label: mention.label, detail: mention.detail }],
    });
  };
  return (
    <Tooltip
      label={selection ? 'Implement the selected design in the code, then redraw it from the islands' : 'Select a design on the canvas first'}
      withArrow
    >
      <span>
        <Button
          size="compact-xs"
          variant="subtle"
          leftSection={<IconCode size={13} />}
          disabled={!selection}
          onClick={build}
          data-testid="kubi-sync"
        >
          Sync to code
        </Button>
      </span>
    </Tooltip>
  );
}

const RUNNER_LABEL: Record<KubiRunnerStatus['state'], { label: string; color: string }> = {
  off: { label: 'Live: off', color: 'gray' },
  starting: { label: 'Live: starting', color: 'blue' },
  login: { label: 'Live: approve in Kubi', color: 'yellow' },
  running: { label: 'Live', color: 'green' },
  offline: { label: 'Live: offline', color: 'yellow' },
  stopped: { label: 'Live: off', color: 'gray' },
  failed: { label: 'Live: failed', color: 'red' },
};

/**
 * Kubi's runner for the session's repo, from the header: start it, approve it in
 * Kubi the first time, then use it in this document (link + trust, which renders
 * the repo's components live on the canvas). The bridge runs the process
 * (server/src/kubiRunner.ts); the editor says whether this document uses it.
 */
function LiveComponentsControl({ design }: { design: KubiDesign }) {
  const runner = useKubiRunner(design.sessionId);
  const [showLog, setShowLog] = useState(false);
  const status = runner ?? null;
  const state = status?.state ?? 'off';
  const editor = design.editorRunner;
  const inUse = !!editor && editor.linked && editor.trusted && editor.serving;
  const count = design.liveComponents?.count ?? editor?.components ?? 0;
  const meta =
    state === 'running' && inUse
      ? { label: `Live · ${count}${design.liveComponents?.failed ? ` · ${design.liveComponents.failed} failed` : ''}`, color: design.liveComponents?.failed ? 'yellow' : 'green' }
      : RUNNER_LABEL[state];
  const act = (action: 'start' | 'stop') => send({ type: 'kubiRunner', sessionId: design.sessionId, action, web: design.origin });
  const agents = status?.agents ? Object.entries(status.agents) : [];
  return (
    <Popover position="bottom-end" width={380} withArrow shadow="md" withinPortal>
      <Popover.Target>
        <Badge
          size="sm"
          variant="light"
          color={meta.color}
          style={{ cursor: 'pointer', flexShrink: 0, textTransform: 'none' }}
          leftSection={state === 'starting' ? <Loader size={9} /> : <IconPlugConnected size={11} />}
          data-testid="kubi-live"
        >
          {meta.label}
        </Badge>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            Live components
          </Text>
          <Text size="xs" c="dimmed">
            Kubi&apos;s runner (kubi-connect) for {status?.root ?? 'this repo'}: it renders the repo&apos;s own components live
            in this document, and runs the Sync to code jobs you start in Kubi.
          </Text>
          {(state === 'off' || state === 'stopped' || state === 'failed') && (
            <>
              {status?.message && (
                <Text size="xs" c={state === 'failed' ? 'red' : 'dimmed'}>
                  {status.message}
                </Text>
              )}
              <Button size="xs" leftSection={<IconPlayerPlay size={13} />} onClick={() => act('start')}>
                {state === 'failed' ? 'Start again' : 'Start kubi-connect'}
              </Button>
            </>
          )}
          {state === 'starting' && (
            <Group gap="xs">
              <Loader size="xs" />
              <Text size="xs">Starting… the first start builds the runner, which takes a while.</Text>
            </Group>
          )}
          {state === 'login' && (
            <Group gap="xs" wrap="nowrap">
              <Loader size="xs" />
              <Text size="xs">
                {design.ready
                  ? 'Lines is approving this machine in Kubi for you…'
                  : 'Lines approves this machine in Kubi once the document opens.'}
              </Text>
            </Group>
          )}
          {design.connectError && (
            <Group gap="xs" wrap="nowrap">
              <Text size="xs" c="red" style={{ flex: 1 }}>
                {design.connectError}
              </Text>
              <Button size="compact-xs" variant="light" onClick={design.retryConnect}>
                Retry
              </Button>
            </Group>
          )}
          {(state === 'running' || state === 'offline') && (
            <>
              <Text size="xs">
                {state === 'offline' ? status?.message : `Running${status?.runnerName ? ` as “${status.runnerName}”` : ''}.`}{' '}
                {status?.components !== undefined &&
                  `${status.components} component${status.components === 1 ? '' : 's'} built${status.failed ? `, ${status.failed} failed` : ''}.`}
              </Text>
              {status?.previewError && (
                <Text size="xs" c="red">
                  Preview build failed: {status.previewError}
                </Text>
              )}
              {agents.length > 0 && (
                <Text size="xs" c="dimmed">
                  Agents: {agents.map(([id, s]) => `${id} ${s}`).join(', ')}
                </Text>
              )}
              {editor?.error && (
                <Text size="xs" c="red">
                  {editor.error}
                </Text>
              )}
              {inUse ? (
                <Text size="xs" c="green">
                  Live in this document: {editor!.components} component{editor!.components === 1 ? '' : 's'}.
                </Text>
              ) : (
                <Group gap="xs" wrap="nowrap">
                  <Loader size="xs" />
                  <Text size="xs">
                    {design.ready ? 'Linking it to this document…' : 'Lines links it to this document once the document opens.'}
                  </Text>
                </Group>
              )}
              <Text size="xs" c="dimmed">
                Lines links the runner to the document and trusts it in this browser by itself: Kubi then runs the repo&apos;s
                component code on the canvas.
              </Text>
              <Button size="xs" variant="subtle" color="gray" leftSection={<IconPlayerStop size={13} />} onClick={() => act('stop')}>
                Stop kubi-connect
              </Button>
            </>
          )}
          {!!status?.log.length && (
            <>
              <Anchor size="xs" component="button" onClick={() => setShowLog((v) => !v)}>
                {showLog ? 'Hide log' : 'Show log'}
              </Anchor>
              {showLog && (
                <ScrollArea h={160} type="auto">
                  <Code block style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>
                    {status.log.join('\n')}
                  </Code>
                </ScrollArea>
              )}
            </>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/**
 * The repo's live components connecting, above the canvas. Lines starts the
 * runner, approves it in Kubi and links it to the document by itself, so this
 * only says what is happening; a failure gets a Retry.
 */
function LiveStatusBanner({ design }: { design: KubiDesign }) {
  const runner = useKubiRunner(design.sessionId);
  if (design.guest || !design.ready || !runner || !isKubiConfigured(runner.root)) return null;
  const editor = design.editorRunner;
  const used = !!editor && editor.linked && editor.trusted;
  if ((used && editor.serving) || runner.state === 'off' || runner.state === 'stopped') return null;
  const error =
    design.connectError ??
    (runner.state === 'failed' ? (runner.message ?? 'kubi-connect stopped.') : editor?.error && !used ? editor.error : null);
  const label = error
    ? `Live components could not connect: ${error}`
    : runner.state === 'starting'
      ? 'Starting this repo’s live components — the first start builds kubi-connect…'
      : runner.state === 'login'
        ? 'Connecting this machine to Kubi…'
        : runner.state === 'offline'
          ? (runner.message ?? 'kubi-connect is offline, reconnecting…')
          : used
            ? 'Building the repo’s components…'
            : 'Linking live components to this document…';
  return (
    <div className={classes.banner} data-testid="kubi-live-banner">
      {error ? <IconAlertTriangle size={14} color="var(--mantine-color-red-6)" style={{ flexShrink: 0 }} /> : <Loader size={12} />}
      <Text size="xs" c={error ? 'red' : 'dimmed'} style={{ flex: 1, minWidth: 0 }} truncate="end" title={label}>
        {label}
      </Text>
      {error && (
        <Button size="compact-xs" variant="light" onClick={design.retryConnect}>
          Retry
        </Button>
      )}
    </div>
  );
}
