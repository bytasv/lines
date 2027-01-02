/**
 * What each provider's engine can actually do.
 *
 * P1 answered that question with an ad-hoc `providerForModel(...) === 'openai'`
 * at every site that cared — the composer, the transcript, the queue, the context
 * chip, `sessions.ts`, `workflows.ts`. That works at one or two sites and rots at
 * six: the checks drift, nobody can list what a provider supports, and every new
 * capability means finding them all again.
 *
 * So the question is answered once, here, and the call sites ask about a
 * *capability* rather than about a vendor. A site that reads `caps.interject`
 * keeps working when a third provider arrives, or when codex gains steering;
 * a site that reads `=== 'openai'` does not.
 *
 * The table describes the engine as currently wired, not the vendor's ceiling:
 * the flags move as the integration does, and flipping one is how a capability
 * ships.
 */
import type { ModelProvider, ReasoningEffort } from './types.ts';
import { providerForModel, resolveModelId } from './types.ts';

export interface ProviderCapabilities {
  /** Token-level deltas reach the transcript while the turn runs. */
  streaming: boolean;
  /** Tool calls can be gated on a permission card. */
  approvals: boolean;
  /** Plan mode is a real gate, not merely a read-only sandbox. */
  planMode: boolean;
  /** A queued prompt can be delivered into a turn already running ("Send now"). */
  interject: boolean;
  /**
   * A PDF can ride such a message. Claude's CLI reads one in an ordinary prompt
   * but drops it, without a word, from a message that joins the turn between tool
   * calls (measured on 2.1.325, server/scripts/spike-interject-ack.ts). Codex is
   * told the file's path instead.
   */
  interjectPdf: boolean;
  /** The conversation can be compacted. */
  compact: boolean;
  /** The session reports context occupancy, so the ring has a denominator. */
  contextWindow: boolean;
  /** The transcript can be truncated and the conversation re-pointed at it. */
  rewind: boolean;
  /** Lines' own workflow tools are hosted inside the session. */
  linesTools: boolean;
  /** The user's MCP connections apply to the session. */
  mcpConnections: boolean;
  /**
   * Turns report a USD cost, not just tokens.
   *
   * Reads as "cost is provider-reported truth", and that is the whole of it: it
   * is false for OpenAI even though Lines does show an OpenAI session a dollar
   * figure, because that figure is computed from a static price table
   * (`shared/estimateSpend.ts`) rather than reported. Flipping it to true would
   * both stop the estimator running and erase the only signal that tells a
   * rendered figure apart from a real one.
   */
  cost: boolean;
  /**
   * Reasoning-effort levels this engine accepts, weakest first. Empty = no
   * control, and the picker hides itself the way `linesTools` and `rewind`
   * already gate UI.
   *
   * A list rather than a boolean plus a table elsewhere: the picker needs the
   * values anyway, and a flag would put the vocabulary somewhere this file could
   * not keep honest.
   */
  reasoningEfforts: readonly ReasoningEffort[];
  /**
   * A pending plan card can be asked side questions by a forked, read-only copy
   * of the session's conversation (`server/src/planSideChat.ts`). Off for codex
   * until it has a fork that does not rebind the live thread.
   */
  planSideChat: boolean;
}

const ANTHROPIC: ProviderCapabilities = {
  streaming: true,
  approvals: true,
  planMode: true,
  interject: true,
  interjectPdf: false,
  compact: true,
  contextWindow: true,
  rewind: true,
  linesTools: true,
  mcpConnections: true,
  cost: true,
  // The Agent SDK's top-level `effort` option (`EffortLevel` in sdk.d.ts).
  reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  planSideChat: true,
};

/**
 * Codex over the app-server transport.
 *
 * `approvals` is on: codex asks before it acts, and the request is routed back
 * into the same permission card, auto-guard and allowlist a Claude call goes
 * through. `planMode` rides with it — plan mode is a read-only sandbox *plus* a
 * gate, and the gate is what was missing.
 *
 * `linesTools` is on, by a different route than Claude's: codex spawns every MCP
 * server as a child process, so the tools it hosts in-process for the SDK are
 * served to codex by a real stdio server (`linesMcpStdio.ts`) that proxies back
 * to the bridge, which raises the card of each write itself. Codex names one server for the whole CODEX_HOME, so the bridge
 * finds the calling session by the thread id each call carries; a call whose
 * thread no session owns gets the reads only.
 *
 * `cost` is the exception — false because codex genuinely reports tokens and
 * never a price, so it stays false on a subscription login.
 *
 * Workflow steps run on either provider, with one rule the Claude-only era never
 * needed: a step that changes provider cannot inherit the previous step's
 * conversation — see `providerSwitchNeedsFreshStart`. That is a property of the
 * *pair* of steps, not of a provider, so it is a function rather than a flag here.
 *
 * `mcpConnections` is on, but covers a narrower set of connections than the
 * Claude path: codex expresses a stdio server fully, an HTTP server whose only
 * credential is a bearer token, and nothing else. A connection it cannot
 * express is reported to the user rather than dropped — see
 * `McpConnections.codexServerConfigs`.
 */
const OPENAI: ProviderCapabilities = {
  streaming: true,
  approvals: true,
  planMode: true,
  interject: true,
  interjectPdf: true,
  compact: true,
  contextWindow: true,
  rewind: true,
  linesTools: true,
  mcpConnections: true,
  cost: false,
  // Measured against a real `codex app-server`, not taken from OpenAI's config
  // reference: that reference lists `minimal`, and a turn sent with it fails
  // outright — "Unsupported value: 'minimal' is not supported with the
  // 'gpt-5.6-terra' model. Supported values are: 'none', 'low', 'medium',
  // 'high', 'xhigh', and 'max'." `none` is left out because "no choice" is
  // already expressed by the field being absent, which hands the turn to codex's
  // own preset rather than turning reasoning off.
  reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  // `forkCodex` rebinds the live session to the fork, which a side chat must
  // never do while the plan review is open.
  planSideChat: false,
};

const TABLE: Record<ModelProvider, ProviderCapabilities> = {
  anthropic: ANTHROPIC,
  openai: OPENAI,
  // Over `agy acp`, each of these seen working on 1.6.7 (server/scripts/spike-agy-acp.ts).
  antigravity: {
    streaming: true, approvals: true, planMode: true, interject: true,
    interjectPdf: true, compact: true, contextWindow: true, rewind: true,
    linesTools: true, mcpConnections: true, cost: false, planSideChat: false,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
  },
};

export function capabilitiesFor(provider: ModelProvider): ProviderCapabilities {
  return TABLE[provider];
}

/**
 * Capabilities of the provider a model runs on. The common form, since provider
 * is always derived from `meta.model` and never stored.
 */
export function capabilitiesForModel(
  modelId: string,
  providerOf: (id: string) => ModelProvider,
): ProviderCapabilities {
  return capabilitiesFor(providerOf(modelId));
}

/**
 * Does moving from one provider to another have to start a fresh conversation?
 *
 * Always, and it is not a policy choice: nothing carries context between a
 * `claudeSessionId` and a `codexThreadId`. A step that changed provider while
 * inheriting the previous step's conversation would hand the new model a
 * transcript it has never seen and cannot read — so the conversation is dropped
 * and the step starts from the hand-off text instead.
 *
 * One function rather than an `a !== b` at each site, because the workflow
 * editor, the workflow runner and the step validator all have to agree on the
 * answer, and a rule spelt out three times is a rule that drifts.
 */
export function providerSwitchNeedsFreshStart(from: ModelProvider, to: ModelProvider): boolean {
  return from !== to;
}

/**
 * Each provider's model at roughly the same tier as a model of the other, for
 * remapping a whole run onto one provider. Keyed on current ids only; a retired
 * id is resolved first.
 */
const TIER_MAP: Record<string, string> = {
  'claude-fable-5-2': 'gpt-6.3-astra',
  'claude-opus-5-6': 'gpt-6.3-astra',
  'claude-sonnet-5-6': 'gpt-6.2-sol',
  'claude-haiku-5-5': 'gpt-6-luna',
  'gpt-6.3-astra': 'claude-opus-5-6',
  'gpt-6.2-sol': 'claude-sonnet-5-6',
  'gpt-6.1-terra': 'claude-sonnet-5-6',
  'gpt-6-luna': 'claude-haiku-5-5',
};

/**
 * The model on `provider` at the same tier as `id`. A model already on that
 * provider comes back resolved; one the table does not map comes back unchanged.
 */
export function equivalentModel(id: string, provider: ModelProvider): string {
  const resolved = resolveModelId(id);
  if (providerForModel(resolved) === provider) return resolved;
  if (provider === 'antigravity') return /haiku|luna|terra|sonnet|sol/.test(resolved) ? 'agy:gemini-4-hydrogen' : 'agy:gemini-helium';
  if (providerForModel(resolved) === 'antigravity') {
    const fast = resolved.includes('hydrogen');
    return provider === 'anthropic' ? (fast ? 'claude-sonnet-5-6' : 'claude-opus-5-6') : (fast ? 'gpt-6.2-sol' : 'gpt-6.3-astra');
  }
  const mapped = TIER_MAP[resolved];
  return mapped && providerForModel(mapped) === provider ? mapped : id;
}

/** Whether a message with these attachments can join a turn that is already running. */
export function canInterjectWith(
  caps: Pick<ProviderCapabilities, 'interject' | 'interjectPdf'>,
  attachments: readonly { mediaType: string }[] = [],
): boolean {
  return caps.interject && (caps.interjectPdf || !attachments.some((a) => a.mediaType === 'application/pdf'));
}
