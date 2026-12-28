import { createHmac, randomBytes } from 'node:crypto';
import type { GenError } from '../../../shared/genAi.ts';
import type { WiroTool } from '../../../shared/genWiro.ts';

/** wiro.ai, as far as generation needs it. Its docs: https://wiro.ai/docs/llms.txt */
const BASE_URL = 'https://api.wiro.ai/v1';
const TIMEOUT_MS = 30_000;
/** wiro downloads what a run is made from before it answers, and that may be several clips. */
const SUBMIT_TIMEOUT_MS = 240_000;

/**
 * What an error means for a run being submitted:
 * - `busy`: turned away for now, nothing started. Ask again later.
 * - `refused`: a clear no. Nothing started, and nothing is charged.
 * - `unknown`: it may have started. Never send it again: that would pay twice.
 */
export type WiroVerdict = 'busy' | 'refused' | 'unknown';

export class WiroError extends Error {
  constructor(
    message: string,
    readonly verdict: WiroVerdict,
    /** wiro's `errors[].code`; null when there was no answer of its own. */
    readonly code: number | null,
  ) {
    super(message);
    this.name = 'WiroError';
  }
}

interface WiroAnswer {
  result?: unknown;
  errors?: { code?: unknown; message?: unknown }[];
}

/** A run at wiro, as `/Task/Detail` tells it. */
export interface WiroTask {
  state: 'waiting' | 'succeeded' | 'failed' | 'canceled';
  outputs: { url: string; mime: string }[];
  /** What the wallet paid. Null until it is booked. */
  chargedUsd: number | null;
  /** The list price. */
  totalUsd: number | null;
  error: string;
}

export interface WiroClient {
  configured: boolean;
  detail(slug: string): Promise<WiroTool | null>;
  submit(slug: string, input: Record<string, unknown>): Promise<string>;
  task(taskId: string): Promise<WiroTask>;
  /** Stops a run wherever it is: out of the queue, or while it runs. */
  stop(taskId: string): Promise<void>;
}

/** `HMAC-SHA256(key = apiKey, message = secret + nonce)` as hex. */
export function wiroSignature(apiKey: string, apiSecret: string, nonce: string): string {
  return createHmac('sha256', apiKey).update(`${apiSecret}${nonce}`).digest('hex');
}

const amount = (v: unknown): number | null =>
  v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

function answerError(body: WiroAnswer, status: number): WiroError {
  const first = body.errors?.[0];
  const code = amount(first?.code);
  const message = typeof first?.message === 'string' && first.message ? first.message : `wiro answered HTTP ${status}`;
  // Its server failed, whatever it says about why.
  if (status >= 500) return new WiroError(message, 'unknown', code);
  if (code === 96 || status === 429) return new WiroError(message, 'busy', code);
  // 110 is a charge that went through and was not saved: a retry charges again.
  if (code === 110) return new WiroError(message, 'unknown', code);
  return new WiroError(message, 'refused', code);
}

export function createWiro(options: {
  apiKey?: string;
  /** Set for a project with signature auth. */
  apiSecret?: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}): WiroClient {
  const { apiKey, apiSecret } = options;
  const doFetch = options.fetch ?? fetch;

  const headers = (): Record<string, string> => {
    const out: Record<string, string> = { 'content-type': 'application/json' };
    if (!apiKey) return out;
    out['x-api-key'] = apiKey;
    if (apiSecret) {
      const nonce = `${Date.now()}${randomBytes(4).readUInt32BE(0)}`;
      out['x-nonce'] = nonce;
      out['x-signature'] = wiroSignature(apiKey, apiSecret, nonce);
    }
    return out;
  };

  async function post<T extends WiroAnswer>(path: string, body: unknown, timeoutMs = TIMEOUT_MS): Promise<T> {
    let res: Response;
    let data: T | null = null;
    try {
      res = await doFetch(`${options.baseUrl ?? BASE_URL}${path}`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      data = (await res.json().catch(() => null)) as T | null;
    } catch (err) {
      throw new WiroError(`no answer from wiro: ${(err as Error).message}`, 'unknown', null);
    }
    if (!data || typeof data !== 'object') {
      const verdict = res.status === 429 ? 'busy' : res.status >= 400 && res.status < 500 ? 'refused' : 'unknown';
      throw new WiroError(`wiro answered HTTP ${res.status} without JSON`, verdict, null);
    }
    if (!res.ok) throw answerError(data, res.status);
    return data;
  }

  return {
    configured: Boolean(apiKey),

    async detail(slug) {
      const [slugowner, slugproject] = slug.split('/');
      const body = await post<WiroAnswer & { tool?: WiroTool[] }>('/Tool/Detail', { slugowner, slugproject });
      const tool = body.tool?.[0];
      if (tool) return tool;
      // Gone from its catalogue, which is not the same as a failed call.
      const err = body.errors?.[0];
      if (!err || Number(err.code) === 1) return null;
      throw answerError(body, 200);
    },

    async submit(slug, input) {
      const body = await post<WiroAnswer & { taskid?: unknown }>(`/Run/${slug}`, input, SUBMIT_TIMEOUT_MS);
      const id = typeof body.taskid === 'string' || typeof body.taskid === 'number' ? String(body.taskid) : '';
      if (id && id !== '0') return id;
      if (body.errors?.length) throw answerError(body, 200);
      throw new WiroError('wiro returned no task id', 'unknown', null);
    },

    async task(taskId) {
      const body = await post<WiroAnswer & { tasklist?: Record<string, unknown>[] }>('/Task/Detail', { taskid: taskId });
      const task = body.tasklist?.[0];
      if (!task) throw answerError(body, 200);
      const outputs = (Array.isArray(task.outputs) ? task.outputs : []).flatMap((o: { url?: unknown; contenttype?: unknown }) =>
        typeof o?.url === 'string' && o.url ? [{ url: o.url, mime: typeof o.contenttype === 'string' ? o.contenttype : '' }] : [],
      );
      const error = [task.debugerror, task.debugoutput].find((s): s is string => typeof s === 'string' && !!s.trim())?.trim() ?? '';
      return {
        // task_error and task_end still come before postprocessing: only these two are final.
        state:
          task.status === 'task_cancel'
            ? 'canceled'
            : task.status !== 'task_postprocess_end'
              ? 'waiting'
              : String(task.pexit) === '0' && outputs.length
                ? 'succeeded'
                : 'failed',
        outputs,
        chargedUsd: amount(task.chargedcost),
        totalUsd: amount(task.totalcost),
        error,
      };
    },

    async stop(taskId) {
      // Which of the two applies depends on where it is by now; the other just says no.
      const cancel = await post<WiroAnswer>('/Task/Cancel', { taskid: taskId }).catch(() => null);
      if (cancel && cancel.result !== false && !cancel.errors?.length) return;
      const kill = await post<WiroAnswer>('/Task/Kill', { taskid: taskId });
      if (kill.result === false) throw answerError(kill, 200);
    },
  };
}

const SAFETY =
  /safety|moderat|nsfw|content.?polic|polic(y|ies) violation|prohibited|sensitive|blocked|flagged|not allowed by|inappropriate|copyright|raimediafiltered|sexual|violence/i;
const BUSY = /rate.?limit|too many requests|overloaded|capacity|concurren|\b429\b|\b503\b/i;
const INPUT = /invalid|unsupported|must be|required|not supported|out of range|dimension|too (large|small|long)/i;

const short = (s: string) => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** A run that came back failed, sorted by what a user can do about it. */
export function taskError(text: string): GenError {
  const code = SAFETY.test(text) ? 'safety' : BUSY.test(text) ? 'busy' : INPUT.test(text) ? 'input' : 'provider';
  return { code, message: short(text) || 'The model reported a failure and gave no reason' };
}

/** A refused submit. Our own account's troubles (balance, limits, keys) are not the user's to read. */
export function submitError(err: WiroError): GenError {
  if (err.code === 120 || err.code === 121) return SAFETY.test(err.message) ? { code: 'safety', message: short(err.message) } : { code: 'input', message: short(err.message) };
  if (err.code === 1) return { code: 'provider', message: 'The model is no longer offered' };
  if (SAFETY.test(err.message)) return { code: 'safety', message: short(err.message) };
  return { code: 'provider', message: 'The provider turned the run down' };
}
