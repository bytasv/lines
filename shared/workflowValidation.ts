/**
 * Workflow/step validation shared by the browser editor and the server.
 *
 * Historically the only gate was the editor's own `validate()`, which meant an
 * unattended writer (the MCP tool surface) could put an unrunnable workflow on
 * disk and into other users' shared views. The rules live here so both callers
 * enforce the same thing.
 *
 * NOTE: `./types.ts` re-exports this module, so the two form an import cycle.
 * Nothing here may read a runtime binding from `./types.ts` at module top level
 * — only inside function bodies, by which time both modules are initialized.
 */
import type {
  ModelProvider,
  PermissionMode,
  ReasoningEffort,
  RoutingRule,
  StepContent,
  StepGoalSpec,
  WorkflowStepOverride,
} from './types.ts';
import { clampGoalMaxTurns, isKnownModel, LEGACY_MODEL_MAP, providerForModel, resolveModelId } from './types.ts';
// Safe despite the cycle note below: providers.ts imports only *types* from
// './types.ts', so it holds no runtime binding that could still be uninitialized.
import { capabilitiesFor } from './providers.ts';

/** The runtime reads `{outputs.<name>}` with `[\w-]+`, so anything else is unreferenceable. */
export const OUTPUT_NAME_RE = /^[A-Za-z0-9_-]+$/;
export const OUTPUT_NAME_HINT = 'Letters, digits, - and _ only';

/** Kept in sync with the `PermissionMode` union by construction — adding a mode breaks the build here. */
const PERMISSION_MODE_SET: Record<PermissionMode, true> = {
  default: true,
  auto: true,
  plan: true,
  acceptEdits: true,
  bypassPermissions: true,
};

const OUTPUT_TOKEN_RE = /\{outputs\.([\w-]+)\}/g;

/** Guards against a runaway name in a permission card or a shared workflow list. */
export const MAX_WORKFLOW_NAME_LEN = 120;

export type WorkflowIssueField =
  | 'workflow'
  | 'name'
  | 'prompt'
  | 'ref'
  | 'outputName'
  | 'model'
  | 'permissionMode'
  | 'reasoningEffort'
  | 'routing';

export interface WorkflowIssue {
  /** Absent for workflow-level issues (name, no steps). */
  stepIndex?: number;
  field: WorkflowIssueField;
  message: string;
}

export interface ValidateOptions {
  /**
   * Reject a model id that is neither known nor a legacy alias. Off for the
   * editor (which offers only known ids anyway, and must keep loading workflows
   * saved against a since-retired model); on for the MCP path, where a model
   * invented by the agent would otherwise pass straight through `resolveModelId`.
   */
  strictModel?: boolean;
}

function isValidPermissionMode(mode: string): mode is PermissionMode {
  return Object.prototype.hasOwnProperty.call(PERMISSION_MODE_SET, mode);
}

/** Issues intrinsic to one step's content, ignoring its position in a workflow. */
export function validateStepContent(c: StepContent, opts: ValidateOptions = {}): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  if (!c.name?.trim()) issues.push({ field: 'name', message: 'Required' });
  if (!c.promptTemplate?.trim()) issues.push({ field: 'prompt', message: 'Prompt is required' });

  const out = (c.outputName ?? '').trim();
  if (out && !OUTPUT_NAME_RE.test(out)) issues.push({ field: 'outputName', message: OUTPUT_NAME_HINT });

  if (!isValidPermissionMode(String(c.permissionMode))) {
    issues.push({
      field: 'permissionMode',
      message: `Unknown permission mode "${c.permissionMode}" — expected one of ${Object.keys(PERMISSION_MODE_SET).join(', ')}`,
    });
  }

  if (opts.strictModel) {
    const model = String(c.model ?? '');
    if (!model.trim()) {
      issues.push({ field: 'model', message: 'Required' });
    } else if (!isKnownModel(model) && !LEGACY_MODEL_MAP[model]) {
      issues.push({ field: 'model', message: `Unknown model "${model}"` });
    }
  }

  // Unconditional, unlike the strict check above: a workflow step's stored model
  // is applied with setModel on the live session, and a step carrying an OpenAI
  // model would flip a running workflow onto a provider that holds none of its
  // conversation. The editor's model picker already offers Claude models only —
  // this is what stops an agent-authored step from going around it.
  // Anthropic's vocabulary only, unconditionally: the check below rejects an
  // OpenAI model on a step outright, so a step never runs on codex and `minimal`
  // is not a level it could use.
  const effort = c.reasoningEffort;
  if (effort !== undefined) {
    const allowed = capabilitiesFor(providerForModel(String(c.model ?? ''))).reasoningEfforts;
    if (!allowed.includes(effort)) {
      issues.push({
        field: 'reasoningEffort',
        message: `Unknown reasoning effort "${effort}" — expected one of ${allowed.join(', ')}`,
      });
    }
  }

  if (c.routing !== undefined) {
    // A step's rule is checked against the provider of the model it runs on:
    // routing may only move a turn within one provider.
    for (const message of validateRoutingRule(c.routing, providerForModel(String(c.model ?? '')))) {
      issues.push({ field: 'routing', message });
    }
  }

  if (c.model && providerForModel(String(c.model)) === 'openai') {
    issues.push({
      field: 'model',
      message: `"${c.model}" is an OpenAI model — workflow steps run on Claude models only`,
    });
  }

  return issues;
}

/**
 * Problems with one smart-routing rule, as messages. Every model has to be a
 * known one on `provider` — which is what keeps a routed turn clear of
 * setModel's cross-provider refusal — and every effort one that provider offers.
 */
export function validateRoutingRule(rule: RoutingRule, provider: ModelProvider): string[] {
  const issues: string[] = [];
  if (!rule || typeof rule !== 'object') return ['Routing rule must be an object'];
  if (typeof rule.rule !== 'string' || !rule.rule.trim()) issues.push('Routing rule text is required');
  if (!Array.isArray(rule.models) || rule.models.length === 0) {
    issues.push('Routing needs at least one allowed model');
  } else {
    for (const m of rule.models) {
      if (typeof m !== 'string' || !isKnownModel(m)) issues.push(`Unknown routing model "${String(m)}"`);
      else if (providerForModel(m) !== provider) {
        issues.push(`Routing model "${m}" is not a ${provider === 'openai' ? 'OpenAI' : provider === 'antigravity' ? 'Antigravity' : 'Claude'} model`);
      }
    }
  }
  const allowed = capabilitiesFor(provider).reasoningEfforts;
  if (!Array.isArray(rule.efforts) || rule.efforts.length === 0) {
    issues.push('Routing needs at least one allowed effort');
  } else {
    for (const e of rule.efforts) {
      if (!allowed.includes(e)) {
        issues.push(`Unknown routing effort "${String(e)}" — expected one of ${allowed.join(', ')}`);
      }
    }
  }
  const min = rule.minConfidence;
  if (min !== undefined && (typeof min !== 'number' || !Number.isFinite(min) || min < 0 || min > 1)) {
    issues.push('Routing minConfidence must be between 0 and 1');
  }
  return issues;
}

/** One workflow step as seen by validation: resolved content, plus whether it was a pinned ref. */
export interface StepForValidation {
  content?: StepContent;
  isRef: boolean;
}

/**
 * Full-workflow validation. Beyond per-step content this covers the two
 * cross-step rules: output names must be unique (two publishers of one name
 * silently overwrite each other at runtime, last writer wins) and a
 * `{outputs.X}` token must be published by an *earlier* step, or the step parks
 * mid-run instead of failing here.
 */
export function validateWorkflow(
  name: string,
  steps: StepForValidation[],
  opts: ValidateOptions = {},
): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];

  const trimmed = (name ?? '').trim();
  if (!trimmed) issues.push({ field: 'workflow', message: 'Workflow name is required' });
  else if (trimmed.length > MAX_WORKFLOW_NAME_LEN) {
    issues.push({ field: 'workflow', message: `Workflow name must be ${MAX_WORKFLOW_NAME_LEN} characters or fewer` });
  }
  if (steps.length === 0) issues.push({ field: 'workflow', message: 'Add at least one step' });

  const counts = new Map<string, number>();
  for (const s of steps) {
    const out = s.content?.outputName?.trim();
    if (out) counts.set(out, (counts.get(out) ?? 0) + 1);
  }

  const published = new Set<string>();
  steps.forEach((s, stepIndex) => {
    const { content, isRef } = s;
    if (!content) {
      issues.push({
        stepIndex,
        field: isRef ? 'ref' : 'name',
        message: isRef ? 'Shared step unavailable' : 'Step content is missing',
      });
      return;
    }

    // A pinned ref's content is the author's, immutable and already published —
    // re-flagging its intrinsic problems here would be unactionable for the
    // consumer, so only the cross-step rules apply to refs.
    if (!isRef) {
      for (const issue of validateStepContent(content, opts)) issues.push({ ...issue, stepIndex });
    }

    const hasPromptIssue = issues.some((i) => i.stepIndex === stepIndex && i.field === 'prompt');
    const unknown = [...(content.promptTemplate ?? '').matchAll(OUTPUT_TOKEN_RE)]
      .map((m) => m[1])
      .filter((n, idx, all) => !published.has(n) && all.indexOf(n) === idx);
    if (!hasPromptIssue && unknown.length) {
      issues.push({
        stepIndex,
        field: 'prompt',
        message: `No earlier step publishes ${unknown.map((n) => `{outputs.${n}}`).join(', ')}`,
      });
    }

    const out = (content.outputName ?? '').trim();
    if (out && OUTPUT_NAME_RE.test(out) && (counts.get(out) ?? 0) > 1) {
      issues.push({ stepIndex, field: 'outputName', message: 'Another step already publishes this name' });
    }
    if (out) published.add(out);
  });

  return issues;
}

/** One-line rendering of an issue list, for a tool result or a log line. */
export function formatWorkflowIssues(issues: WorkflowIssue[]): string {
  return issues
    .map((i) => (i.stepIndex === undefined ? `${i.field}: ${i.message}` : `step ${i.stepIndex + 1} (${i.field}): ${i.message}`))
    .join('; ');
}

/**
 * Normalize client-sent per-run step overrides to at most `stepCount` entries.
 * Invalid fields are dropped rather than rejected — an override only ever falls
 * back to the step's own value. Any offered model is accepted, from either
 * provider: the runner starts a step fresh when the override carries the run
 * across providers, and skips a step's Claude routing rule on a non-Claude step.
 * The effort is checked against the overriding model's provider when there is
 * one, else against Claude's list (the step's own model is not known here).
 */
export function sanitizeStepOverrides(
  raw: unknown,
  stepCount: number,
): (WorkflowStepOverride | null)[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, stepCount).map((entry): WorkflowStepOverride | null => {
    if (!entry || typeof entry !== 'object') return null;
    const { model, reasoningEffort, goal } = entry as Record<string, unknown>;
    const out: WorkflowStepOverride = {};
    const cleanGoal = sanitizeStepGoal(goal);
    if (cleanGoal) out.goal = cleanGoal;
    if (typeof model === 'string' && model && isKnownModel(resolveModelId(model))) {
      out.model = model;
    }
    const allowed: readonly ReasoningEffort[] = capabilitiesFor(
      out.model ? providerForModel(out.model) : 'anthropic',
    ).reasoningEfforts;
    if (reasoningEffort === null) out.reasoningEffort = null;
    else if (allowed.includes(reasoningEffort as ReasoningEffort)) {
      out.reasoningEffort = reasoningEffort as ReasoningEffort;
    }
    return Object.keys(out).length ? out : null;
  });
}

/** Longest goal condition accepted; same cap the bridge applies to a session goal. */
export const GOAL_CONDITION_MAX = 4_000;

/**
 * A client-sent step goal, cleaned: trimmed and capped condition, clamped turn
 * cap, `onMet` defaulting to advance. Null when there is no usable condition.
 */
export function sanitizeStepGoal(raw: unknown): StepGoalSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const { condition, maxTurns, onMet } = raw as Record<string, unknown>;
  const text = typeof condition === 'string' ? condition.trim().slice(0, GOAL_CONDITION_MAX) : '';
  if (!text) return null;
  return {
    condition: text,
    maxTurns: clampGoalMaxTurns(maxTurns),
    onMet: onMet === 'wait' ? 'wait' : 'advance',
  };
}
