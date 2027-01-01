/**
 * Gen AI on this machine: a thin client to the storage server, which holds the keys,
 * the jobs and the files, and the jobs this machine has open.
 *
 * Storage runs a generation from here on by itself. What the bridge owes is its end: one
 * event in the session's transcript and its cost, once each, whatever went down in
 * between. So an open job is written down (`gen-jobs.json`) before it is sent, with a
 * key of its own that reads it: the user's Clerk token comes from an open browser and
 * lives about a minute, and a job has to be followed with every browser closed.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  annotates,
  GEN_UPLOAD_MAX_BYTES,
  assetFileKind,
  cleanTags,
  costOf,
  draftBlock,
  GEN_WAY_PARAM,
  genEnded,
  genErrorText,
  givenTo,
  hasAssets,
  KUBI_SCENE_PICTURE_PREFIX,
  normalizeGenAnswer,
  providerForModel,
  optionsWith,
  paramsFor,
  refOf,
  takesBoth,
  takesInWords,
  titleOf,
  type AssetInfo,
  type GenAccess,
  type GenAskSummary,
  type GenDraft,
  type GenEventData,
  type GenJobInfo,
  type GenLibrary,
  type GenModel,
  type GenRef,
  type GenResult,
  type KubiSceneResult,
  type PictureMark,
  type SessionMeta,
  type TranscriptEvent,
} from '@lines/shared';
import { knownTags, suggestTags } from './genTags.ts';
import { deletionFor } from './assetOrganize.ts';
import type { DrawnPicture, GenCard, GenRun } from './sessions.ts';

/** A job this machine has sent, or is about to: what `gen-jobs.json` keeps of it. */
export interface OpenGenJob {
  clientKey: string;
  /** Reads this one job, with no sign-in. Storage has only its hash. */
  readKey: string;
  sessionId: string;
  by: 'agent' | 'user';
  /** The agent's card it came from. */
  requestId?: string;
  /** The workflow step it is charged to. */
  step?: number;
  /** The agent's own for what comes out. */
  tags?: string[];
  at: number;
  /** Known once storage has answered; the start event is in the transcript from then on. */
  jobId?: string;
}

export interface GenJobsFile {
  /** What storage last said of this user's access, for a start with no browser open. */
  enabled?: boolean;
  /** The same of the asset library. */
  assets?: boolean;
  jobs: OpenGenJob[];
}

/** What this needs of SessionManager. */
export interface GenSessions {
  get(sessionId: string): SessionMeta | undefined;
  emitEvent(sessionId: string, kind: TranscriptEvent['kind'], data: unknown): number;
  recordExternalSpend(sessionId: string, modelId: string, costUsd: number, step?: number): void;
  /** Title a session nobody has used yet, as its first message would. */
  maybeAutoName(sessionId: string, text: string): void;
  /** Tell the session's agent something with its next prompt. */
  oweHint(sessionId: string, key: string, text: string): void;
}

export interface GenAiDeps {
  /** The storage server; undefined turns all of this off. */
  base: string | undefined;
  /** The user's Clerk token, when a browser has just given one. */
  token: () => string | null;
  sessions: GenSessions;
  store: {
    loadGenJobs(): GenJobsFile;
    saveGenJobs(file: GenJobsFile): void;
    loadTranscript(sessionId: string): TranscriptEvent[];
  };
  onAccessChange?: () => void;
  /** One question to a small model, on the session's own provider first. */
  ask?: (sessionId: string, request: { prompt: string; systemPrompt: string }) => Promise<string | null>;
  /** Something in the library has new tags. */
  onTagged?: () => void;
  /** A run that nobody could say had arrived did, after its press was answered with an error. */
  onArrived?: (run: { sessionId: string; requestId?: string } & GenRun) => void;
  fetch?: typeof fetch;
  /** Shortened by tests. */
  pollMs?: number;
}

export type GenSubmitResult = ({ ok: true } & GenRun) | { ok: false; reason: string };

/** How a job stands, for the agent that waits on it. */
export type GenJobStatus =
  | { state: 'running'; jobId: string }
  | {
      state: 'succeeded' | 'failed' | 'canceled' | 'lost';
      jobId: string;
      assets: GenResult[];
      costUsd: number | null;
      error?: string;
    };

type Answer = { status: number; body: unknown };

const REQUEST_TIMEOUT_MS = 20_000;
/** For what storage has to make first, out of a file. */
const DERIVE_TIMEOUT_MS = 3 * 60_000;
const POLL_MS = 3_000;
const POLL_MAX_MS = 60_000;
const MODELS_TTL_MS = 30 * 60_000;
const ACCESS_TTL_MS = 5 * 60_000;
/** What storage takes in one file, and how long it may take to get there. */
const FILE_MAX_BYTES = 100 * 1024 * 1024;
const FILE_TIMEOUT_MS = 5 * 60_000;
/** Longest picture sent along with a 3D scene, in base64: storage takes 8 MB in one call. */
const SCENE_PICTURE_MAX = 6_000_000;
/** For storage to read a scene's models and put them together. The agent waits meanwhile. */
const SCENE_TIMEOUT_MS = 60_000;
/** Runs of the user's own the agent is told of one by one. */
const TOLD_MAX = 5;
/** A job nobody has heard of for this long never arrived. Before it, the send may still be on its way. */
const ARRIVAL_GRACE_MS = 60_000;

const OFF = 'Gen AI is not switched on for this account.';
export const NO_ASSETS = 'There is no asset library on this account.';
const NO_TOKEN = 'Lines is not signed in on this machine right now. Open it in a browser, then try again.';
const UNREACHABLE = 'Lines could not reach its server. If the generation did go through, it shows up here by itself.';

/** The paths a browser window with no storage address of its own may ask for (`genRequest`). */
const RELAYED = /^\/(?:gen|assets|asset-folders|asset-tags)(?:[/?]|$)/;

const errorOf = (body: unknown): string | undefined => {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === 'string' && error ? error : undefined;
};

export class GenAi {
  private readonly file: GenJobsFile;
  private readonly fetchFn: typeof fetch;
  private readonly pollMs: number;
  private catalogue: { models: GenModel[]; at: number } | null = null;
  private accessAt = 0;
  private checking: Promise<void> | null = null;
  /** Presses being sent, by key: a second one gets the first one's answer. */
  private readonly sending = new Map<string, Promise<GenSubmitResult>>();
  private readonly waiters = new Set<() => void>();
  /** Ended while nobody was signed in, and without tags since. */
  private readonly untagged: [OpenGenJob, GenJobInfo][] = [];
  /** The last 3D scene on its way to the library. */
  private keeping: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private polling = false;
  private failures = 0;
  private readonly deps: GenAiDeps;

  constructor(deps: GenAiDeps) {
    this.deps = deps;
    const file = deps.store.loadGenJobs();
    this.file = { ...(file.enabled ? { enabled: true } : {}), ...(file.assets ? { assets: true } : {}), jobs: file.jobs.filter((j) => j.clientKey && j.readKey && j.sessionId) };
    this.fetchFn = deps.fetch ?? fetch;
    this.pollMs = deps.pollMs ?? POLL_MS;
  }

  /** Whether this user may generate, as far as this machine knows. Storage decides on every call. */
  get enabled(): boolean {
    return !!this.deps.base && this.file.enabled === true;
  }

  /** Whether they have the asset library: everyone signed in does, where the server keeps files. */
  get assets(): boolean {
    return !!this.deps.base && (this.file.assets === true || this.file.enabled === true);
  }

  /** Jobs that ended while this machine was off are taken up first. */
  start(): void {
    if (this.file.jobs.length) this.schedule(0);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** A browser gave a fresh token: the moment to ask who this user is to storage. */
  tokenArrived(): void {
    if (!this.deps.base || Date.now() - this.accessAt < ACCESS_TTL_MS) return;
    void this.checkAccess();
  }

  async checkAccess(): Promise<void> {
    this.checking ??= (async () => {
      const res = await this.call('GET', '/gen/access');
      // No answer changes nothing; any answer but a yes is a no.
      if (!res || res.status >= 500 || res.status === 401) return;
      this.accessAt = Date.now();
      const access = res.status === 200 ? (res.body as Partial<GenAccess> | null) : null;
      this.setAccess(access?.enabled === true, hasAssets(access));
      for (const [entry, job] of this.untagged.splice(0)) void this.tag(entry, job);
    })().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private setAccess(enabled: boolean, assets: boolean): void {
    if (enabled === (this.file.enabled === true) && assets === (this.file.assets === true)) return;
    if (enabled) this.file.enabled = true;
    else delete this.file.enabled;
    if (assets) this.file.assets = true;
    else delete this.file.assets;
    this.save();
    this.deps.onAccessChange?.();
  }

  private save(): void {
    this.deps.store.saveGenJobs(this.file);
  }

  /** One request to storage; null when it could not be reached, or there is no token to ask with. */
  private async call(
    method: string,
    path: string,
    opts: { body?: unknown; readKey?: string; timeoutMs?: number } = {},
  ): Promise<Answer | null> {
    const token = opts.readKey ? null : this.deps.token();
    if (!this.deps.base || (!token && !opts.readKey)) return null;
    try {
      const res = await this.fetchFn(`${this.deps.base}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(opts.readKey ? { 'x-gen-key': opts.readKey } : {}),
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(opts.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch {
      return null;
    }
  }

  /** A browser window's own call, sent on as it is (`genRequest`). Never a file, and never a run: that is `genSubmit`. */
  async relay(method: unknown, path: unknown, body: unknown): Promise<Answer> {
    if (typeof path !== 'string' || !RELAYED.test(path) || /\.\.|\/\/|[\\#]/.test(path.split('?')[0])) {
      return { status: 400, body: { error: 'That is not a Gen AI address.' } };
    }
    if (typeof method !== 'string' || !['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
      return { status: 400, body: { error: 'That is not a Gen AI call.' } };
    }
    if (method === 'POST' && /^\/gen\/jobs\/?(\?|$)/.test(path)) {
      return { status: 400, body: { error: 'A generation runs in a session.' } };
    }
    if (!this.deps.token()) return { status: 401, body: { error: NO_TOKEN } };
    const res = await this.call(method, path, method === 'GET' || body === undefined ? {} : { body });
    return res ?? { status: 502, body: { error: 'Lines could not reach its server.' } };
  }

  /** A file of the user's own from such a window, into the library (`genUpload`). `data` is base64. */
  async upload(name: unknown, folder: unknown, data: unknown): Promise<Answer> {
    if (typeof name !== 'string' || !name || (folder !== undefined && typeof folder !== 'string') || typeof data !== 'string') {
      return { status: 400, body: { error: 'That is not a file.' } };
    }
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length) return { status: 400, body: { error: 'The file is empty' } };
    if (bytes.length > GEN_UPLOAD_MAX_BYTES) return { status: 413, body: { error: 'The file is too large.' } };
    const token = this.deps.token();
    if (!this.deps.base || !token) return { status: 401, body: { error: NO_TOKEN } };
    try {
      const res = await this.fetchFn(`${this.deps.base}/assets/upload?${new URLSearchParams({ name, ...(folder ? { folder } : {}) })}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch {
      return { status: 502, body: { error: 'Lines could not reach its server.' } };
    }
  }

  /** What to say when storage did not answer as it should. */
  private trouble(res: Answer | null, otherwise: string): Error {
    return new Error(!res && !this.deps.token() ? NO_TOKEN : (errorOf(res?.body) ?? `${otherwise} Try again in a moment.`));
  }

  /**
   * Every model on offer. Kept for a while: an agent asks several times over one card.
   * One that is `wanted` and not in the kept list is looked for anew: it may have been
   * added, or switched on for this user, since.
   */
  async models(wanted?: string): Promise<GenModel[]> {
    const kept = this.catalogue;
    if (kept && Date.now() - kept.at < MODELS_TTL_MS && (!wanted || kept.models.some((m) => m.slug === wanted))) return kept.models;
    const res = await this.call('GET', '/gen/models');
    const models = res?.status === 200 ? (res.body as { models?: GenModel[] } | null)?.models : undefined;
    if (Array.isArray(models) && models.length) {
      this.catalogue = { models, at: Date.now() };
      return models;
    }
    // An old list is better than none: storage checks a run against its own.
    if (this.catalogue) return this.catalogue.models;
    throw this.trouble(res, 'The list of models could not be read.');
  }

  async library(): Promise<GenLibrary> {
    const res = await this.call('GET', '/assets');
    if (res?.status === 200 && Array.isArray((res.body as GenLibrary | null)?.assets)) return res.body as GenLibrary;
    throw this.trouble(res, 'The assets could not be read.');
  }

  async asset(id: string): Promise<AssetInfo> {
    const res = await this.call('GET', `/assets/${encodeURIComponent(id)}`);
    const asset = res?.status === 200 ? (res.body as { asset?: AssetInfo } | null)?.asset : undefined;
    if (asset) return asset;
    if (res?.status === 404) throw new Error(`There is no asset ${id}.`);
    throw this.trouble(res, 'The asset could not be read.');
  }

  /** What storage makes of one, for a reader who cannot play it: a clip's `frames` in one picture, or the `speech` in it as a WAV; and a 3D `scene` taken apart. */
  async derived<T>(id: string, what: 'frames' | 'speech' | 'scene'): Promise<T> {
    const res = await this.call('GET', `/assets/${encodeURIComponent(id)}/${what}`, { timeoutMs: DERIVE_TIMEOUT_MS });
    if (res?.status === 200 && res.body) return res.body as T;
    throw this.trouble(res, 'The asset could not be read.');
  }

  /** One change to the library. */
  async change<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, timeoutMs?: number): Promise<T> {
    const res = await this.call(method, path, { ...(body === undefined ? {} : { body }), timeoutMs });
    if (res && res.status >= 200 && res.status < 300) return res.body as T;
    throw this.trouble(res, 'The library could not be changed.');
  }

  /**
   * A 3D scene as the agent has just left it in Kubi, for the user's library: its asset
   * there, or why it has none. One after another, so that what was sent last is what is kept.
   */
  keepScene(sessionId: string, r: KubiSceneResult): Promise<{ asset: string } | { notKept: string }> {
    const kept = this.keeping.then(async () => {
      const meta = this.deps.sessions.get(sessionId);
      const picture = r.picture?.slice(KUBI_SCENE_PICTURE_PREFIX.length);
      try {
        const { id } = await this.change<{ id: string }>(
          'POST',
          '/assets/scenes',
          {
            project: r.projectId,
            node: r.nodeId,
            name: r.name,
            scene: r.scene,
            ...(picture && picture.length <= SCENE_PICTURE_MAX ? { picture } : {}),
            ...(meta?.turnStartedAt ? { turn: `${sessionId} ${meta.turnStartedAt}` } : {}),
            session: { id: sessionId, name: meta?.name },
          },
          SCENE_TIMEOUT_MS,
        );
        return { asset: id };
      } catch (err) {
        return { notKept: err instanceof Error ? err.message : String(err) };
      }
    });
    this.keeping = kept;
    return kept;
  }

  /** A file on this machine, into the user's library as made in a session. `file` has been checked: it is one they may read. */
  async addFile(file: string, sessionId?: string): Promise<AssetInfo> {
    if (!this.assets) throw new Error(NO_ASSETS);
    if (!assetFileKind(file)) throw new Error('Assets takes pictures, clips, sounds and .glb models.');
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile()) throw new Error('The file is not there.');
    if (stat.size > FILE_MAX_BYTES) throw new Error(`The file is too large for Assets: ${Math.round(stat.size / 1024 / 1024)} MB of at most 100.`);
    const token = this.deps.token();
    if (!this.deps.base || !token) throw new Error(NO_TOKEN);
    const meta = sessionId ? this.deps.sessions.get(sessionId) : undefined;
    const about = new URLSearchParams({ name: path.basename(file), path: file, by: meta ? {openai:'codex',anthropic:'claude',antigravity:'agy'}[providerForModel(meta.model)] : 'claude', ...(meta ? { session: meta.id, sessionName: meta.name ?? '' } : {}) });
    const res = await this.fetchFn(`${this.deps.base}/assets/made?${about}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(await fs.promises.readFile(file)),
      signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { asset?: AssetInfo } | null;
    if (res?.status === 200 && body?.asset) return body.asset;
    throw this.trouble(res ? { status: res.status, body } : null, 'The file could not be added.');
  }

  /** An agent's `asset_delete` call as its card shows it. What cannot be deleted is the agent's to put right. */
  async deletion(input: Record<string, unknown>): Promise<{ ok: true; input: Record<string, unknown> } | { ok: false; message: string }> {
    if (!this.assets) return { ok: false, message: NO_ASSETS };
    try {
      return { ok: true, input: await deletionFor(this, input) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** A file of the library, at the signed address it came with. */
  async read(url: string): Promise<Response> {
    const file = await this.fetchFn(url, { signal: AbortSignal.timeout(5 * 60_000) });
    if (!file.ok || !file.body) throw new Error(`The file could not be read (${file.status}).`);
    return file;
  }

  /**
   * An agent's `gen_propose` call as its card shows it: a complete draft its model can
   * run, with the words and the price the inbox needs. What cannot run is the agent's to
   * fix, so it is told, and nobody is asked.
   */
  async propose(input: Record<string, unknown>, drawnOn: DrawnPicture[] = []): Promise<{ ok: true; input: Record<string, unknown> } | { ok: false; message: string }> {
    if (!this.enabled) return { ok: false, message: OFF };
    try {
      const slug = text(input.modelSlug) || text(input.model);
      const models = await this.models(slug);
      const m = models.find((x) => x.slug === slug);
      if (!m) return { ok: false, message: `There is no model "${slug}". Take a \`slug\` from gen_list_models.` };

      const settings = readSettings(input.settings);
      if (!settings) return { ok: false, message: '`settings` must be an object of setting id to value, as gen_get_model lists them.' };
      const refIds = Array.isArray(input.referenceAssetIds) ? input.referenceAssetIds.map(text).filter(Boolean) : [];
      const folder = text(input.folderId) || null;
      let refs: GenRef[] = [];
      if (refIds.length || folder) {
        const library = await this.library();
        if (folder && !library.folders.some((f) => f.id === folder)) return { ok: false, message: `There is no folder "${folder}". Take one from asset_list, or leave it out.` };
        const missing = refIds.find((id) => !library.assets.some((a) => a.id === id));
        if (missing) return { ok: false, message: `There is no asset "${missing}". Take an id from asset_list or gen_job_status.` };
        refs = refIds.map((id) => refOf(library.assets.find((a) => a.id === id)!));
      }
      if (input.annotations !== undefined) {
        if (!annotates(m)) return { ok: false, message: `${m.name} cannot follow annotations. Pick another model, or say it in the prompt.` };
        const drawn = withAnnotations(refs, input.annotations, drawnOn);
        if (typeof drawn === 'string') return { ok: false, message: drawn };
        refs = drawn;
      }

      const draft = normalizeGenAnswer(m, { model: m.slug, values: settings, prompt: text(input.prompt), refs, folder });
      if (!draft) return { ok: false, message: 'That proposal could not be read.' };
      // Dropped without a word for a client's draft; an agent can put it right.
      const left = refs.find((r) => !draft.refs.some((x) => x.id === r.id));
      if (left) {
        const takes = takesInWords(m);
        return { ok: false, message: takes ? `${m.name} has no place for ${left.name}: it takes ${takes}.` : `${m.name} takes no images. Pick a model that does.` };
      }
      const params = [...(takesBoth(m) ? [GEN_WAY_PARAM] : []), ...paramsFor(m, givenTo(m, draft))];
      for (const [id, value] of Object.entries(settings)) {
        if (draft.values[id] === String(value)) continue;
        const p = params.find((x) => x.id === id);
        const offered = (p?.options && optionsWith(p, draft.values))?.map((o) => o.value).join(', ') ?? (p?.range ? (p.range.marks?.join(', ') ?? `${p.range.min} to ${p.range.max}`) : id === 'count' ? '1, 2, 4' : '');
        return {
          ok: false,
          message: offered
            ? `\`${id}: ${String(value)}\` is not offered by ${m.name}${p?.by ? ` with this ${p.by.id}` : ''}. It takes: ${offered}.`
            : `${m.name} has no setting \`${id}\`. It has: ${['count', ...params.map((x) => x.id)].join(', ')}.`,
        };
      }
      const block = draftBlock(m, draft);
      if (block) return { ok: false, message: `${block}.` };

      const alternatives = (Array.isArray(input.alternatives) ? input.alternatives.map(text) : [])
        .filter((id, i, all) => id !== m.slug && all.indexOf(id) === i && models.some((x) => x.slug === id && x.kind === m.kind))
        .slice(0, 3);
      const tags = cleanTags(input.tags);
      return { ok: true, input: { ...cardInput(m, draft, alternatives), ...(tags.length ? { tags } : {}) } };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Send a generation off: from a session's Gen AI tab, or from the agent's card.
   * `clientKey` is the press: the same one never runs twice, here or in storage.
   */
  submit(press: { sessionId: string; clientKey: string; by: 'agent' | 'user'; requestId?: string; tags?: unknown; answer: unknown }): Promise<GenSubmitResult> {
    const already = this.sending.get(press.clientKey);
    if (already) return already;
    const sent = this.send(press)
      .catch((err): GenSubmitResult => ({ ok: false, reason: err instanceof Error ? err.message : String(err) }))
      .finally(() => this.sending.delete(press.clientKey));
    this.sending.set(press.clientKey, sent);
    return sent;
  }

  private async send(press: { sessionId: string; clientKey: string; by: 'agent' | 'user'; requestId?: string; tags?: unknown; answer: unknown }): Promise<GenSubmitResult> {
    if (!this.enabled) await this.checkAccess();
    if (!this.enabled) return { ok: false, reason: OFF };
    const meta = this.deps.sessions.get(press.sessionId);
    if (!meta) return { ok: false, reason: 'That session is gone.' };
    if (typeof press.clientKey !== 'string' || !press.clientKey || press.clientKey.length > 200) return { ok: false, reason: 'That generation could not be read.' };
    if (!this.deps.token()) return { ok: false, reason: NO_TOKEN };

    const slug = (press.answer as Partial<GenDraft> | null)?.model;
    const m = (await this.models(slug)).find((x) => x.slug === slug);
    if (!m) return { ok: false, reason: 'That model is no longer offered. Pick another one.' };
    const draft = normalizeGenAnswer(m, press.answer);
    if (!draft) return { ok: false, reason: 'That generation could not be read.' };
    const block = draftBlock(m, draft);
    if (block) return { ok: false, reason: `${block}.` };

    // Written down before it is sent: a crash in between leaves something to ask with.
    let entry = this.file.jobs.find((j) => j.clientKey === press.clientKey);
    if (!entry) {
      const step = openStep(meta);
      entry = {
        clientKey: press.clientKey,
        readKey: randomBytes(32).toString('base64url'),
        sessionId: press.sessionId,
        by: press.by,
        ...(press.requestId ? { requestId: press.requestId } : {}),
        ...(step !== undefined ? { step } : {}),
        ...(cleanTags(press.tags).length ? { tags: cleanTags(press.tags) } : {}),
        at: Date.now(),
      };
      this.file.jobs.push(entry);
      this.save();
    }
    const res = await this.call('POST', '/gen/jobs', {
      body: {
        clientKey: entry.clientKey,
        readKey: entry.readKey,
        draft,
        sessionId: entry.sessionId,
        ...(entry.step !== undefined ? { workflowStep: entry.step } : {}),
        ...(entry.requestId ? { requestId: entry.requestId } : {}),
      },
    });
    const job = res && res.status < 300 ? (res.body as { job?: GenJobInfo } | null)?.job : undefined;
    if (!job) {
      if (res && res.status >= 400 && res.status < 500) {
        this.drop(entry);
        if (res.status === 403) void this.checkAccess();
        return { ok: false, reason: errorOf(res.body) ?? 'The generation was refused.' };
      }
      // Nobody can say whether it arrived. The poll asks, and shows it if it did.
      this.schedule(this.pollMs);
      return { ok: false, reason: UNREACHABLE };
    }
    this.begin(entry, job);
    if (genEnded(job.state)) this.finish(entry, job);
    else this.schedule(this.pollMs);
    return { ok: true, ...runOf(job) };
  }

  /** Storage has the job: its start goes into the session, once. */
  private begin(entry: OpenGenJob, job: GenJobInfo): void {
    entry.jobId = job.id;
    this.save();
    if (!this.deps.sessions.get(entry.sessionId) || this.genEvent(entry.sessionId, job.id, 'start')) return;
    this.deps.sessions.emitEvent(entry.sessionId, 'gen', {
      phase: 'start',
      jobId: job.id,
      ...(entry.requestId ? { requestId: entry.requestId } : {}),
      clientKey: entry.clientKey,
      by: entry.by,
      draft: job.draft,
      view: job.view,
      estimateUsd: job.estimateUsd,
    } satisfies GenEventData);
    // A generation starts a session as a message does: named, and no longer one that was never used.
    if (entry.by === 'user') this.deps.sessions.maybeAutoName(entry.sessionId, [job.view.title, job.draft.prompt.trim()].filter(Boolean).join(': '));
  }

  /**
   * A job has ended: its end goes into the session and its cost is counted. The event is
   * the mark that both are done, so whatever comes again finds it and does nothing.
   */
  private finish(entry: OpenGenJob, job: GenJobInfo): void {
    if (this.deps.sessions.get(entry.sessionId) && !this.genEvent(entry.sessionId, job.id, 'end')) {
      const state = job.state as 'succeeded' | 'failed' | 'canceled' | 'lost';
      this.deps.sessions.emitEvent(entry.sessionId, 'gen', {
        phase: 'end',
        jobId: job.id,
        ...(entry.requestId ? { requestId: entry.requestId } : {}),
        state,
        assets: job.assets.map(({ id, name, kind, width, height, seconds }) => ({
          id,
          name,
          kind,
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
          ...(seconds ? { seconds } : {}),
        })),
        costUsd: job.actualUsd,
        ...(job.error ? { error: job.error } : {}),
      } satisfies GenEventData);
      // What came out was paid for, whether or not the provider has said how much yet.
      const cost = job.actualUsd ?? (state === 'succeeded' ? job.estimateUsd : 0);
      // `wiro:` only means "a generation", whoever ran it: it is in the history of every session.
      if (cost > 0) this.deps.sessions.recordExternalSpend(entry.sessionId, `wiro:${job.draft.model}`, cost, job.workflowStep ?? entry.step);
      if (entry.by === 'user' && state === 'succeeded') this.tellAgent(entry.sessionId);
      if (state === 'succeeded') void this.tag(entry, job);
    }
    this.drop(entry);
  }

  /** Puts tags on what came out. Of no importance to the run: where it cannot be done, there are none. */
  private async tag(entry: OpenGenJob, job: GenJobInfo): Promise<void> {
    const ids = job.assets.map((a) => a.id);
    if (!ids.length) return;
    // With every browser closed there is no sign-in to do it with: once one is back.
    if (!this.deps.token()) return void this.untagged.push([entry, job]);
    try {
      const { ask } = this.deps;
      const addTags = entry.tags ?? (ask ? await suggestTags((q) => ask(entry.sessionId, q), { kind: job.view.kind, prompt: job.draft.prompt }, knownTags(await this.library())) : []);
      if (!addTags.length) return;
      await this.change('PATCH', '/assets', { ids, addTags });
      this.deps.onTagged?.();
    } catch (err) {
      console.warn(`[gen] no tags for job ${job.id}:`, (err as Error).message);
    }
  }

  /** The agent hears of what the user made by themselves with their next message: until then, only the transcript has it. */
  private tellAgent(sessionId: string): void {
    const prompts = new Map<string, string>();
    let made: string[] = [];
    for (const e of this.deps.store.loadTranscript(sessionId)) {
      // What came before a message went with it.
      if (e.kind === 'user') made = [];
      if (e.kind !== 'gen') continue;
      const run = e.data as GenEventData;
      if (run.phase === 'start') {
        if (run.by === 'user') prompts.set(run.jobId, run.draft.prompt.trim().replace(/\s+/g, ' '));
      } else if (run.state === 'succeeded' && prompts.has(run.jobId)) {
        const prompt = prompts.get(run.jobId)!;
        const from = prompt && `, from "${prompt.length > 160 ? `${prompt.slice(0, 160)}…` : prompt}"`;
        made.push(run.assets.map((a) => `${a.kind} "${a.name}" (asset ${a.id})`).join(', ') + from);
      }
    }
    const before = made.length > TOLD_MAX ? `; and ${made.length - TOLD_MAX} before these` : '';
    this.deps.sessions.oweHint(
      sessionId,
      'gen',
      `(Lines: since your last turn the user generated this in the session's Gen AI tab: ${made.slice(-TOLD_MAX).join('; ')}${before}. asset_get opens one for you, asset_list with thisSession: true has all that was made here.)`,
    );
  }

  /** Storage has no such job. One that was shown as running is closed; one that never arrived was never there. */
  private vanish(entry: OpenGenJob): void {
    if (entry.jobId && this.deps.sessions.get(entry.sessionId) && !this.genEvent(entry.sessionId, entry.jobId, 'end')) {
      this.deps.sessions.emitEvent(entry.sessionId, 'gen', {
        phase: 'end',
        jobId: entry.jobId,
        ...(entry.requestId ? { requestId: entry.requestId } : {}),
        state: 'lost',
        assets: [],
        costUsd: null,
        error: { code: 'lost', message: 'The server no longer has this generation.' },
      } satisfies GenEventData);
    }
    this.drop(entry);
  }

  private drop(entry: OpenGenJob): void {
    const at = this.file.jobs.indexOf(entry);
    if (at >= 0) this.file.jobs.splice(at, 1);
    this.save();
    for (const wake of [...this.waiters]) wake();
  }

  private genEvent(sessionId: string, jobId: string, phase: GenEventData['phase']): GenEventData | undefined {
    for (const e of this.deps.store.loadTranscript(sessionId)) {
      if (e.kind !== 'gen') continue;
      const data = e.data as GenEventData;
      if (data.jobId === jobId && data.phase === phase) return data;
    }
    return undefined;
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), ms);
    // Nothing else may be keeping the process up; a job does not either.
    this.timer.unref?.();
  }

  /** Ask after every open job, each with its own key. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    let reached = true;
    try {
      for (const entry of [...this.file.jobs]) {
        if (this.sending.has(entry.clientKey) || !this.file.jobs.includes(entry)) continue;
        if (!this.deps.sessions.get(entry.sessionId)) {
          this.drop(entry);
          continue;
        }
        const res = await this.call('GET', '/gen/job', { readKey: entry.readKey });
        const job = res?.status === 200 ? (res.body as { job?: GenJobInfo } | null)?.job : undefined;
        // A press on the same card may have taken it up while this was asking.
        if (this.sending.has(entry.clientKey) || !this.file.jobs.includes(entry)) continue;
        if (job) {
          if (!entry.jobId) {
            this.begin(entry, job);
            this.deps.onArrived?.({ sessionId: entry.sessionId, requestId: entry.requestId, ...runOf(job) });
          }
          if (genEnded(job.state)) this.finish(entry, job);
        } else if (res?.status === 404) {
          if (entry.jobId || Date.now() - entry.at > ARRIVAL_GRACE_MS) this.vanish(entry);
        } else reached = false;
      }
    } catch (err) {
      reached = false;
      console.warn('[gen] poll failed:', err instanceof Error ? err.message : err);
    } finally {
      this.polling = false;
    }
    this.failures = reached ? 0 : this.failures + 1;
    if (this.file.jobs.length) this.schedule(Math.min(POLL_MAX_MS, this.pollMs * 2 ** Math.min(this.failures, 6)));
  }

  /** The jobs this session has run, whoever started them. */
  jobsOf(sessionId: string): Set<string> {
    return new Set(this.deps.store.loadTranscript(sessionId).flatMap((e) => (e.kind === 'gen' ? [(e.data as GenEventData).jobId] : [])));
  }

  /** What a run of this session was started with. */
  started(sessionId: string, jobId: string): Extract<GenEventData, { phase: 'start' }> | null {
    const start = this.genEvent(sessionId, jobId, 'start');
    return start?.phase === 'start' ? start : null;
  }

  /** Where one of this session's jobs stands; null when it has none by that id. */
  jobStatus(sessionId: string, jobId: string): GenJobStatus | null {
    const end = this.genEvent(sessionId, jobId, 'end');
    if (end?.phase === 'end') {
      const { state, assets, costUsd, error } = end;
      return { state, jobId, assets, costUsd, ...(error ? { error: `${genErrorText(error)}${error.message ? `: ${error.message}` : ''}` } : {}) };
    }
    // Followed until its end is written, so one that is neither is a copy's: a forked session has the start of a run that ends in the other.
    return this.file.jobs.some((j) => j.jobId === jobId && j.sessionId === sessionId) ? { state: 'running', jobId } : null;
  }

  /** A message is on its way into a session's turn: whoever waits there looks up (waitForJob). */
  spokenTo(): void {
    for (const wake of [...this.waiters]) wake();
  }

  /**
   * The same, once it has ended or `ms` have passed; also when the turn that waits is
   * stopped, or is sent a message, which the agent reads only once this has returned.
   */
  async waitForJob(sessionId: string, jobId: string, ms: number, signal?: AbortSignal): Promise<GenJobStatus | null> {
    const until = Date.now() + ms;
    for (;;) {
      const now = this.jobStatus(sessionId, jobId);
      const left = until - Date.now();
      if (!now || now.state !== 'running' || left <= 0 || signal?.aborted || this.deps.sessions.get(sessionId)?.steering?.length) return now;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.waiters.delete(done);
          signal?.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, left);
        this.waiters.add(done);
        signal?.addEventListener('abort', done);
      });
    }
  }

  /** What a client sent, as a draft its model can run; null for anything else. */
  async check(answer: unknown): Promise<GenCard | null> {
    if (!this.enabled) return null;
    const slug = (answer as Partial<GenDraft> | null)?.model;
    const m = (await this.models().catch(() => [])).find((x) => x.slug === slug);
    const draft = m && normalizeGenAnswer(m, answer);
    return m && draft ? { draft, summary: summaryOf(m, draft) } : null;
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** An agent names the user's annotations by their numbers; where they are is taken from the picture they drew on. A string: what is wrong. */
function withAnnotations(refs: GenRef[], raw: unknown, drawnOn: DrawnPicture[]): GenRef[] | string {
  if (!Array.isArray(raw)) return '`annotations` must be a list of { assetId, number }.';
  const marks = new Map<string, PictureMark[]>();
  for (const one of raw as ({ assetId?: unknown; attachment?: unknown; number?: unknown; comment?: unknown } | null)[]) {
    const ref = refs.find((r) => r.id === text(one?.assetId));
    if (!ref) return `An annotation is on "${text(one?.assetId)}", which is not in \`referenceAssetIds\`.`;
    const named = text(one?.attachment);
    const picture = drawnOn.find((p) => (named ? p.name === named : p.asset === ref.id)) ?? drawnOn.find((p) => !named && !p.asset && p.name === ref.name);
    if (!picture) return `The user drew nothing on ${named || ref.name}. For an attachment that is no asset, give its file name as \`attachment\`.`;
    const mark = picture.marks[Number(one?.number) - 1];
    if (!mark) return `There is no annotation ${String(one?.number)} on ${picture.name}: it has ${picture.marks.length}.`;
    marks.set(ref.id, [...(marks.get(ref.id) ?? []), { ...mark, comment: text(one?.comment) || mark.comment }]);
  }
  return refs.map((r) => (marks.has(r.id) ? { ...r, marks: marks.get(r.id) } : r));
}

/** Settings as an agent writes them: an object, or one in a string. */
function readSettings(raw: unknown): Record<string, unknown> | null {
  let value = raw ?? {};
  if (typeof value === 'string') {
    try {
      value = value.trim() ? JSON.parse(value) : {};
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** A `gen_propose` input, complete: what the card draws, the transcript keeps and the tool is run with. */
function cardInput(m: GenModel, draft: GenDraft, alternatives: string[]): Record<string, unknown> {
  return {
    // The tool's own required argument: an approved call is checked against its schema.
    modelSlug: draft.model,
    ...draft,
    refs: givenTo(m, draft).refs.map((r) => r.ref),
    alternatives,
    summary: summaryOf(m, draft),
  };
}

const summaryOf = (m: GenModel, draft: GenDraft): GenAskSummary => ({ title: titleOf(m, draft), estimateUsd: costOf(m, draft).total, model: m.name });

const runOf = (job: GenJobInfo): GenRun => ({
  jobId: job.id,
  draft: job.draft,
  summary: { title: job.view.title, estimateUsd: job.estimateUsd, model: job.view.model },
});

/** The workflow step a run started now belongs to. */
function openStep(meta: SessionMeta): number | undefined {
  const wf = meta.workflow;
  if (!wf?.started) return undefined;
  const status = wf.stepStatuses[wf.stepIndex];
  return status === 'running' || status === 'waiting-approval' ? wf.stepIndex : undefined;
}
