/**
 * `kubi-embed/1`: the postMessage protocol between the session's design pane
 * and the Kubi editor running inside its iframe.
 *
 * DOM-free on purpose — the server workspace runs this module's spec, and its
 * tsconfig has no DOM lib. The pane (KubiPane.tsx) does the `window` work and
 * calls in here for every decision about what a message may say.
 *
 * Every frame is `{ protocol: 'kubi-embed/1', type, ...fields }`. Both sides
 * check `event.origin` and `event.source` and post only to the other's exact
 * origin; this module checks the payload. Anything malformed, oversized or of an
 * unknown type parses to null and is dropped.
 */
import {
  DESIGN_NAME_MAX,
  KUBI_REQUEST_ID,
  ANNOTATIONS_MAX,
  UNSEEN_DESIGNS_MAX,
  isDesignProjectId,
  isInlinePicture,
  isKubiPageId,
  readDrawn,
  type Annotation,
  type AnnotationDrawn,
  type KubiDesignTarget,
  type KubiSceneInput,
  type SessionMeta,
} from '@lines/shared';
import { parseViewLight, parseViewThings, type KubiViewLight, type KubiViewThing } from './renderView.ts';

export const KUBI_EMBED_PROTOCOL = 'kubi-embed/1';
/** The `embed` query value Kubi keys its embed mode on. */
export const KUBI_EMBED_PARAM = 'lines';

export type KubiMode = 'design' | 'preview';
export type KubiSaveState = 'saving' | 'saved' | 'error';
export type KubiShortcut = 'panels' | 'projects';
export type KubiErrorCode = 'forbidden' | 'not-found' | 'load-failed';
/** Why a document did not load, as `error.reason` says it: no answer in time, no connection, or the API's status. */
export type KubiErrorReason = 'timeout' | 'network' | `http-${number}`;
const KUBI_ERROR_REASON = /^(?:timeout|network|http-[1-5]\d\d)$/;
/** Protocol additions a Kubi announces in `ready.features`. */
export type KubiFeature = 'members' | 'preview' | 'unseen' | 'scene3d' | 'looks' | 'drawing' | 'annotate' | 'working' | 'light';
const KUBI_FEATURES: readonly KubiFeature[] = ['members', 'preview', 'unseen', 'scene3d', 'looks', 'drawing', 'annotate', 'working', 'light'];

/**
 * One email a `members` could not apply: `no-account` (no Kubi account with that verified email
 * yet: retried the next time the owner's pane is ready), `ambiguous`, `forbidden` or `failed`.
 */
export interface KubiMemberFailure {
  email: string;
  code: 'no-account' | 'ambiguous' | 'forbidden' | 'failed';
}
const MEMBER_FAILURE_CODES = new Set<KubiMemberFailure['code']>(['no-account', 'ambiguous', 'forbidden', 'failed']);
/** Most emails one `members` lists on each side (Kubi's own cap). */
export const MAX_MEMBER_EMAILS = 50;

export interface KubiPage {
  id: string;
  name: string;
}

/** One selected canvas layer, as Kubi reports it. */
export interface KubiSelectionItem {
  id: string;
  name: string;
  width: number | null;
  height: number | null;
  /** A thing in a drawing: what it is (`wall`, `box`), and how large, as Kubi writes it: `228 × 95 × 88 cm`. */
  kind?: string;
  size?: string;
  /** The drawing's own layer: things in other drawings may have the same ids. */
  drawing?: string;
}

/** Kubi to Lines. */
export type KubiToLines =
  | {
      type: 'ready';
      projectId: string;
      projectName: string;
      pageId: string;
      pages: KubiPage[];
      mode: KubiMode;
      /**
       * Additions to `kubi-embed/1` this Kubi handles (`members`). Absent from an older Kubi: the
       * pane then skips what needs them rather than waiting on answers that never come.
       */
      features?: KubiFeature[];
    }
  | { type: 'page'; pageId: string }
  | { type: 'pages'; pages: KubiPage[] }
  | { type: 'mode'; mode: KubiMode }
  /** The editor's panels (its chrome, Cmd/Ctrl + `.`) are shown or hidden: after `ready`, and on every change. */
  | { type: 'chrome'; visible: boolean }
  /** A shortcut of Lines' own, pressed with the focus in the canvas: ⌘\ (`panels`) or ⌘B (`projects`). */
  | { type: 'shortcut'; name: KubiShortcut }
  | { type: 'projectName'; projectName: string }
  | { type: 'saveState'; state: KubiSaveState; savedAt?: number }
  | { type: 'signedOut' }
  /** The document did not open. `reason` is absent from an older Kubi, and when it is not one Lines knows. */
  | { type: 'error'; code: KubiErrorCode; reason?: KubiErrorReason }
  /** Kubi sits at `/projects/new` in embed mode, signed in, waiting for `createProject`. */
  | { type: 'needsProject' }
  /** Kubi wants a sign-in token (`auth`): at the start, and when its embed session needs renewing. */
  | { type: 'needsAuth' }
  /** The live catalogue changed: how many islands, how many failed to build. */
  | { type: 'components'; hash: string; count: number; failed: number }
  /**
   * How many root layers the current page holds: after `ready`, and when it
   * crosses zero. An untouched seed frame counts as none. Lines covers an empty
   * canvas with its own empty state.
   */
  | { type: 'content'; pageId: string; layers: number }
  /** What is selected on the canvas, on every change (empty when nothing is). */
  | { type: 'selection'; pageId: string; items: KubiSelectionItem[] }
  /**
   * The editor's view of the repo's runner for this document: linked to it,
   * online, its preview reachable, trusted in this browser, components live.
   */
  | {
      type: 'runnerStatus';
      linked: boolean;
      online: boolean;
      serving: boolean;
      trusted: boolean;
      components: number;
      /** It is online, but not to be reached from this browser: Kubi draws the components as they last looked. */
      elsewhere?: boolean;
      repo?: string;
      error?: string;
    }
  /** These layers of the last `unseen` were on screen long enough to be seen, or are gone. */
  | { type: 'seen'; nodeIds: string[] }
  /** A live component on this page changed since it was last drawn where it runs, or never was. */
  | { type: 'looksWanted'; pageId: string }
  /** The canvas is being drawn on, or no longer. This and the next ones where `ready.features` has `annotate`. */
  | { type: 'annotating'; on: boolean }
  /** One was drawn, or moved. Kubi keeps a new one on the canvas until an `annotations` has it. */
  | { type: 'annotation'; op: 'add' | 'change'; item: AnnotationDrawn }
  | { type: 'annotationRemove'; id: string }
  /** One was picked, or none is; `edit`: to write its comment. */
  | { type: 'annotationPick'; id: string | null; edit?: boolean }
  /** Bring back the last one removed. */
  | { type: 'annotationUndo' }
  /** A close-up of what it is on. */
  | { type: 'annotationPicture'; id: string; picture: string }
  /** The ones of the open page whose frame or layer is not there any more: all of them, on every change. */
  | { type: 'annotationsGone'; ids: string[] }
  /** The user wants a photorealistic picture of this 3D view: the drawing's name, the view as a JPEG, and what is to be seen in it. Only after `offerRender`. */
  | { type: 'renderView'; name: string; picture: ArrayBuffer; things: KubiViewThing[]; light?: KubiViewLight }
  /** The answer to `members`: the emails that could not be added or removed, each with why. */
  | { type: 'membersResult'; ok: boolean; failed: KubiMemberFailure[] }
  /** The one answer to a `createProject`, `renderDesign` or `getCanvas`. `data` is checked by its reader. */
  | { type: 'reply'; requestId: string; ok: boolean; data?: unknown; error?: string };

export interface KubiAnnotations {
  items: (AnnotationDrawn & { n: number; comment: string })[];
  next: number;
  picked: string | null;
  hot: string | null;
  peek: boolean;
}

/** The waiting annotations, or a sent message's in their place, as Kubi draws them in this document. */
export function kubiAnnotations(
  view: { items: Annotation[]; picked: string | null; hot: string | null; peek: { items: Annotation[]; hot: string | null } | null },
  projectId: string,
): KubiAnnotations {
  const shown = view.peek ?? view;
  return {
    items: shown.items.flatMap(({ picture: _picture, projectId: own, ...a }, i) => (own && own !== projectId ? [] : [{ ...a, n: i + 1 }])),
    next: view.items.length + 1,
    picked: view.peek ? null : view.picked,
    hot: shown.hot,
    peek: view.peek !== null,
  };
}

/**
 * The few Lines colours and type settings Kubi's chrome takes on. Values are CSS
 * colour/length/font strings as Lines computed them; Kubi maps each onto its own
 * `--lines-*` custom property (key `surfaceHover` becomes `--lines-surface-hover`).
 */
export interface KubiThemeTokens {
  bg: string;
  surface: string;
  surfaceHover: string;
  text: string;
  dimmed: string;
  border: string;
  accent: string;
  accentText: string;
  fontFamily: string;
  radius: string;
}

/** A spot the user pointed at: px from the top left of `frame`, else of the canvas; metres in a `drawing`. */
export interface KubiSpot {
  at: number[];
  frame?: string;
  drawing?: string;
}

/**
 * One thing the agent is working on (lib/kubiWorking.ts), always something the user pointed at. The same
 * `key` is the same mark from one message to the next.
 */
export type KubiWorkMark = { key: string; drawing?: string } & (
  | {
      /** `pointed`: the agent has not said that it will change it. */
      kind: 'pointed' | 'change' | 'remove';
      nodeId: string;
      spot?: KubiSpot;
    }
  | {
      /** An area the user annotated that is no thing of its own. */
      kind: 'add';
      /** Only on this page. */
      page: string;
      spot: KubiSpot;
      /** The frame it is in. */
      in?: string;
      /** Its top left corner from that frame's, or on the canvas, px; in a drawing the middle of its underside, metres. */
      at: number[];
      size: number[];
    }
);

/** Lines to Kubi. */
export type LinesToKubi =
  | { type: 'theme'; scheme: 'light' | 'dark'; tokens: KubiThemeTokens }
  | { type: 'selectPage'; pageId: string }
  | { type: 'setMode'; mode: KubiMode }
  /**
   * The answer to `needsAuth`: a token from Lines' `kubi` Clerk JWT template, which Kubi's API trades
   * for Kubi's own embed session. `null` when Lines has no sign-in (Kubi then uses its own session),
   * with `error` when it has one but could not mint.
   */
  | { type: 'auth'; token: string | null; error?: string }
  /** Show or hide the editor's panels, as Cmd/Ctrl + `.` does inside it. */
  | { type: 'setChrome'; visible: boolean }
  | { type: 'flush' }
  /** Only at `/projects/new`: create the document, then open it in this frame. */
  | { type: 'createProject'; requestId: string; name: string }
  /** Draw a design with Kubi's own HTML-to-layers pipeline (the agent chat's). */
  | {
      type: 'renderDesign';
      requestId: string;
      name: string;
      html: string;
      css: string;
      width: number;
      target: KubiDesignTarget;
    }
  /** The page outline, selection and tokens, as Kubi's chat agent reads them; with `code`, its generated JSX/CSS too. */
  | { type: 'getCanvas'; requestId: string; nodeIds?: string[]; code?: boolean; depth?: number; query?: string }
  /**
   * A page of the running app as Kubi's extractor captured it (the bridge ran
   * Kubi's capture CLI): imported as layers with the same placement as a design.
   */
  | {
      type: 'importSnapshot';
      requestId: string;
      name: string;
      snapshot: unknown;
      fonts?: Record<string, string>;
      /** Image bytes the CLI read from the app (Kubi's frame cannot fetch another local port). */
      images?: Record<string, string>;
      target: KubiDesignTarget;
    }
  /**
   * Make a 3D scene, or change the objects named in one, in one undo step. Where `ready.features` has
   * `scene3d`. An object's `file` is the `key` of one of `files`. With `drawing` it is a page of its own,
   * and a drawing's things and settings may be named, where `ready.features` has `drawing`. Light, lamps and
   * shades go along where it has `light`.
   */
  | ({
      type: 'editScene';
      requestId: string;
      files?: { key: string; name: string; data: ArrayBuffer; detail?: number }[];
    } & Omit<KubiSceneInput, 'document' | 'plan'>)
  /** Remove layers, in one undo step. */
  | { type: 'deleteLayers'; requestId: string; nodeIds: string[] }
  /** Select and centre these layers (the composer's selection chip). No reply. */
  | { type: 'selectLayers'; nodeIds: string[] }
  /**
   * Every layer the agent drew that the user has not seen (`SessionMeta.unseenDesigns`), where
   * `ready.features` has `unseen`: Kubi points at the ones out of view and answers with `seen`.
   * `watching`: the canvas is on screen with nothing over it, which its frame cannot tell.
   */
  | { type: 'unseen'; nodeIds: string[]; watching: boolean }
  /**
   * What the agent is working on, all of it, where `ready.features` has `working`: Kubi draws it over the
   * canvas and never into the document. `watching` as for `unseen`: nothing moves while nobody looks.
   */
  | { type: 'working'; marks: readonly KubiWorkMark[]; watching: boolean }
  /**
   * What to draw over the canvas, all of it: the open document's annotations with their numbers.
   * `next`: the number a new one gets. `peek`: a sent message's, only to be looked at. The first one
   * makes Kubi offer Annotate, so it goes out after every `ready`, and only for who can send a prompt.
   */
  | ({ type: 'annotations' } & KubiAnnotations)
  /** Start or end drawing on the canvas. */
  | { type: 'annotate'; on: boolean }
  /** Whether a `renderView` would be taken now: Kubi then shows its Render button on a drawing. */
  | { type: 'offerRender'; offered: boolean }
  /** The live components catalogue (the repo's islands). */
  | { type: 'getComponents'; requestId: string; names?: string[] }
  /** Wait until these components built, or the islands rebuilt since `afterHash`. */
  | { type: 'waitForComponents'; requestId: string; names?: string[]; afterHash?: string; timeoutMs?: number }
  /** Read an island instance into native layers as a copy beside it. */
  | { type: 'copyIsland'; requestId: string; nodeId: string; name: string; target?: KubiDesignTarget }
  /** Switch an island instance to a story and/or props. */
  | { type: 'setIslandProps'; requestId: string; nodeId: string; props?: Record<string, unknown>; story?: string }
  /**
   * Save how the live components on this page look, for browsers that cannot run them. Where
   * `ready.features` has `looks`. Answered with how many were `saved`, and `complete: false`
   * when Kubi stopped before all were: for another request, or out of time.
   */
  | { type: 'saveLooks'; requestId: string; pageId: string }
  /** Approve the repo's kubi-connect device login as the signed-in user (the pane's Connect click). */
  | { type: 'approveRunner'; requestId: string; code: string }
  /** The page's top-level frames, or only the ones `nodeIds` are in. Where `ready.features` has `preview`, as the next. */
  | { type: 'listFrames'; requestId: string; nodeIds?: string[] }
  /**
   * Play one frame alone at its own size, to be photographed, with `offset` px of it above the window's
   * top edge. `null` puts the editor back as it was. Answered once the frame has settled.
   */
  | { type: 'showFrame'; requestId: string; nodeId: string | null; offset: number }
  /**
   * Use the user's online runner for `repoRoot` in this document: link it, and
   * with `trust`, trust it in this browser (renders the repo's components live).
   * The user's click in Lines is the gesture. Answered by `runnerStatus`.
   */
  | { type: 'useRunner'; repoRoot: string; trust: boolean }
  /**
   * Only from the owner's pane, only where `ready.features` has `members`: make these emails members
   * of the open document and stop these being members (Full-access guests, see kubiMembers.ts).
   * Answered by `membersResult`.
   */
  | { type: 'members'; projectId: string; add: string[]; remove: string[] };

export type KubiFrame<T> = T & { protocol: typeof KUBI_EMBED_PROTOCOL };

/** A canvas layer id: Kubi's own, with `~` inside component instances. No control characters. */
// eslint-disable-next-line no-control-regex
const LAYER_ID = /^[^\u0000-\u001f\u007f]{1,200}$/;
const isLayerId = (v: unknown): v is string => typeof v === 'string' && LAYER_ID.test(v);
/** Most layers one `selection` names (the chat composer's own cap). */
export const MAX_SELECTION = 20;

function dim(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
}

/** Most pages one message may list. */
export const MAX_PAGES = 500;

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const clean = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.length <= max ? clean : clean.slice(0, max);
}

/** Largest picture of a view, bytes: one at Kubi's own limit of 2048 px is well under it. */
export const MAX_VIEW_BYTES = 8 * 1024 * 1024;

/** A JPEG by its first bytes. */
function jpeg(v: unknown): ArrayBuffer | null {
  if (!(v instanceof ArrayBuffer) || v.byteLength > MAX_VIEW_BYTES) return null;
  const [a, b, c] = new Uint8Array(v);
  return a === 0xff && b === 0xd8 && c === 0xff ? v : null;
}

function pageId(v: unknown): string | null {
  return isKubiPageId(v) ? v : null;
}

function mode(v: unknown): KubiMode | null {
  return v === 'design' || v === 'preview' ? v : null;
}

function pages(v: unknown): KubiPage[] | null {
  if (!Array.isArray(v) || v.length > MAX_PAGES) return null;
  const out: KubiPage[] = [];
  for (const p of v) {
    if (!p || typeof p !== 'object') return null;
    const id = pageId((p as { id?: unknown }).id);
    const name = str((p as { name?: unknown }).name, DESIGN_NAME_MAX);
    if (!id || name === null) return null;
    out.push({ id, name: name || 'Untitled' });
  }
  return out;
}

/**
 * One inbound frame's payload, validated, or null. The caller has already
 * checked the event's origin and source; this checks only what it says.
 */
export function parseKubiMessage(data: unknown): KubiToLines | null {
  if (!data || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  if (m.protocol !== KUBI_EMBED_PROTOCOL) return null;
  switch (m.type) {
    case 'ready': {
      if (!isDesignProjectId(m.projectId)) return null;
      const projectName = str(m.projectName, DESIGN_NAME_MAX);
      const pid = pageId(m.pageId);
      const ps = pages(m.pages);
      const md = mode(m.mode);
      if (projectName === null || !pid || !ps || !md) return null;
      const features = Array.isArray(m.features)
        ? KUBI_FEATURES.filter((f) => (m.features as unknown[]).includes(f))
        : [];
      return {
        type: 'ready',
        projectId: m.projectId,
        projectName: projectName || 'Untitled',
        pageId: pid,
        pages: ps,
        mode: md,
        ...(features.length ? { features } : {}),
      };
    }
    case 'page': {
      const pid = pageId(m.pageId);
      return pid ? { type: 'page', pageId: pid } : null;
    }
    case 'looksWanted': {
      const pid = pageId(m.pageId);
      return pid ? { type: 'looksWanted', pageId: pid } : null;
    }
    case 'renderView': {
      const name = str(m.name, DESIGN_NAME_MAX);
      const picture = jpeg(m.picture);
      const light = parseViewLight(m.light);
      return name && picture ? { type: 'renderView', name, picture, things: parseViewThings(m.things), ...(light ? { light } : {}) } : null;
    }
    case 'pages': {
      const ps = pages(m.pages);
      return ps ? { type: 'pages', pages: ps } : null;
    }
    case 'mode': {
      const md = mode(m.mode);
      return md ? { type: 'mode', mode: md } : null;
    }
    case 'chrome':
      return typeof m.visible === 'boolean' ? { type: 'chrome', visible: m.visible } : null;
    case 'shortcut':
      return m.name === 'panels' || m.name === 'projects' ? { type: 'shortcut', name: m.name } : null;
    case 'projectName': {
      const name = str(m.projectName, DESIGN_NAME_MAX);
      return name === null ? null : { type: 'projectName', projectName: name || 'Untitled' };
    }
    case 'saveState': {
      if (m.state !== 'saving' && m.state !== 'saved' && m.state !== 'error') return null;
      const savedAt = typeof m.savedAt === 'number' && Number.isFinite(m.savedAt) ? m.savedAt : undefined;
      return { type: 'saveState', state: m.state, ...(savedAt !== undefined ? { savedAt } : {}) };
    }
    case 'signedOut':
      return { type: 'signedOut' };
    case 'needsProject':
      return { type: 'needsProject' };
    case 'needsAuth':
      return { type: 'needsAuth' };
    case 'components': {
      const hash = str(m.hash, 200);
      const count = typeof m.count === 'number' && Number.isInteger(m.count) && m.count >= 0 ? m.count : null;
      const failed = typeof m.failed === 'number' && Number.isInteger(m.failed) && m.failed >= 0 ? m.failed : 0;
      return hash !== null && count !== null ? { type: 'components', hash, count, failed } : null;
    }
    case 'content': {
      const pid = pageId(m.pageId);
      const layers = typeof m.layers === 'number' && Number.isInteger(m.layers) && m.layers >= 0 ? m.layers : null;
      return pid && layers !== null ? { type: 'content', pageId: pid, layers } : null;
    }
    case 'runnerStatus': {
      const flags = ['linked', 'online', 'serving', 'trusted'] as const;
      if (flags.some((f) => typeof m[f] !== 'boolean')) return null;
      const components = typeof m.components === 'number' && Number.isInteger(m.components) && m.components >= 0 ? m.components : 0;
      const repo = str(m.repo, 1000);
      const error = str(m.error, 300);
      return {
        type: 'runnerStatus',
        linked: m.linked as boolean,
        online: m.online as boolean,
        serving: m.serving as boolean,
        trusted: m.trusted as boolean,
        components,
        ...(m.elsewhere === true ? { elsewhere: true } : {}),
        ...(repo ? { repo } : {}),
        ...(error ? { error } : {}),
      };
    }
    case 'selection': {
      const pid = pageId(m.pageId);
      if (!pid || !Array.isArray(m.items) || m.items.length > MAX_SELECTION) return null;
      const items: KubiSelectionItem[] = [];
      for (const raw of m.items) {
        const it = raw as Record<string, unknown> | null;
        const id = it && typeof it.id === 'string' && LAYER_ID.test(it.id) ? it.id : null;
        const name = it ? str(it.name, DESIGN_NAME_MAX) : null;
        if (!id || name === null) return null;
        const kind = str(it!.kind, 40);
        const size = str(it!.size, 60);
        const drawing = typeof it!.drawing === 'string' && LAYER_ID.test(it!.drawing) ? it!.drawing : null;
        items.push({ id, name, width: dim(it!.width), height: dim(it!.height), ...(kind ? { kind } : {}), ...(size ? { size } : {}), ...(drawing ? { drawing } : {}) });
      }
      return { type: 'selection', pageId: pid, items };
    }
    case 'seen': {
      const ids = m.nodeIds;
      if (!Array.isArray(ids) || ids.length > UNSEEN_DESIGNS_MAX) return null;
      return ids.every((id): id is string => typeof id === 'string' && LAYER_ID.test(id)) ? { type: 'seen', nodeIds: ids } : null;
    }
    case 'annotating':
      return typeof m.on === 'boolean' ? { type: 'annotating', on: m.on } : null;
    case 'annotation': {
      const item = readDrawn(m.item);
      return item && (m.op === 'add' || m.op === 'change') ? { type: 'annotation', op: m.op, item } : null;
    }
    case 'annotationRemove':
      return isLayerId(m.id) ? { type: 'annotationRemove', id: m.id } : null;
    case 'annotationPick':
      if (m.id === null) return { type: 'annotationPick', id: null };
      return isLayerId(m.id) ? { type: 'annotationPick', id: m.id, ...(m.edit === true ? { edit: true } : {}) } : null;
    case 'annotationUndo':
      return { type: 'annotationUndo' };
    case 'annotationPicture':
      return isLayerId(m.id) && isInlinePicture(m.picture) ? { type: 'annotationPicture', id: m.id, picture: m.picture } : null;
    case 'annotationsGone':
      return Array.isArray(m.ids) && m.ids.length <= ANNOTATIONS_MAX && m.ids.every(isLayerId) ? { type: 'annotationsGone', ids: m.ids } : null;
    case 'reply': {
      if (typeof m.requestId !== 'string' || !KUBI_REQUEST_ID.test(m.requestId) || typeof m.ok !== 'boolean') return null;
      const error = m.ok ? undefined : (str(m.error, 2000) ?? undefined);
      return {
        type: 'reply',
        requestId: m.requestId,
        ok: m.ok,
        ...(m.ok && m.data !== undefined ? { data: m.data } : {}),
        ...(error !== undefined ? { error } : {}),
      };
    }
    case 'membersResult': {
      if (typeof m.ok !== 'boolean' || !Array.isArray(m.failed) || m.failed.length > MAX_MEMBER_EMAILS * 2) return null;
      const failed: KubiMemberFailure[] = [];
      for (const f of m.failed) {
        if (!f || typeof f !== 'object') return null;
        const email = str((f as { email?: unknown }).email, 320);
        const code = (f as { code?: unknown }).code;
        if (!email || !MEMBER_FAILURE_CODES.has(code as KubiMemberFailure['code'])) return null;
        failed.push({ email, code: code as KubiMemberFailure['code'] });
      }
      return { type: 'membersResult', ok: m.ok, failed };
    }
    case 'error':
      return m.code === 'forbidden' || m.code === 'not-found' || m.code === 'load-failed'
        ? {
            type: 'error',
            code: m.code,
            ...(typeof m.reason === 'string' && KUBI_ERROR_REASON.test(m.reason) ? { reason: m.reason as KubiErrorReason } : {}),
          }
        : null;
    default:
      return null;
  }
}

/** A top-level frame, as `listFrames` answers it. Its size is the canvas's; `showFrame` has the final one. */
export interface KubiFrameInfo {
  id: string;
  name: string;
  width: number;
  /** Live components are on it. */
  live: boolean;
  /** Asked for `nodeIds`: the ones it holds. */
  layers: string[];
}

/** What `listFrames` answered, or null when it is not that. */
export function parseKubiFrames(data: unknown): { pageId: string; pageName: string; total: number; frames: KubiFrameInfo[] } | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const pid = pageId(d.pageId);
  if (!pid || !Array.isArray(d.frames)) return null;
  const isId = (v: unknown): v is string => typeof v === 'string' && LAYER_ID.test(v);
  const frames = d.frames.flatMap((raw): KubiFrameInfo[] => {
    const f = (raw ?? {}) as Record<string, unknown>;
    if (!isId(f.id)) return [];
    const layers = Array.isArray(f.layers) ? f.layers.filter(isId) : [];
    return [{ id: f.id, name: str(f.name, DESIGN_NAME_MAX) || 'Frame', width: dim(f.width) ?? 0, live: f.live === true, layers }];
  });
  const total = dim(d.total);
  return { pageId: pid, pageName: str(d.pageName, DESIGN_NAME_MAX) || 'Page', total: Math.max(total ?? 0, frames.length), frames };
}

/** Where `showFrame` put the frame in Kubi's window, how big it is in full, and the live components it is missing. */
export interface KubiShownFrame {
  x: number;
  width: number;
  height: number;
  failed: string[];
}

export function parseShownFrame(data: unknown): KubiShownFrame | null {
  const d = (data ?? {}) as Record<string, unknown>;
  const [x, width, height] = [dim(d.x), dim(d.width), dim(d.height)];
  if (x === null || !width || !height || x < 0 || width < 0 || height < 0) return null;
  const failed = Array.isArray(d.failed) ? d.failed.map((n) => str(n, DESIGN_NAME_MAX)).filter((n): n is string => !!n) : [];
  return { x, width, height, failed };
}

/** An outbound frame, stamped with the protocol. */
export function kubiFrame(msg: LinesToKubi): KubiFrame<LinesToKubi> {
  return { protocol: KUBI_EMBED_PROTOCOL, ...msg };
}

/**
 * Whether a `message` event may be read as Kubi's: from the configured origin
 * exactly, and from the pane's own frame window (compared by identity — any
 * other window on the same origin is not the pane).
 */
export function isFromKubi(
  event: { origin: string; source: unknown },
  kubiOrigin: string,
  frameWindow: unknown,
): boolean {
  return frameWindow != null && event.origin === kubiOrigin && event.source === frameWindow;
}

/**
 * The Kubi origin from config, or null when unset, malformed, not http(s), or
 * the same as Lines' own origin (a same-origin frame with `allow-scripts` and
 * `allow-same-origin` could reach straight into Lines).
 */
export function kubiOrigin(configured: string | undefined, ownOrigin: string): string | null {
  if (!configured) return null;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.origin === ownOrigin ? null : url.origin;
}

/**
 * The iframe's src: Kubi's editor for `projectId`, in embed mode, told which
 * parent to talk to and which colour scheme to paint from its first frame (the
 * full `theme` only arrives after `ready`, which read as a light flash). The
 * editor opens with its panels hidden unless `chrome` asks for them (`&chrome=1`).
 */
export function kubiEmbedSrc(
  origin: string,
  projectId: string,
  parentOrigin: string,
  scheme?: 'light' | 'dark',
  chrome?: boolean,
): string | null {
  if (!isDesignProjectId(projectId)) return null;
  const url = new URL(`/projects/${encodeURIComponent(projectId)}`, origin);
  url.searchParams.set('embed', KUBI_EMBED_PARAM);
  url.searchParams.set('parent', parentOrigin);
  if (scheme) url.searchParams.set('scheme', scheme);
  if (chrome) url.searchParams.set('chrome', '1');
  return url.toString();
}

/** Kubi's empty editor in embed mode, where `createProject` makes the document this frame then opens. */
export function kubiNewDocumentSrc(origin: string, parentOrigin: string, scheme?: 'light' | 'dark', chrome?: boolean): string {
  const url = new URL('/projects/new', origin);
  url.searchParams.set('embed', KUBI_EMBED_PARAM);
  url.searchParams.set('parent', parentOrigin);
  if (scheme) url.searchParams.set('scheme', scheme);
  if (chrome) url.searchParams.set('chrome', '1');
  return url.toString();
}

const CHROME_PREF_KEY = 'lines.kubiChrome';

/** Whether the user last left Kubi's panels shown in the Design pane (they start hidden). */
export function readKubiChromePref(): boolean {
  try {
    return globalThis.localStorage?.getItem(CHROME_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeKubiChromePref(visible: boolean): void {
  try {
    globalThis.localStorage?.setItem(CHROME_PREF_KEY, visible ? '1' : '0');
  } catch {
    /* not remembered: the next pane starts with the panels hidden */
  }
}

/** Cmd (macOS) or Ctrl + `.`: Kubi's own show/hide-panels shortcut, which Lines forwards while the pane is open. */
export function isKubiChromeShortcut(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, mac: boolean): boolean {
  return e.key === '.' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;
}

/** The same document in a full Kubi tab ("Open in Kubi"). */
export function kubiProjectUrl(origin: string, projectId: string): string | null {
  if (!isDesignProjectId(projectId)) return null;
  return new URL(`/projects/${encodeURIComponent(projectId)}`, origin).toString();
}

/**
 * The project id from a pasted Kubi URL (`<origin>/projects/<id>[/page…]`), or
 * null. The URL must be on the configured Kubi origin: a link elsewhere names no
 * document this pane can open.
 */
export function parseKubiProjectUrl(input: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const m = /^\/projects\/([^/]+)(?:\/.*)?$/.exec(url.pathname);
  if (!m) return null;
  let id: string;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return isDesignProjectId(id) ? id : null;
}

/** Mantine variables each theme token is read from, in order of preference. */
const TOKEN_SOURCES: Record<keyof KubiThemeTokens, string[]> = {
  bg: ['--mantine-color-body'],
  surface: ['--mantine-color-default'],
  surfaceHover: ['--mantine-color-default-hover'],
  text: ['--mantine-color-text'],
  dimmed: ['--mantine-color-dimmed'],
  border: ['--mantine-color-default-border'],
  accent: ['--mantine-primary-color-filled'],
  accentText: ['--mantine-primary-color-contrast', '--mantine-color-white'],
  fontFamily: ['--mantine-font-family'],
  radius: ['--mantine-radius-default', '--mantine-radius-sm'],
};

/** A CSS value safe to set as a custom property: no rule, tag or url escapes. */
function cssValue(v: string | undefined): string {
  if (!v) return '';
  const t = v.trim();
  return t.length > 300 || /[<>{};]|url\(|expression\(/i.test(t) ? '' : t;
}

/** The theme tokens from Lines' computed Mantine variables (see readAppTokens). */
export function themeTokensFrom(vars: Record<string, string>): KubiThemeTokens {
  const out = {} as KubiThemeTokens;
  for (const key of Object.keys(TOKEN_SOURCES) as (keyof KubiThemeTokens)[]) {
    out[key] = TOKEN_SOURCES[key].map((n) => cssValue(vars[n])).find(Boolean) ?? '';
  }
  return out;
}

/**
 * Whether the session offers the Design pane. Not without a configured Kubi
 * origin (see {@link kubiOrigin}), not on a phone (no room for a split), and not
 * where the session cannot be managed: read-only sessions, and every guest
 * short of Full access. `canManage` is the `manageSessions` cap, which only the
 * Full preset carries, so a Full guest qualifies: their pane opens the owner's
 * document, which the owner's pane made them a member of (kubiMembers.ts).
 */
export function designPaneAvailable(gate: { kubiOrigin: string | null; isPhone: boolean; canManage: boolean }): boolean {
  return gate.kubiOrigin !== null && !gate.isPhone && gate.canManage;
}

/**
 * Whether the header offers the Design button, where the pane is available at
 * all: the session has a document, or is designing (Plan's Design mode). An
 * agent's design call opens the pane without it.
 */
export function showsDesignToggle(session: Pick<SessionMeta, 'design' | 'permissionMode' | 'planDesign'>): boolean {
  return !!session.design || (session.permissionMode === 'plan' && !!session.planDesign);
}

/**
 * Whether the session offers pictures of its designs, for a screen the pane does
 * not work on: a phone, or anything else driven by a finger, which covers a phone
 * turned on its side (wider than `isPhone` goes). Needs a linked document to take
 * them of, and is the owner's alone. Whether the machine can take any is its own
 * question (`BridgeInfo.designPreviews`).
 */
export function designPreviewAvailable(gate: {
  kubiOrigin: string | null;
  isPhone: boolean;
  coarse: boolean;
  linked: boolean;
  owner: boolean;
}): boolean {
  return gate.kubiOrigin !== null && gate.linked && gate.owner && (gate.isPhone || gate.coarse);
}
