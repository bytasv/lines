import { useEffect, useRef } from 'react';
import type { SessionMeta, StepGoal, WorkflowDef } from '@lines/shared';
import { WorkflowStepper } from '../../web/src/components/WorkflowStepper';
import { withComposerColumn, withSessionStore } from '../decorators';
import { SESSION_WORKFLOW } from '../fixtures';
import { TryIt, type TryItProps } from '../proposals/workflow-line/TryIt';

// The workflow header above a run's transcript: a line with a segment per step, the
// words about the one it is on, and the next move at the far right.

type Run = NonNullable<SessionMeta['workflow']>;

const def = SESSION_WORKFLOW.workflow!.def!;
const run = (patch: Partial<Run>, status = SESSION_WORKFLOW.status) => ({
  ...SESSION_WORKFLOW,
  status,
  workflow: { ...SESSION_WORKFLOW.workflow!, ...patch },
});

/** Name, whether it goes on by itself, what it cost and how long it took. */
type Step = [name: string, auto: boolean, usd: number, seconds: number];
const SIX: Step[] = [
  ['Context Agent', true, 0.25, 26],
  ['Planning Agent', false, 1.12, 124],
  ['Implementation Agent', false, 2.94, 668],
  ['Documentation Agent', true, 0.34, 82],
  ['Changelog Agent', false, 0.12, 21],
  ['Commit Agent', true, 0.16, 33],
];
const TEN: Step[] = [
  ['Context', true, 0.25, 26],
  ['Planning', false, 1.12, 124],
  ['Design', false, 0.8, 160],
  ['Implementation', true, 2.94, 668],
  ['Review', true, 0.62, 108],
  ['Tests', false, 0.71, 211],
  ['Documentation', true, 0.34, 82],
  ['Changelog', false, 0.12, 21],
  ['Commit', true, 0.16, 33],
  ['Release', false, 0.35, 129],
];

/** A run of `steps` on step `at`, whose own status is `step`. */
function on(
  steps: Step[],
  at: number,
  step: Run['stepStatuses'][number],
  status: SessionMeta['status'],
  { workflow, ...session }: Partial<Omit<SessionMeta, 'workflow'>> & { workflow?: Partial<Run> } = {},
) {
  const id = `wf_fixture_${steps.length}`;
  const begun = steps.slice(0, step === 'pending' ? at : at + 1);
  const workflowDef: WorkflowDef = {
    ...def,
    id,
    name: 'Implement',
    steps: steps.map(([name, autoAdvance]) => ({ ...def.steps[1], name, autoAdvance }) as WorkflowDef['steps'][number]),
  };
  return {
    workflow: workflowDef,
    session: {
      ...SESSION_WORKFLOW,
      status,
      turnStartedAt: undefined,
      ...session,
      workflow: {
        workflowId: id,
        started: true,
        stepIndex: at,
        stepStatuses: steps.map((_, i) => (i < at ? 'done' : i === at ? step : 'pending')),
        stepCostsUsd: begun.map(([, , usd]) => usd),
        stepDurationsMs: begun.map(([, , , s]) => s * 1000),
        stepTokens: begun.map(([, , usd]) => Math.round(usd * 210_000)),
        def: workflowDef,
        ...workflow,
      },
    } as SessionMeta,
  };
}

const goal = (patch: Partial<StepGoal>): StepGoal => ({
  condition: 'Every server test passes',
  maxTurns: 10,
  turnsUsed: 2,
  status: 'active',
  setAt: 0,
  stepIndex: 2,
  onMet: 'advance',
  ...patch,
});

interface Args {
  session: SessionMeta;
  workflow: WorkflowDef;
  approvalInQuestion?: boolean;
  /** The step under the pointer, from 0. */
  peek?: number;
  /** How far the transcript is scrolled, in steps: 1.4 is 40% through the second. */
  read?: number;
  /** Open on mount. */
  open?: 'list' | 'settings';
  /** A whole session to use, instead of a still. */
  interactive?: boolean;
  size?: TryItProps['size'];
}

/** The header in a state only a pointer or the transcript's scroller puts it in. */
function Still({ peek, read, open, session, workflow, approvalInQuestion }: Args) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (read !== undefined) {
      el.querySelectorAll<HTMLElement>('[data-progress-fill]').forEach((fill, i) => {
        fill.style.width = `${Math.min(1, Math.max(0, read - i)) * 100}%`;
      });
    }
    if (peek !== undefined) {
      el.querySelectorAll('[aria-label="Workflow steps"] > button')[peek]?.dispatchEvent(
        new PointerEvent('pointerover', { bubbles: true, composed: true, pointerType: 'mouse' }),
      );
    }
    if (open) {
      el.querySelector<HTMLElement>(open === 'list' ? '[aria-label$="Show every step"]' : '[aria-label="Step settings"]')?.click();
    }
  }, [peek, read, open]);
  // Clipped: the words waiting below their line are out of sight, but would still
  // make the island taller than the header.
  return (
    <div ref={root} style={{ overflow: 'hidden' }}>
      <WorkflowStepper session={session} workflow={workflow} approvalInQuestion={approvalInQuestion} />
    </div>
  );
}

export default {
  component: WorkflowStepper,
  // Canvas instances go through this render with their args.
  render: (args: Args) =>
    args.interactive ? (
      <TryIt size={args.size} />
    ) : (
      <Still key={`${args.peek} ${args.read} ${args.open}`} {...args} />
    ),
  title: 'Workflow/WorkflowStepper',
  description:
    'The workflow header above a transcript. "Try It Out" is a whole session to use in Preview: it works through a workflow in the real session view. The other stories are single states.',
  argTypes: {
    session: { type: 'object' },
    workflow: { type: 'object' },
    approvalInQuestion: { type: 'boolean' },
    peek: { type: 'number' },
    read: { type: 'number' },
    open: { control: 'select', options: [undefined, 'list', 'settings'] },
    interactive: { type: 'boolean' },
    size: { control: 'select', options: ['full', 'narrow', 'phone'] },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: {
    session: SESSION_WORKFLOW,
    workflow: def,
  },
  decorators: [withComposerColumn, withSessionStore],
};

export const BuildRunning = {};
export const PlanAwaitingApproval = {
  args: {
    session: run({ stepIndex: 0, stepStatuses: ['waiting-approval', 'pending', 'pending'], stepCostsUsd: [] }, 'waiting-approval'),
  },
};
export const ReviewAwaitingApproval = {
  args: {
    session: run(
      {
        stepIndex: 2,
        stepStatuses: ['done', 'done', 'waiting-approval'],
        stepCostsUsd: [0.38, 1.12, 0.21],
        stepDurationsMs: [212_000, 641_000, 98_000],
      },
      'waiting-approval',
    ),
  },
};

export const NotStarted = { args: on(SIX, 0, 'pending', 'idle', { workflow: { started: false } }) };
export const Running = { args: on(SIX, 1, 'running', 'running') };
export const Waiting = { args: on(SIX, 1, 'waiting-approval', 'waiting-approval') };
export const Approved = { args: on(SIX, 1, 'done', 'waiting-approval', { workflow: { advancing: true } }) };
export const TowardsAGoal = { args: on(SIX, 2, 'running', 'running', { workflow: { stepGoal: goal({}) } }) };
export const GoalMet = {
  args: on(SIX, 2, 'waiting-approval', 'waiting-approval', { workflow: { stepGoal: goal({ status: 'met', onMet: 'wait' }) } }),
};
export const SettlePlan = {
  args: on(SIX, 1, 'waiting-approval', 'waiting-approval', { permissionMode: 'plan', planDesign: true }),
};
export const BackgroundTasks = {
  args: on(SIX, 1, 'waiting-approval', 'waiting-approval', {
    backgroundTasks: [
      { id: 'bg_1', type: 'local_bash', description: 'npm test' },
      { id: 'bg_2', type: 'local_bash', description: 'npm run typecheck' },
    ] as unknown as SessionMeta['backgroundTasks'],
  }),
};
export const Compacting = { args: on(SIX, 1, 'waiting-approval', 'running') };
export const Failed = { args: on(SIX, 1, 'waiting-approval', 'error', { workflow: { stepFailure: 'turn' } }) };
export const NeverStarted = { args: on(SIX, 1, 'pending', 'idle') };
export const NeverMovedOn = { args: on(SIX, 1, 'done', 'waiting-approval') };
export const Finished = { args: on(SIX, 5, 'done', 'idle') };
export const TenSteps = { args: on(TEN, 3, 'running', 'running') };
export const Pointing = { args: { ...on(SIX, 1, 'running', 'running'), peek: 3 } };
export const ScrolledUp = { args: { ...on(SIX, 3, 'running', 'running'), read: 1.4 } };
export const EveryStep = { args: { ...on(SIX, 1, 'running', 'running'), open: 'list' } };
export const SettingsOpen = { args: { ...on(SIX, 1, 'waiting-approval', 'waiting-approval'), open: 'settings' } };
/** A whole session to use, in Preview. */
export const TryItOut = { args: { interactive: true, size: 'full' } };
