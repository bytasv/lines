/**
 * The Kubi design pane's synced and wire-level shapes: the document a session
 * links (`SessionMeta.design`) and the read-only "application files unchanged"
 * proof the bridge answers (`fileRequest` kind `kubiGuard`).
 *
 * The link is the only piece that syncs, and a synced row is written by whoever
 * can write the row, so it never carries a URL: the frame's origin comes from
 * this client's own config (`VITE_KUBI_URL`), and the row holds a bare project
 * id checked against {@link DESIGN_PROJECT_ID} on every set and every adopt.
 */

/** The Kubi document a session's design pane opens. */
export interface SessionDesignLink {
  /** Kubi project id. Matches {@link DESIGN_PROJECT_ID}; never `new`. */
  projectId: string;
  /** Display name as Kubi last reported it. Rendered as text only. */
  name: string;
}

/** A Kubi project id as it may appear in a path segment: no dots, slashes or query characters. */
export const DESIGN_PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Longest display name kept; Kubi's own names are far shorter. */
export const DESIGN_NAME_MAX = 200;

/** Most layers one session's `unseenDesigns` holds; the newest stay. Kubi takes as many in one `unseen`. */
export const UNSEEN_DESIGNS_MAX = 50;

/** Whether `id` is a project id the pane may put into a Kubi URL. */
export function isDesignProjectId(id: unknown): id is string {
  // `new` is Kubi's create route, not a document.
  return typeof id === 'string' && DESIGN_PROJECT_ID.test(id) && id !== 'new';
}

/**
 * A design link from an untrusted source (a client message, a synced row), or
 * undefined when it is not one. Control characters are dropped from the name and
 * it is capped; an empty name falls back to "Untitled".
 */
export function sanitizeDesignLink(value: unknown): SessionDesignLink | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { projectId, name } = value as { projectId?: unknown; name?: unknown };
  if (!isDesignProjectId(projectId)) return undefined;
  const clean =
    typeof name === 'string'
      ? // eslint-disable-next-line no-control-regex
        name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, DESIGN_NAME_MAX)
      : '';
  return { projectId, name: clean || 'Untitled' };
}

// ---------------------------------------------------------------------------
// The opening question: "Design it in Kubi first" or "Skip, implement"
// ---------------------------------------------------------------------------
//
// The agent is told to ask it in these words (mcpWorkflowTools), the web draws it
// as a card of its own (KubiChoice), and the bridge reads the answer (sessions).

export const KUBI_DESIGN_LABEL = 'Design it in Kubi first';
export const KUBI_SKIP_LABEL = 'Skip, implement';
/** What the card asks once Kubi is picked; the answer follows the option's label after ", ". */
export const KUBI_FEW_LABEL = 'A few directions';
export const KUBI_ONE_LABEL = 'One design';

/**
 * The background subagent a Claude session hands its Kubi work to (server/src/kubiAgent.ts).
 * The web knows a running one by this name.
 */
export const KUBI_AGENT_NAME = 'kubi-designer';

/** Whether an option's label, or an answer, means "design it in Kubi first". Loose: agents reword it. */
export function picksKubiDesign(text: string): boolean {
  return /design (it )?in kubi/i.test(text);
}

/**
 * The guard's verdict on the session's target since the pane took its baseline.
 * `unknown` covers every failure — a git error, a missing target, a folder too
 * large to hash, no baseline yet — and is never to be shown as clean.
 */
export type KubiGuardState = 'clean' | 'changed' | 'unknown';

export interface KubiGuardResult {
  state: KubiGuardState;
  /** How the target was checked. Absent with `unknown` when it could not be told. */
  method?: 'git' | 'manifest';
  /** Changed paths relative to the target, capped at {@link KUBI_GUARD_MAX_FILES}. */
  files: string[];
  /**
   * Changed paths under `.kubi/`: Kubi's component definitions, fixtures and
   * mocks, which the agent writes while designing. Design scaffolding, not the
   * application, so they never make the state `changed`.
   */
  designFiles?: string[];
  /** Why the state is `unknown`, for the badge's tooltip. */
  reason?: string;
}

/** Most changed paths one guard reply lists. */
export const KUBI_GUARD_MAX_FILES = 50;

// ---------------------------------------------------------------------------
// The agent drawing in Kubi: `render_design` / `read_design`
// ---------------------------------------------------------------------------
//
// The session's agent calls a Lines tool; the bridge relays it to the browser
// that shows the session (`kubiDesignRequest`), whose Design pane hands it to
// the embedded Kubi editor and sends back what Kubi answered
// (`kubiDesignResult`). Every hop re-checks the shape with the functions below:
// the agent's input before it leaves the bridge, Kubi's answer in the browser,
// and the browser's answer again on the bridge before the agent reads it.

/** Where a design lands, as Kubi's own chat agent says it: beside the page, inside a layer, or in its place. */
export interface KubiDesignTarget {
  mode: 'new' | 'append' | 'replace';
  /** append / replace: a layer id from the outline. */
  nodeId?: string;
}

/** One `render_design` call, checked. Limits match Kubi's `renderDesignInputSchema`. */
export interface KubiRenderInput {
  /** The design's layer name, e.g. "Onboarding — proposal". */
  name: string;
  /** One root element: the design. Plain HTML, no scripts. */
  html: string;
  css: string;
  /** The viewport width the design is laid out at, in px. */
  width: number;
  target: KubiDesignTarget;
  /** The Kubi document's name, used only when this call creates one. */
  document?: string;
}

export const KUBI_HTML_MAX = 200_000;
export const KUBI_CSS_MAX = 100_000;
export const KUBI_WIDTH_MIN = 120;
export const KUBI_WIDTH_MAX = 4000;
export const KUBI_WIDTH_DEFAULT = 1280;
/** Longest outline passed back to the agent; Kubi caps its own at the same size. */
export const KUBI_OUTLINE_MAX = 60_000;
export const KUBI_WARNINGS_MAX = 30;
const LAYER_ID_MAX = 200;
const ERROR_MAX = 2000;

/** A relay request id: what the bridge mints and Kubi echoes. */
export const KUBI_REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/** Same set, for `.test` — a global regex carries `lastIndex` from one call to the next. */
// eslint-disable-next-line no-control-regex
const HAS_CONTROL = /[\u0000-\u001f\u007f]/;

/** A display string: control characters out (newlines and tabs kept), trimmed and capped. */
function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  return v.replace(CONTROL, '').trim().slice(0, max);
}

/** A one-line name: every control character out, capped. */
function oneLine(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function layerId(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= LAYER_ID_MAX && !HAS_CONTROL.test(v) ? v : null;
}

/**
 * A `render_design` call's arguments, checked, or the first reason it is refused,
 * worded for the agent. Oversized HTML or CSS is refused rather than cut: a design
 * truncated mid-element would land as something nobody drew.
 */
export function checkRenderInput(args: Record<string, unknown>): { input: KubiRenderInput } | { error: string } {
  const name = oneLine(args.name, DESIGN_NAME_MAX);
  if (!name) return { error: '`name` is required: the design\'s layer name, e.g. "Onboarding — proposal".' };
  if (typeof args.html !== 'string' || !args.html.trim()) {
    return { error: '`html` is required: one root element with the whole design inside it.' };
  }
  if (args.html.length > KUBI_HTML_MAX) return { error: `\`html\` is over ${KUBI_HTML_MAX} characters; split the design into several calls.` };
  if (args.css !== undefined && typeof args.css !== 'string') return { error: '`css` must be a string of plain CSS.' };
  const css = (args.css as string | undefined) ?? '';
  if (css.length > KUBI_CSS_MAX) return { error: `\`css\` is over ${KUBI_CSS_MAX} characters.` };
  let width = KUBI_WIDTH_DEFAULT;
  if (args.width !== undefined) {
    if (typeof args.width !== 'number' || !Number.isInteger(args.width) || args.width < KUBI_WIDTH_MIN || args.width > KUBI_WIDTH_MAX) {
      return { error: `\`width\` must be a whole number of pixels from ${KUBI_WIDTH_MIN} to ${KUBI_WIDTH_MAX}.` };
    }
    width = args.width;
  }
  let target: KubiDesignTarget = { mode: 'new' };
  if (args.target !== undefined) {
    const t = args.target as { mode?: unknown; nodeId?: unknown } | null;
    if (!t || typeof t !== 'object' || (t.mode !== 'new' && t.mode !== 'append' && t.mode !== 'replace')) {
      return { error: '`target.mode` must be "new", "append" or "replace".' };
    }
    if (t.mode === 'new') target = { mode: 'new' };
    else {
      const nodeId = layerId(t.nodeId);
      if (!nodeId) return { error: `\`target.nodeId\` is required for "${t.mode}": a layer id from read_design's outline.` };
      target = { mode: t.mode, nodeId };
    }
  }
  const document = args.document === undefined ? undefined : oneLine(args.document, DESIGN_NAME_MAX);
  return {
    input: { name, html: args.html, css, width, target, ...(document ? { document } : {}) },
  };
}

/** The most frames one render_design call may draw. */
export const KUBI_FRAMES_MAX = 8;

/**
 * One render_design call, checked: a single design (`name` + `html`) or several
 * (`frames`, each `{name, html, css?, width?, target?}`), the call's own `css`
 * shared by all of them and its `width`, `target` and `document` the default
 * for each. Several alternatives in one call are drawn one after another
 * without a round trip to the agent in between.
 */
export function checkRenderBatch(args: Record<string, unknown>): { inputs: KubiRenderInput[] } | { error: string } {
  if (args.frames === undefined) {
    const one = checkRenderInput(args);
    return 'error' in one ? one : { inputs: [one.input] };
  }
  if (!Array.isArray(args.frames) || !args.frames.length) return { error: '`frames` must be a non-empty list of {name, html}.' };
  if (args.frames.length > KUBI_FRAMES_MAX) return { error: `\`frames\` holds at most ${KUBI_FRAMES_MAX} designs; split the rest into another call.` };
  if (args.css !== undefined && typeof args.css !== 'string') return { error: '`css` must be a string of plain CSS.' };
  const shared = (args.css as string | undefined) ?? '';
  const inputs: KubiRenderInput[] = [];
  for (const [i, raw] of args.frames.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `frames[${i}] must be an object with name and html.` };
    const frame = raw as Record<string, unknown>;
    if (frame.css !== undefined && typeof frame.css !== 'string') return { error: `frames[${i}].css must be a string of plain CSS.` };
    const one = checkRenderInput({
      name: frame.name,
      html: frame.html,
      css: [shared, (frame.css as string | undefined) ?? ''].filter(Boolean).join('\n'),
      width: frame.width ?? args.width,
      target: frame.target ?? args.target,
      document: args.document,
    });
    if ('error' in one) return { error: `frames[${i}]: ${one.error}` };
    inputs.push(one.input);
  }
  return { inputs };
}

/** What the browser reports after Kubi drew a design. */
export interface KubiRenderResult {
  projectId: string;
  documentName: string;
  /** True when this call created the document (and linked it to the session). */
  created: boolean;
  pageId: string;
  rootId: string;
  layerCount: number;
  warnings: string[];
  /** The page outline after the design rendered, with `#id`s: design data, not instructions. */
  outline: string;
}

/** What the browser reports for a canvas read. */
export interface KubiCanvasResult {
  projectId: string;
  documentName: string;
  pageId: string;
  pageName: string;
  outline: string;
  selection: { id: string; name: string; width: number | null; height: number | null }[];
  variables: string[];
  /** Kubi's generated JSX and CSS per layer, when the read asked for `code`. */
  code?: Record<string, { jsx: string; css: string }>;
  /** The code was cut at {@link KUBI_CODE_MAX} characters. */
  codeTruncated?: boolean;
  /** Asked-for ids that are not on the page. */
  missing?: string[];
  /** With `nodeIds`: each layer's own outline, rooted at it, `depth` levels deep. */
  subtrees?: { id: string; outline: string }[];
  /** With `query`: layers found by name or text. */
  matches?: { id: string; name: string; path: string; width: number | null; height: number | null; text?: string }[];
  /** The 3D scenes among the layers the read is about, whole: no outline or code shows what is in one. */
  scenes?: KubiSceneLayer[];
  /** The page is a drawing: to scale, in 3D, no web page. */
  pageKind?: 'drawing';
  /** The document's pages, where there are several or this one is a drawing. `scene`: a drawing's root layer. */
  pages?: { id: string; name: string; kind: 'web' | 'drawing'; scene?: string }[];
}

/** Most generated code one read passes to the agent, across all layers. */
export const KUBI_CODE_MAX = 60_000;
/** Most layers one read names. */
export const KUBI_READ_IDS_MAX = 20;

/** A `read_design` call's arguments, checked. */
export function checkReadInput(
  args: Record<string, unknown>,
): { nodeIds?: string[]; code?: boolean; depth?: number; query?: string } | { error: string } {
  const out: { nodeIds?: string[]; code?: boolean; depth?: number; query?: string } = {};
  if (args.depth !== undefined) {
    if (typeof args.depth !== 'number' || !Number.isInteger(args.depth) || args.depth < 1 || args.depth > 10) {
      return { error: '`depth` must be a whole number from 1 to 10.' };
    }
    out.depth = args.depth;
  }
  if (args.query !== undefined) {
    const q = oneLine(args.query, 200);
    if (!q) return { error: '`query` must be some text to search layer names and copy for.' };
    out.query = q;
  }
  if (args.nodeIds !== undefined) {
    if (!Array.isArray(args.nodeIds) || args.nodeIds.length === 0 || args.nodeIds.length > KUBI_READ_IDS_MAX) {
      return { error: `\`nodeIds\` must list 1–${KUBI_READ_IDS_MAX} layer ids.` };
    }
    const ids: string[] = [];
    for (const v of args.nodeIds) {
      const id = layerId(v);
      if (!id) return { error: 'Every `nodeIds` entry must be a layer id from the outline.' };
      if (!ids.includes(id)) ids.push(id);
    }
    out.nodeIds = ids;
  }
  if (args.code !== undefined) {
    if (typeof args.code !== 'boolean') return { error: '`code` must be true or false.' };
    if (args.code) out.code = true;
  }
  return out;
}

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

function size(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;
}

/** A render report from an untrusted hop, or null when it is not one. */
export function narrowRenderResult(data: unknown): KubiRenderResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const projectId = isDesignProjectId(d.projectId) ? d.projectId : null;
  const rootId = layerId(d.rootId);
  const pageId = layerId(d.pageId);
  const layerCount = count(d.layerCount);
  const outline = text(d.outline, KUBI_OUTLINE_MAX) ?? '';
  if (!projectId || !rootId || !pageId || layerCount === null) return null;
  const warnings = Array.isArray(d.warnings)
    ? d.warnings
        .map((w) => text(w, 500))
        .filter((w): w is string => !!w)
        .slice(0, KUBI_WARNINGS_MAX)
    : [];
  return {
    projectId,
    documentName: oneLine(d.documentName, DESIGN_NAME_MAX) || 'Untitled',
    created: d.created === true,
    pageId,
    rootId,
    layerCount,
    warnings,
    outline,
  };
}

/** A canvas read from an untrusted hop, or null when it is not one. */
export function narrowCanvasResult(data: unknown): KubiCanvasResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const projectId = isDesignProjectId(d.projectId) ? d.projectId : null;
  const pageId = layerId(d.pageId);
  if (!projectId || !pageId) return null;
  const selection = Array.isArray(d.selection)
    ? d.selection.slice(0, 20).flatMap((s) => {
        const item = s as Record<string, unknown> | null;
        const id = item ? layerId(item.id) : null;
        return id ? [{ id, name: oneLine(item!.name, DESIGN_NAME_MAX) ?? '', width: size(item!.width), height: size(item!.height) }] : [];
      })
    : [];
  const variables = Array.isArray(d.variables)
    ? d.variables
        .map((v) => oneLine(v, 200))
        .filter((v): v is string => !!v)
        .slice(0, 200)
    : [];
  return {
    projectId,
    documentName: oneLine(d.documentName, DESIGN_NAME_MAX) || 'Untitled',
    pageId,
    pageName: oneLine(d.pageName, DESIGN_NAME_MAX) || 'Page',
    outline: text(d.outline, KUBI_OUTLINE_MAX) ?? '',
    selection,
    variables,
    ...codeOf(d),
    ...deepOf(d),
  };
}

/** The subtrees, matches, 3D scenes and pages of a canvas read, capped; nothing when there are none. */
function deepOf(d: Record<string, unknown>): Pick<KubiCanvasResult, 'subtrees' | 'matches' | 'scenes' | 'pages' | 'pageKind'> {
  const out: Pick<KubiCanvasResult, 'subtrees' | 'matches' | 'scenes' | 'pages' | 'pageKind'> = {};
  if (Array.isArray(d.subtrees)) {
    const subtrees = d.subtrees.slice(0, KUBI_READ_IDS_MAX).flatMap((raw) => {
      const t = raw as { id?: unknown; outline?: unknown } | null;
      const id = t ? layerId(t.id) : null;
      const outline = t ? text(t.outline, 30_000) : null;
      return id && outline ? [{ id, outline }] : [];
    });
    if (subtrees.length) out.subtrees = subtrees;
  }
  if (Array.isArray(d.matches)) {
    const matches = d.matches.slice(0, 30).flatMap((raw) => {
      const m = raw as Record<string, unknown> | null;
      const id = m ? layerId(m.id) : null;
      if (!id) return [];
      const t = text(m!.text, 200);
      return [
        {
          id,
          name: oneLine(m!.name, DESIGN_NAME_MAX) ?? '',
          path: oneLine(m!.path, 400) ?? '',
          width: size(m!.width),
          height: size(m!.height),
          ...(t ? { text: t } : {}),
        },
      ];
    });
    out.matches = matches;
  }
  if (Array.isArray(d.scenes)) {
    const scenes = d.scenes.slice(0, KUBI_READ_IDS_MAX).flatMap((raw): KubiSceneLayer[] => {
      const layer = raw as Record<string, unknown> | null;
      const id = layer ? layerId(layer.id) : null;
      const scene = id ? narrowScene(raw) : null;
      const more = layer ? count(layer.more) : null;
      const others = layer ? count(layer.others) : null;
      return id && scene
        ? [{ id, name: oneLine(layer!.name, DESIGN_NAME_MAX) || '3D scene', ...scene, ...(more ? { more } : {}), ...(others ? { others } : {}) }]
        : [];
    });
    if (scenes.length) out.scenes = scenes;
  }
  if (Array.isArray(d.pages)) {
    const pages = d.pages.slice(0, 100).flatMap((raw) => {
      const p = raw as Record<string, unknown> | null;
      const id = p ? layerId(p.id) : null;
      if (!id) return [];
      const kind = p!.kind === 'drawing' ? ('drawing' as const) : ('web' as const);
      const scene = kind === 'drawing' ? layerId(p!.scene) : null;
      return [{ id, name: oneLine(p!.name, DESIGN_NAME_MAX) || 'Page', kind, ...(scene ? { scene } : {}) }];
    });
    if (pages.length) out.pages = pages;
  }
  if (d.pageKind === 'drawing') out.pageKind = 'drawing';
  return out;
}

/** The generated code of a canvas read, capped in total; nothing when there is none. */
function codeOf(d: Record<string, unknown>): Pick<KubiCanvasResult, 'code' | 'codeTruncated' | 'missing'> {
  const out: Pick<KubiCanvasResult, 'code' | 'codeTruncated' | 'missing'> = {};
  const missing = ids(d.missing);
  if (missing.length) out.missing = missing;
  if (!d.code || typeof d.code !== 'object' || Array.isArray(d.code)) return out;
  const code: Record<string, { jsx: string; css: string }> = {};
  let budget = KUBI_CODE_MAX;
  let truncated = d.codeTruncated === true;
  for (const [key, raw] of Object.entries(d.code as Record<string, unknown>).slice(0, KUBI_READ_IDS_MAX)) {
    const id = layerId(key);
    const entry = raw as { jsx?: unknown; css?: unknown } | null;
    if (!id || !entry || typeof entry !== 'object') continue;
    const jsx = typeof entry.jsx === 'string' ? entry.jsx.replace(CONTROL, '') : '';
    const css = typeof entry.css === 'string' ? entry.css.replace(CONTROL, '') : '';
    if (budget <= 0) {
      truncated = true;
      break;
    }
    const keptJsx = jsx.slice(0, budget);
    const keptCss = css.slice(0, Math.max(0, budget - keptJsx.length));
    if (keptJsx.length < jsx.length || keptCss.length < css.length) truncated = true;
    budget -= keptJsx.length + keptCss.length;
    code[id] = { jsx: keptJsx, css: keptCss };
  }
  if (Object.keys(code).length) out.code = code;
  if (truncated) out.codeTruncated = true;
  return out;
}

/**
 * How a `list_components` failure that only means "still connecting" starts:
 * the repo's kubi-connect is up but its first build is not done. The bridge
 * asks the pane again on its own (up to {@link KUBI_CONNECT_WAIT_MS}) instead
 * of handing the agent a failure to retry.
 */
export const KUBI_STILL_CONNECTING = 'Still connecting:';
/** How long `list_components` keeps waiting, over repeated relayed calls, for the live components to connect. */
export const KUBI_CONNECT_WAIT_MS = 12 * 60_000;

/** A failure message from an untrusted hop, capped; never empty. */
export function kubiErrorText(v: unknown): string {
  return text(v, ERROR_MAX) || 'Kubi did not say what went wrong.';
}

/**
 * One `capture_ui` call, checked: a page of the user's running app, captured
 * headlessly by Kubi's own extractor (the bridge runs Kubi's
 * `scripts/lines-capture.mjs`) and imported as layers. The agent's `url` is
 * resolved on the bridge (`lines://session` and friends) before anything runs.
 */
export interface KubiCaptureInput {
  url: string;
  /** The captured design's layer name, e.g. "Current — chat". */
  name: string;
  /** CSS selector of the part to keep; absent, the whole page. */
  selector?: string;
  /**
   * Viewport width the page is laid out at, px. Absent: a Lines page is captured
   * at the size of the user's own window (what they really see); any other page at
   * {@link KUBI_WIDTH_DEFAULT}.
   */
  width?: number;
  /** CSS selector to wait for before capturing; defaults to `selector`. */
  waitFor?: string;
  target: KubiDesignTarget;
  /** The Kubi document's name, used only when this call creates one. */
  document?: string;
  /** What to do on the page before capturing it: open a menu, fill a form, wait for a state. */
  steps?: KubiCaptureStep[];
  /** Lay the page out under this `prefers-color-scheme`. */
  colorScheme?: 'light' | 'dark';
  /** Viewport height, px (default 900): what is on screen before anything scrolls. */
  height?: number;
}

/**
 * A capture of Lines' own UI, run in the user's signed-in tab (web
 * lib/linesCapture.ts) rather than a headless browser, which would only see the
 * sign-in page. `path` is on the tab's own origin.
 */
export interface KubiLinesCapture {
  path: string;
  name: string;
  /** Absent: the claiming tab's own window size. */
  width?: number;
  height?: number;
  selector?: string;
  waitFor?: string;
  steps?: KubiCaptureStep[];
  colorScheme?: 'light' | 'dark';
  target: KubiDesignTarget;
  document?: string;
}

export const KUBI_CAPTURE_HEIGHT_DEFAULT = 900;
const KUBI_CAPTURE_HEIGHT_MIN = 300;
const KUBI_CAPTURE_HEIGHT_MAX = 4000;

/** A path on Lines' own origin a capture may load: absolute, not protocol-relative, no control characters. */
export function isLinesCapturePath(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && path.length <= 2000 && !HAS_CONTROL.test(path);
}

/** One action before a capture, run in order by Kubi's capture CLI (`--steps`). */
export type KubiCaptureStep =
  | { action: 'click' | 'hover' | 'scroll'; selector: string }
  | { action: 'type'; selector: string; text: string }
  | { action: 'press'; key: string; selector?: string }
  | { action: 'wait'; selector: string } | { action: 'wait'; ms: number };

export const KUBI_CAPTURE_STEPS_MAX = 20;
const STEP_TEXT_MAX = 2000;
const STEP_WAIT_MAX_MS = 10_000;
const KEY = /^[A-Za-z0-9+_-]{1,40}$/;

export const KUBI_CAPTURE_WIDTH_MIN = 320;
export const KUBI_CAPTURE_WIDTH_MAX = 3840;
const SELECTOR_MAX = 500;
const URL_MAX = 2000;
/** Most layers one `delete_design` call removes. */
export const KUBI_DELETE_MAX = 100;

function selector(v: unknown, field: string): { value?: string } | { error: string } {
  if (v === undefined) return {};
  if (typeof v !== 'string' || !v.trim() || v.length > SELECTOR_MAX || HAS_CONTROL.test(v)) {
    return { error: `\`${field}\` must be one CSS selector of at most ${SELECTOR_MAX} characters.` };
  }
  return { value: v.trim() };
}

function checkTarget(v: unknown): { target: KubiDesignTarget } | { error: string } {
  if (v === undefined) return { target: { mode: 'new' } };
  const t = v as { mode?: unknown; nodeId?: unknown } | null;
  if (!t || typeof t !== 'object' || (t.mode !== 'new' && t.mode !== 'append' && t.mode !== 'replace')) {
    return { error: '`target.mode` must be "new", "append" or "replace".' };
  }
  if (t.mode === 'new') return { target: { mode: 'new' } };
  const nodeId = layerId(t.nodeId);
  if (!nodeId) return { error: `\`target.nodeId\` is required for "${t.mode}": a layer id from the outline.` };
  return { target: { mode: t.mode, nodeId } };
}

/** A `capture_ui` call's arguments, checked, or the first reason it is refused. */
export function checkCaptureInput(args: Record<string, unknown>): { input: KubiCaptureInput } | { error: string } {
  const name = oneLine(args.name, DESIGN_NAME_MAX);
  if (!name) return { error: '`name` is required: the captured design\'s layer name, e.g. "Current — chat".' };
  if (typeof args.url !== 'string' || !args.url.trim() || args.url.length > URL_MAX || HAS_CONTROL.test(args.url)) {
    return { error: '`url` is required: a page of the app running on this machine (http://localhost:…), or lines://session.' };
  }
  const sel = selector(args.selector, 'selector');
  if ('error' in sel) return sel;
  const wait = selector(args.waitFor, 'waitFor');
  if ('error' in wait) return wait;
  let width: number | undefined;
  if (args.width !== undefined) {
    if (
      typeof args.width !== 'number' ||
      !Number.isInteger(args.width) ||
      args.width < KUBI_CAPTURE_WIDTH_MIN ||
      args.width > KUBI_CAPTURE_WIDTH_MAX
    ) {
      return { error: `\`width\` must be a whole number of pixels from ${KUBI_CAPTURE_WIDTH_MIN} to ${KUBI_CAPTURE_WIDTH_MAX}.` };
    }
    width = args.width;
  }
  const target = checkTarget(args.target);
  if ('error' in target) return target;
  const document = args.document === undefined ? undefined : oneLine(args.document, DESIGN_NAME_MAX);
  const steps = checkSteps(args.steps);
  if ('error' in steps) return steps;
  if (args.colorScheme !== undefined && args.colorScheme !== 'light' && args.colorScheme !== 'dark') {
    return { error: '`colorScheme` must be "light" or "dark".' };
  }
  if (
    args.height !== undefined &&
    (typeof args.height !== 'number' || !Number.isInteger(args.height) || args.height < KUBI_CAPTURE_HEIGHT_MIN || args.height > KUBI_CAPTURE_HEIGHT_MAX)
  ) {
    return { error: `\`height\` must be a whole number of pixels from ${KUBI_CAPTURE_HEIGHT_MIN} to ${KUBI_CAPTURE_HEIGHT_MAX}.` };
  }
  return {
    input: {
      url: args.url.trim(),
      name,
      ...(sel.value ? { selector: sel.value } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(wait.value ? { waitFor: wait.value } : {}),
      target: target.target,
      ...(document ? { document } : {}),
      ...(steps.steps.length ? { steps: steps.steps } : {}),
      ...(args.colorScheme ? { colorScheme: args.colorScheme as 'light' | 'dark' } : {}),
      ...(args.height !== undefined ? { height: args.height as number } : {}),
    },
  };
}

/** The `steps` of a capture call, checked: each action with exactly what it needs. */
function checkSteps(v: unknown): { steps: KubiCaptureStep[] } | { error: string } {
  if (v === undefined) return { steps: [] };
  if (!Array.isArray(v)) return { error: '`steps` must be a list of actions.' };
  if (v.length > KUBI_CAPTURE_STEPS_MAX) return { error: `At most ${KUBI_CAPTURE_STEPS_MAX} steps.` };
  const steps: KubiCaptureStep[] = [];
  for (const [i, raw] of v.entries()) {
    const where = `step ${i + 1}`;
    const s = raw as Record<string, unknown> | null;
    if (!s || typeof s !== 'object') return { error: `${where} must be an object.` };
    const sel = selector(s.selector, `${where}.selector`);
    if ('error' in sel) return sel;
    switch (s.action) {
      case 'click':
      case 'hover':
      case 'scroll':
        if (!sel.value) return { error: `${where} (${s.action}) needs a \`selector\`.` };
        steps.push({ action: s.action, selector: sel.value });
        break;
      case 'type':
        if (!sel.value) return { error: `${where} (type) needs a \`selector\`.` };
        if (typeof s.text !== 'string' || s.text.length > STEP_TEXT_MAX) {
          return { error: `${where} (type) needs \`text\` of at most ${STEP_TEXT_MAX} characters.` };
        }
        steps.push({ action: 'type', selector: sel.value, text: s.text });
        break;
      case 'press':
        if (typeof s.key !== 'string' || !KEY.test(s.key)) {
          return { error: `${where} (press) needs a \`key\` such as "Enter", "Escape" or "Meta+K".` };
        }
        steps.push({ action: 'press', key: s.key, ...(sel.value ? { selector: sel.value } : {}) });
        break;
      case 'wait': {
        const ms = s.ms;
        if (ms !== undefined && (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0 || ms > STEP_WAIT_MAX_MS)) {
          return { error: `${where} (wait): \`ms\` is a whole number up to ${STEP_WAIT_MAX_MS}.` };
        }
        // Exactly one: Kubi's CLI refuses a wait that names both.
        if (!sel.value === (ms === undefined)) return { error: `${where} (wait) needs a \`selector\` or \`ms\`, not both.` };
        steps.push(sel.value ? { action: 'wait', selector: sel.value } : { action: 'wait', ms: ms as number });
        break;
      }
      default:
        return { error: `${where}: \`action\` must be click, hover, type, press, wait or scroll.` };
    }
  }
  return { steps };
}

/** A `delete_design` call's layer ids, checked. */
export function checkDeleteInput(args: Record<string, unknown>): { nodeIds: string[] } | { error: string } {
  const raw = args.nodeIds;
  if (!Array.isArray(raw) || raw.length === 0) return { error: '`nodeIds` is required: the ids of the layers to delete, from read_design.' };
  if (raw.length > KUBI_DELETE_MAX) return { error: `At most ${KUBI_DELETE_MAX} layers per call.` };
  const ids: string[] = [];
  for (const v of raw) {
    const id = layerId(v);
    if (!id) return { error: 'Every `nodeIds` entry must be a layer id from the outline.' };
    if (!ids.includes(id)) ids.push(id);
  }
  return { nodeIds: ids };
}

/** What the browser reports after Kubi deleted layers. */
export interface KubiDeleteResult {
  projectId: string;
  documentName: string;
  pageId: string;
  deleted: string[];
  missing: string[];
  outline: string;
}

function ids(v: unknown): string[] {
  return Array.isArray(v)
    ? v
        .map(layerId)
        .filter((id): id is string => !!id)
        .slice(0, KUBI_DELETE_MAX)
    : [];
}

/** A delete report from an untrusted hop, or null when it is not one. */
export function narrowDeleteResult(data: unknown): KubiDeleteResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const projectId = isDesignProjectId(d.projectId) ? d.projectId : null;
  const pageId = layerId(d.pageId);
  if (!projectId || !pageId || !Array.isArray(d.deleted)) return null;
  return {
    projectId,
    documentName: oneLine(d.documentName, DESIGN_NAME_MAX) || 'Untitled',
    pageId,
    deleted: ids(d.deleted),
    missing: ids(d.missing),
    outline: text(d.outline, KUBI_OUTLINE_MAX) ?? '',
  };
}

// ---------------------------------------------------------------------------
// 3D scenes and drawings: `edit_3d`
// ---------------------------------------------------------------------------
//
// A scene is one layer of the document holding plain data: objects with a place,
// a turn, a size and a colour. The agent sends the objects it changes, by id; Kubi
// keeps the rest as they are, and answers with the whole scene and a picture. A
// `.glb` the agent names is read by the bridge (server/src/kubiScene.ts) and handed
// to the claiming tab by id, the way captures are.
//
// A drawing is a scene with a page to itself, where every object is a layer: a house
// or a garden to scale, seen from above or from the side. Its objects go by the ids of
// their layers, so what the user picks there is what the agent changes here. It also
// has parts no picture needs: walls with openings in them, and things that belong
// together.

export const KUBI_SCENE_KINDS = ['model', 'box', 'cylinder', 'sphere', 'cone', 'wall', 'opening', 'area', 'path', 'group'] as const;
export type KubiSceneKind = (typeof KUBI_SCENE_KINDS)[number];
export const KUBI_SCENE_VIEWS = ['corner', 'front', 'side', 'top', 'camera'] as const;
export type KubiSceneView = (typeof KUBI_SCENE_VIEWS)[number];
export const KUBI_OPENINGS = ['door', 'window', 'gate', 'gap'] as const;
export type KubiOpening = (typeof KUBI_OPENINGS)[number];
/** x, y, z: metres, or degrees for a rotation. */
export type KubiVector = [number, number, number];
/** A corner on the ground, [x, z], with the radius it is rounded by where it is. */
export type KubiCorner = [number, number] | [number, number, number];

/** What makes an object a lamp. Points are in the space `position` is in. */
export interface KubiLamp {
  lumens: number;
  /** Degrees across; without it the lamp shines all round. */
  beam?: number;
  /** The colour of its light, 2700 where it is not said. */
  kelvin?: number;
  /** The point a beam shines at; straight down without one. */
  aim?: KubiVector;
  /** Where its light comes out; near its end without one. */
  from?: KubiVector;
  off?: true;
}

/** A scene's daylight: by the hour, or the sun by hand. */
export interface KubiLight {
  /** 0 to 24, a summer day in central Europe, turned by `north`. */
  hour?: number;
  /** Degrees clockwise from up on the plan, and above the ground. */
  direction?: number;
  height?: number;
  /** Brighter or darker, in stops. */
  exposure?: number;
}

/** As an edit says them: what is given changes, null takes it away. */
export type KubiLampInput = { [K in keyof KubiLamp]?: (K extends 'off' ? boolean : KubiLamp[K]) | null };
export type KubiLightInput = { [K in keyof KubiLight]?: number | null };

/** What an object of a drawing may have besides its place, size and colour. */
interface KubiPart {
  /** The group it is part of, or the wall it is let into. `position` and `rotation` are from there. */
  parent?: string;
  /** The corners of a wall, an area or a path, in the space `position` is in. */
  points?: KubiCorner[];
  /** How thick a line of `points` is: a path, or a wall given by its middle. */
  width?: number;
  /** What an `opening` is. */
  opening?: KubiOpening;
  /** Of a door, seen from the wall's front: the end it hangs at, and the side it opens to. */
  hinge?: 'left' | 'right';
  opens?: 'front' | 'back';
  /** Its height is a guess: the drawing it was read from does not say. */
  guessed?: boolean;
  /** It can be picked and changed by its numbers, and is not dragged by accident. */
  locked?: boolean;
}

/** One object as the scene holds it. */
export interface KubiSceneObject extends KubiPart {
  id: string;
  name: string;
  kind: KubiSceneKind;
  /** A model's file, as the document keeps it. */
  src?: string;
  position: KubiVector;
  rotation: KubiVector;
  size: KubiVector;
  color?: string;
  hidden?: boolean;
  /** What an area is filled with, and how far apart. The user's to change, in Kubi. */
  plants?: { items: { name: string; count: number }[]; spacing: number };
  lamp?: KubiLamp;
  /** Glass, cloth or paper round a lamp: its light goes through. */
  shade?: true;
}

/** What only a drawing has. */
interface KubiDrawingSettings {
  /** What lengths are shown in. In the data they are metres. */
  unit?: 'cm' | 'm';
  /** Walls are cut at this height, so one sees inside, metres; null shows them whole. */
  cut?: number | null;
  /** Degrees clockwise from up. */
  north?: number;
  /** What was taken off the coordinates of the file it was read from: metres and degrees. */
  origin?: { x: number; z: number; turn: number; level: number };
}

export interface KubiScene extends KubiDrawingSettings {
  objects: KubiSceneObject[];
  view: KubiSceneView;
  camera?: { position: KubiVector; target: KubiVector };
  background?: string;
  grid: boolean;
  light?: KubiLight;
  /** It is a page of its own, each object a layer. */
  drawing?: true;
}

/**
 * A scene in a canvas read. `more`: objects left out, past what one read carries. `others`: objects
 * of a drawing that were not asked for.
 */
export type KubiSceneLayer = KubiScene & { id: string; name: string; more?: number; others?: number };

/** What one call says about one object: only what is given changes. */
export interface KubiSceneObjectInput extends Omit<KubiPart, 'parent'> {
  id: string;
  name?: string;
  kind?: KubiSceneKind;
  /** A `.glb` in the session's folders; relayed, the key of one of the request's `files`. */
  file?: string;
  /** The share of the file's triangles to keep. */
  detail?: number;
  src?: string;
  /** How high it is, metres. A model keeps its proportions. */
  height?: number;
  position?: KubiVector;
  rotation?: KubiVector;
  size?: KubiVector;
  /** Null takes it away. */
  color?: string | null;
  /** Null takes it out of its group. */
  parent?: string | null;
  /** Null: it is no lamp any more. */
  lamp?: KubiLampInput | null;
  shade?: boolean;
}

/** What a CAD file may be drawn in. */
export const KUBI_PLAN_UNITS = ['mm', 'cm', 'm', 'in', 'ft'] as const;

/** Which plan to read and how: what `read_plan` takes, and `edit_3d` as `plan`. */
export interface KubiPlanSource {
  /** A path in the session's folders, or the name of a file attached to the chat. Without one: the last plan attached. */
  file?: string;
  /** A PDF's page; of a CAD file with several plans in it, which one. */
  page?: number;
  /** `1:100`, or for a CAD file the unit it is drawn in: `mm`. */
  scale?: string;
  /** The CAD layers its walls are on, or the colours a PDF fills them with. */
  walls?: string[];
}

/** One `edit_3d` call, checked. Whether a number makes sense in a scene is Kubi's to say. */
export interface KubiSceneInput extends KubiDrawingSettings {
  /** The scene to change; without one, a new scene is made. */
  nodeId?: string;
  /** A 3D asset of the user's library a new scene is made from. The bridge puts its objects in its place. */
  asset?: string;
  /** The new scene is a drawing. */
  drawing?: true;
  /** A plan the new drawing is built from. The bridge reads it and puts its objects in its place. */
  plan?: KubiPlanSource;
  name?: string;
  objects: KubiSceneObjectInput[];
  remove?: string[];
  view?: KubiSceneView;
  camera?: { position: KubiVector; target: KubiVector };
  background?: string | null;
  grid?: boolean;
  /** Null: as it comes, plain or day, and dusk with a lamp. */
  light?: KubiLightInput | null;
  /** A new scene's layer, px. */
  width?: number;
  height?: number;
  target: KubiDesignTarget;
  /** The Kubi document's name, used only when this call creates one. */
  document?: string;
}

/** An `edit_3d` call as it is relayed: each file once, by the id the bridge holds its bytes under. */
export interface KubiSceneRequest extends Omit<KubiSceneInput, 'plan'> {
  files: { key: string; name: string; captureId: string; detail?: number }[];
}

/** Most objects one call names, and one scene holds (Kubi's own limit). */
export const KUBI_SCENE_OBJECTS_MAX = 1000;
/** Most corners one outline or line has. */
export const KUBI_SCENE_POINTS_MAX = 200;
/** Most different files one call sends. */
export const KUBI_SCENE_FILES_MAX = 10;
const OBJECT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SCENE_PATH_MAX = 4096;
const OUTLINED = new Set<unknown>(['wall', 'area', 'path'] satisfies KubiSceneKind[]);
const SIDES = { hinge: ['left', 'right'], opens: ['front', 'back'] } as const;

/** Corners as they are sent and read back, or null when they are not that. */
function corners(v: unknown): KubiCorner[] | null {
  if (!Array.isArray(v) || v.length < 2 || v.length > KUBI_SCENE_POINTS_MAX) return null;
  const fine = v.every((p) => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every((n) => typeof n === 'number' && Number.isFinite(n)) && (p.length === 2 || (p[2] as number) >= 0));
  return fine ? (v as KubiCorner[]) : null;
}

function vector(v: unknown): KubiVector | null {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as KubiVector) : null;
}

/** A colour as the agent gives it: `"none"` takes it away, as null does. */
function colour(v: unknown): string | null | undefined {
  if (v === null || v === 'none') return null;
  return typeof v === 'string' && v.length <= 20 ? v : undefined;
}

const LIGHT_NUMBERS = ['hour', 'direction', 'height', 'exposure'] as const;
const LAMP_NUMBERS = ['lumens', 'beam', 'kelvin'] as const;
const LAMP_POINTS = ['aim', 'from'] as const;
const isNone = (v: unknown): boolean => v === null || v === 'none';

/** The numbers and points of a light or a lamp as they are sent, or the first that is neither. What they may be is Kubi's to say. */
function lit(v: unknown, numbers: readonly string[], points: readonly string[]): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of [...numbers, ...points]) {
    if (o[field] === undefined) continue;
    const value = isNone(o[field]) ? null : points.includes(field) ? vector(o[field]) : typeof o[field] === 'number' && Number.isFinite(o[field]) ? o[field] : undefined;
    if (value === undefined || (value === null && !isNone(o[field]))) return { error: `.${field} must be ${points.includes(field) ? '[x, y, z] in metres' : 'a number'}, or "none".` };
    out[field] = value;
  }
  return out;
}

function checkSceneObject(v: unknown, at: string): { object: KubiSceneObjectInput } | { error: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: `${at} must be an object with an \`id\`.` };
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || !OBJECT_ID.test(o.id)) {
    return { error: `${at}.id is required: 1–64 letters, digits, dashes or underscores, like "seat" or "leg-1".` };
  }
  const object: KubiSceneObjectInput = { id: o.id };
  if (o.name !== undefined) {
    const name = oneLine(o.name, 80);
    if (!name) return { error: `${at}.name must be a short name.` };
    object.name = name;
  }
  if (o.kind !== undefined) {
    if (!(KUBI_SCENE_KINDS as readonly unknown[]).includes(o.kind)) return { error: `${at}.kind must be one of ${KUBI_SCENE_KINDS.join(', ')}.` };
    object.kind = o.kind as KubiSceneKind;
  }
  for (const field of ['file', 'src'] as const) {
    if (o[field] === undefined) continue;
    const value = o[field];
    if (typeof value !== 'string' || !value.trim() || value.length > SCENE_PATH_MAX || HAS_CONTROL.test(value)) {
      return { error: field === 'file' ? `${at}.file must be the path of a .glb file.` : `${at}.src must be the \`src\` of a model already in the document.` };
    }
    object[field] = value;
  }
  if (object.file && object.src) return { error: `${at} has both \`file\` and \`src\`: a new file, or a model already in the document.` };
  if (object.kind === 'model' && !object.file && !object.src) {
    return { error: `${at} is a model: give its \`file\` (a .glb), or the \`src\` of one already in the document.` };
  }
  if (object.file && object.kind && object.kind !== 'model') return { error: `${at} has a \`file\`, which makes it a model: leave out \`kind\`.` };
  for (const [field, min, max] of [['detail', 0.01, 1], ['height', 0.001, 1000]] as const) {
    const value = o[field];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !(value >= min && value <= max)) {
      return { error: `${at}.${field} must be a number from ${min} to ${max}${field === 'height' ? ' (metres)' : ', the share of the model to keep'}.` };
    }
    object[field] = value;
  }
  if (object.detail !== undefined && !object.file) return { error: `${at}.detail goes with a \`file\`: send the file again to change how much of it is kept.` };
  for (const field of ['position', 'rotation', 'size'] as const) {
    if (o[field] === undefined) continue;
    const value = vector(o[field]);
    if (!value) return { error: `${at}.${field} must be three numbers, ${field === 'size' ? '[width, height, depth] in metres' : field === 'rotation' ? '[x, y, z] in degrees' : '[x, y, z] in metres'}.` };
    object[field] = value;
  }
  if (object.height !== undefined && object.size) return { error: `${at} has both \`height\` and \`size\`: \`height\` keeps a model's proportions, \`size\` sets all three.` };
  if (o.color !== undefined) {
    const color = colour(o.color);
    if (color === undefined) return { error: `${at}.color must be a hex colour like "#8B5E3C", or "none".` };
    object.color = color;
  }
  if (o.lamp !== undefined) {
    const lamp = isNone(o.lamp) ? null : lit(o.lamp, LAMP_NUMBERS, LAMP_POINTS);
    if (!isNone(o.lamp) && !lamp) return { error: `${at}.lamp must be { lumens, beam, kelvin, aim, from, off }, or "none".` };
    if (lamp && typeof lamp.error === 'string') return { error: `${at}.lamp${lamp.error}` };
    const off = (o.lamp as Record<string, unknown> | null)?.off;
    if (lamp && off !== undefined) {
      if (off !== null && typeof off !== 'boolean') return { error: `${at}.lamp.off must be true or false.` };
      lamp.off = off;
    }
    object.lamp = lamp as KubiLampInput | null;
  }
  const part = checkPart(o, object, at);
  return part ?? { object };
}

/** The fields walls, openings, areas, paths and groups have. Put on `object`; an answer is what is wrong. */
function checkPart(o: Record<string, unknown>, object: KubiSceneObjectInput, at: string): { error: string } | null {
  const { kind } = object;
  if (o.parent !== undefined) {
    const none = o.parent === null || o.parent === 'none';
    if (!none && (typeof o.parent !== 'string' || !OBJECT_ID.test(o.parent))) return { error: `${at}.parent must be the id of a group, or of the wall an opening is in; "none" takes it out.` };
    if (o.parent === object.id) return { error: `${at}.parent is itself.` };
    object.parent = none ? null : (o.parent as string);
  }
  if (o.points !== undefined) {
    const points = corners(o.points);
    if (!points) return { error: `${at}.points must be 2 to ${KUBI_SCENE_POINTS_MAX} corners, each [x, z] or [x, z, radius] in metres.` };
    if (kind && !OUTLINED.has(kind)) return { error: `${at}.points are the corners of a wall, an area or a path; a ${kind} has a \`size\`.` };
    object.points = points;
  }
  if (o.width !== undefined) {
    if (typeof o.width !== 'number' || !(o.width >= 0.001 && o.width <= 100)) return { error: `${at}.width must be metres, 0.001 to 100: how thick a path or a wall given as a line is.` };
    object.width = o.width;
  }
  if (o.opening !== undefined) {
    if (!(KUBI_OPENINGS as readonly unknown[]).includes(o.opening)) return { error: `${at}.opening must be one of ${KUBI_OPENINGS.join(', ')}.` };
    if (kind && kind !== 'opening') return { error: `${at}.opening says what an opening is: give it \`kind\` "opening" and the wall it is in as \`parent\`.` };
    object.opening = o.opening as KubiOpening;
  }
  for (const side of ['hinge', 'opens'] as const) {
    if (o[side] === undefined) continue;
    if (!(SIDES[side] as readonly unknown[]).includes(o[side])) return { error: `${at}.${side} must be ${SIDES[side].map((s) => `"${s}"`).join(' or ')}, seen from the wall's front.` };
    object[side] = o[side] as never;
  }
  for (const flag of ['guessed', 'locked', 'shade'] as const) {
    if (o[flag] === undefined) continue;
    if (typeof o[flag] !== 'boolean') return { error: `${at}.${flag} must be true or false.` };
    object[flag] = o[flag];
  }
  return null;
}

/** What a new wall, opening, area or path cannot be without, where it is missing. */
function lacking({ kind, parent, points, width, size }: KubiSceneObjectInput): string | null {
  if (kind === 'opening' && !parent) return 'an opening: name the wall it is in as its `parent`.';
  if (kind === 'area' && (points?.length ?? 0) < 3) return 'an area: give its corners as `points`, at least three.';
  if (kind === 'path' && !(points && width)) return 'a path: give `points` along its middle and its `width`.';
  if (kind === 'wall' && !points && !size) return 'a wall: give its `size` [length, height, thickness], or `points` with a `width`.';
  if (kind === 'wall' && points && !width && points.length < 3) return 'a wall between two points: give its thickness as `width`.';
  return null;
}

/** An `edit_3d` call's arguments, checked, or the first reason it is refused. */
export function checkSceneInput(args: Record<string, unknown>): { input: KubiSceneInput } | { error: string } {
  const input: KubiSceneInput = { objects: [], target: { mode: 'new' } };
  if (args.nodeId !== undefined) {
    const id = layerId(args.nodeId);
    if (!id) return { error: '`nodeId` must be the id of a 3D scene, from an earlier answer or read_design.' };
    input.nodeId = id;
  }
  if (args.asset !== undefined) {
    const asset = oneLine(args.asset, 200);
    if (!asset || input.nodeId) return { error: '`asset` is the id of a 3D asset to make a new scene from: give it without `nodeId`.' };
    input.asset = asset;
  }
  if (args.plan !== undefined) {
    if (input.nodeId) return { error: '`plan` makes a new drawing, so that nothing done in this one is lost: leave out `nodeId`, or change the single things that are wrong with `objects`.' };
    if (input.asset) return { error: '`plan` and `asset` are two things to start from: give one of them.' };
    const plan = checkPlanSource(args.plan);
    if ('error' in plan) return { error: `\`plan\`: ${plan.error}` };
    input.plan = plan.source;
  }
  if (args.drawing !== undefined && typeof args.drawing !== 'boolean') return { error: '`drawing` must be true or false.' };
  if (args.drawing === true || input.plan) {
    if (input.nodeId) return { error: '`drawing` makes a new one: leave it out to change the one you name with `nodeId`.' };
    input.drawing = true;
  }
  if (args.name !== undefined) {
    const name = oneLine(args.name, DESIGN_NAME_MAX);
    if (!name) return { error: '`name` must be the scene\'s name, e.g. "Garden bench".' };
    input.name = name;
  } else if (!input.nodeId && !input.asset && !input.plan) {
    return { error: '`name` is required for a new scene, e.g. "Garden bench". To change one, give its `nodeId`.' };
  }
  if (args.objects !== undefined) {
    if (!Array.isArray(args.objects) || args.objects.length > KUBI_SCENE_OBJECTS_MAX) {
      return { error: `\`objects\` must be a list of at most ${KUBI_SCENE_OBJECTS_MAX} objects.` };
    }
    const seen = new Set<string>();
    for (const [i, raw] of args.objects.entries()) {
      const checked = checkSceneObject(raw, `objects[${i}]`);
      if ('error' in checked) return checked;
      if (seen.has(checked.object.id)) return { error: `\`objects\` names "${checked.object.id}" twice.` };
      seen.add(checked.object.id);
      input.objects.push(checked.object);
    }
  }
  if (!input.nodeId && !input.asset && !input.drawing && !input.objects.length) return { error: 'A new scene needs `objects`: at least one thing to stand in it.' };
  if (!input.nodeId && !input.drawing) {
    // A picture is one layer: nothing in it belongs to anything else in it.
    const part = input.objects.find((o) => o.kind === 'group' || o.kind === 'opening' || o.parent || o.opening);
    if (part) return { error: `"${part.id}" needs a drawing: only there are groups, openings in walls and things with a \`parent\`. Make one with \`drawing: true\`.` };
  }
  if (!input.nodeId && !input.asset && !input.plan) {
    // Elsewhere the object may be there already, and its kind is only said again: Kubi knows.
    for (const [i, object] of input.objects.entries()) {
      const what = lacking(object);
      if (what) return { error: `objects[${i}] is ${what}` };
    }
  }
  if (args.remove !== undefined) {
    if (!Array.isArray(args.remove) || args.remove.length > KUBI_SCENE_OBJECTS_MAX || !args.remove.every((id) => typeof id === 'string' && OBJECT_ID.test(id))) {
      return { error: '`remove` must list the ids of objects in the scene.' };
    }
    if (args.remove.length) input.remove = [...new Set(args.remove as string[])];
  }
  if (args.view !== undefined) {
    if (!(KUBI_SCENE_VIEWS as readonly unknown[]).includes(args.view)) return { error: `\`view\` must be one of ${KUBI_SCENE_VIEWS.join(', ')}.` };
    input.view = args.view as KubiSceneView;
  }
  if (args.camera !== undefined) {
    const camera = args.camera as { position?: unknown; target?: unknown } | null;
    const [position, target] = [vector(camera?.position), vector(camera?.target)];
    if (!position || !target) return { error: '`camera` must be {position, target}, each [x, y, z] in metres.' };
    input.camera = { position, target };
  }
  if (args.background !== undefined) {
    const background = colour(args.background);
    if (background === undefined) return { error: '`background` must be a hex colour like "#F3F3F3", or "none".' };
    input.background = background;
  }
  if (args.grid !== undefined) {
    if (typeof args.grid !== 'boolean') return { error: '`grid` must be true or false.' };
    input.grid = args.grid;
  }
  if (args.light !== undefined) {
    const light = isNone(args.light) ? null : lit(args.light, LIGHT_NUMBERS, []);
    if (!isNone(args.light) && !light) return { error: '`light` must be { hour } or { direction, height }, with `exposure` where it is to be brighter or darker, or "none".' };
    if (light && typeof light.error === 'string') return { error: `\`light\`${light.error}` };
    input.light = light as KubiLightInput | null;
  }
  const settings = checkDrawingSettings(args);
  if ('error' in settings) return settings;
  if (Object.keys(settings.settings).length && !input.nodeId && !input.drawing) return { error: '`unit`, `cut` and `north` are a drawing\'s: make one with `drawing: true`.' };
  Object.assign(input, settings.settings);
  for (const side of ['width', 'height'] as const) {
    const value = args[side];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !(value >= 80 && value <= KUBI_WIDTH_MAX)) return { error: `\`${side}\` is the new layer's, 80–${KUBI_WIDTH_MAX} px.` };
    input[side] = Math.round(value);
  }
  const target = checkTarget(args.target);
  if ('error' in target) return target;
  if (input.drawing && target.target.mode !== 'new') return { error: 'A drawing is a page of its own: leave out `target`.' };
  input.target = target.target;
  const document = args.document === undefined ? undefined : oneLine(args.document, DESIGN_NAME_MAX);
  if (document) input.document = document;
  return { input };
}

/** Which plan a call means, checked: `read_plan`'s arguments, and `edit_3d`'s `plan`. */
export function checkPlanSource(v: unknown): { source: KubiPlanSource } | { error: string } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'give what read_plan takes: { file, page, scale, walls }, or {} for the plan attached last.' };
  const a = v as Record<string, unknown>;
  const source: KubiPlanSource = {};
  if (a.file !== undefined) {
    if (typeof a.file !== 'string' || !a.file.trim() || a.file.length > SCENE_PATH_MAX || HAS_CONTROL.test(a.file)) return { error: '`file` must be a path, or the name of a file attached to this chat.' };
    source.file = a.file.trim();
  }
  if (a.page !== undefined) {
    if (typeof a.page !== 'number' || !Number.isInteger(a.page) || a.page < 1 || a.page > 10_000) return { error: '`page` must be a page number, from 1.' };
    source.page = a.page;
  }
  if (a.scale !== undefined) {
    const said = String(a.scale).trim().toLowerCase();
    const ratio = Number(/^(?:1\s*:\s*)?(\d{1,5})$/.exec(said)?.[1]);
    const unit = (KUBI_PLAN_UNITS as readonly string[]).includes(said);
    if (!unit && !(ratio >= 1 && ratio <= 10_000)) return { error: `\`scale\` must be the scale the sheet was drawn in, like "1:100", or for a CAD file its unit: ${KUBI_PLAN_UNITS.join(', ')}.` };
    source.scale = unit ? said : `1:${ratio}`;
  }
  if (a.walls !== undefined) {
    const walls = Array.isArray(a.walls) ? a.walls.map((w) => oneLine(w, 200)) : [null];
    if (walls.length > 50 || walls.some((w) => !w)) return { error: '`walls` must list CAD layers, or fill colours like "#000000" for a PDF.' };
    if (walls.length) source.walls = walls as string[];
  }
  return { source };
}

function checkDrawingSettings(args: Record<string, unknown>): { settings: KubiDrawingSettings } | { error: string } {
  const settings: KubiDrawingSettings = {};
  if (args.unit !== undefined) {
    if (args.unit !== 'cm' && args.unit !== 'm') return { error: '`unit` must be "cm" or "m": what lengths are shown in. Every number you send is in metres.' };
    settings.unit = args.unit;
  }
  if (args.cut !== undefined) {
    const none = args.cut === null || args.cut === 'none' || args.cut === 0;
    if (!none && (typeof args.cut !== 'number' || !(args.cut >= 0.1 && args.cut <= 100))) return { error: '`cut` must be the height walls are cut at, metres, or 0 to show them whole.' };
    settings.cut = none ? null : (args.cut as number);
  }
  if (args.north !== undefined) {
    if (typeof args.north !== 'number' || !(args.north >= -360 && args.north <= 360)) return { error: '`north` must be degrees clockwise from up, -360 to 360.' };
    settings.north = args.north;
  }
  return { settings };
}

/** A scene from an untrusted hop, its objects one by one: what is not one is left out. Null when it is no scene. */
export function narrowScene(data: unknown): KubiScene | null {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || !Array.isArray(d.objects) || !(KUBI_SCENE_VIEWS as readonly unknown[]).includes(d.view)) return null;
  const objects = d.objects.slice(0, KUBI_SCENE_OBJECTS_MAX).flatMap((raw): KubiSceneObject[] => {
    const o = raw as Record<string, unknown> | null;
    const [position, rotation, box] = [vector(o?.position), vector(o?.rotation), vector(o?.size)];
    if (!o || typeof o.id !== 'string' || !OBJECT_ID.test(o.id) || !(KUBI_SCENE_KINDS as readonly unknown[]).includes(o.kind) || !position || !rotation || !box) return [];
    const src = o.kind === 'model' ? oneLine(o.src, 2000) : null;
    const color = oneLine(o.color, 20);
    return [
      {
        id: o.id,
        name: oneLine(o.name, 80) || o.id,
        kind: o.kind as KubiSceneKind,
        ...(src ? { src } : {}),
        position,
        rotation,
        size: box,
        ...(color ? { color } : {}),
        ...narrowPart(o),
      },
    ];
  });
  const camera = d.camera as { position?: unknown; target?: unknown } | undefined;
  const [from, to] = [vector(camera?.position), vector(camera?.target)];
  const background = oneLine(d.background, 20);
  return {
    objects,
    view: d.view as KubiSceneView,
    ...(from && to ? { camera: { position: from, target: to } } : {}),
    ...(background ? { background } : {}),
    grid: d.grid === true,
    ...narrowLight(d.light),
    ...(d.drawing === true ? { drawing: true as const, ...narrowSettings(d) } : {}),
  };
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function narrowLight(v: unknown): { light?: KubiLight } {
  const o = v as Record<string, unknown> | null | undefined;
  const known = LIGHT_NUMBERS.flatMap((field) => (finite(o?.[field]) ? [[field, o![field]]] : []));
  return known.length ? { light: Object.fromEntries(known) } : {};
}

function narrowLamp(v: unknown): { lamp?: KubiLamp } {
  const o = v as Record<string, unknown> | null | undefined;
  if (!o || !finite(o.lumens)) return {};
  const points = LAMP_POINTS.flatMap((field) => (vector(o[field]) ? [[field, o[field]]] : []));
  return { lamp: { lumens: o.lumens, ...(finite(o.beam) ? { beam: o.beam } : {}), ...(finite(o.kelvin) ? { kelvin: o.kelvin } : {}), ...Object.fromEntries(points), ...(o.off === true ? { off: true } : {}) } };
}

/** Whether Kubi shows a picture in real light: with an hour, a sun or a lamp. Its sheet then has a third row, in that light. */
export const isSceneLit = ({ light, objects }: Pick<KubiScene, 'light' | 'objects'>): boolean =>
  light?.hour !== undefined || light?.direction !== undefined || light?.height !== undefined || objects.some((o) => o.lamp && !o.hidden);

function narrowPart(o: Record<string, unknown>): Partial<KubiSceneObject> {
  const points = corners(o.points);
  const plants = o.plants as { items?: unknown; spacing?: unknown } | null | undefined;
  const items = Array.isArray(plants?.items)
    ? plants.items.slice(0, 20).flatMap((raw) => {
        const each = raw as Record<string, unknown> | null;
        const n = each ? count(each.count) : null;
        return n ? [{ name: oneLine(each!.name, 80) || 'Plant', count: n }] : [];
      })
    : [];
  return {
    ...(typeof o.parent === 'string' && OBJECT_ID.test(o.parent) ? { parent: o.parent } : {}),
    ...(points ? { points } : {}),
    ...(finite(o.width) ? { width: o.width } : {}),
    ...((KUBI_OPENINGS as readonly unknown[]).includes(o.opening) ? { opening: o.opening as KubiOpening } : {}),
    ...(o.hinge === 'left' || o.hinge === 'right' ? { hinge: o.hinge } : {}),
    ...(o.opens === 'front' || o.opens === 'back' ? { opens: o.opens } : {}),
    ...(o.guessed === true ? { guessed: true } : {}),
    ...(o.locked === true ? { locked: true } : {}),
    ...(o.hidden === true ? { hidden: true } : {}),
    ...narrowLamp(o.lamp),
    ...(o.shade === true ? { shade: true } : {}),
    ...(items.length ? { plants: { items, spacing: finite(plants!.spacing) ? plants!.spacing : 0 } } : {}),
  };
}

function narrowSettings(d: Record<string, unknown>): KubiDrawingSettings {
  const o = d.origin as Record<string, unknown> | null | undefined;
  return {
    ...(d.unit === 'cm' || d.unit === 'm' ? { unit: d.unit } : {}),
    ...(d.cut === null || finite(d.cut) ? { cut: d.cut } : {}),
    ...(finite(d.north) ? { north: d.north } : {}),
    ...(o && finite(o.x) && finite(o.z) && finite(o.turn) && finite(o.level) ? { origin: { x: o.x, z: o.z, turn: o.turn, level: o.level } } : {}),
  };
}

/** What the browser reports after Kubi made or changed a scene. */
export interface KubiSceneResult {
  projectId: string;
  documentName: string;
  /** True when this call created the document (and linked it to the session). */
  created: boolean;
  /** The scene's own layer. */
  nodeId: string;
  /** The top-level layer it is in: what `delete_design` takes. */
  rootId: string;
  name: string;
  /** The scene is new. */
  made: boolean;
  added: string[];
  changed: string[];
  removed: string[];
  /** Asked to remove, and not there. */
  missing: string[];
  scene: KubiScene;
  /** Each model file once: how heavy it is and how large it was made. Null: missing or broken. */
  models: { src: string; triangles: number | null; size: KubiVector | null }[];
  warnings: string[];
  /** The scene from four sides, as a PNG data URL. */
  picture?: string;
}

/** How a scene's picture arrives; whether a PNG follows is checked where its bytes are read. */
export const KUBI_SCENE_PICTURE_PREFIX = 'data:image/png;base64,';
/** Longest picture taken from the browser, in characters of its data URL (12 MB of PNG). */
export const KUBI_SCENE_PICTURE_MAX = 16_000_000;

function objectIds(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string' && OBJECT_ID.test(id)).slice(0, KUBI_SCENE_OBJECTS_MAX) : [];
}

/** An `edit_3d` report from an untrusted hop, or null when it is not one. */
export function narrowSceneResult(data: unknown): KubiSceneResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const nodeId = layerId(d.nodeId);
  const scene = narrowScene(d.scene);
  if (!isDesignProjectId(d.projectId) || !nodeId || !scene) return null;
  const models = Array.isArray(d.models)
    ? d.models.slice(0, 100).flatMap((raw) => {
        const m = raw as Record<string, unknown> | null;
        const src = m ? oneLine(m.src, 2000) : null;
        return src ? [{ src, triangles: count(m!.triangles), size: vector(m!.size) }] : [];
      })
    : [];
  return {
    projectId: d.projectId,
    documentName: oneLine(d.documentName, DESIGN_NAME_MAX) || 'Untitled',
    created: d.created === true,
    nodeId,
    rootId: layerId(d.rootId) ?? nodeId,
    name: oneLine(d.name, DESIGN_NAME_MAX) || '3D scene',
    made: d.made === true,
    added: objectIds(d.added),
    changed: objectIds(d.changed),
    removed: objectIds(d.removed),
    missing: objectIds(d.missing),
    scene,
    models,
    warnings: Array.isArray(d.warnings)
      ? d.warnings
          .map((w) => text(w, 500))
          .filter((w): w is string => !!w)
          .slice(0, KUBI_WARNINGS_MAX)
      : [],
    ...(typeof d.picture === 'string' && d.picture.length <= KUBI_SCENE_PICTURE_MAX && d.picture.startsWith(KUBI_SCENE_PICTURE_PREFIX)
      ? { picture: d.picture }
      : {}),
  };
}

/** A capture the bridge holds for the claiming tab, by id (fileRequest kind `kubiCapture`). */
export const KUBI_CAPTURE_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** One relayed request, as the bridge broadcasts it. A capture travels by id, never inline: it can be megabytes, and only the claiming tab reads it. */
export type KubiDesignRequest =
  | { requestId: string; op: 'render'; input: KubiRenderInput }
  | { requestId: string; op: 'read'; nodeIds?: string[]; code?: boolean; depth?: number; query?: string }
  | {
      requestId: string;
      op: 'capture';
      input: { name: string; captureId: string; target: KubiDesignTarget; document?: string };
    }
  | { requestId: string; op: 'delete'; nodeIds: string[] }
  | { requestId: string; op: 'captureLines'; input: KubiLinesCapture }
  | { requestId: string; op: 'components'; names?: string[]; wait?: { names?: string[]; afterHash?: string; timeoutMs?: number } }
  | { requestId: string; op: 'copyIsland'; nodeId: string; name: string; target?: KubiDesignTarget }
  | { requestId: string; op: 'setIslandProps'; nodeId: string; props?: Record<string, unknown>; story?: string }
  | { requestId: string; op: 'scene'; input: KubiSceneRequest }
  | { requestId: string; op: 'preview'; input: KubiPreviewInput }
  /** How the live components on a page look, saved by Kubi for browsers that cannot run them. */
  | { requestId: string; op: 'looks'; pageId: string };

// ---------------------------------------------------------------------------
// What the agent is working on: `mark_work`
// ---------------------------------------------------------------------------
//
// Said by the agent before it starts, so that the canvas can show it while it works. The bridge
// only checks it. The Design pane reads it off the transcript (web/src/lib/kubiWorking.ts) and
// tells Kubi, which draws it over the canvas and never into the document. Only what the user pointed
// at is ever marked: where the agent would put something new turned out to be a guess.

/** Most layers one `mark_work` names. */
export const KUBI_MARKS_MAX = 20;
export interface KubiWorkMarks {
  /** The drawing the ids below are in: every drawing may have a `w1`. Without it they are layers of a page. */
  drawing?: string;
  change: string[];
  remove: string[];
}

function markIds(v: unknown, field: string): { ids: string[] } | { error: string } {
  if (v === undefined) return { ids: [] };
  if (!Array.isArray(v)) return { error: `\`${field}\` must be a list of ids.` };
  if (v.length > KUBI_MARKS_MAX) return { error: `At most ${KUBI_MARKS_MAX} in \`${field}\`: name the layer around them instead.` };
  const ids: string[] = [];
  for (const raw of v) {
    const id = layerId(typeof raw === 'string' ? raw.replace(/^#/, '') : raw);
    if (!id) return { error: `Every \`${field}\` entry must be an id from read_design, the brief or an earlier answer.` };
    if (!ids.includes(id)) ids.push(id);
  }
  return { ids };
}

/** A `mark_work` call's arguments, checked, or the first reason it is refused. */
export function checkWorkMarks(args: Record<string, unknown>): { marks: KubiWorkMarks } | { error: string } {
  const drawing = args.drawing === undefined ? undefined : layerId(typeof args.drawing === 'string' ? args.drawing.replace(/^#/, '') : args.drawing);
  if (drawing === null) return { error: '`drawing` must be the id of the drawing the objects are in.' };
  const change = markIds(args.change, 'change');
  if ('error' in change) return change;
  const remove = markIds(args.remove, 'remove');
  if ('error' in remove) return remove;
  return { marks: { ...(drawing ? { drawing } : {}), change: change.ids, remove: remove.ids } };
}

/** The Kubi design tools by their full names (server/src/mcpWorkflowTools.ts). */
export const RENDER_DESIGN_TOOL = 'mcp__lines__render_design';
export const READ_DESIGN_TOOL = 'mcp__lines__read_design';
export const CAPTURE_UI_TOOL = 'mcp__lines__capture_ui';
export const DELETE_DESIGN_TOOL = 'mcp__lines__delete_design';
export const EDIT_3D_TOOL = 'mcp__lines__edit_3d';
export const READ_PLAN_TOOL = 'mcp__lines__read_plan';
export const MARK_WORK_TOOL = 'mcp__lines__mark_work';

/** A browser tab's id for claiming relayed requests: random per page load. */
export const KUBI_TAB_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** A page of a Kubi document (its own are `page-<digits>`). */
export function isKubiPageId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
}

// ---------------------------------------------------------------------------
// Kubi's local runner (`kubi-connect`) for a session's repo
// ---------------------------------------------------------------------------

/**
 * Where the runner the bridge started for a repo stands, as read off its output
 * (server/src/kubiRunner.ts): `login` waits for the user to approve the machine
 * in Kubi, `running` serves live components and takes Sync to code jobs.
 */
export type KubiRunnerState = 'off' | 'starting' | 'login' | 'running' | 'offline' | 'stopped' | 'failed';

export interface KubiRunnerStatus {
  /** The repo's git toplevel: one runner per repo, whichever session started it. */
  root: string;
  state: KubiRunnerState;
  /** The last lines it printed, for the pane's log view. */
  log: string[];
  pid?: number;
  startedAt?: number;
  /** While `login`: Kubi's approval page and the code it should show. */
  loginUrl?: string;
  loginCode?: string;
  runnerName?: string;
  /** Coding agents it found, `ready` or why not. */
  agents?: Record<string, string>;
  /** Live components the preview serves, and how many failed to build. */
  components?: number;
  failed?: number;
  previewError?: string;
  lastJob?: string;
  message?: string;
}

// ---------------------------------------------------------------------------
// Islands: the repo's real components, live on the canvas
// ---------------------------------------------------------------------------
//
// Kubi renders the components `.kubi/components/*.kubi.tsx` define, served by
// the repo's kubi-connect (server/src/kubiRunner.ts), as islands: the app's own
// code and styles, interactive in Preview. The agent lists them, places them
// with `<kubi-component name=… story=…>` in render_design, copies one into
// native layers to change a design (copy_island), and only touches code on an
// explicit sync.

/** One live component as the agent reads it (list_components). */
export interface KubiComponentInfo {
  id: string;
  name: string;
  group?: string;
  description?: string;
  source: { file: string; export: string };
  status: 'ok' | 'warning' | 'failed' | 'building';
  issues?: string[];
  props: { name: string; type: string; options?: string[]; default?: string; required?: boolean; description?: string }[];
  slots: string[];
  stories: { name: string; args: string }[];
}

export interface KubiComponentsResult {
  hash: string;
  components: KubiComponentInfo[];
  scenarios: string[];
  /** After a wait: what built, what failed, what never appeared. */
  ready?: string[];
  failed?: { name: string; issues: string[] }[];
  missing?: string[];
}

const NAME_LIST_MAX = 50;
/** Longest story args the agent sees per story, as JSON. */
const STORY_ARGS_MAX = 1500;

function names(v: unknown): string[] {
  return Array.isArray(v)
    ? v
        .map((n) => oneLine(n, DESIGN_NAME_MAX))
        .filter((n): n is string => !!n)
        .slice(0, NAME_LIST_MAX)
    : [];
}

/** A `list_components` call's arguments, checked. */
export function checkComponentsInput(
  args: Record<string, unknown>,
): { names?: string[]; wait?: { names?: string[]; afterHash?: string; timeoutMs?: number } } | { error: string } {
  const out: { names?: string[]; wait?: { names?: string[]; afterHash?: string; timeoutMs?: number } } = {};
  if (args.names !== undefined) {
    if (!Array.isArray(args.names)) return { error: '`names` must be a list of component names.' };
    const n = names(args.names);
    if (n.length) out.names = n;
  }
  if (args.wait !== undefined && args.wait !== false) {
    if (args.wait !== true) return { error: '`wait` must be true or false.' };
    const afterHash = args.afterHash === undefined ? undefined : oneLine(args.afterHash, 200);
    out.wait = { ...(out.names ? { names: out.names } : {}), ...(afterHash ? { afterHash } : {}), timeoutMs: 90_000 };
  }
  return out;
}

/** A `copy_island` call's arguments, checked. */
export function checkCopyIslandInput(args: Record<string, unknown>): { nodeId: string; name: string; target?: KubiDesignTarget } | { error: string } {
  const nodeId = layerId(args.nodeId);
  if (!nodeId) return { error: '`nodeId` is required: the island instance to copy, from the outline.' };
  const name = oneLine(args.name, DESIGN_NAME_MAX);
  if (!name) return { error: '`name` is required: the copy\'s layer name, e.g. "Proposal — question card".' };
  const target = checkTarget(args.target);
  if ('error' in target) return target;
  return { nodeId, name, ...(args.target !== undefined ? { target: target.target } : {}) };
}

/** A `set_island_props` call's arguments, checked. */
export function checkIslandPropsInput(
  args: Record<string, unknown>,
): { nodeId: string; props?: Record<string, unknown>; story?: string } | { error: string } {
  const nodeId = layerId(args.nodeId);
  if (!nodeId) return { error: '`nodeId` is required: the island instance, from the outline.' };
  const story = args.story === undefined ? undefined : oneLine(args.story, DESIGN_NAME_MAX);
  if (args.story !== undefined && !story) return { error: '`story` must be a story name from list_components.' };
  let props: Record<string, unknown> | undefined;
  if (args.props !== undefined) {
    if (!args.props || typeof args.props !== 'object' || Array.isArray(args.props)) return { error: '`props` must be an object of prop values.' };
    if (JSON.stringify(args.props).length > 50_000) return { error: '`props` is too large.' };
    props = args.props as Record<string, unknown>;
  }
  if (!story && !props) return { error: 'Give `props`, a `story`, or both.' };
  return { nodeId, ...(props ? { props } : {}), ...(story ? { story } : {}) };
}

const STATUS = new Set(['ok', 'warning', 'failed', 'building']);

/** A components reply from an untrusted hop, capped for the agent, or null. */
export function narrowComponentsResult(data: unknown): KubiComponentsResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.components)) return null;
  const components = d.components.slice(0, 150).flatMap((raw): KubiComponentInfo[] => {
    const c = raw as Record<string, unknown> | null;
    const name = c ? oneLine(c.name, DESIGN_NAME_MAX) : null;
    const id = c ? text(c.id, 500) : null;
    if (!c || !name || !id) return [];
    const src = (c.source ?? {}) as Record<string, unknown>;
    const props = Array.isArray(c.props)
      ? c.props.slice(0, 60).flatMap((p) => {
          const q = p as Record<string, unknown> | null;
          const pn = q ? oneLine(q.name, 100) : null;
          if (!q || !pn) return [];
          const options = Array.isArray(q.options) ? q.options.map((o) => oneLine(String(o), 80) ?? '').filter(Boolean).slice(0, 20) : undefined;
          const def = q.default === undefined ? undefined : oneLine(typeof q.default === 'string' ? q.default : JSON.stringify(q.default), 120) ?? undefined;
          const desc = oneLine(q.description, 200);
          return [{ name: pn, type: oneLine(q.type, 120) || 'unknown', ...(options?.length ? { options } : {}), ...(def ? { default: def } : {}), ...(q.required === true ? { required: true } : {}), ...(desc ? { description: desc } : {}) }];
        })
      : [];
    const stories = Array.isArray(c.stories)
      ? c.stories.slice(0, 40).flatMap((st) => {
          const t = st as Record<string, unknown> | null;
          const sn = t ? oneLine(t.name, 100) : null;
          if (!sn) return [];
          let args = '';
          try {
            args = JSON.stringify(t!.args ?? {});
          } catch {
            args = '{}';
          }
          return [{ name: sn, args: args.length > STORY_ARGS_MAX ? `${args.slice(0, STORY_ARGS_MAX)}… (cut)` : args }];
        })
      : [];
    const issues = Array.isArray(c.issues) ? c.issues.map((i) => text(i, 300)).filter((i): i is string => !!i).slice(0, 10) : [];
    const group = oneLine(c.group, 100);
    const description = oneLine(c.description, 300);
    return [
      {
        id,
        name,
        ...(group ? { group } : {}),
        ...(description ? { description } : {}),
        source: { file: oneLine(src.file, 300) ?? '', export: oneLine(src.export, 100) ?? '' },
        status: (STATUS.has(c.status as string) ? c.status : 'ok') as KubiComponentInfo['status'],
        ...(issues.length ? { issues } : {}),
        props,
        slots: names(c.slots),
        stories,
      },
    ];
  });
  const failed = Array.isArray(d.failed)
    ? d.failed.slice(0, 50).flatMap((f) => {
        const x = f as Record<string, unknown> | null;
        const n = x ? oneLine(x.name, DESIGN_NAME_MAX) : null;
        return n ? [{ name: n, issues: Array.isArray(x!.issues) ? x!.issues.map((i) => text(i, 300) ?? '').filter(Boolean).slice(0, 5) : [] }] : [];
      })
    : undefined;
  return {
    hash: oneLine(d.hash, 200) ?? '',
    components,
    scenarios: names(d.scenarios),
    ...(Array.isArray(d.ready) ? { ready: names(d.ready) } : {}),
    ...(failed ? { failed } : {}),
    ...(Array.isArray(d.missing) ? { missing: names(d.missing) } : {}),
  };
}

/** A set_island_props reply, or null. */
export function narrowIslandPropsResult(data: unknown): { nodeId: string; warnings: string[] } | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const nodeId = layerId(d.nodeId);
  if (!nodeId) return null;
  const warnings = Array.isArray(d.warnings) ? d.warnings.map((w) => text(w, 300) ?? '').filter(Boolean).slice(0, 10) : [];
  return { nodeId, warnings };
}

export const LIST_COMPONENTS_TOOL = 'mcp__lines__list_components';
export const COPY_ISLAND_TOOL = 'mcp__lines__copy_island';
export const SET_ISLAND_PROPS_TOOL = 'mcp__lines__set_island_props';

// ---------------------------------------------------------------------------
// Pictures of the designs, for a phone
// ---------------------------------------------------------------------------
//
// A phone has no Design pane: Kubi's editor does not handle touch, and live
// components load only on the machine that serves them. It is shown pictures
// instead, taken on that machine with the real components in them. The bridge
// relays one more op, `preview`, which only the desktop app's hidden Design worker
// serves (web lib/kubiWorker.ts). Kubi plays each top-level frame alone there, the
// worker says where on its page the frame is (`kubiPreviewShot`), and the desktop
// shell photographs that part of the window (server/src/kubiPreview.ts).

/** The most frames one run photographs. */
export const KUBI_PREVIEW_FRAMES_MAX = 20;
/**
 * The page the worker lays designs out in, CSS px, whatever size a design has: live
 * components go by it (their media queries, their `vh`), and this is a desktop
 * window, as in Kubi. Only a frame wider than it gets a wider page.
 */
export const KUBI_PREVIEW_VIEW = { width: 1440, height: 900 };
/** The widest page, and so the widest picture. */
export const KUBI_PREVIEW_WIDTH_MAX = 4096;
/** A frame taller than this is photographed down to here. */
export const KUBI_PREVIEW_HEIGHT_MAX = 20_000;
/** Most layers one request asks the frames of. */
export const KUBI_PREVIEW_LAYERS_MAX = 100;
/** Longest `about` shown beside a design's picture. */
export const KUBI_ABOUT_MAX = 120;

/** What a `preview` request asks the worker for. */
export interface KubiPreviewInput {
  /** What the turn drew: the frames these layers are in are photographed, and say which they hold. */
  layers?: string[];
  /** Every frame of the page, not only the ones `layers` are in. */
  all?: boolean;
  /** Frames the bridge has a current picture of: listed, not photographed again. */
  have?: string[];
}

/** What the worker asks of the desktop shell: a page of this size, and a photograph of part of it. */
export interface KubiPreviewShot {
  /** The size the worker's page has to be, CSS px. */
  view: { width: number; height: number };
  /** Absent: only size the page. */
  take?: {
    frame: { id: string; name: string; width: number; height: number };
    /** Which frame of how many, from 0. */
    index: number;
    total: number;
    /** How far down the frame this part starts. A frame taller than the page comes in several, top first. */
    top: number;
    /** Where the part is on the page, CSS px. */
    rect: { x: number; y: number; width: number; height: number };
  };
}

/** One frame in the worker's answer. */
export interface KubiPreviewFrame {
  id: string;
  name: string;
  width: number;
  height: number;
  /** The layers asked for that it holds. */
  layers: string[];
  /** Live components its picture is missing. */
  failed: string[];
  /** Why there is no picture of it. */
  error?: string;
}

/** Why there are no pictures at all. */
export type KubiPreviewProblem = 'noShell' | 'signedOut' | 'noDocument' | 'oldKubi' | 'failed';
const PREVIEW_PROBLEMS = new Set<unknown>(['noShell', 'signedOut', 'noDocument', 'oldKubi', 'failed'] satisfies KubiPreviewProblem[]);

/** The worker's answer to a `preview` request: the frames, in canvas order, or why there are none. */
export type KubiPreviewResult =
  | {
      projectId: string;
      documentName: string;
      pageId: string;
      pageName: string;
      frames: KubiPreviewFrame[];
      /** Frames past {@link KUBI_PREVIEW_FRAMES_MAX}, not photographed. */
      more: number;
      warnings: string[];
    }
  | { problem: KubiPreviewProblem };

/** A picture the bridge holds. Its bytes are read in chunks by id (fileRequest kind `kubiCapture`). */
export interface KubiPicture {
  frameId: string;
  name: string;
  /** The frame's size, CSS px. */
  width: number;
  height: number;
  captureId: string;
  /** The same picture, small, for a list. */
  thumbId: string;
  /** The layers a phone asked about that this frame holds. */
  layers: string[];
  /** The design call it was taken after (`kubiPreview.drawn`): a later one makes it old. */
  drawn: string;
  takenAt: number;
  failed: string[];
}

/** The pictures the bridge holds of a session's designs. */
export interface KubiPictures {
  documentName: string;
  pageId: string;
  pageName: string;
  /** In canvas order. */
  pictures: KubiPicture[];
  /** The design call the last run was after. */
  drawn: string;
  /** That run covered the whole page. */
  all: boolean;
  more: number;
  warnings: string[];
}

function px(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
}

/** Layer ids from an untrusted hop: the well-formed ones, once each. */
export function previewLayers(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.map(layerId).filter((id): id is string => !!id))].slice(0, KUBI_PREVIEW_LAYERS_MAX) : [];
}

/** A shot the worker asks for, or null when it is not one: every part on the page, no part past its frame. */
export function narrowPreviewShot(data: unknown): KubiPreviewShot | null {
  if (!data || typeof data !== 'object') return null;
  const { view: v, take: t } = data as { view?: Record<string, unknown> | null; take?: Record<string, unknown> | null };
  const width = px(v?.width, 320, KUBI_PREVIEW_WIDTH_MAX);
  const height = px(v?.height, 200, KUBI_PREVIEW_WIDTH_MAX);
  if (!width || !height) return null;
  const view = { width, height };
  if (t === undefined) return { view };
  if (!t || typeof t !== 'object') return null;
  const f = t.frame as Record<string, unknown> | null;
  const r = t.rect as Record<string, unknown> | null;
  const frame = {
    id: layerId(f?.id),
    name: oneLine(f?.name, DESIGN_NAME_MAX),
    width: px(f?.width, 1, KUBI_PREVIEW_WIDTH_MAX),
    height: px(f?.height, 1, KUBI_PREVIEW_HEIGHT_MAX),
  };
  const rect = { x: px(r?.x, 0, width), y: px(r?.y, 0, height), width: px(r?.width, 1, width), height: px(r?.height, 1, height) };
  const total = px(t.total, 1, KUBI_PREVIEW_FRAMES_MAX);
  const index = px(t.index, 0, KUBI_PREVIEW_FRAMES_MAX - 1);
  const top = px(t.top, 0, KUBI_PREVIEW_HEIGHT_MAX);
  if (!frame.id || !frame.width || !frame.height || total === null || index === null || index >= total || top === null) return null;
  if (rect.x === null || rect.y === null || !rect.width || !rect.height) return null;
  if (rect.x + rect.width > width || rect.y + rect.height > height || top + rect.height > frame.height) return null;
  return {
    view,
    take: {
      frame: { id: frame.id, name: frame.name || 'Frame', width: frame.width, height: frame.height },
      index,
      total,
      top,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    },
  };
}

/** The worker's answer from an untrusted hop, or null when it is not one. */
export function narrowPreviewResult(data: unknown): KubiPreviewResult | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.problem !== undefined) {
    return PREVIEW_PROBLEMS.has(d.problem) ? { problem: d.problem as KubiPreviewProblem } : null;
  }
  const pageId = layerId(d.pageId);
  if (!isDesignProjectId(d.projectId) || !pageId || !Array.isArray(d.frames)) return null;
  const frames = d.frames.slice(0, KUBI_PREVIEW_FRAMES_MAX).flatMap((raw): KubiPreviewFrame[] => {
    const f = raw as Record<string, unknown> | null;
    const id = f ? layerId(f.id) : null;
    const width = px(f?.width, 1, 100_000);
    const height = px(f?.height, 1, 100_000);
    if (!f || !id || !width || !height) return [];
    const error = f.error === undefined ? null : text(f.error, 500);
    return [
      {
        id,
        name: oneLine(f.name, DESIGN_NAME_MAX) || 'Frame',
        width,
        height,
        layers: previewLayers(f.layers),
        failed: names(f.failed),
        ...(error ? { error } : {}),
      },
    ];
  });
  return {
    projectId: d.projectId,
    documentName: oneLine(d.documentName, DESIGN_NAME_MAX) || 'Untitled',
    pageId,
    pageName: oneLine(d.pageName, DESIGN_NAME_MAX) || 'Page',
    frames,
    more: count(d.more) ?? 0,
    warnings: Array.isArray(d.warnings) ? d.warnings.map((w) => text(w, 300)).filter((w): w is string => !!w).slice(0, 10) : [],
  };
}
