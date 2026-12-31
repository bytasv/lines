import type { GenError } from '../../../shared/genAi.ts';
import { falInput, modelFromFal, type FalCurated } from '../../../shared/genFal.ts';
import { ProviderError, aboutSafety, short, taskError, type GenProvider, type ProviderTask, type ProviderVerdict } from './provider.ts';

/** fal.ai, as far as generation needs it. Its docs: https://fal.ai/docs/llms.txt */
const QUEUE_URL = 'https://queue.fal.run';
const PRICING_URL = 'https://api.fal.ai/v1/models/pricing';
/** How long a price is taken for what it was. */
const PRICE_TTL_MS = 60 * 60_000;
const TIMEOUT_MS = 30_000;
const SUBMIT_TIMEOUT_MS = 60_000;
/** How long fal keeps a result's files: well past the time `save` in jobs.ts goes on trying. */
export const FILES_KEPT_S = 24 * 60 * 60;

export class FalError extends ProviderError {
  constructor(
    message: string,
    verdict: ProviderVerdict,
    /** The HTTP status; null when there was no answer. */
    readonly status: number | null,
  ) {
    super(message, verdict);
    this.name = 'FalError';
  }
  override get forLog(): string {
    return `HTTP ${this.status}: ${this.message}`;
  }
}

export interface FalClient {
  configured: boolean;
  /** Starts a run, and answers `{endpoint}#{request id}`: a request is only found under its app. */
  submit(endpoint: string, input: Record<string, unknown>): Promise<string>;
  task(id: string): Promise<ProviderTask>;
  stop(id: string): Promise<void>;
}

/** Where a run is read: under the owner and the app alone, whatever else the endpoint names. */
export function requestUrl(id: string, base = QUEUE_URL): string {
  const [endpoint, request] = id.split('#');
  return `${base}/${endpoint.split('/').slice(0, 2).join('/')}/requests/${request}`;
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** fal's error in words: a sentence, or a list with the kind and the message of each. */
function said(body: unknown): string {
  const { detail, error } = record(body);
  if (Array.isArray(detail)) return detail.map((d) => [record(d).type, record(d).msg].filter((x) => typeof x === 'string' && x).join(': ')).join('; ');
  return [detail, error].find((x): x is string => typeof x === 'string' && !!x) ?? '';
}

/** How many of its units fal bills for a run, which its result says. */
function unitsOf(res: Response): number | null {
  const units = res.headers.get('x-fal-billable-units');
  return units && Number.isFinite(Number(units)) ? Number(units) : null;
}

const verdictOf = (status: number): ProviderVerdict => (status === 429 ? 'busy' : status >= 400 && status < 500 ? 'refused' : 'unknown');

const ENDED = { outputs: [], chargedUsd: null, totalUsd: null };

function outputsOf(result: Record<string, unknown>): { made: ProviderTask['outputs']; flagged: boolean } {
  // One file or a list, under what it is. Some give both, and then the list may be empty.
  const files = [result.images, result.image, result.video, result.audio].map((f) => (Array.isArray(f) ? f : f ? [f] : [])).find((f) => f.length) ?? [];
  // One that was found unsafe comes as a black picture.
  const unsafe = Array.isArray(result.has_nsfw_concepts) ? result.has_nsfw_concepts : [];
  const made = files.flatMap((f, i) => {
    const { url, content_type: mime } = record(f);
    return typeof url === 'string' && url && unsafe[i] !== true ? [{ url, mime: typeof mime === 'string' ? mime : '' }] : [];
  });
  return { made, flagged: !made.length && unsafe.includes(true) };
}

export function createFal(options: { apiKey?: string; fetch?: typeof fetch; baseUrl?: string; pricingUrl?: string }): FalClient {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl ?? QUEUE_URL;
  /**
   * Results as they were read. fal keeps the answer for an hour at most (six minutes for a long
   * one) when it is asked not to store it, and saving one may be tried for longer than that.
   */
  const results = new Map<string, ProviderTask>();

  async function call(method: string, url: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<{ status: number; ok: boolean; data: unknown; units: number | null; ofTheRun: boolean }> {
    try {
      const res = await doFetch(url, {
        method,
        headers: {
          authorization: `Key ${options.apiKey ?? ''}`,
          ...(body === undefined
            ? {}
            : {
                'content-type': 'application/json',
                // Prompts and pictures are not kept in our request history there.
                'x-fal-store-io': '0',
                'x-fal-object-lifecycle-preference': JSON.stringify({ expiration_duration_seconds: FILES_KEPT_S }),
              }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { status: res.status, ok: res.ok, data: await res.json().catch(() => null), units: unitsOf(res), ofTheRun: res.headers.has('x-fal-served-from') || res.headers.has('x-fal-error-type') };
    } catch (err) {
      throw new FalError(`no answer from fal: ${(err as Error).message}`, 'unknown', null);
    }
  }
  const prices = new Map<string, { usd: number; at: number }>();
  /** What a unit of an endpoint costs our account; null when fal does not say. */
  async function unitPrice(endpoint: string): Promise<number | null> {
    const known = prices.get(endpoint);
    if (known && Date.now() - known.at < PRICE_TTL_MS) return known.usd;
    const answer = await call('GET', `${options.pricingUrl ?? PRICING_URL}?endpoint_id=${encodeURIComponent(endpoint)}`).catch(() => null);
    const list = answer?.ok ? record(answer.data).prices : null;
    const { unit_price: usd, currency } = record((Array.isArray(list) ? list : []).find((p) => record(p).endpoint_id === endpoint));
    if (typeof usd !== 'number' || currency !== 'USD') return null;
    prices.set(endpoint, { usd, at: Date.now() });
    return usd;
  }
  /** What a run that has ended was billed; null when that cannot be told. */
  async function charged(id: string, units: number | null): Promise<number | null> {
    if (!units) return units;
    const usd = await unitPrice(id.split('#')[0]);
    return usd === null ? null : units * usd;
  }

  const failure = ({ status, data }: { status: number; data: unknown }) => new FalError(said(data) || `fal answered HTTP ${status}`, verdictOf(status), status);

  return {
    configured: Boolean(options.apiKey),

    async submit(endpoint, input) {
      const answer = await call('POST', `${base}/${endpoint}`, input, SUBMIT_TIMEOUT_MS);
      if (!answer.ok) throw failure(answer);
      const id = record(answer.data).request_id;
      if (typeof id !== 'string' || !id) throw new FalError('fal returned no request id', 'unknown', answer.status);
      return `${endpoint}#${id}`;
    },

    async task(id) {
      const known = results.get(id);
      if (known) return known;
      const url = requestUrl(id, base);
      const answer = await call('GET', `${url}/status`);
      if (!answer.ok) throw failure(answer);
      const { status, error, error_type: kind } = record(answer.data);
      if (status !== 'COMPLETED') return { ...ENDED, state: 'waiting', error: '' };

      // One that failed is COMPLETED too, and its status does not always say so. Its result does, and why:
      // an error that names the machine it ran on is the run's own, and no hiccup of fal's.
      const result = await call('GET', url);
      const chargedUsd = await charged(id, result.units);
      if (kind === 'client_cancelled' || result.status === 499) return { ...ENDED, state: 'canceled', chargedUsd, cost: 'unsaid', error: '' };
      if (result.ok && !error) {
        const { made, flagged } = outputsOf(record(result.data));
        const done: ProviderTask = made.length
          ? { ...ENDED, state: 'succeeded', outputs: made, chargedUsd, cost: 'as-expected', error: '' }
          : // It ran, so it is paid for.
            { ...ENDED, state: 'failed', chargedUsd, cost: 'as-expected', error: flagged ? 'The result was flagged by the safety checker' : 'The model sent no result' };
        results.set(id, done);
        setTimeout(() => results.delete(id), FILES_KEPT_S * 1000).unref();
        return done;
      }
      // Neither says that the run failed: fal could not answer just now.
      if (!error && !result.ofTheRun && (result.status >= 500 || result.status === 401 || result.status === 403 || result.status === 429)) throw failure(result);
      const words = result.ok ? '' : said(result.data);
      return {
        ...ENDED,
        state: 'failed',
        // What broke on its side is never charged. One that ran, and whose answer is no longer
        // there, is. A refused input may be, and nothing says whether.
        ...(result.status >= 500 ? { chargedUsd: chargedUsd ?? 0 } : { chargedUsd, cost: result.status === 404 && !error ? 'as-expected' : 'unsaid' }),
        error: words || String(error ?? ''),
      };
    },

    async stop(id) {
      const answer = await call('PUT', `${requestUrl(id, base)}/cancel`);
      // 400: it had ended already.
      if (!answer.ok && answer.status !== 400) throw failure(answer);
    },
  };
}

export function falSubmitError(err: ProviderError): GenError {
  const status = err instanceof FalError ? err.status : null;
  if (aboutSafety(err.message)) return { code: 'safety', message: short(err.message) };
  if (status === 400 || status === 422) return { code: 'input', message: short(err.message) };
  if (status === 404) return { code: 'provider', message: 'The model is no longer offered' };
  return { code: 'provider', message: 'The run was turned down' };
}

/** fal as Gen AI knows a provider. No `slots`: what is over our limit waits in fal's own queue. */
export const falProvider = (client: FalClient): GenProvider<FalCurated> => ({
  id: 'fal',
  configured: client.configured,
  read: async () => 'code',
  model: (c) => modelFromFal(c),
  input: falInput,
  submit: (target, input) => client.submit(target, input),
  task: (id) => client.task(id),
  stop: (id) => client.stop(id),
  submitError: falSubmitError,
  taskError,
});
