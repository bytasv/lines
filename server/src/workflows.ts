import { randomUUID } from 'node:crypto';
import {
  STUDIO_AUTO_DURATION,
  STUDIO_DURATION_INPUT,
  STUDIO_ID,
  isPrivateStudioWorkflow,
  isStudio,
  packagePins,
  resolveInputs,
  usesStudioRenderer,
  type ClientMessage,
  type PackageRun,
  viaOf,
} from '@lines/shared';
import { STUDIO_PITCH_PROMPT, STUDIO_PREVIEW_PROMPT } from './studioCompatibility.ts';
import {
  checkTool,
  priorScene,
  recentStudioFilms,
  runPackage,
  studioDraft,
  studioPitchTemplate,
  studioPreviewTemplate,
} from './workflowPackages.ts';
import {
  recurringMotifs,
  requestedDuration,
  revisionNeeds,
  stageGuide,
  studioOutline,
  type Film,
} from './studioTimeline.ts';
import type { StorageSyncClient } from './sync.ts';
import type {
  Actor,
  PermissionMode,
  PromptAttachment,
  ReasoningEffort,
  ServerMessage,
  SessionMeta,
  RoutingRule,
  StepContent,
  StepDef,
  StepRef,
  UntrustedMark,
  WorkflowDef,
  WorkflowMarkerData,
  WorkflowState,
  WorkflowStepOverride,
  TurnSource,
  ViaFields,
  Annotation,
  GoalMarkerData,
  GoalOnMet,
  GoalState,
  StepGoal,
  StepGoalSpec,
  StepPromptInfo,
  StudioOutline,
} from '@lines/shared';
import {
  isSessionActive,
  isSessionInterruptible,
  isStepRef,
  isStepUpdatable,
  matchLiveStep,
  packageStepReady,
  providerForModel,
  providerSwitchNeedsFreshStart,
  resolveModelId,
  rootsForCwd,
  sameWorkflowStep,
  sanitizeStepGoal,
  sanitizeStepOverrides,
  stepUpdateCandidate,
  validateWorkflow,
  WORKFLOW_IMAGE_MAX_COUNT,
  type WorkflowStep,
} from '@lines/shared';
import type { Store } from './store.ts';
import type { SessionManager } from './sessions.ts';
import { goalContinuationText, goalDrivesTurns, goalStartText, type GoalVerdict } from './goals.ts';
import { isHeld, ItemTrust, markAfterSave, runnableDigest, settledHold, unmarked, vouchedFor } from './syncSignature.ts';
import { renderParallel } from './parallelSessions.ts';
import { groupByRepo, repoBranch, type RepoGroup } from './git.ts';

const stepKey = (ownerId: string, id: string, version: number) => `${ownerId}/${id}/${version}`;

const isStudioPreview = (step?: StepContent) =>
  step?.packageTool?.packageId === STUDIO_ID &&
  step.packageTool.tool === 'preview' &&
  step.packageTool.mode === 'transform';

// Keep the guide separate from editable presets. Sessions snapshot their prompts
// at attach time, including the original seven-shot renderer's example.
const guideStart = '\n\n## Built-in Video Studio renderer\n';

function describeFilm(film: StudioOutline) {
  return film.shots.join(' / ') + '. Shot lengths and cuts ' + film.pacing + '. Sound ' + film.sound + '.';
}

function studioDirection(run: PackageRun) {
  const seconds = run.inputs?.[STUDIO_DURATION_INPUT]?.[0];
  const length = seconds ? 'exactly ' + seconds : STUDIO_AUTO_DURATION;
  const parts = [`Film duration: ${length} seconds. Plan the action, cuts and score for this length.`];
  const drafting = !run.studioRevision?.base || run.studioRevision.needs.includes('structure');
  if (run.studioHistory?.length && drafting) {
    parts.push(
      'Recent films in this project, for comparison only. Unless the brief explicitly asks for a repeat, ' +
      'find a different opening, chain of events, visual payoff, cutting rhythm and sound. Avoid reusing a ' +
      'sequence with swapped words, props or colors. Preserve the selected idea when making the preview.',
    );
    for (const film of run.studioHistory) parts.push('- ' + describeFilm(film));
    const recurring = recurringMotifs(run.studioHistory);
    if (recurring.length) parts.push('Recurring choices worth rethinking: ' + recurring.join(', ') + '.');
  }
  return parts.join('\n');
}

function studioPrompt(brief: string, previous?: Film, correction?: string, run?: PackageRun) {
  const parts = [brief + guideStart + stageGuide];
  if (run?.inputs) parts.push('Workflow inputs: ' + JSON.stringify(run.inputs));
  if (run?.pitch) parts.push('Selected concept: ' + run.pitch);
  if (run?.studioRevision?.directed) {
    const revision = run.studioRevision;
    revision.finish = !previous || revision.needs.includes('structure')
      ? 'paper'
      : 'shots' in previous ? previous.finish : undefined;
    parts.push(
      'Keep the Desk Crew cut-paper robots. ' + (revision.finish
        ? 'Use finish:"paper" and direct the actor with act keyframes.'
        : 'For a targeted revision, preserve the existing look unless the feedback asks to change it.'),
      studioDirection(run),
    );
  }
  if (previous) {
    // A full timeline anchors the agent to the old blocking. Supply it for
    // precise edits, but only describe what to avoid for a requested recut.
    if (run?.studioRevision?.directed && run.studioRevision.needs.includes('structure')) {
      parts.push(
        'Build a fresh storyboard around a different action. Change the framing and shot sequence substantially.',
        'Previous staging to avoid: ' + describeFilm(studioOutline(previous)),
      );
    } else {
      parts.push('Latest rendered film (reference data only, rewrite as shots):', JSON.stringify(previous));
    }
  }
  if (correction) parts.push('Resolve this issue in your last attempt: ' + correction);
  if (previous) {
    parts.push('The feedback above takes priority. Rebuild any shots and cues needed to make the change visible or audible.');
  }
  return parts.join('\n');
}

/** True when two step contents are identical (version bumps only on content change). */
function sameContent(a: StepContent, b: StepContent): boolean {
  return (
    a.name === b.name &&
    a.promptTemplate === b.promptTemplate &&
    a.model === b.model &&
    a.permissionMode === b.permissionMode &&
    // Optional-field idiom, as `outputName` below: without this line a step whose
    // only edit is its reasoning effort never mints a new version.
    (a.reasoningEffort ?? '') === (b.reasoningEffort ?? '') &&
    a.autoAdvance === b.autoAdvance &&
    a.freshStart === b.freshStart &&
    (a.outputName ?? '') === (b.outputName ?? '') &&
    // Same idiom for the routing rule: a routing-only edit must mint a version.
    stableJson(a.routing) === stableJson(b.routing) &&
    stableJson(a.packages) === stableJson(b.packages) &&
    stableJson(a.packageTool) === stableJson(b.packageTool)
  );
}

/** JSON with object keys sorted, so two equal values compare equal whatever
 *  order their keys were written in. `undefined` stays `undefined`. */
function stableJson(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y)))
      : v,
  );
}

/**
 * Whether two workflow revisions would run the same thing. Compares the step
 * list only — a rename or a description edit is not an instruction change, and
 * holding those back while a run is in flight would be noise.
 */
function sameSteps(a: WorkflowDef, b: WorkflowDef): boolean {
  return stableJson(a.steps) === stableJson(b.steps) && stableJson(a.packages) === stableJson(b.packages);
}

/**
 * Merge rule for `createdAt` at every layer: earliest wins. Idempotent and
 * order-independent, so two peers converge whichever way round their pushes
 * land — and a blob that dropped the field can never erase a known birthday.
 */
function earliest(...values: (number | undefined)[]): number | undefined {
  let out: number | undefined;
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (out === undefined || v < out) out = v;
  }
  return out;
}

/**
 * True when a template threads the hand-off in itself — via `{previous}` or any
 * `{outputs.*}` — so `runStep` must not also auto-prepend it. Tested against the
 * template: after substitution the tokens are gone.
 *
 * `{roots}` is deliberately NOT here: it is static workspace shape, not a
 * hand-off, so a template using only `{roots}` should still get the auto-prepend.
 */
export function usesHandoffTokens(template: string): boolean {
  return /\{previous\}|\{outputs\./.test(template);
}

const TOKEN_RE = /\{(task|feedback|previous|roots|parallel|outputs\.[\w-]+)\}/g;

/** Cheap pre-check so a template that never mentions `{roots}` costs no git calls. */
const USES_ROOTS_RE = /\{roots\}/;
/** Same for `{parallel}`, which also reads other sessions' edits. */
const USES_PARALLEL_RE = /\{parallel\}/;

/**
 * The workspace as a step needs to understand it: which folders are in scope,
 * which work tree each belongs to, and therefore how many commits the work can
 * produce. Formatting lives here rather than in git.ts, which stays pure git.
 *
 * Bash never leaves the session's cwd — `additionalDirectories` grants file-tool
 * access, not a shell — so the `git -C` instruction is the whole point of this
 * block: without it a step's bare `git status` silently sees only one repo.
 */
function renderRoots(
  repos: RepoGroup[],
  orphans: string[],
  branches: Map<string, string | null>,
  cwd: string,
): string {
  const lines: string[] = ['# Workspace roots', ''];
  for (const repo of repos) {
    for (const root of repo.roots) {
      const branch = branches.get(repo.root);
      const primary = root === cwd ? 'primary, session cwd; ' : '';
      lines.push(`- ${root} — ${primary}repo ${repo.root}${branch ? ` (${branch})` : ''}`);
    }
  }
  for (const root of orphans) {
    lines.push(`- ${root} — ${root === cwd ? 'primary, session cwd; ' : ''}not a git repository`);
  }
  lines.push(
    '',
    `${repos.length} commit unit${repos.length === 1 ? '' : 's'}. Bash runs in the primary root, so scope every git command`,
    'with `git -C <repo root>`.',
  );
  return lines.join('\n');
}

/**
 * Fill every prompt token in ONE pass over the template. Single-pass is the whole
 * point: staged `replaceAll`s rescan text they just inserted, so a step output that
 * merely *mentions* `{previous}` (a plan about this very feature, say) gets that
 * token expanded too — six literal `{previous}` in a plan meant the plan was
 * pasted seven times, blowing a 3.8 MB prompt past the context limit.
 * `String.replace` never rescans replacement text, so substituted content stays
 * inert.
 *
 * `{outputs.<name>}` resolving to nothing — absent, or present but blank — is
 * reported rather than collapsed to '' silently, which is how a step ends up running
 * without the plan it asked for and improvising from whatever it finds on disk.
 */
export function substituteTokens(
  template: string,
  values: {
    task: string;
    feedback: string;
    previous: string;
    roots: string;
    parallel: string;
  },
  outputs: Record<string, string>,
): { prompt: string; missing: string[] } {
  const missing: string[] = [];
  const prompt = template.replace(TOKEN_RE, (_m, token: string) => {
    if (!token.startsWith('outputs.')) return values[token as keyof typeof values];
    const name = token.slice('outputs.'.length);
    const value = outputs[name];
    if (!value || !value.trim()) {
      if (!missing.includes(name)) missing.push(name);
      return '';
    }
    return value;
  });
  return { prompt, missing };
}

export const DEFAULT_WORKFLOW: WorkflowDef = {
  id: 'default-feature-flow',
  name: 'Plan → MVP → Tests → Refactor → Review',
  steps: [
    {
      name: 'Plan',
      promptTemplate:
        'We are starting a new feature: {task}\n\nFirst, explore the codebase and produce a concise implementation plan. Do not write any code yet — plan only. Ask clarifying questions if the goal is ambiguous.{feedback}',
      model: 'claude-opus-5-6',
      permissionMode: 'plan',
      autoAdvance: false,
      freshStart: false,
      outputName: 'plan',
    },
    {
      name: 'Implement MVP',
      promptTemplate:
        'Implement the MVP of the planned feature now. Follow the approved plan as supplied in this prompt — that text is the whole plan; never go looking for plan files under ~/.claude/plans/ (they belong to other sessions). Keep the change minimal — no extras beyond the plan.\n\n## Plan\n\n{outputs.plan}\n\nEnd your reply with a `## Files changed` section listing every file you created, edited or deleted, one repo-relative path per line.{feedback}',
      model: 'claude-opus-5-6',
      permissionMode: 'auto',
      autoAdvance: false,
      freshStart: true,
      outputName: 'implementation',
    },
    {
      name: 'Add tests',
      promptTemplate:
        'Add tests covering the feature just implemented. Run them and make sure they pass.\n\n## Implementation\n\n{outputs.implementation}\n\nEnd your reply with a `## Files changed` section listing every test file you created, edited or deleted, one repo-relative path per line.{feedback}',
      model: 'claude-sonnet-5-6',
      permissionMode: 'auto',
      autoAdvance: false,
      freshStart: true,
      outputName: 'tests',
    },
    {
      name: 'Refactor',
      promptTemplate:
        'Refactor the new code for clarity and consistency with the rest of the codebase. Keep tests green.\n\n## Implementation\n\n{outputs.implementation}\n\n## Tests\n\n{outputs.tests}\n\nEnd your reply with a `## Files changed` section listing every file you edited, one repo-relative path per line.{feedback}',
      model: 'claude-sonnet-5-6',
      permissionMode: 'auto',
      autoAdvance: false,
      freshStart: true,
      outputName: 'refactor',
    },
    {
      name: 'Review',
      promptTemplate:
        'Do a final review of everything changed in this session. Look for correctness bugs, missed edge cases, and quality issues. Report findings; do not change code.\n\n## Implementation\n\n{outputs.implementation}\n\n## Tests\n\n{outputs.tests}\n\n## Refactor\n\n{outputs.refactor}{feedback}',
      model: 'claude-opus-5-6',
      permissionMode: 'plan',
      autoAdvance: false,
      freshStart: true,
    },
  ],
};

/**
 * Thrown by {@link WorkflowEngine.save} for an id that belongs to another user's
 * published workflow. It used to return the input unchanged, which made a
 * dropped write indistinguishable from a successful one — both to the MCP tool
 * surface and to the browser, which then rendered "Saved".
 */
export class ForeignWorkflowError extends Error {
  constructor(workflowId: string) {
    super(`Workflow ${workflowId} belongs to another user and is read-only here — duplicate it first.`);
    this.name = 'ForeignWorkflowError';
  }
}

/**
 * Thrown by {@link WorkflowEngine.assertRunnable} for a workflow that would run
 * content this machine has not verified: its own row, or a step version it pins,
 * arrived unsigned, forged or from a machine the account does not trust — or is
 * another user's and not reviewed here yet.
 */
export class UntrustedWorkflowError extends Error {
  constructor(name: string) {
    super(
      `“${name}” runs content this machine has not verified. Open it in Workflows, review what it runs, ` +
        'and allow it before running it.',
    );
    this.name = 'UntrustedWorkflowError';
  }
}

/** One piece of a workflow's run that is still held back (see `untrustedParts`). */
export interface UntrustedPart {
  kind: 'workflow' | 'step';
  ownerId: string;
  id: string;
  version?: number;
  name: string;
  mark: UntrustedMark;
}

/**
 * A mark loaded from disk, re-settled for this process and the account's trusted
 * machines now (see `settledHold`) — which is what makes a revoked key's items
 * held back again on the next load. Mutates in place, before anything reads it.
 */
function reheld<T extends { untrusted?: UntrustedMark }>(item: T, trustedSigners: ReadonlySet<string>): T {
  if (item.untrusted) item.untrusted = settledHold(item.untrusted, trustedSigners);
  return item;
}

/**
 * `item` with its mark re-settled against `trustedSigners`, or the same object
 * when nothing about whether it is held back changed.
 */
function resettled<T extends { untrusted?: UntrustedMark }>(item: T, trustedSigners: ReadonlySet<string>): T {
  if (!item.untrusted) return item;
  const mark = settledHold(item.untrusted, trustedSigners);
  return mark.held === item.untrusted.held ? item : { ...item, untrusted: mark };
}

/** Lazily read trust state for one batch of items: each file read at most once, and only if needed. */
interface TrustBatch {
  approvals: () => Record<string, string>;
  signers: () => ReadonlySet<string>;
}

export class WorkflowEngine {
  private workflows = new Map<string, WorkflowDef>();
  /**
   * A bare session's own model / mode / effort, taken the first time the
   * new-session picker attaches a workflow to it (seeding step 0 overwrites
   * them), so `detachPending` can put them back. In memory only: after a bridge
   * restart a detach keeps step 0's values.
   */
  private preAttach = new Map<
    string,
    { model: string; modelVersion?: string; permissionMode: PermissionMode; reasoningEffort?: ReasoningEffort }
  >();
  /** Other users' published workflows — read-only, never persisted or pushed. */
  private shared = new Map<string, WorkflowDef>();
  /** This user's own published step heads, keyed by step id. */
  private steps = new Map<string, StepDef>();
  /** Other users' published step heads (the library), keyed `${ownerId}/${id}`. */
  private sharedSteps = new Map<string, StepDef>();
  /** Every resolved immutable version (own history + resolved foreign pins), keyed by stepKey. */
  private stepVersions = new Map<string, StepDef>();
  /** Which machine keys and which reviewed foreign content this account trusts. */
  private trust: ItemTrust;
  private packageJobs = new Map<
    string,
    {
      controller: AbortController;
      permit?: { token: string; grant: () => void };
    }
  >();
  /** Grace period a force-advance gives the interrupted turn to settle on its own
   *  before the watchdog advances the step anyway. A field so tests can shrink it. */
  forceAdvanceSettleMs = 5_000;
  /** Armed watchdogs, keyed by session (see armSettleWatchdog). */
  private settleWatchdogs = new Map<string, ReturnType<typeof setTimeout>>();

  /** Judges a step goal's condition against the step's last reply (GoalEngine.evaluate). */
  private goalJudge: ((sessionId: string, condition: string) => Promise<GoalVerdict | null>) | null = null;
  /** Sessions whose step-goal judge call is in flight. */
  private goalJudging = new Set<string>();

  devReloadBlockers(): string[] {
    return [
      ...(this.settleWatchdogs.size ? ['workflow continuation scheduled'] : []),
      ...(this.goalJudging.size ? ['step goal evaluation in flight'] : []),
    ];
  }

  /** Wired by userContext once GoalEngine exists; without it a step goal's check fails (and parks). */
  setGoalJudge(fn: (sessionId: string, condition: string) => Promise<GoalVerdict | null>) {
    this.goalJudge = fn;
  }

  constructor(
    private store: Store,
    private sessions: SessionManager,
    private broadcast: (msg: ServerMessage) => void,
    /** Owner's Clerk userId, stamped onto workflows this user saves. */
    private userId: string,
    private packageSync?: StorageSyncClient,
  ) {
    this.trust = ItemTrust.forStore(store.rootDir);
    // Marks are re-settled on the way in (`reheld`): whether one holds its item
    // back depends on this process's strictness and the machines trusted now,
    // not on whatever was true when the file was written.
    const trusted = this.trust.trustedSigners();
    for (const wf of this.store.loadWorkflows()) this.workflows.set(wf.id, reheld(wf, trusted));
    for (const s of this.store.loadSteps()) {
      this.steps.set(s.id, reheld(s, trusted));
      this.stepVersions.set(stepKey(s.ownerId, s.id, s.version), s);
    }
    // Restore the full immutable history (heads are already in above; older versions add on).
    for (const s of this.store.loadStepVersions()) {
      this.stepVersions.set(stepKey(s.ownerId, s.id, s.version), reheld(s, trusted));
    }
    // Heal refs whose ownerId drifted from this user's id before anything reads
    // them: a drifted ref resolves nowhere, so its step renders as owned yet is
    // never offered its new version (see normalizeRefs).
    let healed = false;
    for (const wf of this.workflows.values()) if (this.normalizeRefs(wf)) healed = true;
    // Rows written before creation time was recorded get one now, from the best
    // evidence on disk: the workflow's own last save, and for a step head the
    // oldest version of its lineage. Healed here rather than at read time so the
    // value is durable — otherwise every boot would derive a different answer as
    // `updatedAt` moves.
    for (const wf of this.workflows.values()) {
      if (wf.createdAt !== undefined) continue;
      wf.createdAt = wf.updatedAt ?? Date.now();
      healed = true;
    }
    if (healed) this.persist();
    let healedSteps = false;
    for (const s of this.steps.values()) {
      if (s.createdAt !== undefined) continue;
      s.createdAt = this.lineageCreatedAt(s.id) ?? s.updatedAt ?? Date.now();
      healedSteps = true;
    }
    if (healedSteps) this.persistSteps();
    if (!this.workflows.has(DEFAULT_WORKFLOW.id)) {
      // A shallow copy, never the module-level const itself: `save()` restamps the
      // object it is handed in place, so seeding by reference would leak one
      // user's timestamps into every other UserContext in this process.
      // `updatedAt` stays undefined — a seed has to lose LWW to any remote row.
      this.workflows.set(DEFAULT_WORKFLOW.id, { ...DEFAULT_WORKFLOW, createdAt: Date.now() });
      this.persist();
    }
    // Every settle is forwarded, source included: a user-source turn is normally a
    // no-op here, but it must still be able to consume an explicit force-advance
    // (see onWorkflowTurnComplete).
    sessions.setTurnCompleteListener((sessionId, source, interrupted, failed) =>
      this.onWorkflowTurnComplete(sessionId, source, interrupted, failed),
    );
    // A rewind truncates the transcript out from under WorkflowState, which lives
    // on the meta and would otherwise still point at a step whose start marker is
    // gone (see rollbackToTranscript).
    sessions.setRewindListener((sessionId) => this.rollbackToTranscript(sessionId));
    // A step parked by a `result` that was not its conversation's last goes back
    // to running when the agent visibly carries on (see reopenParkedStep).
    sessions.setTurnResumedListener((sessionId) => this.reopenParkedStep(sessionId));
    // A running step's own routing rule overrides the global one for its turns.
    sessions.setStepRoutingProvider((sessionId) => this.stepRouting(sessionId));
  }

  /** The current step's routing rule and name, for SessionManager's router. */
  private stepRouting(sessionId: string): { rule?: RoutingRule; stepName?: string } | undefined {
    const meta = this.sessions.get(sessionId);
    const wf = meta?.workflow && this.resolveFor(meta.workflow);
    if (!meta?.workflow || !wf) return undefined;
    const step = wf.steps[meta.workflow.stepIndex];
    const content = step && this.stepContent(step);
    if (!content) return undefined;
    // A routing rule names Claude models; a step this run moved to another
    // provider runs on its override as picked, with no step rule.
    if (providerForModel(this.effectiveContent(meta.workflow, meta.workflow.stepIndex, content).model) !== 'anthropic') {
      return undefined;
    }
    return { rule: content.routing, stepName: content.name };
  }

  /**
   * Roll a rewound session's workflow back to what its truncated transcript still
   * shows, and park it there. Called by SessionManager.rewindSession; returns true
   * when it settled the session itself.
   *
   * WorkflowState is on the SessionMeta, not in the transcript, so a rewind that
   * only truncated events would leave `stepIndex` pointing at a step whose
   * 'started' marker no longer exists — `findStepStart` would then return -1 and
   * every hand-off would be cut from the wrong slice. The surviving markers are
   * the authority: the newest one names the step the session is back inside.
   *
   * The step is parked at waiting-approval rather than re-run, which is what makes
   * the edit-and-resend flow work: a typed prompt iterates that same step
   * (iterateIfWaiting) and Approve advances, so the user changes their mind
   * mid-workflow without the engine racing them.
   *
   * Per-step spend (stepCostsUsd/stepTokens/stepDurationsMs) is deliberately kept,
   * exactly as a retry keeps it — the turns really ran. `lastStepOutput` is cleared
   * instead of recomputed: absent, the `{previous}` hand-off falls back to
   * lastAssistantText, which reads the truncated transcript and is right by
   * construction.
   */
  rollbackToTranscript(sessionId: string): boolean {
    const meta = this.sessions.get(sessionId);
    const wf = meta?.workflow;
    if (!meta || !wf?.started) return false;
    if (wf.packageRun) {
      this.cancelPackage(sessionId);
      this.packageJobs.delete(sessionId);
      wf.packageRun.executing = undefined;
      wf.packageRun.nativeRequest = undefined;
      wf.packageRun.status = undefined;
      wf.packageRun.result = undefined;
    }

    // A pending advance, an in-flight consolidation and a failure verdict all
    // belong to turns that no longer exist.
    wf.advanceOnComplete = undefined;
    wf.advanceOnCompleteStep = undefined;
    wf.advancing = false;
    wf.stepFailure = undefined;
    wf.lastStepOutput = undefined;
    // The goal was judging turns that no longer exist; the parked step starts clean.
    wf.stepGoal = undefined;

    let stepIndex: number | null = null;
    for (const event of this.store.loadTranscript(sessionId)) {
      if (event.kind !== 'workflow') continue;
      const data = event.data as WorkflowMarkerData;
      // 'retried' opens a step's turn the same way 'started' does; the other
      // markers only ever close one, so they say nothing about where we are.
      if (data.event === 'started' || data.event === 'retried') stepIndex = data.stepIndex;
    }

    // No surviving marker: the rewind went back past the very first step, i.e. to
    // the task description that kicks the workflow off. Put it back to the shape
    // attach() left it in, so the next prompt starts it again.
    if (stepIndex === null) {
      if (wf.packageRun) wf.packageRun = { inputs: wf.packageRun.inputs, artifacts: wf.packageRun.artifacts };
      wf.started = false;
      wf.task = undefined;
      wf.stepIndex = 0;
      wf.stepStatuses = wf.stepStatuses.map(() => 'pending');
      wf.outputs = undefined;
      this.sessions.setStatus(sessionId, 'idle');
      return true;
    }

    wf.stepIndex = stepIndex;
    if (wf.packageRun && stepIndex < 2) {
      wf.packageRun.approved = undefined;
      wf.packageRun.preview = undefined;
      wf.packageRun.studioRevision = undefined;
      if (stepIndex === 0) wf.packageRun.pitch = undefined;
    }
    wf.stepStatuses = wf.stepStatuses.map((_, i) =>
      i < stepIndex! ? 'done' : i === stepIndex ? 'waiting-approval' : 'pending',
    );
    wf.parkSeen = undefined; // a new park, whatever was seen of the one before
    meta.seenAt = undefined;
    // Outputs published by a step that no longer counts as finished would still be
    // substituted into a later `{outputs.<name>}`, silently handing on work that
    // was rewound away.
    const def = this.resolveFor(wf);
    if (wf.outputs && def) {
      for (let i = stepIndex; i < def.steps.length; i++) {
        const name = this.stepContent(def.steps[i])?.outputName?.trim();
        if (name) delete wf.outputs[name];
      }
    }
    this.sessions.setStatus(sessionId, 'waiting-approval');
    this.marker(sessionId, {
      stepIndex,
      stepName: this.stepName(def?.steps[stepIndex]),
      event: 'waiting-approval',
    });
    return true;
  }

  /**
   * Put a parked step back to running because its conversation is visibly still
   * working. Called by SessionManager.handleWorkerEvent when the main agent emits
   * on a session with no turn on record: the `result` that parked the step was not
   * the conversation's last — a notification turn for a background task, an
   * interjection the CLI ran as a turn of its own — and another one is coming.
   * Returns true when it re-opened the step; the caller then marks the turn live.
   *
   * Running is what the stepper and the composer then show, and what makes
   * approve and iterate refuse until the turn ends. The real result settles the
   * step the ordinary way: its cost onto this step, then the park, the advance or
   * a queued iterate. No marker — findStepStart keys on `started`, and collectTurns
   * already folds the resumed turn into the step's output.
   *
   * A pre-run failure stays parked: its prompt never ran, so the activity is not
   * its turn, and re-parking it afterwards as a clean park would drop the failure
   * and its Retry, leaving a step that never ran looking ready to approve.
   */
  reopenParkedStep(sessionId: string): boolean {
    const state = this.sessions.get(sessionId)?.workflow;
    if (!state?.started || state.advancing) return false;
    const i = state.stepIndex;
    if (!this.resolveFor(state)?.steps[i]) return false;
    if (state.stepStatuses[i] !== 'waiting-approval') return false;
    if (state.stepFailure === 'pre-run') return false;
    state.stepStatuses[i] = 'running';
    // The verdict belonged to the result that turned out not to be the last.
    state.stepFailure = undefined;
    return true;
  }

  list(): WorkflowDef[] {
    return [...this.workflows.values()];
  }

  /**
   * Any session part-way through this workflow: started, with at least one step
   * still to run. A finished run keeps its state on the meta (every step 'done'),
   * and that is not in flight — nothing more will be resolved from the def.
   */
  private isRunning(workflowId: string): boolean {
    return this.sessions.list().some((s) => {
      const state = s.workflow;
      return (
        state?.workflowId === workflowId &&
        // A snapshot (every attach since sessions froze their workflow) runs its
        // own copy, untouched by a pull of this id — only legacy sessions are left.
        !state.def &&
        state.started &&
        state.stepStatuses.some((status) => status !== 'done')
      );
    });
  }

  /**
   * True when a pulled row is this user's own workflow wearing a stranger's
   * clothes: either it says so (`ownerId`), or the own map already holds that id.
   *
   * The second half is what makes the rule robust — a row pulled before storage
   * derived `ownerId` from its `user_id` column can carry a stale or absent
   * owner, and a second Clerk identity on the same machine publishes rows whose
   * `user_id` legitimately isn't the connected one. Own always beats shared.
   */
  private isOwnRow(w: { id: string; ownerId?: string }): boolean {
    return w.ownerId === this.userId || this.workflows.has(w.id);
  }

  /**
   * This user's view of other users' published workflows.
   *
   * Filtered at *read* time, not only when a pull lands: with storage
   * unreachable `setShared` is never called again, and a stale snapshot would
   * otherwise keep presenting an owned workflow as somebody else's for the whole
   * life of the process.
   */
  listShared(): WorkflowDef[] {
    return [...this.shared.values()].filter((w) => !this.isOwnRow(w));
  }

  /** Owned first, then shared — resolves a session's attached workflow either way. */
  private resolve(id: string): WorkflowDef | undefined {
    return this.workflows.get(id) ?? this.shared.get(id);
  }

  /**
   * The definition a session's run follows: its snapshot when it carries one (the
   * library row frozen at attach, or a guest's own workflow absent from this
   * library), else — for sessions attached before snapshots — the live library row.
   */
  private resolveFor(state: WorkflowState): WorkflowDef | undefined {
    return state.def ?? this.resolve(state.workflowId);
  }

  /** True only for an id this user genuinely cannot write. */
  private isForeign(id: string): boolean {
    const shared = this.shared.get(id);
    return !!shared && !this.isOwnRow(shared);
  }

  /** Replace the shared set from a storage pull; returns true if it changed. */
  setShared(list: WorkflowDef[]): boolean {
    const approved = this.trust.approvals();
    const next = new Map(
      list
        .filter((w) => w.id && !this.isOwnRow(w) && !isPrivateStudioWorkflow(w))
        .map((w) => [w.id, this.markForeign('workflow', w, `workflow:${w.ownerId ?? ''}/${w.id}`, approved)] as const),
    );
    // Compared after filtering, so a delta made up only of dropped self-owned
    // rows doesn't rebroadcast an unchanged view.
    if (next.size === this.shared.size && [...next].every(([id, w]) => {
      const cur = this.shared.get(id);
      return cur && (cur.updatedAt ?? 0) === (w.updatedAt ?? 0);
    })) {
      return false;
    }
    this.shared = next;
    return true;
  }

  // ---- trust in synced content ----

  /**
   * Another user's workflow or step version, marked unless the owner already
   * reviewed this exact content here. Its signature, if any, is beside the
   * point: it is somebody else's prompt whoever's machine signed it, so it only
   * runs on this machine once someone has looked at it — and again whenever its
   * author changes it, a version row being immutable by convention only.
   */
  private markForeign<T extends WorkflowDef | StepDef>(
    kind: 'workflow' | 'step',
    item: T,
    key: string,
    approved: Record<string, string>,
  ): T {
    const digest = runnableDigest(kind, item);
    const clean = unmarked(item);
    return approved[key] === digest ? clean : { ...clean, untrusted: settledHold({ reason: 'foreign', digest }) };
  }

  /**
   * The mark a pulled own item keeps. The sync client marked everything this
   * machine did not sign; two things clear that here: content the owner already
   * reviewed under this key (an approval is bound to the digest, never to the
   * machine that signed it), and content identical to a trusted copy already
   * held — the same row coming round again, or a rename from another machine:
   * nothing that runs has changed. Anything else is re-settled against the
   * account's trusted machines, which decides whether another machine's
   * signature holds it back (`settledHold`) while keeping the record of it.
   */
  private settleMark<T extends WorkflowDef | StepDef>(item: T, key: string, sameAsTrusted: boolean, batch: TrustBatch): T {
    const mark = item.untrusted;
    if (!mark) return item;
    if (sameAsTrusted || batch.approvals()[key] === mark.digest) return unmarked(item);
    return { ...item, untrusted: settledHold(mark, batch.signers()) };
  }

  /** The approval record and trusted keys, each read at most once per batch and only if needed. */
  private trustBatch(): TrustBatch {
    let approved: Record<string, string> | undefined;
    let signers: ReadonlySet<string> | undefined;
    return {
      approvals: () => (approved ??= this.trust.approvals()),
      signers: () => (signers ??= this.trust.trustedSigners()),
    };
  }

  /**
   * Re-decide, after the account's trusted machines changed, whether each own
   * workflow and step another machine signed is held back. Trusting a key
   * releases what it signed; revoking one holds it back again — the mark kept
   * the record of who signed it all along. One persist and broadcast per kind.
   */
  resettleMarks(): void {
    const trusted = this.trust.trustedSigners();
    let workflowsChanged = false;
    let stepsChanged = false;
    for (const [id, wf] of this.workflows) {
      const next = resettled(wf, trusted);
      if (next === wf) continue;
      this.workflows.set(id, next);
      workflowsChanged = true;
    }
    for (const [id, s] of this.steps) {
      const next = resettled(s, trusted);
      if (next === s) continue;
      this.steps.set(id, next);
      stepsChanged = true;
    }
    for (const [key, s] of this.stepVersions) {
      if (s.ownerId !== this.userId) continue;
      const next = resettled(s, trusted);
      if (next === s) continue;
      this.stepVersions.set(key, next);
      stepsChanged = true;
    }
    if (workflowsChanged) {
      this.persist();
      this.broadcast({ type: 'workflows', workflows: this.list() });
    }
    if (stepsChanged) {
      this.persistSteps();
      this.broadcast({ type: 'steps', steps: this.listSteps() });
      this.broadcast({
        type: 'sharedSteps',
        sharedSteps: this.listSharedSteps(),
        pinnedSteps: this.listPinnedSteps(),
      });
    }
  }

  /**
   * Everything a run of `wf` would execute that is held back on this machine:
   * the workflow itself (its inline steps are its own content) and each pinned
   * version whose mark holds it back. Empty means it may run. A mark that only
   * records provenance (`held: false`, strict sync off) does not count.
   */
  untrustedParts(wf: WorkflowDef): UntrustedPart[] {
    const parts: UntrustedPart[] = [];
    if (isHeld(wf)) {
      parts.push({ kind: 'workflow', ownerId: wf.ownerId ?? this.userId, id: wf.id, name: wf.name, mark: wf.untrusted! });
    }
    for (const step of wf.steps) {
      if (!isStepRef(step)) continue;
      const pinned = this.stepVersions.get(stepKey(step.ownerId, step.stepId, step.version));
      if (!pinned || !isHeld(pinned)) continue;
      parts.push({
        kind: 'step',
        ownerId: pinned.ownerId,
        id: pinned.id,
        version: pinned.version,
        name: pinned.name,
        mark: pinned.untrusted!,
      });
    }
    return parts;
  }

  /**
   * Refuse, before anything is created, a workflow whose run would execute
   * unverified content. An unknown id passes: `attach` no-ops for it anyway.
   */
  assertRunnable(workflowId: string): void {
    const wf = this.resolve(workflowId);
    if (wf && this.untrustedParts(wf).length > 0) throw new UntrustedWorkflowError(wf.name);
  }

  /**
   * The owner reviewed this workflow and allows exactly that content to run
   * here. The digest is recorded and the mark cleared — for an own workflow the
   * next push then signs it as this machine's. Nothing else is released: not
   * the other items the same machine signed, nor a later change to this one.
   * `digest` must be the one the review showed — anything else means the
   * content moved underneath it.
   */
  trustWorkflow(ownerId: string, workflowId: string, digest: string): void {
    const own = this.workflows.get(workflowId);
    if (own) {
      const mark = own.untrusted;
      // Already runnable: a second click, or a second tab's review.
      if (!mark) return;
      if (mark.digest !== digest) throw new Error(`“${own.name}” changed after it was reviewed — review it again.`);
      this.trust.approve(`workflow:${this.userId}/${workflowId}`, digest);
      this.workflows.set(workflowId, unmarked(own));
      this.persist();
      this.broadcast({ type: 'workflows', workflows: this.list() });
      return;
    }
    const shared = this.shared.get(workflowId);
    if (!shared || (shared.ownerId ?? '') !== ownerId) throw new Error('That workflow is not available here.');
    const mark = shared.untrusted;
    if (!mark) return;
    if (mark.digest !== digest) throw new Error(`“${shared.name}” changed after it was reviewed — review it again.`);
    this.trust.approve(`workflow:${ownerId}/${workflowId}`, digest);
    this.shared.set(workflowId, unmarked(shared));
    this.broadcast({ type: 'sharedWorkflows', workflows: this.listShared() });
  }

  /**
   * As {@link trustWorkflow}, for one exact step version — own, or another
   * user's. The library head and the cached version can be separate objects
   * holding different content; only a copy whose mark carries the reviewed
   * digest is cleared, so approving one never releases the other unseen.
   */
  trustStep(ownerId: string, stepId: string, version: number, digest: string): void {
    const own = ownerId === this.userId;
    const key = stepKey(ownerId, stepId, version);
    const cached = this.stepVersions.get(key);
    const headNow = own ? this.steps.get(stepId) : this.sharedSteps.get(`${ownerId}/${stepId}`);
    const head = headNow?.version === version ? headNow : undefined;
    const copies = [cached, head].filter((c): c is StepDef => !!c);
    if (copies.length === 0) throw new Error('That step version is not available here.');
    const marked = copies.filter((c) => c.untrusted);
    if (marked.length === 0) return;
    const reviewed = marked.filter((c) => c.untrusted!.digest === digest);
    if (reviewed.length === 0) {
      throw new Error(`“${marked[0].name}” changed after it was reviewed — review it again.`);
    }
    this.trust.approve(`step:${ownerId}/${stepId}/${version}`, digest);
    if (cached && reviewed.includes(cached)) this.stepVersions.set(key, unmarked(cached));
    if (head && reviewed.includes(head)) {
      if (own) this.steps.set(stepId, unmarked(head));
      else this.sharedSteps.set(`${ownerId}/${stepId}`, unmarked(head));
    }
    if (own) {
      this.persistSteps();
      this.broadcast({ type: 'steps', steps: this.listSteps() });
    }
    this.broadcast({
      type: 'sharedSteps',
      sharedSteps: this.listSharedSteps(),
      pinnedSteps: this.listPinnedSteps(),
    });
  }

  // ---- steps (versioned, shareable) ----

  listSteps(): StepDef[] {
    return [...this.steps.values()];
  }

  listSharedSteps(): StepDef[] {
    return [...this.sharedSteps.values()];
  }

  /** Every immutable version this user owns — the durable history (not just heads). */
  listOwnStepVersions(): StepDef[] {
    return [...this.stepVersions.values()].filter((s) => s.ownerId === this.userId);
  }

  /** Every pin referenced by this user's own workflows, resolved to its immutable version. */
  listPinnedSteps(): StepDef[] {
    const out: StepDef[] = [];
    for (const ref of this.refs()) {
      const s = this.stepVersions.get(stepKey(ref.ownerId, ref.stepId, ref.version));
      if (s) out.push(s);
    }
    return out;
  }

  /** Distinct step refs across all owned workflows. */
  private refs(): StepRef[] {
    const seen = new Map<string, StepRef>();
    for (const wf of this.workflows.values()) {
      for (const step of wf.steps) {
        if (isStepRef(step)) seen.set(stepKey(step.ownerId, step.stepId, step.version), step);
      }
    }
    return [...seen.values()];
  }

  /**
   * Refs whose pinned version isn't cached yet — userContext resolves these from storage.
   *
   * Covers sessions' frozen workflows as well as the library: a session keeps the
   * pins it was attached with, while a sync pulls only each step's latest version.
   * Library refs come first, since storage caps how many it answers per batch.
   */
  unresolvedRefs(): StepRef[] {
    const missing = new Map<string, StepRef>();
    const sessionSteps = this.sessions.list().flatMap((s) => s.workflow?.def?.steps ?? []);
    for (const step of [...this.refs(), ...sessionSteps]) {
      if (!isStepRef(step)) continue;
      const key = stepKey(step.ownerId, step.stepId, step.version);
      if (!missing.has(key) && !this.stepVersions.has(key)) missing.set(key, step);
    }
    return [...missing.values()];
  }

  /**
   * When the step *id* behind these cached versions was first created, as far as
   * this bridge can tell: the earliest `createdAt` any version carries, else the
   * oldest version's own mint time. Covers a head that `deleteStep` removed while
   * its versions stayed cached, which is why it reads the version map and not
   * `this.steps`.
   */
  private lineageCreatedAt(id: string): number | undefined {
    let out: number | undefined;
    for (const s of this.stepVersions.values()) {
      if (s.ownerId !== this.userId || s.id !== id) continue;
      out = earliest(out, s.createdAt ?? s.updatedAt);
    }
    return out;
  }

  /**
   * Adopt resolved immutable versions (own history from a pull, or foreign pins).
   *
   * A known `createdAt` is kept: `POST /steps/resolve` answers from the raw blob
   * with no column injection, so a pin resolved through it can arrive without the
   * field and must not wipe what is already cached.
   *
   * `requested` names what was asked for, and anything else in the answer is
   * dropped: a version is filed under the owner it names, so a blob in another
   * user's history claiming to be this user's would join this user's own history
   * — and be pushed back to storage as theirs.
   *
   * Every version is checked on the way in: an own one settles the mark the sync
   * client gave it, another user's is marked until reviewed. A version this
   * machine already trusts is never displaced by an unverified copy claiming the
   * same number with different content — the number is what a workflow pins.
   */
  addStepVersions(list: StepDef[], requested?: readonly { ownerId: string; id: string }[]): void {
    const batch = this.trustBatch();
    for (const raw of list) {
      if (requested && !requested.some((r) => r.ownerId === raw.ownerId && r.id === raw.id)) continue;
      const key = stepKey(raw.ownerId, raw.id, raw.version);
      const approvalKey = `step:${raw.ownerId}/${raw.id}/${raw.version}`;
      const cached = this.stepVersions.get(key);
      const s =
        raw.ownerId === this.userId
          ? this.settleMark(raw, approvalKey, !!cached && vouchedFor(cached) && sameContent(cached, raw), batch)
          : this.markForeign('step', raw, approvalKey, batch.approvals());
      if (!vouchedFor(s) && cached && vouchedFor(cached) && !sameContent(cached, s)) {
        console.warn(`[step ${s.id}] unverified v${s.version} differs from the trusted copy — kept ours`);
        continue;
      }
      const createdAt = earliest(cached?.createdAt, s.createdAt);
      this.stepVersions.set(key, createdAt === undefined ? s : { ...s, createdAt });
    }
  }

  /** Cached versions of one step, newest first (best-effort local view). */
  listStepVersions(ownerId: string, stepId: string): StepDef[] {
    return [...this.stepVersions.values()]
      .filter((s) => s.ownerId === ownerId && s.id === stepId)
      .sort((a, b) => b.version - a.version);
  }

  /**
   * Replace the shared-step library; returns true if it changed.
   *
   * A row claiming this user as its owner is dropped rather than adopted: the
   * foreign library is by definition other people's, and letting such a row
   * through also put it in `stepVersions`, from where `listOwnStepVersions` fed
   * it to `sync.pushSteps` — i.e. this bridge re-published somebody else's step
   * as ours (easy to hit when both sides are stamped the literal `local`).
   */
  setSharedSteps(list: StepDef[]): boolean {
    const approved = this.trust.approvals();
    const next = new Map(
      list
        .filter((s) => s.id && s.ownerId && s.ownerId !== this.userId)
        .map((s) => [`${s.ownerId}/${s.id}`, this.markForeign('step', s, `step:${s.ownerId}/${s.id}/${s.version}`, approved)] as const),
    );
    const changed =
      next.size !== this.sharedSteps.size ||
      [...next].some(([k, s]) => (this.sharedSteps.get(k)?.version ?? -1) !== s.version);
    this.sharedSteps = next;
    // Library heads are resolvable versions too — except that a version the
    // owner reviewed keeps the content they reviewed: an author rewriting a
    // published version in place is shown as a new, unreviewed head in the
    // library, but cannot change what a workflow pinned to it runs.
    for (const s of next.values()) {
      const key = stepKey(s.ownerId, s.id, s.version);
      const cached = this.stepVersions.get(key);
      if (s.untrusted && cached && !cached.untrusted && !sameContent(cached, s)) continue;
      this.stepVersions.set(key, s);
    }
    return changed;
  }

  /** Adopt own steps pulled from storage (LWW on version). */
  applySyncedSteps(list: StepDef[]): void {
    let changed = false;
    const batch = this.trustBatch();
    for (const pulled of list) {
      // This user's own table only ever holds their own steps; a row naming
      // another owner would be filed under that owner's version key while
      // sitting in this library as one of theirs. Another account's row — one
      // machine key signs for all of them — so it is refused outright.
      if (pulled.ownerId !== this.userId) {
        console.warn(`[step ${pulled.id}] pulled from this user's table but owned by ${pulled.ownerId} — ignored`);
        continue;
      }
      const cur = this.steps.get(pulled.id);
      if (!cur || pulled.version >= cur.version) {
        // Trust before anything is stored (see settleMark). The trusted copy to
        // compare with is this exact version, as the head or in the history.
        const twin = [cur, this.stepVersions.get(stepKey(pulled.ownerId, pulled.id, pulled.version))].some(
          (t) => !!t && vouchedFor(t) && t.version === pulled.version && sameContent(t, pulled),
        );
        const s = this.settleMark(pulled, `step:${pulled.ownerId}/${pulled.id}/${pulled.version}`, twin, batch);
        // Content is last-write-wins, but creation time only ever moves earlier —
        // a peer (or an older bridge) pushing a blob without it must not erase it.
        const createdAt = earliest(cur?.createdAt, s.createdAt, this.lineageCreatedAt(s.id));
        const merged = createdAt === undefined ? s : { ...s, createdAt };
        this.steps.set(s.id, merged);
        const versionKey = stepKey(merged.ownerId, merged.id, merged.version);
        const pinned = this.stepVersions.get(versionKey);
        // A version row is immutable by contract — that is the whole basis on
        // which a workflow pins one. A pulled row claiming an existing version
        // with *different* content is either a bug or an edit to a body a
        // running workflow already resolved, so the head moves and the pin does
        // not. The head is what the next save builds on, so nothing is stuck.
        if (!pinned || sameContent(pinned, merged)) this.stepVersions.set(versionKey, merged);
        else console.warn(`[step ${merged.id}] pulled v${merged.version} differs from the pinned copy — kept ours`);
        changed = true;
      }
    }
    if (changed) this.persistSteps();
  }

  /**
   * Save or update a step. A content change bumps the (immutable) version;
   * toggling `published` alone keeps the version and just re-flags the head.
   */
  saveStep(
    content: StepContent,
    stepId: string | undefined,
    published: boolean,
    ownerName: string | undefined,
  ): StepDef {
    checkTool(content.packages ?? [], content.packageTool);
    this.requireExistingRenderer(content.packages);
    const id = stepId && this.steps.has(stepId) ? stepId : stepId || randomUUID();
    const head = this.steps.get(id);
    const contentChanged = !head || !sameContent(head, content);
    const version = head ? (contentChanged ? head.version + 1 : head.version) : 1;
    const step: StepDef = {
      ...content,
      id,
      ownerId: this.userId,
      ownerName,
      version,
      published,
      updatedAt: Date.now(),
      // Carried forward across version bumps: this is the step id's birthday, not
      // this version's mint time (that is `updatedAt` on this immutable row).
      createdAt: head?.createdAt ?? this.lineageCreatedAt(id) ?? Date.now(),
    };
    // The content above was spread from the client, so its `untrusted` (if any)
    // is the client's: the head's own verdict wins, and a client's only ever adds
    // one — a copy of held-back content (see markAfterSave).
    const mark = markAfterSave('step', step, head?.untrusted, step.untrusted);
    if (mark) step.untrusted = mark;
    else delete step.untrusted;
    this.steps.set(id, step);
    this.stepVersions.set(stepKey(step.ownerId, id, version), step);
    this.persistSteps();
    this.broadcast({ type: 'steps', steps: this.listSteps() });
    return step;
  }

  /** Drop a step from this user's library; immutable versions stay cached for existing pins. */
  deleteStep(stepId: string): void {
    if (!this.steps.delete(stepId)) return;
    this.persistSteps();
    this.broadcast({ type: 'steps', steps: this.listSteps() });
  }

  private persistSteps() {
    this.store.saveSteps(this.listSteps());
    // Heads alone would lose intermediate versions across a restart; persist the full history too.
    this.store.saveStepVersions(this.listOwnStepVersions());
  }

  // The retired client preset must not be a way to install the reserved
  // renderer on another account. Existing records arrive via load or sync.
  private requireExistingRenderer(pins: WorkflowDef['packages']) {
    if (!isStudio({ packages: pins })) return;
    if (this.list().some(usesStudioRenderer) || this.listShared().some(usesStudioRenderer)) return;
    if (this.listSteps().some(isStudio) || this.listSharedSteps().some(isStudio)) return;
    throw new Error('This renderer requires an existing workflow in your library.');
  }

  /** Check tool references against the versions visible to each step. */
  private validatePackages(wf: WorkflowDef) {
    const contents = wf.steps.map((s) => this.stepContent(s));
    checkTool(wf.packages ?? []);
    for (const step of contents)
      if (step) {
        checkTool(packagePins([wf.packages, step.packages]), step.packageTool);
      }
    return packagePins([wf.packages, ...contents.map((s) => s?.packages)]);
  }

  private preparePackageStep(state: WorkflowState, wf: WorkflowDef, step: StepContent, feedback?: string) {
    const run = state.packageRun;
    if (!run) return;
    run.status = undefined;
    run.result = undefined;
    run.nativeRequest = undefined;
    if (feedback && isStudio(wf) && (state.stepIndex === 0 || isStudioPreview(step))) {
      const duration = requestedDuration(feedback);
      if (duration) (run.inputs ??= {})[STUDIO_DURATION_INPUT] = [duration];
      else if (duration === '' && run.inputs) delete run.inputs[STUDIO_DURATION_INPUT];
    }
    if (isStudio(wf) && state.stepIndex === 0) {
      run.pitch = undefined;
      run.studioRevision = undefined;
    }
    if (isStudioPreview(step)) {
      if (feedback !== undefined || !run.studioRevision) {
        run.studioRevision = {
          base: run.preview ?? run.studioRevision?.base,
          needs: revisionNeeds(feedback ?? state.task ?? ''),
        };
      }
      run.preview = undefined;
      run.approved = undefined;
    }
  }

  private packageReady(state: WorkflowState, wf: WorkflowDef) {
    const step = wf.steps[state.stepIndex];
    return packageStepReady(state, wf, step && this.stepContent(step));
  }

  cancelPackage(id: string) {
    const job = this.packageJobs.get(id);
    job?.controller.abort(Error('Package stopped.'));
    return !!job;
  }

  packageControl(message: Extract<ClientMessage, { type: 'workflowPackageControl' }>) {
    const id = message.sessionId;
    const state = this.sessions.get(id)?.workflow;
    const wf = state && this.resolveFor(state);
    if (!state || !wf) return;
    if (message.action === 'cancel') {
      this.cancelPackage(id);
      return;
    }
    if (message.action === 'native') {
      const job = this.packageJobs.get(id);
      // Persisted consent requests are informational. Only the matching live
      // invocation can be granted, once, on the host that issued the nonce.
      if (job?.permit && job.permit.token === message.token) {
        const { grant } = job.permit;
        job.permit = undefined;
        grant();
      }
      return;
    }
    if (message.action === 'inputs' && !state.started) {
      const run = (state.packageRun ??= {});
      try {
        run.inputs = resolveInputs(this.validatePackages(wf), message.inputs);
        run.status = undefined;
      } catch (e) {
        run.inputs = undefined;
        run.status = String(e);
      }
    } else if (
      message.action === 'pitch' &&
      state.stepIndex === 0 &&
      isStudio(wf) &&
      state.stepStatuses[0] === 'waiting-approval' &&
      !state.stepFailure &&
      ['A', 'B', 'C'].includes(message.pitch)
    ) {
      (state.packageRun ??= {}).pitch = message.pitch;
    } else return;
    this.sessions.persistMeta(id);
  }

  private async executePackage(
    id: string, meta: SessionMeta, wf: WorkflowDef, content: StepContent, savedResponse?: string,
  ) {
    const state = meta.workflow!;
    const i = state.stepIndex;
    const action = content.packageTool!;
    if (this.packageJobs.has(id)) return;
    const run: PackageRun = (state.packageRun ??= {});
    run.executing = action.mode;
    const controller = new AbortController();
    const { signal } = controller;
    this.packageJobs.set(id, { controller });
    const active = () =>
      this.sessions.get(id)?.workflow === state &&
      state.stepIndex === i &&
      this.packageJobs.get(id)?.controller === controller;
    const status = (message: string) => {
      if (!active()) {
        controller.abort();
        return;
      }
      run.status = message;
      this.sessions.persistMeta(id);
    };
    try {
      const refusal = this.unverifiedRefusal(state, wf, wf.steps[i]);
      if (refusal) throw Error(refusal);
      const pins = packagePins([wf.packages, content.packages]);
      checkTool(pins, action);
      const pin = pins.find((p) => p.id === action.packageId)!;
      const inputs = resolveInputs(pins, run.inputs);
      const input = {
        task: state.task ?? '',
        inputs,
        outputs: state.outputs ?? {},
        previous: state.lastStepOutput ?? '',
        response: action.mode === 'transform' ? (savedResponse ?? this.sessions.lastAssistantText(id)) : '',
      };
      this.sessions.setStatus(id, 'running');
      const output = await runPackage(
        { root: this.store.rootDir, owner: this.userId, sync: this.packageSync },
        {
          pin,
          action,
          input,
          step: i,
          run,
          signal,
          status,
          approve: () =>
            new Promise<void>((resolve, reject) => {
              if (!active() || signal.aborted) {
                reject(Error('Invocation expired.'));
                return;
              }
              const token = randomUUID();
              const timer = setTimeout(() => controller.abort(Error('Host approval expired.')), 300000);
              const finish = () => {
                clearTimeout(timer);
                run.nativeRequest = undefined;
              };
              signal.addEventListener(
                'abort',
                () => {
                  finish();
                  reject(signal.reason);
                },
                { once: true },
              );
              this.packageJobs.get(id)!.permit = {
                token,
                grant: () => {
                  finish();
                  status('Running approved host tool');
                  resolve();
                },
              };
              const tool = pin.tools.find((t) => t.name === action.tool)!;
              const entry = tool.platforms?.[process.platform + '-' + process.arch] ?? tool.entry;
              run.nativeRequest = { token, digest: pin.digest, tool: action.tool, entry };
              status('Waiting for machine owner');
            }),
        },
      );
      if (!active()) return;
      signal.throwIfAborted();
      run.artifacts = [...(run.artifacts ?? []), ...output.artifacts];
      run.executing = undefined;
      run.result = { step: i, text: output.text };
      run.status = output.text;
      if (output.preview) {
        run.preview = output.preview;
        run.studioRevision = undefined;
      }
      this.packageJobs.delete(id);
      if (content.autoAdvance && !output.preview) void this.advance(id);
      else this.iterateQueuedOrPark(id, meta, i, wf.steps[i], false);
    } catch (error) {
      if (!active()) return;
      run.nativeRequest = undefined;
      run.executing = undefined;
      run.status = error instanceof Error ? error.message : 'Package execution failed.';
      state.stepFailure = action.mode === 'run' ? 'pre-run' : 'turn';
      state.stepStatuses[i] = 'waiting-approval';
      this.sessions.failTurn(id, run.status);
    } finally {
      if (this.packageJobs.get(id)?.controller === controller) this.packageJobs.delete(id);
    }
  }

  /** Resolve a workflow step to its runnable content at its pinned version. */
  private stepContent(step: WorkflowDef['steps'][number]): StepContent | undefined {
    if (!isStepRef(step)) return step;
    return this.stepVersions.get(stepKey(step.ownerId, step.stepId, step.version));
  }

  /**
   * Point a ref back at this user when its `ownerId` drifted — the browser used
   * to stamp new refs with its Clerk id while the bridge stamps steps with
   * `ctx.userId` (the literal `local` with auth off, `''` with Clerk disabled in
   * the web build), so the two disagree and the ref resolves nowhere.
   *
   * Deliberately narrow: only for a step this user owns *and* only when the exact
   * pinned version is already in their own history. It can never invent a version
   * or repoint a genuinely foreign pin. Returns true if anything changed.
   */
  private normalizeRefs(workflow: WorkflowDef): boolean {
    let changed = false;
    for (const step of workflow.steps) {
      if (!isStepRef(step)) continue;
      if (step.ownerId === this.userId) continue;
      if (!this.steps.has(step.stepId)) continue;
      if (!this.stepVersions.has(stepKey(this.userId, step.stepId, step.version))) continue;
      step.ownerId = this.userId;
      changed = true;
    }
    return changed;
  }

  save(workflow: WorkflowDef): WorkflowDef {
    this.requireExistingRenderer(this.validatePackages(workflow));
    // A shared (foreign) workflow is read-only: saving its id would fork it under
    // this user silently. Duplicating instead arrives with a fresh (empty) id.
    // Thrown rather than returned unchanged — the caller has to be able to tell a
    // refused write from a successful one.
    if (workflow.id && this.isForeign(workflow.id)) {
      throw new ForeignWorkflowError(workflow.id);
    }
    // The verdict is this bridge's, never the caller's: an existing workflow keeps
    // its own whatever the client sent, and a client's mark only ever adds one —
    // a copy of held-back content, or a pinned step it held back made inline
    // (see markAfterSave). Read before the id is minted below.
    const existingMark = workflow.id ? this.workflows.get(workflow.id)?.untrusted : undefined;
    const requestedMark = workflow.untrusted;
    if (!workflow.id) {
      workflow.id = randomUUID();
      // A fresh id is always born now, whatever the caller sent: both `duplicate()`
      // in the editor and `create_workflow` build the new workflow by spreading an
      // existing one, and the copy must not inherit the original's birthday.
      workflow.createdAt = Date.now();
    } else {
      // Re-read from the stored row, so an older client, an MCP `{ ...target }`
      // spread or a peer blob that dropped the field cannot lose the creation time.
      workflow.createdAt =
        earliest(this.workflows.get(workflow.id)?.createdAt, workflow.createdAt) ?? Date.now();
    }
    this.normalizeRefs(workflow);
    // The cover screenshot: URL strings only, at most WORKFLOW_IMAGE_MAX_COUNT.
    // Whether a URL is one the bucket serves is storage's check (PUT /workflows).
    if (workflow.images !== undefined) {
      const images = Array.isArray(workflow.images)
        ? workflow.images.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(0, WORKFLOW_IMAGE_MAX_COUNT)
        : [];
      if (images.length) workflow.images = images;
      else delete workflow.images;
    }
    workflow.updatedAt = Date.now(); // LWW key for cross-instance sync
    workflow.ownerId = this.userId; // authoritative — never trust a client-sent owner
    const mark = markAfterSave('workflow', workflow, existingMark, requestedMark);
    if (mark) workflow.untrusted = mark;
    else delete workflow.untrusted;
    this.workflows.set(workflow.id, workflow);
    this.persist();
    this.broadcast({ type: 'workflows', workflows: this.list() });
    return workflow;
  }

  /**
   * Adopt a batch of workflows pulled from the storage server — LWW on
   * updatedAt, no restamp. One persist and one broadcast for the whole batch:
   * a per-workflow broadcast made a sync fan a shared re-pull out to every
   * other live user context once per adopted row.
   */
  applySyncedAll(list: WorkflowDef[]) {
    let changed = false;
    const batch = this.trustBatch();
    for (const pulled of list) {
      const cur = this.workflows.get(pulled.id);
      if (cur && (pulled.updatedAt ?? 0) <= (cur.updatedAt ?? 0)) continue;
      // Kept rather than dropped when it is still unverified: it is shown, and
      // held back from running until reviewed (see settleMark, untrustedParts).
      // A row in this user's own table naming another owner is another account's
      // workflow, whatever signed it — one machine key signs for every account on
      // that machine — so it is held back as someone else's would be.
      // Compared by digest rather than `sameSteps`: storage hands rows back with
      // their keys reordered (jsonb), which a plain JSON comparison reads as a
      // change to every step.
      const twin = !!cur && vouchedFor(cur) && runnableDigest('workflow', cur) === runnableDigest('workflow', pulled);
      const workflow =
        pulled.ownerId !== undefined && pulled.ownerId !== this.userId
          ? { ...unmarked(pulled), untrusted: settledHold({ reason: 'foreign', digest: runnableDigest('workflow', pulled) }) }
          : this.settleMark(pulled, `workflow:${this.userId}/${pulled.id}`, twin, batch);
      // A workflow a session is part-way through resolves its steps live, so
      // adopting a pulled body here rewrites the instructions of a run already
      // under way — including the step the user is about to approve. Whoever can
      // write that storage row would be editing work in flight, invisibly.
      // Keep ours until the run ends; the row is still newer, so the next pull
      // after it settles adopts it the normal way.
      if (cur && this.isRunning(workflow.id) && !sameSteps(cur, workflow)) {
        console.warn(
          `[workflow ${workflow.id}] pulled step changes held back: a session is mid-run`,
        );
        continue;
      }
      // The content is adopted wholesale (LWW), but creation time only ever moves
      // earlier — a newer remote row missing `createdAt` must not erase ours.
      this.workflows.set(
        workflow.id,
        cur ? { ...workflow, createdAt: earliest(cur.createdAt, workflow.createdAt) } : workflow,
      );
      changed = true;
    }
    if (!changed) return;
    this.persist();
    this.broadcast({ type: 'workflows', workflows: this.list() });
  }

  delete(workflowId: string) {
    this.workflows.delete(workflowId);
    this.persist();
    this.broadcast({ type: 'workflows', workflows: this.list() });
  }

  private persist() {
    this.store.saveWorkflows(this.list());
  }

  /**
   * Attach a workflow to a session; it starts on the user's first prompt (the
   * task description).
   *
   * Throws for a workflow with unverified content, before anything is seeded:
   * attaching already copies step 0's model and permission mode onto the session.
   * Callers that create the session first should `assertRunnable` before that.
   */
  attach(sessionId: string, workflowId: string, stepOverrides?: unknown) {
    const wf = this.resolve(workflowId);
    if (!wf) return;
    if (this.untrustedParts(wf).length > 0) throw new UntrustedWorkflowError(wf.name);
    this.attachDef(sessionId, wf, this.snapshotOf(wf), stepOverrides);
  }

  /**
   * The frozen copy a library attach rides on `meta.workflow.def`, so a later
   * edit to the row (a step inserted, say) never renumbers this run's steps.
   *
   * Taken only after `untrustedParts` passed, and without the row's mark: a
   * provenance-only one (`held: false`) would read as unverified in
   * `unverifiedRefusal`, which tests `def.untrusted` for truthiness. Step refs
   * stay refs — a pinned version is immutable, and the per-step trust gate
   * still checks it on every run.
   */
  private snapshotOf(wf: WorkflowDef): WorkflowDef {
    // Each step copied, not just the array: an inline step object shared with
    // the live row would carry an in-place edit of the row into this run.
    return { ...unmarked(wf), steps: wf.steps.map((s) => ({ ...s })) };
  }

  /**
   * Attach a self-contained workflow that is not in this library — a guest's own,
   * every step already inline. The snapshot rides `meta.workflow.def` like a
   * library attach's frozen copy, so it persists with the session and survives a
   * bridge restart.
   */
  attachInline(sessionId: string, def: WorkflowDef, stepOverrides?: unknown) {
    this.attachDef(sessionId, def, def, stepOverrides);
  }

  private attachDef(
    sessionId: string,
    wf: WorkflowDef,
    inline: WorkflowDef | undefined,
    stepOverrides?: unknown,
  ) {
    const meta = this.sessions.get(sessionId);
    if (!meta) return;
    this.validatePackages(wf);
    // Mutually exclusive with a live goal (see GoalEngine.setGoal for the other side).
    if (goalDrivesTurns(meta.goal)) return;
    const overrides = sanitizeStepOverrides(stepOverrides, wf.steps.length);
    meta.workflow = {
      workflowId: wf.id,
      ...(inline ? { def: inline } : {}),
      stepIndex: 0,
      stepStatuses: wf.steps.map(() => 'pending'),
      started: false,
      ...(overrides.some(Boolean) ? { stepOverrides: overrides } : {}),
    } satisfies WorkflowState;
    this.seedStep0(meta, wf);
    this.sessions.setStatus(sessionId, meta.status); // persist + broadcast the attached workflow
  }

  /**
   * Why a picker attach/detach is refused on this session, or undefined when the
   * session is still fresh: nothing run, nothing in its transcript, no workflow
   * under way and no goal driving turns.
   */
  private pendingRefusal(meta: SessionMeta): string | undefined {
    if (meta.workflow?.started) return 'This session’s workflow has already started.';
    if (goalDrivesTurns(meta.goal)) return 'A goal is driving this session.';
    if (meta.claudeSessionId || meta.codexThreadId || meta.antigravitySessionId || meta.queued?.length) {
      return 'A workflow can only be picked before the first prompt.';
    }
    if (this.store.loadTranscriptRaw(meta.id).length > 0) {
      return 'A workflow can only be picked before the first prompt.';
    }
    return undefined;
  }

  /**
   * The new-session picker: attach (or swap) a workflow on a session that has
   * not run anything yet. It waits with `started: false` like a create-time
   * attach, and the first prompt starts it through `startIfPending`. Throws with
   * the reason when the session is no longer fresh, the workflow is gone, or its
   * content is unverified.
   */
  attachPending(
    sessionId: string,
    source: { workflowId: string } | { def: WorkflowDef },
    stepOverrides?: unknown,
  ) {
    const meta = this.sessions.get(sessionId);
    if (!meta) return;
    const refusal = this.pendingRefusal(meta);
    if (refusal) throw new Error(refusal);
    let wf: WorkflowDef;
    let inline: WorkflowDef;
    if ('def' in source) {
      wf = inline = source.def;
    } else {
      const found = this.resolve(source.workflowId);
      if (!found) throw new Error('That workflow no longer exists.');
      if (this.untrustedParts(found).length > 0) throw new UntrustedWorkflowError(found.name);
      wf = found;
      inline = this.snapshotOf(found);
    }
    // Only a bare session's values are worth restoring: on a swap the session
    // already carries the previous workflow's step 0.
    if (!meta.workflow && !this.preAttach.has(sessionId)) {
      this.preAttach.set(sessionId, {
        modelVersion: meta.modelVersion,
        model: meta.model,
        permissionMode: meta.permissionMode,
        ...(meta.reasoningEffort !== undefined ? { reasoningEffort: meta.reasoningEffort } : {}),
      });
    }
    this.attachDef(sessionId, wf, inline, stepOverrides);
  }

  /** Undo `attachPending`: back to a bare session on the settings it had before. */
  detachPending(sessionId: string) {
    const meta = this.sessions.get(sessionId);
    if (!meta?.workflow) return;
    const refusal = this.pendingRefusal(meta);
    if (refusal) throw new Error(refusal);
    const before = this.preAttach.get(sessionId);
    this.preAttach.delete(sessionId);
    if (before) {
      meta.model = before.model;
      meta.modelVersion = before.modelVersion;
      meta.permissionMode = before.permissionMode;
      meta.reasoningEffort = before.reasoningEffort;
    }
    meta.workflow = undefined;
    this.sessions.setStatus(sessionId, meta.status);
  }

  /**
   * Reflect step 0's mode/model on the session up front so the composer pill is
   * correct before the first prompt. runStep re-applies these (via the worker) on start.
   */
  private seedStep0(meta: SessionMeta, wf: WorkflowDef) {
    const step0 = wf.steps[0] && this.stepContent(wf.steps[0]);
    if (!step0 || !meta.workflow) return;
    // Seeding copies step 0's permission mode onto the session, so content held
    // back here must not get to choose it — through a per-run override edit on a
    // synced session carrying its own workflow, say (attach refuses before this).
    if (this.untrustedParts(wf).length > 0 || (meta.workflow.def && wf.untrusted)) return;
    const effective = this.effectiveContent(meta.workflow, 0, step0);
    meta.permissionMode = step0.permissionMode;
    meta.model = effective.model;
    delete meta.modelVersion;
    meta.reasoningEffort = effective.reasoningEffort;
    meta.workflow.stepPermissionMode = step0.permissionMode;
  }

  /**
   * The model and effort step `i` actually runs on: its stored content with this
   * run's override (if any) laid over it. An override's effort is absolute —
   * `null` is Auto even when the step sets one; an absent field falls through.
   */
  private effectiveContent(
    state: WorkflowState,
    i: number,
    content: StepContent,
  ): { model: string; reasoningEffort: StepContent['reasoningEffort'] } {
    const override: WorkflowStepOverride | null | undefined = state.stepOverrides?.[i];
    const model = resolveModelId(override?.model ?? content.model);
    const reasoningEffort =
      override && override.reasoningEffort !== undefined
        ? (override.reasoningEffort ?? undefined)
        : content.reasoningEffort;
    return { model, reasoningEffort };
  }

  /**
   * Does this run's override change the provider of step `i` or of the step
   * before it? Then a provider crossing at `i` is the run's choice, not the
   * stored workflow's. A step whose content cannot be resolved counts as
   * unchanged.
   */
  private overrideCrossesProvider(state: WorkflowState, wf: WorkflowDef, i: number): boolean {
    const overrides = state.stepOverrides;
    if (!overrides) return false;
    const changes = (j: number) => {
      const model = overrides[j]?.model;
      const step = wf.steps[j];
      const content = step && this.stepContent(step);
      return !!model && !!content && providerForModel(model) !== providerForModel(content.model);
    };
    return changes(i) || (i > 0 && changes(i - 1));
  }

  /**
   * Replace this run's per-step overrides. Only still-pending steps take the new
   * value — a running or finished step keeps whatever it ran on, so a late edit
   * racing an advance either lands before the step starts or is ignored. Before
   * the workflow starts, step 0's seed on the session is refreshed too.
   */
  setStepOverrides(sessionId: string, stepOverrides: unknown) {
    const meta = this.sessions.get(sessionId);
    const state = meta?.workflow;
    const wf = state && this.resolveFor(state);
    if (!meta || !state || !wf) return;
    const incoming = sanitizeStepOverrides(stepOverrides, wf.steps.length);
    const next = wf.steps.map((_, i) =>
      state.stepStatuses[i] === 'pending' ? (incoming[i] ?? null) : (state.stepOverrides?.[i] ?? null),
    );
    state.stepOverrides = next.some(Boolean) ? next : undefined;
    if (!state.started) this.seedStep0(meta, wf);
    this.sessions.setStatus(sessionId, meta.status); // persist + broadcast
  }

  /**
   * Take the library's newer content for pending steps of this run's frozen
   * workflow — the opt-in side of `snapshotOf`. Each entry names a step and the
   * candidate the client saw; the candidate is recomputed here from the live
   * row and the step heads, and an entry applies only when the two match, so
   * client content is never taken and a stale tab's entry is dropped. Entries
   * are checked one by one; a refused one does not stop the others. Step count
   * and order never change. One persist + broadcast for the batch.
   */
  updatePendingSteps(sessionId: string, updates: readonly { stepIndex: number; expected: WorkflowStep }[]) {
    const meta = this.sessions.get(sessionId);
    const state = meta?.workflow;
    if (!meta || !state?.def || state.def.untrusted || !Array.isArray(updates)) return;
    const live = this.resolve(state.workflowId);
    let changed = false;
    for (const u of updates) {
      const def: WorkflowDef | undefined = state.def;
      if (!def) break;
      const i = u?.stepIndex;
      if (!Number.isInteger(i) || !def.steps[i] || !u.expected || typeof u.expected !== 'object') continue;
      if (!isStepUpdatable(state, i)) continue;
      const candidate = stepUpdateCandidate(def.steps[i], live && matchLiveStep(def, live, i), (ownerId, stepId) =>
        this.sharedSteps.get(`${ownerId}/${stepId}`) ?? this.steps.get(stepId),
      );
      if (!candidate || !sameWorkflowStep(candidate, u.expected)) continue;
      const steps = def.steps.map((s, j) => (j === i ? candidate : s));
      const refusal = this.stepUpdateRefusal(def, steps, i);
      if (refusal) {
        console.warn(`[workflow ${def.id}] step ${i + 1} update refused: ${refusal}`);
        continue;
      }
      const next: WorkflowDef = { ...def, steps };
      state.def = next;
      changed = true;
      if (i === 0 && !state.started) this.seedStep0(meta, next);
    }
    if (changed) this.sessions.setStatus(sessionId, meta.status); // persist + broadcast
  }

  /**
   * Why `steps` (the frozen `def` with step `i` replaced) may not run, or
   * undefined. The new content must resolve to a version this machine holds and
   * does not hold back, and the step must not bring a validation issue or a
   * provider crossing the run did not already have.
   */
  private stepUpdateRefusal(def: WorkflowDef, steps: WorkflowStep[], i: number): string | undefined {
    const step = steps[i]!;
    if (isStepRef(step)) {
      const pinned = this.stepVersions.get(stepKey(step.ownerId, step.stepId, step.version));
      if (!pinned) return `v${step.version} is not available on this machine`;
      if (isHeld(pinned)) return `v${step.version} has not been verified on this machine`;
    }
    const issues = (list: WorkflowStep[]) =>
      validateWorkflow(
        def.name,
        list.map((s) => ({ content: this.stepContent(s), isRef: isStepRef(s) })),
        { strictModel: true },
      ).map((x) => `${x.stepIndex ?? ''}:${x.field}:${x.message}`);
    const before = new Set(issues(def.steps));
    const added = issues(steps).filter((x) => !before.has(x));
    if (added.length) return added.join('; ');
    // Pair (j-1, j) crosses providers without step j starting fresh.
    const crossing = (list: WorkflowStep[], j: number): boolean => {
      const prev = list[j - 1] && this.stepContent(list[j - 1]!);
      const cur = list[j] && this.stepContent(list[j]!);
      return (
        !!prev &&
        !!cur &&
        !cur.freshStart &&
        providerSwitchNeedsFreshStart(providerForModel(prev.model), providerForModel(cur.model))
      );
    };
    for (const j of [i, i + 1]) {
      if (crossing(steps, j) && !crossing(def.steps, j)) return 'it would switch provider without a fresh start';
    }
    return undefined;
  }

  /**
   * Returns true if this prompt was consumed as the workflow's task description
   * (i.e. it kicked off step 0); false means the caller should treat it as normal chat.
   */
  startIfPending(
    sessionId: string,
    userText: string,
    attachments?: PromptAttachment[],
    /** Who kicked the workflow off; the first step's turn is theirs. */
    actor?: Actor,
    /** The coordinator wrote the task. */
    via?: ViaFields,
    /** Drawn on a design with the task, checked by the caller. */
    annotations?: Annotation[],
  ): boolean {
    const meta = this.sessions.get(sessionId);
    if (!meta?.workflow || meta.workflow.started) return false;
    // A goal and a workflow both drive turns; a live goal keeps the workflow from
    // starting, and the prompt goes through as an ordinary one.
    if (goalDrivesTurns(meta.goal)) return false;
    const definition = this.resolveFor(meta.workflow);
    if (definition) {
      try {
        const pins = this.validatePackages(definition);
        if (pins.length) {
          if (!userText.trim()) throw Error('Enter an idea to start.');
          const run = (meta.workflow.packageRun ??= {});
          run.inputs = resolveInputs(pins, run.inputs);
          if (isStudio(definition)) {
            const duration = requestedDuration(userText);
            if (duration && !run.inputs[STUDIO_DURATION_INPUT]) run.inputs[STUDIO_DURATION_INPUT] = [duration];
            if (!meta.readOnly && !definition.untrusted && (!actor || actor.userId === this.userId)) {
              const history = recentStudioFilms(this.store.rootDir, meta, this.sessions.list());
              if (history.length) run.studioHistory = history;
            }
          }
          run.status = undefined;
        }
      } catch (error) {
        (meta.workflow.packageRun ??= {}).status = String(error);
        this.sessions.persistMeta(sessionId);
        return true;
      }
    }
    meta.workflow.started = true;
    meta.workflow.task = userText;
    meta.workflow.taskVia = via?.via ? via : undefined;
    this.preAttach.delete(sessionId);
    this.sessions.maybeAutoName(sessionId, userText, annotations);
    this.runStepSafely(sessionId, undefined, true, attachments, actor, annotations);
    return true;
  }

  /** Every root a session may work in — its project's, else just its cwd. */
  private rootsFor(cwd: string): string[] {
    return rootsForCwd(this.store.loadProjects(), cwd);
  }

  /** The `{roots}` block for this session: commit units, their branches, orphan roots. */
  private async renderWorkspace(meta: SessionMeta): Promise<string> {
    const { repos, orphans } = await groupByRepo(this.rootsFor(meta.cwd));
    const branches = new Map<string, string | null>();
    for (const repo of repos) branches.set(repo.root, await repoBranch(repo.root));
    return renderRoots(repos, orphans, branches, meta.cwd);
  }

  private marker(sessionId: string, data: WorkflowMarkerData) {
    this.sessions.emitEvent(sessionId, 'workflow', data);
  }

  /**
   * @param entry True when first entering the step (start/advance/approve) — the
   *   point where a fresh-start step resets its session and gets the hand-off.
   *   False on retry/iterate, which stay in the step's existing (fresh or
   *   inherited) conversation so feedback lands on the same context.
   */
  private async runStep(
    sessionId: string,
    feedback?: string,
    entry = false,
    /** Attachments the user sent with the task description — entry step only. */
    attachments?: PromptAttachment[],
    /**
     * Who caused this step to run, when a person did. Absent for the engine's own
     * advances, which belong to nobody — the sidebar then shows no avatar rather
     * than crediting whoever happened to start the workflow hours earlier.
     */
    actor?: Actor,
    /** Drawn on a design with the words that run it. */
    annotations?: Annotation[],
  ) {
    const meta = this.sessions.get(sessionId);
    const wf = meta?.workflow && this.resolveFor(meta.workflow);
    if (!meta || !meta.workflow || !wf) {
      // `advance` clears `advancing` without its own broadcast, riding whatever this
      // call broadcasts next — so a return that broadcasts nothing leaves the client's
      // loader spinning forever on a stale flag.
      this.sessions.persistMeta(sessionId);
      return;
    }
    const i = meta.workflow.stepIndex;
    const step = wf.steps[i];
    const content = step && this.stepContent(step);
    if (!step || !content) {
      // Unresolved reference (e.g. a shared step version this bridge couldn't fetch).
      if (step) {
        // Park it so Approve can still skip past, and fail the turn so the transcript
        // ends on a failure row carrying the reason — with a Retry that re-renders
        // this step once the version resolves. State set before failTurn, whose
        // setStatus is what broadcasts.
        meta.workflow.stepStatuses[i] = 'waiting-approval';
        meta.workflow.stepFailure = 'pre-run';
        this.sessions.failTurn(
          sessionId,
          `Step ${i + 1} could not be resolved — the shared step version it pins is not available on this bridge.`,
        );
      } else {
        // Index past the last step (a workflow edited shorter mid-run, say): nothing
        // to run, but the bumped stepIndex and the cleared `advancing` still have to
        // reach the client.
        this.sessions.persistMeta(sessionId);
      }
      return;
    }

    // The authoritative gate. `attach` refuses an unverified workflow up front, but
    // every way into a step — advance, retry, start — arrives here, and a pull can
    // mark content mid-run (a pinned version rewritten underneath it). Parked like
    // an unresolved pin, so Approve can still skip past and Retry re-renders once
    // the owner has reviewed it.
    const refusal = this.unverifiedRefusal(meta.workflow, wf, step);
    if (refusal) {
      meta.workflow.stepStatuses[i] = 'waiting-approval';
      meta.workflow.stepFailure = 'pre-run';
      this.sessions.failTurn(sessionId, `Step ${i + 1} was not run: ${refusal}`);
      return;
    }

    // A step may run on any provider, but it cannot *carry* a conversation across
    // one: nothing links a claudeSessionId to a codexThreadId, so the new model
    // would inherit a transcript it cannot read. A crossing step therefore has to
    // be a fresh start.
    //
    // Checked here rather than at setModel below because a step is the *stored*
    // model's caller: a refusal there would leave the step running on whatever the
    // session happened to be on, which is worse than not starting it. The editor
    // forces freshStart on a crossing step, so reaching this is an older workflow
    // or a hand-edited one — parked as a pre-run failure, the existing mechanism,
    // so Approve can still skip past it.
    const effective = this.effectiveContent(meta.workflow, i, content);
    const stepProvider = providerForModel(effective.model);
    // Keyed on the conversation the session actually holds, not on `meta.model`:
    // attaching a workflow writes step 0's model onto the session up front, so by
    // the time the step runs `meta.model` already agrees with it and would report
    // no crossing at all. The resume pointers are the thing that cannot move.
    const crossesProvider = Boolean(
      (meta.claudeSessionId && providerSwitchNeedsFreshStart('anthropic', stepProvider)) ||
      (meta.codexThreadId && providerSwitchNeedsFreshStart('openai', stepProvider)) ||
      (meta.antigravitySessionId && providerSwitchNeedsFreshStart('antigravity', stepProvider))
    );
    // One crossing is not an authoring mistake: the user switched this session's
    // provider by hand (SessionManager.switchProvider), so the conversation this
    // step would inherit is one the switch already replaced — there is nothing
    // left to protect. Start fresh for this entry instead of parking, which is
    // what keeps the run moving; the user was told this would happen before they
    // confirmed the switch. One-shot, and consumed whether or not it was needed.
    const switched = meta.workflow.providerSwitched === true;
    meta.workflow.providerSwitched = undefined;
    // The same goes for a crossing this run's per-step override caused: the user
    // picked another provider for this step (or the one before it) for one run,
    // and was told in the picker that the step starts from a hand-off summary.
    // Only a crossing the stored steps alone produce is an authoring mistake.
    const overrideCrossed = crossesProvider && this.overrideCrossesProvider(meta.workflow, wf, i);
    const freshStart = content.freshStart || (crossesProvider && (switched || overrideCrossed));
    if (crossesProvider && !freshStart && content.packageTool?.mode !== 'run') {
      meta.workflow.stepStatuses[i] = 'waiting-approval';
      meta.workflow.stepFailure = 'pre-run';
      this.sessions.failTurn(
        sessionId,
        `Step ${i + 1} runs on ${effective.model}, a different provider from the step before it, ` +
          'but is set to continue that step’s conversation. A conversation cannot move between ' +
          'providers — turn on “Fresh start” for this step, then Retry.',
      );
      return;
    }
    if (stepProvider === 'antigravity' && content.packageTool?.mode !== 'run') {
      const problem = this.sessions.modelMissing(effective.model)?.reason;
      if (problem) {
        meta.workflow.stepStatuses[i] = 'waiting-approval';
        meta.workflow.stepFailure = 'pre-run';
        this.sessions.failTurn(sessionId,problem);
        return;
      }
    }
    // Drop the old provider's conversation *before* setModel, which refuses a
    // cross-provider switch on a session that still has one. The hand-off text
    // below is read from the transcript and the step's stored output, so it
    // survives this.
    if (crossesProvider && content.packageTool?.mode !== 'run') this.sessions.resetClaudeSession(sessionId);

    meta.workflow.stepStatuses[i] = 'running';
    meta.workflow.stepPermissionMode = content.permissionMode;
    meta.workflow.stepFailure = undefined; // the step is running again; judge this attempt on its own
    // A manual model/effort change paused routing for the step it was made in;
    // a new step starts routed again.
    if (entry) meta.routingPaused = undefined;
    // So does an "Allow all" given for one step: a Retry keeps it, a new step asks again.
    if (entry && meta.planAllowAll?.scope === 'step') meta.planAllowAll = undefined;
    // Clear any stale waiting-approval status before the async model/mode setup below.
    this.sessions.setStatus(sessionId, 'running');
    this.marker(sessionId, {
      stepIndex: i,
      stepName: content.name,
      event: feedback !== undefined ? 'retried' : 'started',
      feedback,
    });
    if (entry && !content.packageTool && !isStudio(wf)) this.seedStepGoal(sessionId, meta.workflow, i);
    this.preparePackageStep(meta.workflow, wf, content, feedback);
    if (content.packageTool?.mode === 'run') {
      await this.executePackage(sessionId, meta, wf, content);
      return;
    }

    // Per-step model + permission mode take effect before the prompt is queued.
    // Both carry this run's override for the step, if any (see effectiveContent).
    await this.sessions.setModel(sessionId, effective.model);
    // Called even when the step sets none, which is what *clears* it: skipping the
    // call would leak a high-effort step's setting into every later step of the run.
    await this.sessions.setReasoningEffort(sessionId, effective.reasoningEffort ?? null);
    await this.sessions.setPermissionMode(sessionId, content.permissionMode);

    const feedbackText = feedback
      ? `\n\nThe user reviewed the previous attempt at this step and asked for changes: ${feedback}`
      : '';
    // Hand-off tokens are looked for in the *template*: after substitution they are
    // gone, and substituted output text can itself contain a literal {previous}.
    // A template pulling {outputs.*} already carries its context, so the
    // auto-prepend below must not inject the same text a second time.
    const usesTokens = usesHandoffTokens(content.promptTemplate);

    // Fresh start: drop the accumulated conversation and seed a clean session
    // with a compact hand-off — the previous step's final output ({previous},
    // e.g. a plan). Only when entering a step that actually has predecessors
    // (i > 0); step 0 has no prior output. Retries stay in the fresh session
    // already established for this step.
    const handoff = freshStart && entry && i > 0;
    const previous = handoff
      ? (meta.workflow.lastStepOutput ?? this.sessions.lastAssistantText(sessionId))
      : '';
    // Unlike {previous}, {roots} is workspace shape rather than a hand-off, so it is
    // not gated on `handoff` and works in an inheriting step too. Resolved only
    // when the template asks for it — it costs a --show-toplevel plus an
    // --abbrev-ref per root, on the step-entry path the user waits through.
    const roots = USES_ROOTS_RE.test(content.promptTemplate) ? await this.renderWorkspace(meta) : '';
    const parallel = USES_PARALLEL_RE.test(content.promptTemplate)
      ? renderParallel(await this.sessions.parallelSessions({ sessionId }), meta.cwd)
      : '';

    // Every token is filled in one pass over the *template*, so text pulled in by
    // one token can never be rescanned for another (see substituteTokens). An
    // unresolved {outputs.<name>} parks the step instead of running it blind.
    const studioPitch = i === 0 && isStudio(wf) && !content.packageTool;
    const template = isStudioPreview(content)
      ? studioPreviewTemplate(content.promptTemplate)
      : studioPitch
        ? studioPitchTemplate(content.promptTemplate)
        : content.promptTemplate;
    const base = template.includes('{feedback}') ? template : template + '{feedback}';
    const resolved = substituteTokens(
      base,
      { task: meta.workflow.task ?? '', feedback: feedbackText, previous, roots, parallel },
      meta.workflow.outputs ?? {},
    );
    let prompt = resolved.prompt;
    if (isStudioPreview(content)) {
      const run = meta.workflow.packageRun;
      if (run?.studioRevision) run.studioRevision.directed = template === STUDIO_PREVIEW_PROMPT;
      prompt = studioPrompt(prompt, run && priorScene(this.store.rootDir, run), undefined, run);
    } else if (meta.workflow.packageRun) {
      const { inputs, pitch } = meta.workflow.packageRun;
      prompt += '\nWorkflow inputs: ' + JSON.stringify(inputs ?? {});
      if (studioPitch && template === STUDIO_PITCH_PROMPT)
        prompt += '\n' + studioDirection(meta.workflow.packageRun);
      if (pitch) prompt += '\nSelected concept: ' + pitch;
    }
    if (resolved.missing.length) {
      meta.workflow.stepStatuses[i] = 'waiting-approval';
      meta.workflow.stepFailure = 'pre-run';
      // Failure row first (it carries the message and the Retry); the marker after it
      // names the missing outputs on the step divider.
      this.sessions.failTurn(
        sessionId,
        `Step "${content.name}" was not run: nothing published for ${resolved.missing
          .map((n) => `{outputs.${n}}`)
          .join(', ')}.`,
      );
      this.marker(sessionId, {
        stepIndex: i,
        stepName: content.name,
        event: 'waiting-approval',
        missingOutputs: resolved.missing,
      });
      return;
    }

    // Offsets into the final prompt, recorded where each piece is concatenated so
    // the transcript can tag the hand-off and goal sections apart from the step's own.
    let contextEnd: number | undefined;
    let goalStart: number | undefined;
    if (handoff) {
      // A template pulling {outputs.*} (or {previous} directly) already carries its
      // context — auto-prepending would inject the same text twice.
      if (!usesTokens && previous) {
        const context = `## Context from the previous step\n\n${previous}\n\n---\n\n`;
        prompt = context + prompt;
        contextEnd = context.length;
      }
      this.sessions.resetClaudeSession(sessionId);
    } else if (freshStart && entry) {
      // Nothing to hand off (a fresh first step) — still start from a clean session.
      this.sessions.resetClaudeSession(sessionId);
    }

    // The agent works better toward a target it can see: a goal the step entered
    // with rides its first prompt.
    const goal = meta.workflow.stepGoal;
    if (entry && goal?.stepIndex === i && goalDrivesTurns(goal)) {
      goalStart = prompt.length;
      prompt += `\n\nThis step has a goal. Keep working until it holds: ${goal.condition}`;
    }

    // What the user typed, shown as the bubble's body: retry feedback (raw, not the
    // framed feedbackText), else the task on the workflow's first step when its
    // template actually carries it. Later steps never re-show the task.
    const task = meta.workflow.task?.trim();
    const userText = feedback
      ? feedback
      : entry && i === 0 && task && content.promptTemplate.includes('{task}')
        ? meta.workflow.task
        : undefined;
    const stepInfo: StepPromptInfo = {
      index: i,
      name: content.name,
      model: effective.model,
      ...(userText ? { userText } : {}),
      ...(contextEnd !== undefined ? { contextEnd } : {}),
      ...(goalStart !== undefined ? { goalStart } : {}),
    };

    if (feedback !== undefined) this.sessions.markRetry(sessionId);
    // The bubble of the first step shows the task: as whose words it is.
    const via = entry && i === 0 && !feedback ? meta.workflow.taskVia : undefined;
    this.sessions.prompt(sessionId, prompt, 'workflow', attachments, [], actor, stepInfo, undefined, { ...via, annotations });
  }

  /**
   * The goal step `i` starts with: one planned for it in this run's overrides, or
   * one set on it while it was still waiting to start. Anything else (a goal left
   * from another step) is dropped.
   */
  private seedStepGoal(sessionId: string, state: WorkflowState, i: number) {
    const existing = state.stepGoal;
    if (existing?.stepIndex === i && goalDrivesTurns(existing)) return;
    const planned = state.stepOverrides?.[i]?.goal;
    state.stepGoal = planned ? this.newStepGoal(i, planned) : undefined;
    if (state.stepGoal) this.goalMarker(sessionId, state.stepGoal, 'set');
  }

  private newStepGoal(i: number, spec: StepGoalSpec, actor?: Actor): StepGoal {
    return {
      condition: spec.condition,
      maxTurns: spec.maxTurns,
      onMet: spec.onMet,
      turnsUsed: 0,
      status: 'active',
      setAt: Date.now(),
      stepIndex: i,
      ...(actor ? { actor } : {}),
    };
  }

  private goalMarker(
    sessionId: string,
    goal: StepGoal,
    event: GoalMarkerData['event'],
    extra: Partial<GoalMarkerData> = {},
  ) {
    const data: GoalMarkerData = {
      event,
      stepIndex: goal.stepIndex,
      turnsUsed: goal.turnsUsed,
      maxTurns: goal.maxTurns,
      ...(event === 'set' ? { condition: goal.condition, onMet: goal.onMet } : {}),
      ...extra,
    };
    this.sessions.emitEvent(sessionId, 'goal', data);
  }

  /** Move a step goal to `status` (dropping a stale pause reason) and persist. */
  private updateStepGoal(sessionId: string, goal: StepGoal, patch: Partial<GoalState>) {
    Object.assign(goal, patch);
    if (patch.status && patch.status !== 'paused') delete goal.pauseReason;
    this.sessions.persistMeta(sessionId);
  }

  private pauseStepGoal(
    sessionId: string,
    goal: StepGoal,
    pauseReason: NonNullable<GoalState['pauseReason']>,
    reason?: string,
  ) {
    this.updateStepGoal(sessionId, goal, { status: 'paused', pauseReason });
    this.goalMarker(sessionId, goal, 'paused', { pauseReason, ...(reason ? { reason } : {}) });
  }

  /**
   * Set, replace or resume the current step's goal (the `setGoal` message on a
   * workflow session). A running step is judged when its turn settles; a parked
   * one goes back to work now; a step not started yet takes it on entry.
   */
  setStepGoal(
    sessionId: string,
    condition: string,
    maxTurns: number | undefined,
    onMet: GoalOnMet | undefined,
    actor?: Actor,
  ): { ok: true } | { ok: false; reason: string } {
    const meta = this.sessions.get(sessionId);
    const state = meta?.workflow;
    if (!meta || !state) return { ok: false, reason: 'This session has no workflow.' };
    const definition = this.resolveFor(state);
    const current = definition?.steps[state.stepIndex];
    if (isStudio(definition) || (current && this.stepContent(current)?.packageTool)) {
      return { ok: false, reason: 'This step waits for a package result. Use feedback to revise the output.' };
    }
    const spec = sanitizeStepGoal({ condition, maxTurns, onMet });
    if (!spec) return { ok: false, reason: 'Describe when the goal is met.' };
    const i = state.stepIndex;
    if (state.stepStatuses[i] === 'done') return { ok: false, reason: 'This workflow has finished.' };
    if (state.advancing) return { ok: false, reason: 'The step is wrapping up — set the goal on the next one.' };
    const goal = this.newStepGoal(i, spec, actor);
    state.stepGoal = goal;
    this.goalMarker(sessionId, goal, 'set');
    // A parked step goes back to work toward it — unless a turn is live over the
    // park (a manual compaction), whose settle leaves the goal for the next turn.
    if (
      state.started &&
      state.stepStatuses[i] === 'waiting-approval' &&
      !isSessionInterruptible(meta.status)
    ) {
      this.iterateStep(sessionId, goalStartText(spec.condition), undefined, actor, 'goal');
      return { ok: true };
    }
    this.sessions.persistMeta(sessionId);
    return { ok: true };
  }

  /** Drop the current step's goal; the step falls back to its own advance/park rule. */
  clearStepGoal(sessionId: string) {
    const state = this.sessions.get(sessionId)?.workflow;
    const goal = state?.stepGoal;
    if (!state || !goal) return;
    state.stepGoal = undefined;
    this.goalMarker(sessionId, goal, 'cleared');
    this.sessions.persistMeta(sessionId);
  }

  /**
   * Every caller fire-and-forgets runStep, so a throw past its own handling would be
   * an unhandled rejection leaving the step wedged at 'running' with nothing in
   * flight. Park it as a pre-run failure instead: the transcript gets a failure row
   * with a Retry, and the stepper's Approve can still skip past.
   */
  private runStepSafely(
    sessionId: string,
    feedback?: string,
    entry = false,
    attachments?: PromptAttachment[],
    actor?: Actor,
    annotations?: Annotation[],
  ) {
    void this.runStep(sessionId, feedback, entry, attachments, actor, annotations).catch((err) => {
      console.error(`[workflow ${sessionId}] step failed to start:`, err);
      const meta = this.sessions.get(sessionId);
      if (meta?.workflow) {
        meta.workflow.stepStatuses[meta.workflow.stepIndex] = 'waiting-approval';
        meta.workflow.stepFailure = 'pre-run';
      }
      this.sessions.failTurn(
        sessionId,
        `Step failed to start: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  /** What, in running `step` of `wf`, is still unverified — for the refusal text — or undefined. */
  private unverifiedRefusal(
    state: WorkflowState,
    wf: WorkflowDef,
    step: WorkflowDef['steps'][number],
  ): string | undefined {
    // A session's own snapshot: a guest's workflow when this machine attached it,
    // and otherwise whatever a synced row carried — `adoptSynced` marks one this
    // machine did not already hold. Any mark refuses it, strict or not: a session
    // row is never signed, so there is nothing a recovery switch could vouch for,
    // and nothing in the library to review it from.
    if (state.def?.untrusted) {
      return (
        'this session’s workflow came from another machine through cloud sync, and this machine has ' +
        'not verified it. Start a new session with a workflow from your library instead.'
      );
    }
    // Otherwise `wf` is the snapshot (or, for a legacy session, the live row). A
    // snapshot's pinned refs still resolve against this machine's step versions,
    // so one marked held since the attach is refused here like any other.
    const label = isHeld(wf)
      ? `“${wf.name}”`
      : isStepRef(step) && isHeld(this.stepVersions.get(stepKey(step.ownerId, step.stepId, step.version)) ?? {})
        ? `the pinned step “${this.stepName(step)}”`
        : undefined;
    return label && `${label} has not been verified on this machine. Review it in Workflows, then Retry.`;
  }

  /** Resolved step name for transcript markers ('' if a ref couldn't be resolved). */
  private stepName(step?: WorkflowDef['steps'][number]): string {
    return (step && this.stepContent(step)?.name) || '';
  }

  /**
   * Charge spend the session billed to the step that was current while it was
   * spent: retries and iterations add to the same slot.
   *
   * Taken from the session on every settle, whatever its source, rather than read
   * off `lastCostUsd` for a workflow turn only — that left out the earlier
   * attempts of a re-driven turn, every result that landed while the step sat
   * parked (a background agent finishing), and re-added the previous turn's cost
   * when one ended with no result at all. A step that is not under way (pending,
   * or done) takes nothing: that spend is not the step's.
   */
  private chargeStep(
    meta: SessionMeta,
    i: number,
    spend: { costUsd: number; tokens: number } | undefined,
  ) {
    const wf = meta.workflow;
    if (!spend || !wf?.started) return;
    const status = wf.stepStatuses[i];
    if (status !== 'running' && status !== 'waiting-approval') return;
    if (spend.costUsd > 0) {
      const costs = (wf.stepCostsUsd ??= []);
      costs[i] = (costs[i] ?? 0) + spend.costUsd;
      // Which model that cost was spent on, so the stepper can tell a reported
      // figure from an estimated one per step — a provider-crossing workflow
      // stays in one SessionMeta, so meta.model only answers for the step
      // running now. Last writer wins: a retried step is marked by the model it
      // last ran on, which is the one the accumulated cost mostly came from.
      const models = (wf.stepModels ??= []);
      models[i] = resolveModelId(meta.model);
    }
    if (spend.tokens > 0) {
      const stepTokens = (wf.stepTokens ??= []);
      stepTokens[i] = (stepTokens[i] ?? 0) + spend.tokens;
    }
  }

  private onWorkflowTurnComplete(
    sessionId: string,
    source: TurnSource,
    interrupted: boolean,
    failed: boolean,
  ) {
    // Taken whatever happens below, so spend outside any step is dropped here
    // rather than charged to whichever step comes next.
    const spent = this.sessions.takeUnreportedSpend(sessionId);
    const meta = this.sessions.get(sessionId);
    const wf = meta?.workflow && this.resolveFor(meta.workflow);
    if (!meta || !meta.workflow || !wf) return;
    const i = meta.workflow.stepIndex;
    const step = wf.steps[i];
    if (!step) return;
    this.chargeStep(meta, i, spent);
    if (this.packageJobs.has(sessionId)) return;
    if (this.stepContent(step)?.packageTool || isStudio(wf)) {
      meta.workflow.advanceOnComplete = undefined;
      meta.workflow.advanceOnCompleteStep = undefined;
    }
    if (meta.workflow.stepStatuses[i] !== 'running') {
      // A parked step can still run a turn: a manual compaction (see
      // sessions.compactContext). Anything the user typed during it was queued, and
      // nothing releases it — maybeFlush skips 'waiting-approval', which the settle
      // has just restored. Drain it into the same step, exactly as the park path
      // below does, rather than letting it strand.
      // isSessionInterruptible, not isSessionActive: the restored status *is* the park
      // (or 'error' for a failed step), and both are active. Only a live turn blocks.
      if (
        meta.workflow.stepStatuses[i] === 'waiting-approval' &&
        !isSessionInterruptible(meta.status)
      ) {
        const held = this.sessions.takeQueuedText(sessionId);
        if (held) this.iterateStep(sessionId, held.text, held.attachments, undefined, 'workflow', viaOf(held), undefined, held.annotations);
      }
      return;
    }

    // A pending advance only counts for the step it was flagged for: an abandoned
    // turn settling late (see the force-advance watchdog) must not advance or park
    // whatever step is current by then. Metas from an older build carry no stamp.
    const stamped = (meta.workflow.advanceOnCompleteStep ?? i) === i;
    const forced = meta.workflow.advanceOnComplete === 'interrupted' && stamped;
    // A user-source turn can be live while the step still reads 'running' (a worker
    // error skipped the settle, then the user typed). It does nothing here except
    // consume an explicit force-advance stamped for this step — otherwise that step
    // would sit at 'running' forever.
    // A goal's own turns are the step's turns, same as the engine's.
    const goal = meta.workflow.stepGoal?.stepIndex === i ? meta.workflow.stepGoal : undefined;
    const stepTurn = source === 'workflow' || (source === 'goal' && !!goal);
    if (!stepTurn && !forced) return;
    this.clearSettleWatchdog(sessionId); // any settle for this step ends the watchdog's job

    if (stepTurn) {
      // Accumulate active-turn duration onto the step (retries add to the same
      // slot). Cost and tokens were charged above, from every result the step's
      // turns settled rather than this one alone.
      const durationMs = meta.lastDurationMs;
      if (typeof durationMs === 'number') {
        const durations = (meta.workflow.stepDurationsMs ??= []);
        durations[i] = (durations[i] ?? 0) + durationMs;
      }
    }

    // Stop is explicit intent to halt, so it overrides both advance paths below: a
    // pending plan-approval advance is discarded and autoAdvance is ignored. Only an
    // explicit force-advance survives — that user asked for exactly this advance, and
    // forceAdvance reaches here through interrupt() by design.
    if (interrupted && !forced) {
      meta.workflow.advanceOnComplete = undefined;
      meta.workflow.advanceOnCompleteStep = undefined;
      // Stop never auto-continues: the goal stops with the step's park below.
      if (goal && goalDrivesTurns(goal)) {
        this.updateStepGoal(sessionId, goal, { status: 'stopped' });
        this.goalMarker(sessionId, goal, 'stopped');
      }
    } else if (meta.workflow.advanceOnComplete && stamped && !forced && this.holdForBackground(sessionId)) {
      // A plan approved mid-step while background agents still run: park, keeping
      // the flag stamped. Their notification turn reopens this step, and its
      // settle lands back here and advances once nothing is left running.
      this.iterateQueuedOrPark(sessionId, meta, i, step, failed);
      return;
    } else if (meta.workflow.advanceOnComplete && stamped) {
      // A plan approved mid-step — or a force-advance of a running step — advances
      // straight to the next step.
      const event = meta.workflow.advanceOnComplete === 'interrupted' ? 'interrupted' : 'approved';
      meta.workflow.advanceOnComplete = undefined;
      meta.workflow.advanceOnCompleteStep = undefined;
      this.marker(sessionId, { stepIndex: i, stepName: this.stepName(step), event });
      void this.advance(sessionId);
      return;
    } else if (goal && goalDrivesTurns(goal)) {
      if (failed) {
        // No retry loop: a failed turn parks below, and the goal waits with it.
        this.pauseStepGoal(sessionId, goal, 'turn-failed');
      } else {
        // The goal, not the step's own gate, decides what happens next.
        void this.judgeStepGoal(sessionId, i, goal);
        return;
      }
    }
    // Stop overrides autoAdvance: a stopped step only ever parks (or takes a
    // queued follow-up).
    if (interrupted && !forced) this.iterateQueuedOrPark(sessionId, meta, i, step, failed);
    else this.settleStep(sessionId, meta, i, step, failed);
  }

  /**
   * A settled step turn with no goal deciding: auto-advance, else a queued
   * follow-up iterates, else park.
   */
  private settleStep(
    sessionId: string,
    meta: SessionMeta,
    i: number,
    step: WorkflowDef['steps'][number],
    failed: boolean,
  ) {
    // A failed turn produced no deliverable to hand on, so it parks below instead
    // — an explicit force-advance above still wins, that user asked for it. Live
    // background tasks hold the advance too: their report would otherwise land on
    // the next step. The park is reopened by their notification turn
    // (reopenParkedStep), whose settle decides again.
    const content = this.stepContent(step);
    const definition = meta.workflow && this.resolveFor(meta.workflow);
    if (!failed && content?.packageTool?.mode === 'transform' && definition) {
      void this.executePackage(sessionId, meta, definition, content);
      return;
    }
    if (
      !failed &&
      content?.autoAdvance &&
      !(isStudio(definition) && i === 0) &&
      !this.holdForBackground(sessionId)
    ) {
      void this.advance(sessionId);
      return;
    }
    this.iterateQueuedOrPark(sessionId, meta, i, step, failed);
  }

  /**
   * Whether an *implicit* advance (autoAdvance, a plan approved mid-step, a goal
   * met with onMet 'advance') must wait: the session's CLI still owns live
   * background tasks, so the step parks instead. Explicit Approve and
   * force-advance are never held. Nothing advances when the set empties on its
   * own — only the next settle of this step decides again.
   */
  private holdForBackground(sessionId: string): boolean {
    // A card that outlived its turn: the answer starts the turn this step ends on.
    return this.sessions.hasBackgroundTasks(sessionId) || this.sessions.cardOpen(sessionId);
  }

  private iterateQueuedOrPark(
    sessionId: string,
    meta: SessionMeta,
    i: number,
    step: WorkflowDef['steps'][number],
    failed: boolean,
  ) {
    if (!meta.workflow) return;
    // A follow-up the user sent while the step was still running supersedes the
    // park: re-run the same step with it instead of stranding it in the queue.
    const queued = this.sessions.takeQueuedText(sessionId);
    if (queued) {
      this.iterateStep(sessionId, queued.text, queued.attachments, undefined, 'workflow', viaOf(queued), undefined, queued.annotations);
      return;
    }

    meta.workflow.stepStatuses[i] = 'waiting-approval';
    if (failed) {
      // Keep the 'error' status + message the failed result already wrote, so the
      // session reads as failed and Retry stays live; the step still parks so Approve
      // can skip it. setStatus is what clears errorMessage (see sessions.setStatus),
      // so it is deliberately not called on this path.
      meta.workflow.stepFailure = 'turn';
      this.sessions.persistMeta(sessionId);
    } else {
      meta.workflow.stepFailure = undefined;
      // Here and not in setStatus, which also puts the same park back (a compaction
      // over it, a restart): that one has been seen or not already.
      meta.workflow.parkSeen = undefined;
      // Parked under a card: that is asked first, and its answer puts the park back.
      if (this.sessions.cardOpen(sessionId)) this.sessions.persistMeta(sessionId);
      else this.sessions.setStatus(sessionId, 'waiting-approval');
    }
    this.marker(sessionId, {
      stepIndex: i,
      stepName: this.stepName(step),
      event: 'waiting-approval',
      ...(failed ? { failed: true } : {}),
    });
  }

  /**
   * Judge step `i`'s goal against the turn that just settled, then iterate, advance
   * or park. The step stays 'running' meanwhile, and SessionManager counts an
   * evaluating step goal as busy, so a prompt typed now is queued, not raced.
   */
  private async judgeStepGoal(sessionId: string, i: number, goal: StepGoal) {
    this.updateStepGoal(sessionId, goal, { status: 'evaluating' });
    this.goalJudging.add(sessionId);
    let verdict: GoalVerdict | null = null;
    try {
      verdict = this.goalJudge ? await this.goalJudge(sessionId, goal.condition) : null;
    } catch {
      verdict = null;
    } finally {
      this.goalJudging.delete(sessionId);
    }

    const meta = this.sessions.get(sessionId);
    const state = meta?.workflow;
    const wf = state && this.resolveFor(state);
    const step = wf?.steps[i];
    // The step moved on (approve, force-advance, rewind) while the judge ran.
    if (!meta || !state || !step || state.stepIndex !== i || state.stepStatuses[i] !== 'running') return;
    // A turn opened under the judge (a recovery, a resumed conversation): its own
    // settle decides.
    if (isSessionInterruptible(meta.status)) {
      if (state.stepGoal === goal) this.updateStepGoal(sessionId, goal, { status: 'active' });
      return;
    }
    // Re-read through a widened type: the await above is what can move it.
    const status = goal.status as GoalState['status'];
    if (state.stepGoal !== goal || status !== 'evaluating') {
      // Cleared or replaced while the judge ran. A replacement is judged against
      // the same turn; with no goal left the step settles by its own rule.
      const next = state.stepGoal?.stepIndex === i ? state.stepGoal : undefined;
      if (next && goalDrivesTurns(next)) void this.judgeStepGoal(sessionId, i, next);
      else this.settleStep(sessionId, meta, i, step, false);
      return;
    }

    const lastVerdict = verdict ? { ...verdict, at: Date.now() } : undefined;
    // Something the user queued while the judge ran goes first; the goal is
    // judged again when that turn settles.
    const queued = this.sessions.takeQueuedText(sessionId);
    if (queued) {
      this.updateStepGoal(sessionId, goal, { status: 'active', ...(lastVerdict ? { lastVerdict } : {}) });
      this.iterateStep(sessionId, queued.text, queued.attachments, undefined, 'workflow', viaOf(queued), undefined, queued.annotations);
      return;
    }
    if (!verdict) {
      this.pauseStepGoal(sessionId, goal, 'judge-failed');
      this.iterateQueuedOrPark(sessionId, meta, i, step, false);
      return;
    }
    if (verdict.met && goal.onMet === 'advance' && this.holdForBackground(sessionId)) {
      // Met, but background agents still run and their report would land on the
      // next step. Park with the goal left active: their notification turn reopens
      // this step, and its settle judges the goal again.
      this.updateStepGoal(sessionId, goal, { status: 'active', lastVerdict });
      this.iterateQueuedOrPark(sessionId, meta, i, step, false);
      return;
    }
    if (verdict.met) {
      this.updateStepGoal(sessionId, goal, { status: 'met', lastVerdict });
      this.goalMarker(sessionId, goal, 'met', { reason: verdict.reason });
      if (goal.onMet === 'advance') void this.advance(sessionId);
      else this.iterateQueuedOrPark(sessionId, meta, i, step, false);
      return;
    }
    if (goal.turnsUsed >= goal.maxTurns) {
      goal.lastVerdict = lastVerdict;
      this.pauseStepGoal(sessionId, goal, 'cap', verdict.reason);
      this.iterateQueuedOrPark(sessionId, meta, i, step, false);
      return;
    }
    this.updateStepGoal(sessionId, goal, { status: 'active', lastVerdict, turnsUsed: goal.turnsUsed + 1 });
    this.goalMarker(sessionId, goal, 'unmet', { reason: verdict.reason });
    this.sessions.prompt(sessionId, goalContinuationText(goal.condition, verdict.reason), 'goal', [], [], goal.actor);
  }

  /**
   * A Retry click on a workflow session whose current step *failed*. Returns true if
   * it consumed the click; false falls through to SessionManager.retryTurn, which is
   * the right handler for a plain session (and for a workflow session whose step
   * didn't fail).
   *
   * The two failure kinds re-run different things: a 'pre-run' failure never got a
   * prompt, so the step is re-rendered from WorkflowState; a 'turn' failure has a
   * prompt in the transcript. A failed Studio preview can reuse its scene locally.
   * Otherwise the prompt is re-sent as a follow-up on the same step.
   */
  retryIfFailed(sessionId: string): boolean {
    const meta = this.sessions.get(sessionId);
    const failure = meta?.workflow?.stepFailure;
    if (!meta?.workflow || !failure) return false;
    // An advance mid-consolidation is about to bump past this step — re-running it
    // now would race that.
    if (meta.workflow.advancing) return false;
    if (isSessionActive(meta.status)) return false;
    const i = meta.workflow.stepIndex;
    if (meta.workflow.stepStatuses[i] !== 'waiting-approval') return false;
    if (failure === 'pre-run') {
      // No prompt was ever sent for this step: re-enter it exactly as the advance
      // would have, hand-off included.
      this.runStepSafely(sessionId, undefined, true);
      return true;
    }
    const last = this.sessions.lastPromptForRetry(sessionId);
    if (!last) return false;
    this.iterateStep(sessionId, last.text, last.attachments, undefined, 'retry', viaOf(last), last.voice, last.annotations);
    return true;
  }

  /**
   * A free-text prompt sent while a step is parked at waiting-approval iterates
   * on the SAME step (never advances). Returns true if it consumed the prompt.
   */
  iterateIfWaiting(
    sessionId: string,
    text: string,
    attachments?: PromptAttachment[],
    /** Who typed it. This path intercepts a real person's prompt before
     *  SessionManager.userPrompt ever sees it, so attribution has to be threaded
     *  here too — otherwise every prompt in a workflow-driven session is authored
     *  by nobody. */
    actor?: Actor,
    /** Spoken in conversation mode. */
    voice?: boolean,
    /** Drawn on a design with it, checked by the caller. */
    annotations?: Annotation[],
    /** A guest whose prompts the owner lets through: theirs answers no open card. */
    needsApproval = false,
  ): boolean {
    const meta = this.sessions.get(sessionId);
    if (!meta?.workflow) return false;
    // A parked step can have a live turn over it — a manual compaction. Pushing a
    // second turn under it would race the in-flight `/compact`, so fall through to
    // SessionManager.userPrompt, which stages the prompt on the queue;
    // onWorkflowTurnComplete drains it back into this step when the compaction
    // settles. isSessionInterruptible, not isSessionActive: the park itself is active.
    // An open plan card of GPT or Gemini has no turn under it: the reply goes on with the step.
    const planReply = !needsApproval && meta.permissionMode === 'plan' && this.sessions.completedPlanOpen(sessionId);
    if (isSessionInterruptible(meta.status) && !planReply) return false;
    const i = meta.workflow.stepIndex;
    if (meta.workflow.stepStatuses[i] !== 'waiting-approval') return false;
    this.iterateStep(sessionId, text, attachments, actor, 'workflow', undefined, voice, annotations);
    return true;
  }

  /** Re-run the current step as a plain follow-up turn (same conversation, no advance). */
  private iterateStep(
    sessionId: string,
    text: string,
    attachments?: PromptAttachment[],
    actor?: Actor,
    source: 'workflow' | 'goal' | 'retry' = 'workflow',
    via?: ViaFields,
    voice?: boolean,
    annotations?: Annotation[],
  ) {
    const meta = this.sessions.get(sessionId);
    const wf = meta?.workflow && this.resolveFor(meta.workflow);
    if (!meta || !meta.workflow || !wf) return;
    const i = meta.workflow.stepIndex;
    const content = this.stepContent(wf.steps[i]);
    if (this.packageJobs.has(sessionId)) return;
    if (content?.packageTool?.mode === 'run') {
      this.runStepSafely(sessionId, text, false, attachments, actor, annotations);
      return;
    }
    // Retry a failed render without paying for a new scene or changing the pitch.
    // A user reply always asks for a revision, even after a failed render.
    let savedScene: string | undefined;
    let stepInfo: StepPromptInfo | undefined;
    if (content && isStudioPreview(content)) {
      const run = (meta.workflow.packageRun ??= {});
      let correction: string | undefined;
      if (source === 'retry' && run.status) {
        const response = this.sessions.lastAssistantText(sessionId);
        try {
          studioDraft(this.store.rootDir, run, response);
          savedScene = response;
        } catch (error) {
          // A rejected revision cannot be replayed as a local encoding retry.
          correction = error instanceof Error ? error.message : run.status;
        }
      }
      const brief = source === 'retry'
        ? text.split(guideStart)[0].replace(/(\nReturn the revised complete JSON scene only, keeping all required keys\.)+$/, '')
        : text;
      this.preparePackageStep(meta.workflow, wf, content, source === 'retry' ? undefined : brief);
      if (!savedScene) {
        try {
          if (run.studioRevision)
            run.studioRevision.directed = studioPreviewTemplate(content.promptTemplate) === STUDIO_PREVIEW_PROMPT;
          text = studioPrompt(brief, priorScene(this.store.rootDir, run), correction, run);
        } catch (error) {
          meta.workflow.stepFailure = 'turn';
          run.status = (error as Error).message;
          this.sessions.failTurn(sessionId, run.status);
          return;
        }
        stepInfo = {
          index: i,
          name: content.name,
          model: meta.model,
          userText: source !== 'retry' || run.studioRevision?.base ? brief : undefined,
        };
      }
    } else if (content) {
      this.preparePackageStep(meta.workflow, wf, content, source === 'workflow' ? text : undefined);
      if (
        source === 'workflow' &&
        i === 0 &&
        isStudio(wf) &&
        !content.packageTool &&
        meta.workflow.packageRun &&
        studioPitchTemplate(content.promptTemplate) === STUDIO_PITCH_PROMPT
      ) {
        stepInfo = { index: i, name: content.name, model: meta.model, userText: text };
        text +=
          '\nWhen revising concepts, return the complete A/B/C choices for the Desk Crew cut-paper robots. ' +
          'Respect specific edits. For new directions, rethink the action, shot structure and sound.\n' +
          studioDirection(meta.workflow.packageRun);
      }
    }
    if (source === 'workflow' && !via?.via) this.sessions.keepWorkflowPlan(meta, actor);
    meta.workflow.stepStatuses[i] = 'running';
    // A reply into a clean park makes this step an iteration: its later parks stay
    // silent. A Retry of a failed turn doesn't count — its first good park alerts.
    if (!meta.workflow.stepFailure) meta.workflow.iteratedStep = i;
    meta.workflow.stepFailure = undefined; // this attempt is judged on its own
    // A plan approval held for background tasks (see holdForBackground) is not
    // carried into a new prompt: the user changed course, so the approved plan is
    // no longer the deliverable. The reopen path never comes through here, so the
    // notification turn still consumes it. A force-advance stamp is left alone.
    if (meta.workflow.advanceOnComplete === true) {
      meta.workflow.advanceOnComplete = undefined;
      meta.workflow.advanceOnCompleteStep = undefined;
    }
    this.sessions.setStatus(sessionId, 'running');
    this.marker(sessionId, {
      stepIndex: i,
      stepName: this.stepName(wf.steps[i]),
      event: 'retried',
    });
    if (savedScene && content) void this.executePackage(sessionId, meta, wf, content, savedScene);
    else if (source === 'goal') this.sessions.prompt(sessionId, text, 'goal', attachments, [], actor);
    else this.sessions.prompt(sessionId, text, 'workflow', attachments, [], actor, stepInfo, voice, { ...via, annotations });
  }

  approve(sessionId: string, stepIndex: number) {
    const meta = this.sessions.get(sessionId);
    if (!meta?.workflow) return;
    const i = meta.workflow.stepIndex;
    // Ignore a stale approve (e.g. a duplicate or a second tab showing an old
    // card): only act when it targets the step that is actually parked now.
    if (stepIndex !== i) return;
    if (meta.workflow.stepStatuses[i] !== 'waiting-approval') return;
    // A live turn over a parked step is a manual compaction (see compactContext).
    // Advancing under it would consolidate the step's output while the CLI is still
    // rewriting its own context, and then prompt the next step into the same query.
    if (isSessionInterruptible(meta.status)) return;
    const wf = this.resolveFor(meta.workflow);
    if (wf && !this.packageReady(meta.workflow, wf)) return;
    if (
      wf &&
      this.stepContent(wf.steps[i])?.packageTool?.packageId === STUDIO_ID &&
      meta.workflow.packageRun?.preview
    ) {
      meta.workflow.packageRun.approved = meta.workflow.packageRun.preview;
    }
    // A plan approval held for background tasks is consumed by this explicit one.
    meta.workflow.advanceOnComplete = undefined;
    meta.workflow.advanceOnCompleteStep = undefined;
    this.marker(sessionId, {
      stepIndex: i,
      stepName: this.stepName(wf?.steps[i]),
      event: 'approved',
    });
    void this.advance(sessionId);
  }

  /**
   * Approve a parked plan step whose plan carries comments: they go into the step's
   * own conversation first, so its output has them, and that turn's end advances.
   */
  approveWithNote(sessionId: string, stepIndex: number, note: string, actor?: Actor) {
    const meta = this.sessions.get(sessionId);
    if (meta?.workflow?.stepIndex !== stepIndex) return;
    if (!this.iterateIfWaiting(sessionId, note, [], actor)) return;
    // After the iteration, which drops any approval stamped before it.
    meta.workflow.advanceOnComplete = true;
    meta.workflow.advanceOnCompleteStep = stepIndex;
    this.sessions.persistMeta(sessionId);
  }

  /**
   * "Mark as completed" from the stepper. A parked step takes the same path as
   * Approve. A still-running step flags `advanceOnComplete` here and then stops
   * the turn, so the advance happens only once that turn settles; advancing under
   * a live turn lets the old query's late result clobber the next step. `interrupt()`
   * itself implies nothing (see docs/codebase/features/workflow-step-lifecycle.md).
   *
   * The flag is stamped with the step it was raised for, so a settle for any other
   * step ignores it — and a watchdog advances anyway if no settle ever arrives. One
   * click must always end on the next step.
   */
  forceAdvance(sessionId: string, stepIndex: number) {
    const meta = this.sessions.get(sessionId);
    if (!meta?.workflow?.started) return;
    const i = meta.workflow.stepIndex;
    // Ignore a stale click (duplicate, or a second tab showing an older stepper).
    if (stepIndex !== i) return;
    const status = meta.workflow.stepStatuses[i];
    const current = this.resolveFor(meta.workflow);
    if (current && !this.packageReady(meta.workflow, current)) return;
    if (status === 'waiting-approval') {
      this.approve(sessionId, i);
      return;
    }
    if (status === 'done') {
      // The advance marked this step done but never bumped past it (see advance's
      // persist). `advancing` is the only marker of a live advance, so a cleared flag
      // means nothing is coming to finish this one — re-enter advance, which
      // re-consolidates the output and starts the next step.
      if (meta.workflow.advancing) return;
      // Deliberately isSessionInterruptible and not isSessionActive: this branch has
      // to survive the stale 'waiting-approval' a died-mid-advance session carries
      // (see WorkflowStepper's `resumable`). A *live* turn here is a compaction.
      if (isSessionInterruptible(meta.status)) return;
      const done = this.resolveFor(meta.workflow);
      // The last step reading 'done' is a finished workflow, not a stall.
      if (!done || i + 1 >= done.steps.length) return;
      void this.advance(sessionId);
      return;
    }
    if (status !== 'running') return;
    if (isSessionActive(meta.status)) {
      // Flagged whatever the turn's source: a user-source turn can be live while the
      // step still reads 'running' (a worker error skipped the settle, then the user
      // typed), and refusing to flag there left the step stranded at 'running'
      // forever. The step stamp — not the turn source — is what keeps a stale flag
      // from skipping a later step's park.
      meta.workflow.advanceOnComplete = 'interrupted';
      meta.workflow.advanceOnCompleteStep = i;
      this.sessions.interrupt(sessionId);
      this.armSettleWatchdog(sessionId, i);
      return;
    }
    // Marked running with no turn in flight (e.g. the worker died mid-step): no
    // late result can arrive, so advance straight away.
    const wf = this.resolveFor(meta.workflow);
    this.marker(sessionId, {
      stepIndex: i,
      stepName: this.stepName(wf?.steps[i]),
      event: 'approved',
    });
    void this.advance(sessionId);
  }

  /**
   * "Start this step" from the stepper. An advance can land on a step without ever
   * queueing its first turn — the bridge died mid-advance, or runStep bailed — and
   * then the step sits 'pending' with nothing in flight, so no settle is ever coming
   * to move it. Runs it as a normal step entry, hand-off included, so it proceeds
   * exactly as the advance would have.
   */
  startStep(sessionId: string, stepIndex: number) {
    const meta = this.sessions.get(sessionId);
    // Before the first prompt there is no task to substitute — that prompt starts step 0.
    if (!meta?.workflow?.started) return;
    const i = meta.workflow.stepIndex;
    // Ignore a stale click (duplicate, or a second tab showing an older stepper).
    if (stepIndex !== i) return;
    // Only a step that never started: 'running' belongs to forceAdvance, and a parked
    // step to approve/retry.
    if (meta.workflow.stepStatuses[i] !== 'pending') return;
    // A live turn or an advance mid-consolidation is already on its way to starting it.
    if (isSessionActive(meta.status) || meta.workflow.advancing) return;
    this.runStepSafely(sessionId, undefined, true);
  }

  /**
   * A force-advance hands the advance to whatever settles the interrupted turn — a
   * `result`, or an `ended` for a query that dies without one. A wedged worker emits
   * neither, and the step would then sit at 'running' forever, so advance it here.
   *
   * Clearing `turnSource` is load-bearing: a very late result from the abandoned turn
   * then settles as 'user' with the stamp already consumed, which onWorkflowTurnComplete
   * ignores — so it can neither advance nor park the *next* step.
   */
  private armSettleWatchdog(sessionId: string, i: number) {
    this.clearSettleWatchdog(sessionId);
    const timer = setTimeout(() => {
      this.settleWatchdogs.delete(sessionId);
      const meta = this.sessions.get(sessionId);
      const wf = meta?.workflow && this.resolveFor(meta.workflow);
      if (!meta || !meta.workflow || !wf) return;
      // Bail unless nothing has moved since the click: the flag is still ours, the
      // step is still the current running one, and no turn is live — a session back
      // to active means the user (or a recovery path) re-prompted, and that turn's own
      // settle owns the advance.
      if (meta.workflow.advanceOnComplete !== 'interrupted') return;
      if (meta.workflow.advanceOnCompleteStep !== i) return;
      if (meta.workflow.stepIndex !== i) return;
      if (meta.workflow.stepStatuses[i] !== 'running') return;
      if (isSessionActive(meta.status)) return;
      meta.turnSource = undefined;
      meta.workflow.advanceOnComplete = undefined;
      meta.workflow.advanceOnCompleteStep = undefined;
      this.marker(sessionId, {
        stepIndex: i,
        stepName: this.stepName(wf.steps[i]),
        event: 'interrupted',
      });
      void this.advance(sessionId);
    }, this.forceAdvanceSettleMs);
    timer.unref?.(); // never hold the process open on a pending advance
    this.settleWatchdogs.set(sessionId, timer);
  }

  private clearSettleWatchdog(sessionId: string) {
    const timer = this.settleWatchdogs.get(sessionId);
    if (!timer) return;
    clearTimeout(timer);
    this.settleWatchdogs.delete(sessionId);
  }

  retry(sessionId: string, stepIndex: number, feedback: string) {
    const meta = this.sessions.get(sessionId);
    if (!meta?.workflow) return;
    const i = meta.workflow.stepIndex;
    if (stepIndex !== i) return;
    if (meta.workflow.stepStatuses[i] !== 'waiting-approval') return;
    this.runStepSafely(sessionId, feedback);
  }

  private async advance(sessionId: string) {
    const meta = this.sessions.get(sessionId);
    const wf = meta?.workflow && this.resolveFor(meta.workflow);
    if (!meta || !meta.workflow || !wf) return;
    const i = meta.workflow.stepIndex;
    if (!this.packageReady(meta.workflow, wf)) return;
    meta.workflow.stepStatuses[i] = 'done';
    meta.workflow.stepFailure = undefined; // the workflow is moving on from this step
    // A goal is one step's; the next step seeds its own on entry.
    meta.workflow.stepGoal = undefined;
    // Consolidating an iterated step runs a real query, so the gap before the next
    // step starts is seconds long with nothing else broadcast in it. Raise the
    // in-flight flag *before* the await — every path from the WS handler to here is
    // synchronous, so the client sees it in the same tick as the click.
    meta.workflow.advancing = true;
    this.sessions.persistMeta(sessionId);

    try {
      // Consolidate this step's final output (single-turn steps return their last
      // text as-is; iterated steps fold every attempt into one deliverable). Kept
      // for the {previous} hand-off, and published under the step's name so later
      // steps can pull it via {outputs.<name>}.
      const result = meta.workflow.packageRun?.result;
      const output = result?.step === i ? result.text : await this.sessions.consolidateStepOutput(sessionId, i);
      // An empty capture is not a deliverable — publishing it would clobber a
      // previous non-empty value and hand the next step nothing.
      if (output.trim()) {
        meta.workflow.lastStepOutput = output;
        const outName = this.stepContent(wf.steps[i])?.outputName?.trim();
        if (outName) {
          (meta.workflow.outputs ??= {})[outName] = output;
        }
        // Persist the capture before the next step is queued: otherwise it rides on
        // whatever setStatus happens next and is lost if the bridge dies in between.
        this.sessions.persistMeta(sessionId);
      }
    } catch (err) {
      // consolidateStepOutput catches internally, so this is insurance only. Swallowed
      // rather than rethrown: every caller does `void this.advance(...)`, so a rejection
      // here would be an unhandled rejection — and the flow below still clears the
      // in-flight flag and starts the next step, which beats a stuck loader.
      console.warn('[workflow advance]', err);
    }

    // Cleared without its own broadcast: both branches below broadcast next with no
    // await in between (runStep's setStatus('running') / its error branch, or the
    // final setStatus), so the clear rides that message and the button never
    // flickers back to live. An await inserted between here and those calls reopens
    // that window.
    meta.workflow.advancing = false;

    if (i + 1 < wf.steps.length) {
      meta.workflow.stepIndex = i + 1;
      // Persisted before handing off to runStep. Until this lands, the durable state is
      // `stepStatuses[i] === 'done'` with `stepIndex` still `i`, and a bridge death in
      // that window (a consolidation that outlived the process, say) leaves a step no
      // affordance can move: approve/retry want 'waiting-approval', forceAdvance wants
      // 'running', startStep wants 'pending'. Synchronous, so it cannot reopen the
      // `advancing` flicker window the comment above guards.
      this.sessions.persistMeta(sessionId);
      this.runStepSafely(sessionId, undefined, true);
    } else {
      // Still 'done' from its last turn: it ended by itself and nobody has looked yet,
      // so it stays finished news. Approved or stopped, the user was there.
      this.sessions.setStatus(sessionId, meta.status === 'done' ? 'done' : 'idle');
      this.marker(sessionId, {
        stepIndex: i,
        stepName: this.stepName(wf.steps[i]),
        event: 'workflow-done',
      });
    }
  }
}
