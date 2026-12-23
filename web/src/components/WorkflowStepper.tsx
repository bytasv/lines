import { useMemo, useState } from 'react';
import { ActionIcon, Button, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import type {
  ModelOption,
  SessionMeta,
  StepContent,
  StepDef,
  StepHead,
  WorkflowDef,
  WorkflowStep,
  WorkflowStepOverride,
} from '@lines/shared';
import {
  capabilitiesFor,
  hasEstimatedSpend,
  isStudio,
  isSessionInterruptible,
  isStepRef,
  packageStepReady,
  pendingStepUpdates,
  providerForModel,
} from '@lines/shared';
import { useCan } from '../lib/can';
import { withLiveSpend } from '../lib/format';
import { permissionModeLabel } from '../lib/permissionModes';
import { useStepResolver } from '../lib/useStepResolver';
import { gateNote, gateWords, headerView, totalFigures, type HeaderButton, type StepFigures } from '../lib/workflowHeader';
import { useStore } from '../store';
import { send } from '../ws';
import { revealWorkflowStep } from '../lib/workflowReveal';
import { ConfirmModal } from './ConfirmModal';
import { WorkflowRunModal } from './workflow/WorkflowRunModal';
import { UpdatePopover } from './workflow/StepCard';
import { GoalModal } from './GoalModal';
import { goalStatusLabel } from './GoalChip';
import { crossesProvider, effortLabel, gateLabel, modelLabel, startLabel } from './workflow/StepSettings';
import { WorkflowLine, type SettingsSection } from './WorkflowLine';

/**
 * What a step runs on, for the hover card in the list of steps: the step's own
 * settings, this run's override of them when there is one, and the tokens it spent.
 */
function StepDetails({
  name,
  content,
  freshStart,
  last,
  override,
  models,
  tokens,
}: {
  name: string;
  content: StepContent | undefined;
  /** Whether the step starts fresh, provider switches included. */
  freshStart: boolean;
  last: boolean;
  override?: WorkflowStepOverride | null;
  models: ModelOption[];
  tokens: number;
}) {
  if (!content) {
    return (
      <Text size="xs" c="dimmed">
        This pinned step is not available here.
      </Text>
    );
  }
  const rows: [string, string][] = [
    ['Model', modelLabel(models, content.model)],
    ['Effort', effortLabel(content.reasoningEffort)],
    ['Permission', permissionModeLabel(content.permissionMode)],
    ['Starts with', startLabel(freshStart)],
    ['When it finishes', gateLabel(content.autoAdvance, last)],
    ...(tokens > 0 ? [['Tokens spent', tokens.toLocaleString()] as [string, string]] : []),
  ];
  // Absent fields mean "the step's own"; a null effort means Auto even when the
  // step names one.
  const overridden = override
    ? [
        override.model ? modelLabel(models, override.model) : null,
        override.reasoningEffort !== undefined ? effortLabel(override.reasoningEffort) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    <Stack gap={5}>
      <Text size="xs" fw={600} truncate>
        {name}
      </Text>
      {rows.map(([label, value]) => (
        <Group key={label} justify="space-between" gap="md" wrap="nowrap">
          <Text fz={11} c="dimmed" style={{ flexShrink: 0 }}>
            {label}
          </Text>
          <Text fz={11} truncate>
            {value}
          </Text>
        </Group>
      ))}
      {overridden && (
        <Group justify="space-between" gap="md" wrap="nowrap">
          <Text fz={11} c="dimmed" style={{ flexShrink: 0 }}>
            This run
          </Text>
          <Text fz={11} fw={600} truncate>
            {overridden}
          </Text>
        </Group>
      )}
    </Stack>
  );
}

/**
 * Newer library content for this run's pending steps (see `pendingStepUpdates`),
 * for a viewer who may drive the workflow. Only a session riding a frozen
 * snapshot has any: a legacy one already follows the live row.
 */
function useStepUpdates(session: SessionMeta, workflow: WorkflowDef) {
  const state = session.workflow!;
  const { findWorkflow } = useStepResolver();
  const canManage = useCan('manageWorkflow');
  const libSteps = useStore((s) => s.steps);
  const sharedSteps = useStore((s) => s.sharedSteps);
  const pinnedSteps = useStore((s) => s.pinnedSteps);
  const fetched = useStore((s) => s.stepVersions);

  // Latest version per (owner, id) — the head a ref could move to.
  const heads = useMemo(() => {
    const m = new Map<string, StepDef>();
    for (const s of [...libSteps, ...sharedSteps]) {
      const key = `${s.ownerId}/${s.id}`;
      if ((m.get(key)?.version ?? -1) < s.version) m.set(key, s);
    }
    return m;
  }, [libSteps, sharedSteps]);

  // Exact immutable versions known here, for a diff of two specific versions —
  // unlike `useStepResolver`'s lookup, which falls back to the latest.
  const versions = useMemo(() => {
    const m = new Map<string, StepDef>();
    for (const s of [...pinnedSteps, ...libSteps, ...sharedSteps, ...Object.values(fetched).flat()]) {
      m.set(`${s.ownerId}/${s.id}/${s.version}`, s);
    }
    return m;
  }, [pinnedSteps, libSteps, sharedSteps, fetched]);

  const live = state.def ? findWorkflow(state.workflowId) : undefined;
  const updates = useMemo(() => {
    if (!canManage || !state.def) return workflow.steps.map(() => null);
    // Same fallback as the bridge's: an own step whose ref drifted to another owner id.
    const head = (ownerId: string, stepId: string): StepHead | undefined =>
      heads.get(`${ownerId}/${stepId}`) ?? libSteps.find((s) => s.id === stepId);
    return pendingStepUpdates(state, live, head);
  }, [canManage, state, live, heads, libSteps, workflow.steps]);

  const resolveExact = (step: WorkflowStep): StepContent | undefined =>
    isStepRef(step) ? versions.get(`${step.ownerId}/${step.stepId}/${step.version}`) : step;

  return {
    updates,
    resolveExact,
    /** Ask the bridge for a ref's history when a version the diff needs is missing here. */
    fetchVersions: (snap: WorkflowStep) => {
      const i = workflow.steps.indexOf(snap);
      const next = updates[i];
      if (!isStepRef(snap) || !next || (resolveExact(snap) && resolveExact(next))) return;
      send({ type: 'stepVersions', ownerId: snap.ownerId, stepId: snap.stepId });
    },
    apply: (indices: number[]) => {
      const entries = indices.flatMap((stepIndex) => {
        const expected = updates[stepIndex];
        return expected ? [{ stepIndex, expected }] : [];
      });
      if (entries.length) send({ type: 'updateWorkflowSteps', sessionId: session.id, updates: entries });
    },
  };
}

/** "Update available" on a pending step, opening the diff it would take. */
function StepUpdateBadge({
  index,
  snap,
  candidate,
  resolve,
  opened,
  onChange,
  onUpdate,
  disabled,
}: {
  index: number;
  snap: WorkflowStep;
  candidate: WorkflowStep;
  resolve: (step: WorkflowStep) => StepContent | undefined;
  opened: boolean;
  onChange: (opened: boolean) => void;
  onUpdate: () => void;
  disabled: boolean;
}) {
  const title =
    isStepRef(snap) && isStepRef(candidate)
      ? `Step ${index + 1}: v${snap.version} → v${candidate.version}`
      : `Step ${index + 1} was edited in the library`;
  return (
    <UpdatePopover
      title={title}
      from={resolve(snap)}
      to={resolve(candidate)}
      updateLabel="Update"
      onUpdate={onUpdate}
      opened={opened}
      onChange={onChange}
      secondary={
        <Button size="xs" variant="default" onClick={() => onChange(false)}>
          Keep original
        </Button>
      }
    >
      <Tooltip label="Update available" withArrow fz="xs" disabled={opened}>
        <ActionIcon
          variant="subtle"
          color="yellow"
          size={16}
          aria-label={`Update available for step ${index + 1}`}
          style={{ flexShrink: 0 }}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            onChange(!opened);
          }}
        >
          <IconRefresh size={12} />
        </ActionIcon>
      </Tooltip>
    </UpdatePopover>
  );
}

interface StepperProps {
  session: SessionMeta;
  workflow: WorkflowDef;
  approvalInQuestion?: boolean;
}

/**
 * The workflow header above a session's transcript. Reads the run and sends what is
 * picked; lib/workflowHeader.ts decides what it says and WorkflowLine draws it.
 */
export function WorkflowStepper(props: StepperProps) {
  // Keyed, or switching sessions would roll one run's words into another's.
  const { session, workflow } = props;
  return <SessionStepper key={`${session.id} ${session.workflow?.workflowId ?? workflow.id}`} {...props} />;
}

function SessionStepper({ session, workflow, approvalInQuestion = false }: StepperProps) {
  const state = session.workflow!;
  const { resolveStepContent } = useStepResolver();
  const models = useStore((s) => s.models);
  const connected = useStore((s) => s.connectionStatus === 'connected');
  /** The in-flight turn's live estimate; only the running step is charged it,
   *  since steps are billed when their turn completes. */
  const liveSpend = useStore((s) => s.turnSpend[session.id]);

  /** Display name for a step, resolving pinned references through the step library. */
  const nameOf = (step: WorkflowStep): string => resolveStepContent(step)?.name ?? 'Pinned step';
  const contents = workflow.steps.map((step) => resolveStepContent(step));
  /** Starts fresh, by its own setting or because the step before it is on another provider. */
  const startsFresh = (i: number): boolean => {
    const c = contents[i];
    if (!c) return false;
    return c.freshStart || crossesProvider(contents[i - 1]?.model, c.model);
  };

  /** Per-run model/effort editor: offered while a step is still to come. */
  const canSetModel = useCan('setModel');
  const [tuneOpen, setTuneOpen] = useState(false);
  const pendingCount = state.stepStatuses.filter((st) => st === 'pending').length;
  const tunable = canSetModel && pendingCount > 0;

  const stepUpdates = useStepUpdates(session, workflow);
  const outdated = stepUpdates.updates.flatMap((u, i) => (u ? [i] : []));
  /** Step index whose update popover is open. */
  const [updateOpen, setUpdateOpen] = useState<number | null>(null);

  const currentStatus = state.stepStatuses[state.stepIndex];
  const waiting = currentStatus === 'waiting-approval';
  const currentStep = contents[state.stepIndex];
  const packageBlocked = !packageStepReady(state, workflow, currentStep);
  /** Setting a goal on a parked step sends it back to work, so it is a prompt. */
  const canPrompt = useCan('prompt');
  const [goalOpen, setGoalOpen] = useState(false);
  const stepGoal = state.stepGoal?.stepIndex === state.stepIndex ? state.stepGoal : undefined;
  const backgroundCount = session.backgroundTasks?.length ?? 0;

  const view = headerView({
    state,
    status: session.status,
    autoAdvance: contents.map((c) => c?.autoAdvance),
    backgroundCount,
    goalLabel: stepGoal && goalStatusLabel(stepGoal).label,
    choosingConcept: approvalInQuestion,
    packageBlocked,
    planDesign: session.permissionMode === 'plan' && session.planDesign === true,
    rendersNext: isStudio(workflow) && state.stepIndex === 1,
  });

  /** Step index awaiting the "mark as completed" confirmation. */
  const [confirmIndex, setConfirmIndex] = useState<number | null>(null);
  const confirmRunning = confirmIndex !== null && state.stepStatuses[confirmIndex] === 'running';
  /** A stalled step is started, not completed — different question, different message. */
  const confirmPending = confirmIndex !== null && state.stepStatuses[confirmIndex] === 'pending';
  const confirmLast = confirmIndex !== null && confirmIndex === workflow.steps.length - 1;
  const confirmName = confirmIndex !== null ? nameOf(workflow.steps[confirmIndex]!) : '';

  const act = (kind: HeaderButton['kind']) => {
    const { stepIndex } = state;
    if (view.button?.confirm) setConfirmIndex(stepIndex);
    // Approve would hand the next step chat text and no plan: settling asks for the
    // plan, and its card is the gate.
    else if (kind === 'settle') send({ type: 'settlePlanDesign', sessionId: session.id });
    // A resumable step is already approved and done; re-approving it would be
    // refused, so the resume goes through forceAdvance.
    else if (kind === 'continue') send({ type: 'workflowForceAdvance', sessionId: session.id, stepIndex });
    else if (kind === 'approve') send({ type: 'workflowApprove', sessionId: session.id, stepIndex });
  };

  const figures = workflow.steps.map((_, i): StepFigures => {
    const running = i === state.stepIndex && state.stepStatuses[i] === 'running';
    // The step's own model where the server stamped one — a workflow may
    // cross providers, so only that answers per step. Steps run before
    // `stepModels` existed fall back to the session-wide reading.
    const stepModel = state.stepModels?.[i];
    const cost = withLiveSpend(
      state.stepCostsUsd?.[i],
      running ? liveSpend : undefined,
      stepModel ? !capabilitiesFor(providerForModel(stepModel)).cost : hasEstimatedSpend(session.costByModel),
    );
    return {
      usd: cost.usd ?? 0,
      estimated: cost.estimated,
      tokens: state.stepTokens?.[i] ?? 0,
      durationMs: state.stepDurationsMs?.[i] ?? 0,
      // A settled turn's time is in `stepDurationsMs`.
      since: running && isSessionInterruptible(session.status) ? session.turnStartedAt : undefined,
    };
  });

  const ofStep: SettingsSection['choices'] = [];
  if (waiting && view.button?.kind === 'settle' && !view.button.busy) {
    ofStep.push({
      label: 'Approve as is',
      hint: 'without a settled plan',
      disabled: packageBlocked,
      onClick: () => setConfirmIndex(state.stepIndex),
    });
  }
  if (waiting && view.phase !== 'compacting' && canPrompt && !isStudio(workflow) && !currentStep?.packageTool) {
    ofStep.push({
      label: stepGoal ? 'Edit goal' : 'Set a goal',
      hint: stepGoal ? `${stepGoal.turnsUsed} of ${stepGoal.maxTurns} turns used` : 'works until it is met',
      disabled: !connected,
      onClick: () => setGoalOpen(true),
    });
  }
  if (currentStatus === 'running' && !approvalInQuestion && !packageBlocked) {
    ofStep.push({
      label: 'Mark as completed',
      hint: 'stops it and moves on',
      onClick: () => setConfirmIndex(state.stepIndex),
    });
  }
  const ofLater: SettingsSection['choices'] = [];
  if (tunable) {
    ofLater.push({ label: 'Models and goals', hint: `${pendingCount} to come`, onClick: () => setTuneOpen(true) });
  }
  if (outdated.length > 0) {
    ofLater.push({
      label: `Update ${outdated.length} ${outdated.length === 1 ? 'step' : 'steps'}`,
      hint: 'to the library’s newest',
      disabled: !connected,
      onClick: () => stepUpdates.apply(outdated),
    });
  }
  const settings: SettingsSection[] = [
    { title: currentStep?.name ?? 'This step', choices: ofStep },
    { title: state.started ? 'Later steps' : 'Steps', choices: ofLater },
  ].filter((section) => section.choices.length > 0);

  return (
    <>
      <WorkflowLine
        workflowName={workflow.name}
        steps={workflow.steps.map((step, i) => {
          const candidate = stepUpdates.updates[i];
          const last = i === workflow.steps.length - 1;
          return {
            name: nameOf(step),
            figures: figures[i],
            gate: gateWords(contents[i]?.autoAdvance, last),
            next: gateNote(contents[i]?.autoAdvance, last),
            started: state.stepStatuses[i] !== 'pending',
            details: (
              <StepDetails
                name={nameOf(step)}
                content={contents[i]}
                freshStart={startsFresh(i)}
                last={last}
                override={state.stepOverrides?.[i]}
                models={models}
                tokens={figures[i].tokens}
              />
            ),
            update: candidate && (
              <StepUpdateBadge
                index={i}
                snap={step}
                candidate={candidate}
                resolve={stepUpdates.resolveExact}
                opened={updateOpen === i}
                onChange={(o) => {
                  if (o) stepUpdates.fetchVersions(step);
                  setUpdateOpen(o ? i : null);
                }}
                disabled={!connected}
                onUpdate={() => {
                  stepUpdates.apply([i]);
                  setUpdateOpen(null);
                }}
              />
            ),
          };
        })}
        view={view}
        total={totalFigures(figures)}
        settings={settings}
        offline={!connected}
        onAct={act}
        // The step's start marker may still be outside the transcript's rendered window.
        onStep={revealWorkflowStep}
        listHeld={updateOpen !== null}
        onListClose={() => setUpdateOpen(null)}
      />
      <WorkflowRunModal
        opened={tuneOpen}
        workflow={workflow}
        initialOverrides={state.stepOverrides}
        lockedIndices={state.stepStatuses.flatMap((st, i) => (st === 'pending' ? [] : [i]))}
        confirmLabel="Apply"
        onConfirm={(stepOverrides) =>
          send({ type: 'setWorkflowStepOverrides', sessionId: session.id, stepOverrides })
        }
        onClose={() => setTuneOpen(false)}
      />
      <GoalModal session={session} opened={goalOpen} onClose={() => setGoalOpen(false)} />
      <ConfirmModal
        opened={confirmIndex !== null}
        title={confirmPending ? 'Start this step?' : 'Mark step as completed?'}
        message={
          confirmPending
            ? `“${confirmName}” never started and nothing is running. Starting it runs the step now, ` +
              "with the previous step's output handed over as usual."
            : (confirmRunning
                ? `“${confirmName}” is still running — its turn is stopped and whatever it said last becomes the step's output. `
                : `“${confirmName}” is marked done. `) +
              (confirmLast ? 'The workflow finishes.' : 'The next step starts right away.') +
              (backgroundCount > 0
                ? ` ${backgroundCount} background ${backgroundCount === 1 ? 'task is' : 'tasks are'} still running — ` +
                  (confirmLast
                    ? 'what they report comes after the workflow has finished.'
                    : 'what they report lands in the next step, not this one.')
                : '')
        }
        confirmLabel={confirmPending ? 'Start step' : 'Mark completed'}
        onConfirm={() => {
          if (confirmIndex !== null) {
            send({
              type: confirmPending ? 'workflowStartStep' : 'workflowForceAdvance',
              sessionId: session.id,
              stepIndex: confirmIndex,
            });
          }
          setConfirmIndex(null);
        }}
        onCancel={() => setConfirmIndex(null)}
      />
    </>
  );
}
