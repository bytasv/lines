import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Drawer,
  Group,
  HoverCard,
  Loader,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import {
  IconAdjustmentsHorizontal,
  IconCheck,
  IconChevronDown,
  IconCoins,
  IconHandStop,
  IconPlayerPlay,
  IconPlayerTrackNext,
  IconRefresh,
  IconTarget,
} from '@tabler/icons-react';
import type {
  ModelOption,
  SessionMeta,
  StepContent,
  StepDef,
  StepHead,
  WorkflowDef,
  WorkflowStep,
  WorkflowStepOverride,
  WorkflowStepStatus,
} from '@lines/shared';
import {
  capabilitiesFor,
  hasEstimatedSpend,
  isStudio,
  isSessionActive,
  isSessionInterruptible,
  isStepRef,
  packageStepReady,
  pendingStepUpdates,
  providerForModel,
} from '@lines/shared';
import { useCan } from '../lib/can';
import { formatDuration, formatSpendUsd, withLiveSpend } from '../lib/format';
import { permissionModeLabel } from '../lib/permissionModes';
import { useStepResolver } from '../lib/useStepResolver';
import { useIsPhone, useReveal } from '../lib/layout';
import { useStore } from '../store';
import { send } from '../ws';
import { revealWorkflowStep } from '../lib/workflowReveal';
import { ConfirmModal } from './ConfirmModal';
import { WorkflowRunModal } from './workflow/WorkflowRunModal';
import { UpdatePopover } from './workflow/StepCard';
import { GoalModal } from './GoalModal';
import { goalStatusLabel } from './GoalChip';
import { crossesProvider, effortLabel, gateLabel, modelLabel, startLabel } from './workflow/StepSettings';

/**
 * What a step runs on, for the desktop stepper's hover card: the step's own
 * settings, and this run's override of them when there is one. Holds no
 * `[data-progress-fill]` — Transcript counts those across the whole document.
 */
function StepDetails({
  name,
  content,
  freshStart,
  last,
  override,
  models,
}: {
  name: string;
  content: StepContent | undefined;
  /** Whether the step starts fresh, provider switches included. */
  freshStart: boolean;
  last: boolean;
  override?: WorkflowStepOverride | null;
  models: ModelOption[];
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

function StepIcon({
  status,
  index,
  current = false,
  advanceLabel,
  advanceIcon = 'check',
  onAdvance,
}: {
  status: WorkflowStepStatus;
  index: number;
  /** The step the workflow is on. With no accent hue, it is the one solid chip. */
  current?: boolean;
  /** Tooltip for the force-advance affordance; undefined when this step can't be advanced. */
  advanceLabel?: string;
  /** What the affordance does: complete this step, or start one that never began. */
  advanceIcon?: 'check' | 'play';
  onAdvance?: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  // Touch has no hover, so on a phone the force-advance affordance would not
  // exist — and it is the only way past a step that will not settle.
  const show = useReveal(hovered);
  // Hovering an advanceable step swaps its number/loader for the action's glyph — the
  // affordance lives on the icon only, so the rest of the row keeps its
  // scroll-to-marker click.
  const showAdvance = !!advanceLabel && show;
  // Monochrome, so emphasis is fill: the current step (and the advance glyph) is
  // solid, finished steps recede to a tint, and steps still to come are a
  // hairline outline with a dimmed number.
  const variant =
    showAdvance || current ? 'filled' : status === 'done' ? 'light' : 'default';
  // Fixed width so the title (and the metrics row indented under it) never shifts
  // when a step flips between the 20px loader and the 22px icon.
  const icon = (
    <Center
      w={22}
      style={{ flexShrink: 0, cursor: advanceLabel ? 'pointer' : undefined }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={
        advanceLabel
          ? (e) => {
              e.stopPropagation();
              onAdvance?.();
            }
          : undefined
      }
    >
      {status === 'running' && !showAdvance ? (
        <Loader size={20} />
      ) : (
        <ThemeIcon
          size={22}
          radius="xl"
          variant={variant}
          c={variant === 'default' ? 'dimmed' : undefined}
        >
          {showAdvance ? (
            advanceIcon === 'play' ? (
              <IconPlayerPlay size={12} />
            ) : (
              <IconCheck size={13} />
            )
          ) : status === 'done' ? (
            <IconCheck size={13} />
          ) : (
            <Text fz={11}>{index + 1}</Text>
          )}
        </ThemeIcon>
      )}
    </Center>
  );
  return advanceLabel ? (
    <Tooltip label={advanceLabel} withArrow fz="xs">
      {icon}
    </Tooltip>
  ) : (
    icon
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

export function WorkflowStepper({
  session,
  workflow,
  approvalInQuestion = false,
}: {
  session: SessionMeta;
  workflow: WorkflowDef;
  approvalInQuestion?: boolean;
}) {
  const state = session.workflow!;
  const { resolveStepContent } = useStepResolver();
  const models = useStore((s) => s.models);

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
  const tunable = canSetModel && state.stepStatuses.some((st) => st === 'pending');

  const stepUpdates = useStepUpdates(session, workflow);
  const updateCount = stepUpdates.updates.filter(Boolean).length;
  /** Step index whose update popover is open. */
  const [updateOpen, setUpdateOpen] = useState<number | null>(null);

  const currentStatus = state.stepStatuses[state.stepIndex];
  const waiting = currentStatus === 'waiting-approval';
  const currentStep = contents[state.stepIndex];
  const packageBlocked = !packageStepReady(state, workflow, currentStep);
  const failedPackage = packageBlocked && !!state.stepFailure;
  /** Setting a goal on a parked step sends it back to work, so it is a prompt. */
  const canPrompt = useCan('prompt');
  const [goalOpen, setGoalOpen] = useState(false);
  /** The parked step's goal, when it has one — it says why the step stopped. */
  const stepGoal = state.stepGoal?.stepIndex === state.stepIndex ? state.stepGoal : undefined;
  /** A parked step with a live turn over it can only be a manual compaction — nothing
   *  else runs a turn on a parked step. The server refuses approve/force-advance for
   *  the duration (see WorkflowEngine.approve), so the button must not offer it. */
  const compacting = waiting && isSessionInterruptible(session.status);
  /** Background tasks the session's CLI still runs. Any implicit advance (auto-
   *  advance, an approved plan, a met goal) is held server-side while there are any
   *  (see WorkflowEngine.holdForBackground). */
  const backgroundCount = session.backgroundTasks?.length ?? 0;
  /** Parked only because the main thread ended its turn while background agents
   *  work on; their result opens a turn that re-opens the step. Approve stays
   *  available — the user may still proceed without waiting, after a confirm. */
  const backgroundBusy = waiting && backgroundCount > 0;
  /** Server-owned: an approve is in flight and the step's output is being consolidated. */
  const advancing = !!state.advancing;
  /** A force-advance stopped the live turn and the advance waits on it settling. */
  const stopping = state.advanceOnComplete === 'interrupted';
  /** The current step never got its first turn and nothing is in flight to give it one
   *  (an advance that died mid-flight) — so only the user can start it. */
  const stalled =
    state.started &&
    currentStatus === 'pending' &&
    !advancing &&
    !stopping &&
    !isSessionActive(session.status);
  /** The advance marked the current step done but never started the next one (a bridge
   *  death mid-consolidation). Deliberately NOT gated on isSessionActive: the session
   *  status is whatever it was before the approve — usually the stale 'waiting-approval'
   *  from the park — and `advancing` is the only honest marker of a live advance. */
  const resumable =
    state.started &&
    currentStatus === 'done' &&
    state.stepIndex + 1 < workflow.steps.length &&
    !advancing &&
    !stopping;
  /** A plan step parked in Design mode (Plan's Kubi sub-mode): its primary
   *  action settles the plan instead of approving chat text as the output. */
  const settleDesign =
    waiting && session.permissionMode === 'plan' && session.planDesign === true && !stalled && !resumable;
  const connected = useStore((s) => s.connectionStatus === 'connected');
  /** The in-flight turn's live estimate; only the running step is charged it,
   *  since steps are billed when their turn completes. */
  const liveSpend = useStore((s) => s.turnSpend[session.id]);
  /** Step index awaiting the "mark as completed" confirmation. */
  const [confirmIndex, setConfirmIndex] = useState<number | null>(null);
  const confirmRunning = confirmIndex !== null && state.stepStatuses[confirmIndex] === 'running';
  /** A stalled step is started, not completed — different question, different message. */
  const confirmPending = confirmIndex !== null && state.stepStatuses[confirmIndex] === 'pending';
  const confirmLast = confirmIndex !== null && confirmIndex === workflow.steps.length - 1;
  const confirmName = confirmIndex !== null ? nameOf(workflow.steps[confirmIndex]!) : '';

  // Phones show one step with a sheet for the rest. On desktop keep every
  // step reachable, scrolling only the steps when the column gets narrow.
  const isPhone = useIsPhone();
  const [listOpen, setListOpen] = useState(false);
  const activeStep = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const step = activeStep.current;
    const row = step?.parentElement;
    if (isPhone || !step || !row) return;
    const reveal = () => {
      if (row.scrollWidth <= row.clientWidth) return;
      const bounds = row.getBoundingClientRect();
      const { left, right } = step.getBoundingClientRect();
      if (left < bounds.left) row.scrollLeft += left - bounds.left;
      else if (right > bounds.right) row.scrollLeft += right - bounds.right;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    return () => observer.disconnect();
  }, [isPhone, state.stepIndex, workflow.id]);

  return (
    <Paper className="lines-transcript-column" withBorder={false} py="xs">
      {/* Every step stays in the DOM in index order on both layouts, hidden
          rather than dropped: Transcript counts `[data-progress-fill]` elements
          to learn how many steps there are and reads them in order, so dropping
          one — or letting the sheet below render a second set — would renumber
          the workflow's scroll segments. */}
      <Box
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <Box
          role="group"
          aria-label="Workflow steps"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'min(1.5%, 12px)',
            flex: 1,
            minWidth: 0,
            overflowX: 'auto',
            scrollbarWidth: 'thin',
          }}
        >
        {workflow.steps.map((step, i) => {
          const current = i === state.stepIndex;
          const shown = !isPhone || current;
          const status = state.stepStatuses[i];
          const clickable = status !== 'pending';
          const tokens = state.stepTokens?.[i] ?? 0;
          const durationMs = state.stepDurationsMs?.[i] ?? 0;
          // The step's own model where the server stamped one — a workflow may
          // cross providers, so only that answers per step. Steps run before
          // `stepModels` existed fall back to the session-wide reading.
          const stepModel = state.stepModels?.[i];
          const stepCost = withLiveSpend(
            state.stepCostsUsd?.[i],
            current && status === 'running' ? liveSpend : undefined,
            stepModel
              ? !capabilitiesFor(providerForModel(stepModel)).cost
              : hasEstimatedSpend(session.costByModel),
          );
          const cost = stepCost.usd ?? 0;
          const estimated = stepCost.estimated;
          const content = contents[i];
          const next = contents[i + 1];
          // The gate between this step and the next, in the editor's words.
          const gate =
            content && next ? `${gateLabel(content.autoAdvance)} · ${startLabel(startsFresh(i + 1))}` : '';
          return (
            <Fragment key={i}>
            <Group
              ref={current ? activeStep : undefined}
              gap={8}
              wrap="nowrap"
              // Title row and metrics row are the same height (18px), so centering the
              // icon against the column lands it exactly on the progress track.
              align="center"
              style={{
                flex: isPhone ? 1 : '1 0 115px',
                minWidth: isPhone ? 0 : 'min-content',
                display: shown ? undefined : 'none',
                cursor: clickable ? 'pointer' : undefined,
              }}
              onClick={
                clickable
                  ? () =>
                      // Jump to the step's start marker in the transcript, which
                      // may still be outside its rendered window.
                      revealWorkflowStep(i)
                  : undefined
              }
            >
              <Box display="inline-flex">
                <StepIcon
                  status={status}
                  index={i}
                  current={current}
                  advanceLabel={
                    i !== state.stepIndex || approvalInQuestion || (packageBlocked && (waiting || status === 'running'))
                      ? undefined
                      : status === 'running'
                        ? 'Mark as completed'
                        : status === 'waiting-approval'
                          ? // Frozen while a compaction runs over the park: approve
                            // would be refused server-side, so offer nothing.
                            compacting
                            ? undefined
                            : 'Proceed to next step'
                          : stalled
                            ? 'Start this step'
                            : resumable
                              ? 'Continue to the next step'
                              : undefined
                  }
                  advanceIcon={(stalled || resumable) && i === state.stepIndex ? 'play' : 'check'}
                  // A resumable step is already done — there is nothing to confirm
                  // overriding, so it skips the modal the other two paths use.
                  onAdvance={() =>
                    resumable && i === state.stepIndex
                      ? send({
                          type: 'workflowForceAdvance',
                          sessionId: session.id,
                          stepIndex: i,
                        })
                      : setConfirmIndex(i)
                  }
                />
              </Box>
              <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                {/* Hover only: a phone has none, and its row is the current step,
                    whose settings the composer already shows. */}
                {/* Let the metrics set the minimum width, not a long step name. */}
                <Group gap={4} wrap="nowrap" style={{ minWidth: 0, contain: 'inline-size' }}>
                <HoverCard
                  disabled={isPhone}
                  openDelay={350}
                  closeDelay={80}
                  position="bottom-start"
                  width={240}
                  shadow="md"
                  withArrow
                >
                  <HoverCard.Target>
                    <Text
                      size="xs"
                      lh="18px"
                      fw={current ? 600 : 500}
                      c={status === 'pending' && !current ? 'dimmed' : undefined}
                      truncate
                      style={{ minWidth: 0 }}
                    >
                      {nameOf(step)}
                    </Text>
                  </HoverCard.Target>
                  <HoverCard.Dropdown>
                    <StepDetails
                      name={nameOf(step)}
                      content={content}
                      freshStart={startsFresh(i)}
                      last={i === workflow.steps.length - 1}
                      override={state.stepOverrides?.[i]}
                      models={models}
                    />
                  </HoverCard.Dropdown>
                </HoverCard>
                  {stepUpdates.updates[i] && (
                    <StepUpdateBadge
                      index={i}
                      snap={step}
                      candidate={stepUpdates.updates[i]!}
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
                  )}
                </Group>
                {/* Underline doubles as this step's scroll-progress track,
                    filled imperatively by Transcript. */}
                <Box
                  style={{
                    width: '100%',
                    minWidth: 12,
                    height: 3,
                    borderRadius: 2,
                    background: 'var(--mantine-color-default-border)',
                  }}
                >
                  <Box
                    data-progress-fill
                    className="lines-progress-fill"
                    data-running={status === 'running' || undefined}
                    style={{ height: '100%', width: 0, borderRadius: 2 }}
                  />
                </Box>
                {/* Always rendered — an invisible placeholder holds the row's height so
                    steps don't jump as metrics arrive. */}
                <Group gap={4} wrap="nowrap" h={18}>
                  {cost === 0 && tokens === 0 && durationMs === 0 && (
                    <Text fz={11} c="dimmed" style={{ visibility: 'hidden' }} aria-hidden>
                      $0.00
                    </Text>
                  )}
                  {cost > 0 && (
                    <Text fz={11} c="dimmed" style={{ flexShrink: 0 }}>
                      {formatSpendUsd(cost, estimated)}
                    </Text>
                  )}
                  {tokens > 0 && (
                    <Tooltip label={`${tokens.toLocaleString()} tokens spent`} withArrow fz="xs">
                      <Center c="dimmed" style={{ flexShrink: 0 }}>
                        <IconCoins size={11} />
                      </Center>
                    </Tooltip>
                  )}
                  {durationMs > 0 && (
                    <Text fz={11} c="dimmed" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                      {formatDuration(durationMs)}
                    </Text>
                  )}
                </Group>
              </Stack>
              {/* Rides the current step's row, the one row a phone always shows,
                  so "3/8" and the chevron sit beside the step they are counting
                  and the rows keep their index order around them. */}
              {isPhone && current && workflow.steps.length > 1 && (
                <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
                  <Text fz={11} c="dimmed">
                    {state.stepIndex + 1}/{workflow.steps.length}
                  </Text>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size="sm"
                    aria-label="Show every step"
                    onClick={(e) => {
                      // The row itself jumps the transcript to this step; only the
                      // chevron opens the list.
                      e.stopPropagation();
                      setListOpen(true);
                    }}
                  >
                    <IconChevronDown size={14} />
                  </ActionIcon>
                </Group>
              )}
            </Group>
            {/* The gate to the next step. Holds no `[data-progress-fill]` —
                Transcript counts those, in DOM order, as the steps. Desktop
                only: a phone's row is the current step alone. */}
            {!isPhone && gate && (
              <Tooltip label={gate} withArrow fz="xs">
                <Center c="dimmed" role="img" aria-label={gate} style={{ flexShrink: 0 }}>
                  {content!.autoAdvance ? <IconPlayerTrackNext size={12} /> : <IconHandStop size={12} />}
                </Center>
              </Tooltip>
            )}
            </Fragment>
          );
        })}
        </Box>
        {updateCount > 1 && (
          <Tooltip label="Run every pending step on its newer library content" withArrow fz="xs">
            <Button
              size="compact-xs"
              variant="light"
              color="yellow"
              style={{ flexShrink: 0 }}
              leftSection={<IconRefresh size={12} />}
              disabled={!connected}
              onClick={() =>
                stepUpdates.apply(stepUpdates.updates.flatMap((u, i) => (u ? [i] : [])))
              }
            >
              Update all {updateCount}
            </Button>
          </Tooltip>
        )}
        {tunable && (
          <Tooltip label="Models and goals for the steps still to come" withArrow fz="xs">
            <ActionIcon
              variant="subtle"
              color="gray"
              size="sm"
              aria-label="Choose models and goals for the remaining steps"
              style={{ flexShrink: 0 }}
              onClick={() => setTuneOpen(true)}
            >
              <IconAdjustmentsHorizontal size={14} />
            </ActionIcon>
          </Tooltip>
        )}
      </Box>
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
      {!approvalInQuestion && !failedPackage && (waiting || advancing || stopping || stalled || resumable) && (
        // One line, not a card. This strip is on screen for as long as a step is
        // parked — which is most of a workflow's life, and the whole of it when
        // the user is the one being waited on — so it competes with the
        // transcript for a phone's screen. The step's name is directly above it
        // in bold, so repeating it here bought a third line of text and no
        // information.
        <Group
          justify="space-between"
          wrap="nowrap"
          gap="xs"
          mt={6}
          px="xs"
          py={4}
          style={{
            borderRadius: 'var(--mantine-radius-sm)',
            background: 'var(--mantine-color-default-hover)',
            boxShadow: 'inset 2px 0 0 var(--mantine-color-text)',
          }}
        >
          <Text size="xs" truncate style={{ minWidth: 0 }}>
            {compacting
              ? 'Compacting context — still waiting for you'
              : advancing
                ? 'Approved — wrapping up the output…'
                : stopping
                  ? 'Stopping — the next step starts once it settles'
                  : backgroundBusy
                    ? `Waiting on ${backgroundCount} background ${backgroundCount === 1 ? 'task' : 'tasks'} — continues when ${backgroundCount === 1 ? 'it reports' : 'they report'} back`
                    : stalled
                      ? 'Never started, and nothing is running'
                      : resumable
                        ? 'Done, but the next step never started'
                        : stepGoal && stepGoal.status !== 'active' && stepGoal.status !== 'evaluating'
                          ? `Goal ${goalStatusLabel(stepGoal).label.toLowerCase()} — approve, or reply to keep iterating`
                          : 'Finished — approve, or reply to keep iterating'}
          </Text>
          {waiting && !compacting && canPrompt && !isStudio(workflow) && !currentStep?.packageTool && (
            <Tooltip label={stepGoal ? 'Edit or resume this step’s goal' : 'Set a goal — the step keeps working until it is met'} withArrow fz="xs">
              <Button
                size="compact-xs"
                variant="default"
                style={{ flexShrink: 0, marginLeft: 'auto' }}
                leftSection={<IconTarget size={12} />}
                disabled={!connected}
                onClick={() => setGoalOpen(true)}
              >
                {stepGoal ? 'Goal' : 'Set goal'}
              </Button>
            </Tooltip>
          )}
          {/* Busy state is server-owned (state.advancing) so every tab agrees and the
              loader can't hang on a dropped message. Disabled offline: ws.ts silently
              drops non-prompt messages when the socket is closed. */}
          <Button
            size="compact-xs"
            style={{ flexShrink: 0 }}
            leftSection={compacting || advancing || stopping ? <Loader size={12} /> : undefined}
            disabled={(waiting && packageBlocked) || compacting || advancing || stopping || !connected}
            onClick={() =>
              // Proceeding past live background tasks sends their report into the
              // next step, so it asks first.
              stalled || backgroundBusy
                ? setConfirmIndex(state.stepIndex)
                : settleDesign
                  ? // Approve would hand the next step chat text and no plan:
                    // settling asks for the plan, and its card is the gate.
                    send({ type: 'settlePlanDesign', sessionId: session.id })
                  : send({
                    // A resumable step is already approved and done; re-approving it
                    // would be refused, so the resume goes through forceAdvance.
                    type: resumable ? 'workflowForceAdvance' : 'workflowApprove',
                    sessionId: session.id,
                    stepIndex: state.stepIndex,
                  })
            }
          >
            {stalled ? 'Start step' : resumable ? 'Continue' : settleDesign ? 'Settle plan' : isStudio(workflow) && state.stepIndex===1 ? 'Approve & render' : 'Approve'}
          </Button>
        </Group>
      )}
      {/* The other steps, over the page rather than wedged into it: the stepper
          sits above the transcript, so expanding in place pushes the
          conversation down by the height of the list every time you check where
          you are. The same bottom sheet the composer's Options uses.

          Deliberately free of `data-progress-fill`: Transcript counts those to
          learn the workflow's length, so a second set here would double it.
          Progress per step lives on the row behind the sheet, which is the one
          you can actually watch fill. */}
      <Drawer
        opened={isPhone && listOpen}
        onClose={() => setListOpen(false)}
        position="bottom"
        size="auto"
        padding="sm"
        title={`Step ${state.stepIndex + 1} of ${workflow.steps.length}`}
        classNames={{ content: 'lines-mobile-sheet', inner: 'lines-mobile-sheet-inner' }}
      >
        <Stack gap={2} className="lines-safe-bottom">
          {workflow.steps.map((step, i) => {
            const status = state.stepStatuses[i];
            const tokens = state.stepTokens?.[i] ?? 0;
            const durationMs = state.stepDurationsMs?.[i] ?? 0;
            const stepModel = state.stepModels?.[i];
            const stepCost = withLiveSpend(
              state.stepCostsUsd?.[i],
              i === state.stepIndex && status === 'running' ? liveSpend : undefined,
              stepModel
                ? !capabilitiesFor(providerForModel(stepModel)).cost
                : hasEstimatedSpend(session.costByModel),
            );
            const cost = stepCost.usd ?? 0;
            const estimated = stepCost.estimated;
            const metrics = [
              cost > 0 ? formatSpendUsd(cost, estimated) : '',
              tokens > 0 ? `${tokens.toLocaleString()} tokens` : '',
              durationMs > 0 ? formatDuration(durationMs) : '',
            ].filter(Boolean);
            return (
              <Group
                key={i}
                gap="sm"
                wrap="nowrap"
                py={6}
                px={4}
                style={{
                  borderRadius: 'var(--mantine-radius-sm)',
                  background:
                    i === state.stepIndex ? 'var(--mantine-color-default-hover)' : undefined,
                  // A pending step has no transcript to jump to yet.
                  cursor: status === 'pending' ? 'default' : 'pointer',
                }}
                onClick={() => {
                  if (status === 'pending') return;
                  revealWorkflowStep(i);
                  setListOpen(false);
                }}
              >
                <StepIcon status={status} index={i} current={i === state.stepIndex} />
                <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
                  <Text size="sm" fw={i === state.stepIndex ? 600 : 400} truncate>
                    {nameOf(step)}
                  </Text>
                  {metrics.length > 0 && (
                    <Text fz={11} c="dimmed" truncate>
                      {metrics.join(' · ')}
                    </Text>
                  )}
                </Stack>
              </Group>
            );
          })}
        </Stack>
      </Drawer>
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
    </Paper>
  );
}
