import type { GenDraft, GenError, GenModel, GenProviderId, ProviderRun } from '../../../shared/genAi.ts';
import type { CuratedModel } from './curated.ts';

/**
 * What the rest of Gen AI knows of whoever runs a model. A provider is one client that
 * implements this, its entries in curated.ts, a line in providers.ts and an id in
 * `GenProviderId`. Its field names, error codes and price lists stay behind it.
 */
export interface GenProvider<C extends CuratedModel = CuratedModel> {
  id: GenProviderId;
  /** It has a key. Without one its models are not on offer. */
  configured: boolean;
  /** What the provider says of a model today; null when it has dropped it. */
  read(c: C): Promise<ProviderSource | null>;
  /** That as a Lines model. Pure, so a kept source can be built again. */
  model(c: C, source: ProviderSource): GenModel;
  input(m: GenModel, draft: GenDraft, run: ProviderRun): Record<string, unknown>;
  /** Starts a run of a model's half, and answers its id. Throws a `ProviderError`, whose verdict says what may be done next. */
  submit(target: string, input: Record<string, unknown>): Promise<string>;
  task(id: string): Promise<ProviderTask>;
  /** Stops a run wherever it is. That it has ended is for `task` to say. */
  stop(id: string): Promise<void>;
  /** Only where the provider refuses what is over its limit. */
  slots?: Slots;
  /** A refused submit in words for the user. Our own account's troubles (balance, limits, keys) are not theirs to read. */
  submitError(err: ProviderError): GenError;
  /** A failed run in words for the user. */
  taskError(text: string): GenError;
}

/** A model as its provider tells it, one half beside the other: what `gen_models` keeps. */
export interface KeptSource {
  schema: { main: object; edit?: object };
  price: { main?: unknown; edit?: unknown };
}
/** `code`: all there is to know stands in Lines' own code, so there is nothing to keep. */
export type ProviderSource = KeptSource | 'code';

/**
 * What an error means for a run being submitted:
 * - `busy`: turned away for now, nothing started. Ask again later.
 * - `refused`: a clear no. Nothing started, and nothing is charged.
 * - `unknown`: it may have started. Never send it again: that would pay twice.
 */
export type ProviderVerdict = 'busy' | 'refused' | 'unknown';

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly verdict: ProviderVerdict,
    /** Turned away because our account has all it may have under way: it waits for its turn. */
    readonly accountFull = false,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
  /** The same for our log, with whatever code the provider gave. */
  get forLog(): string {
    return this.message;
  }
}

/** A run at its provider. */
export interface ProviderTask {
  state: 'waiting' | 'succeeded' | 'failed' | 'canceled';
  outputs: { url: string; mime: string }[];
  /** What our account paid. Null until it is booked. */
  chargedUsd: number | null;
  /** The list price. */
  totalUsd: number | null;
  /**
   * Set by a provider that never says what a run cost, so that nobody waits for it:
   * `as-expected`, it is what the run was estimated at; `unsaid`, nothing is claimed.
   */
  cost?: 'as-expected' | 'unsaid';
  error: string;
}

/** How many runs a provider takes from us at once, as far as that is known. */
export interface Slots {
  /** How many may be under way at once; null for as many as there are. */
  room(): number | null;
  /** One was taken, which made `under way` this many. */
  taken(underWay: number): void;
  /** One was refused for the account's sake. */
  refused(err: ProviderError): void;
}

const SAFETY =
  /safety|moderat|nsfw|content.?polic|polic(y|ies) violation|prohibited|sensitive|blocked|flagged|not allowed by|inappropriate|copyright|raimediafiltered|sexual|violence/i;
const BUSY = /rate.?limit|too many requests|overloaded|capacity|concurren|\b429\b|\b503\b/i;
const INPUT = /invalid|unsupported|must be|required|not supported|out of range|dimension|too (large|small|long)/i;

export const aboutSafety = (text: string): boolean => SAFETY.test(text);

export const short = (s: string): string => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** A run that came back failed, sorted by what a user can do about it. */
export function taskError(text: string): GenError {
  const code = SAFETY.test(text) ? 'safety' : BUSY.test(text) ? 'busy' : INPUT.test(text) ? 'input' : 'provider';
  return { code, message: short(text) || 'The model reported a failure and gave no reason' };
}
