import type { ModelProvider, ReasoningEffort, StepGoalSpec, WorkflowDef, WorkflowStepOverride } from '@lines/shared';
import { capabilitiesFor, equivalentModel, providerForModel } from '@lines/shared';
import { AUTO_EFFORT } from './autoEffort.ts';

/** One step row's picks in a per-run override picker: a model id, and an effort or AUTO_EFFORT. */
export interface StepRowChoice {
  model: string;
  effort: string;
  /** A goal planned for this step in this run; steps have none of their own. */
  goal?: StepGoalSpec;
}

/** The step's own values, i.e. what a row resets to. Unresolved steps get blanks. */
export function stepRowDefaults(
  contents: ({ model?: string; reasoningEffort?: ReasoningEffort } | null | undefined)[],
): StepRowChoice[] {
  return contents.map((c) => ({ model: c?.model ?? '', effort: c?.reasoningEffort ?? AUTO_EFFORT }));
}

/** The rows a picker opens with: each step's own values, with any existing override on top. */
export function seedStepRows(
  defaults: StepRowChoice[],
  initialOverrides?: (WorkflowStepOverride | null)[],
): StepRowChoice[] {
  return defaults.map((d, i) => {
    const o = initialOverrides?.[i];
    if (!o) return d;
    return {
      model: o.model ?? d.model,
      effort: o.reasoningEffort === undefined ? d.effort : (o.reasoningEffort ?? AUTO_EFFORT),
      ...(o.goal ? { goal: o.goal } : {}),
    };
  });
}

/**
 * Rows that differ from the step's own values, as overrides; a row left alone is
 * null, so an untouched picker launches exactly like a plain click. Locked rows
 * keep whatever override they already had.
 */
export function stepOverridesFromRows(
  rows: StepRowChoice[],
  defaults: StepRowChoice[],
  locked: ReadonlySet<number> = new Set(),
  initialOverrides?: (WorkflowStepOverride | null)[],
): (WorkflowStepOverride | null)[] {
  return rows.map((r, i) => {
    if (locked.has(i)) return initialOverrides?.[i] ?? null;
    const base = defaults[i];
    if (!base) return null;
    const o: WorkflowStepOverride = {};
    if (r.model && r.model !== base.model) o.model = r.model;
    if (r.effort !== base.effort) {
      o.reasoningEffort = r.effort === AUTO_EFFORT ? null : (r.effort as ReasoningEffort);
    }
    if (r.goal?.condition.trim()) o.goal = { ...r.goal, condition: r.goal.condition.trim() };
    return Object.keys(o).length ? o : null;
  });
}

/** The model and/or effort a row had before it was changed, or null. A goal is not a change of either. */
export function stepWas(row: StepRowChoice, base: StepRowChoice | undefined): { model?: string; effort?: string } | null {
  if (!base) return null;
  const was = {
    ...(row.model !== base.model ? { model: base.model } : {}),
    ...(row.effort !== base.effort ? { effort: base.effort } : {}),
  };
  return Object.keys(was).length ? was : null;
}

/**
 * Whether two versions of a workflow have the same steps in the same places, so
 * overrides by position still fit. Not equality of content: sync reorders keys,
 * and an accepted step update moves a run's snapshot ahead of the library.
 */
export function sameStepOrder(a: Pick<WorkflowDef, 'steps'>, b: Pick<WorkflowDef, 'steps'>): boolean {
  return a.steps.length === b.steps.length && a.steps.every((step, i) => step.stepId === b.steps[i]!.stepId);
}

/** The effort to keep after a model switch: the current one if the new model offers it, else Auto. */
export function effortForModel(effort: string, offered: readonly ReasoningEffort[]): string {
  return effort === AUTO_EFFORT || offered.includes(effort as ReasoningEffort) ? effort : AUTO_EFFORT;
}

/**
 * Rows whose model's provider differs from the step before them, i.e. the steps
 * where a run would cross providers and so start fresh. A step that starts fresh
 * anyway (`freshStart` in its content) loses nothing and is left out. Mid-run,
 * pass every row, locked ones included: the first editable row is then compared
 * with the step that already ran.
 */
export function crossingRows(
  rows: StepRowChoice[],
  contents: ({ freshStart?: boolean } | null | undefined)[],
): number[] {
  const out: number[] = [];
  let prev: ModelProvider | undefined;
  rows.forEach((r, i) => {
    if (!r.model) return;
    const provider = providerForModel(r.model);
    if (prev && provider !== prev && !contents[i]?.freshStart) out.push(i);
    prev = provider;
  });
  return out;
}

/** Every unlocked row moved to `provider` at the same tier, keeping its effort when the new model offers it. */
export function remapRows(rows: StepRowChoice[], provider: ModelProvider, locked: ReadonlySet<number>): StepRowChoice[] {
  return rows.map((r, i) => {
    if (locked.has(i) || !r.model) return r;
    const model = equivalentModel(r.model, provider);
    return { ...r, model, effort: effortForModel(r.effort, capabilitiesFor(providerForModel(model)).reasoningEfforts) };
  });
}

/** Every unlocked row on `model`, keeping its effort when the model offers it. */
export function sameForAll(rows: StepRowChoice[], model: string, locked: ReadonlySet<number>): StepRowChoice[] {
  const offered = capabilitiesFor(providerForModel(model)).reasoningEfforts;
  return rows.map((r, i) => (locked.has(i) || !r.model ? r : { ...r, model, effort: effortForModel(r.effort, offered) }));
}

/**
 * The model the bulk actions under a crossing warning offer: the one the user
 * picked on a row that moved off its step's own provider (the switch they made
 * on purpose), else the crossing row's own model. A warning under the step that
 * crosses *back* to the workflow's provider must still offer the user's pick.
 */
export function switchTarget(
  rows: StepRowChoice[],
  defaults: StepRowChoice[],
  locked: ReadonlySet<number>,
  crossingModel: string,
): string {
  const picked = rows.find((r, i) => {
    const base = defaults[i]?.model;
    return !locked.has(i) && !!r.model && !!base && providerForModel(r.model) !== providerForModel(base);
  });
  return picked?.model ?? crossingModel;
}
