import type { SessionMeta, StepDef, WorkflowDef, WorkflowStep } from '@lines/shared';
import { CLAUDE_AUTH, OPENAI_AUTH, OWNER } from '../fixtures';
import avatar from './capture-1795531121256/images/ProjectTabs-Frame-179553112177952785-2.jpg';

// The captured "Lines" page on a fresh session: the new-session picker ("How do
// you want to start?") with Implement v2 picked, so the stepper above shows its
// five steps and the composer asks for the task. Step 3 of Implement v2 pins an
// older version of the Implementation Agent than the library holds, which is the
// "Update available" badge on it. The sidebar is the lines project's list, sorted
// by activity: three live sessions, the folded "Future work" group and the open
// Archived group's first page.
//
// Layered over the seeded store for this scenario only (see kubi.config), so
// the stories and other scenarios keep the shared fixtures.

const CWD = '/Users/vytautas/Projects/lines';
/** The project's key: what `UnlinkedCheckouts` needs to offer its link. */
const PROJECT_KEY = 'git:lines';
/** A checkout of the same repo on another computer: "23 sessions in another checkout". */
const OTHER_CHECKOUT = '/Users/dev/projects/lines';

/** When the page was captured; the sidebar's dates are absolute. */
const NOW = 1795531121256;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const day = (month: number, date: number) => Date.UTC(2026, month - 1, date, 12, 0);
/**
 * The picker's "2h ago" is relative to the clock it renders by, so the runs it
 * reads are dated from that clock rather than from the capture.
 */
const CLOCK = Date.now();

// ---------------------------------------------------------------------------
// Workflows and steps
// ---------------------------------------------------------------------------

const step = (name: string, model: string, permissionMode = 'default', autoAdvance = true) => ({
  name,
  promptTemplate: `${name}: {{task}}`,
  model,
  permissionMode,
  autoAdvance,
  freshStart: false,
});

const IMPLEMENTATION_AGENT = {
  ...step('Implementation Agent', 'claude-opus-5-5', 'acceptEdits'),
  id: 'step-implementation-agent',
  ownerId: OWNER.userId,
  published: false,
};

/** The version Implement v2 pins, and the newer one the library has since. */
const PINNED_STEP = { ...IMPLEMENTATION_AGENT, version: 19 } as unknown as StepDef;
const LIBRARY_STEP = { ...IMPLEMENTATION_AGENT, version: 20 } as unknown as StepDef;

const IMPLEMENT_V2 = {
  id: '4739e695-d1fc-4139-8c0b-ec2bc2df5d62',
  name: 'Implement v2',
  createdAt: 1788684873651,
  updatedAt: 1795181573539,
  steps: [
    step('Context Agent', 'claude-sonnet-5-5'),
    step('Planning Agent', 'claude-opus-5-5', 'plan', false),
    { kind: 'ref', stepId: IMPLEMENTATION_AGENT.id, ownerId: OWNER.userId, version: 19 },
    step('Documentation Agent', 'claude-sonnet-5-5', 'acceptEdits'),
    step('Commit Agent', 'claude-haiku-5-5'),
  ] as WorkflowStep[],
} as unknown as WorkflowDef;

const IMPLEMENT_CONTINUE = {
  id: 'capture-1795531121256-implement-continue',
  name: 'Implement (continue)',
  steps: [
    step('Context Agent', 'claude-sonnet-5-5'),
    step('Planning Agent (continue)', 'claude-opus-5-5', 'plan', false),
    step('Implementation Agent (continue)', 'claude-opus-5-5', 'acceptEdits'),
  ],
} as unknown as WorkflowDef;

const PLAN_TO_REVIEW = {
  id: 'capture-1795531121256-plan-to-review',
  name: 'Plan → MVP → Tests → Refactor → Review',
  steps: [
    step('Plan', 'claude-opus-5-5', 'plan', false),
    step('Implement MVP', 'claude-opus-5-5', 'acceptEdits'),
    step('Add tests', 'claude-sonnet-5-5', 'acceptEdits'),
    step('Refactor', 'claude-sonnet-5-5', 'acceptEdits'),
    step('Review', 'claude-opus-5-5'),
  ],
} as unknown as WorkflowDef;

const WORKFLOWS = [IMPLEMENT_V2, IMPLEMENT_CONTINUE, PLAN_TO_REVIEW];

const pending = (def: WorkflowDef, started = false) =>
  ({
    workflowId: def.id,
    stepIndex: 0,
    stepStatuses: def.steps.map(() => (started ? 'done' : 'pending')),
    started,
    def,
  }) as SessionMeta['workflow'];

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

const base: SessionMeta = {
  id: 'capture-1795531121256-base',
  name: '',
  cwd: CWD,
  model: 'claude-opus-5-5',
  permissionMode: 'default',
  status: 'done',
  createdAt: NOW,
};

/** The open session: fresh, Implement v2 attached and waiting on the first prompt. */
const VIEW_ID = '4b8bd6e5-68b8-44ee-a802-8fb3663c44a4';
const VIEW_WORKFLOW = pending(IMPLEMENT_V2);
const VIEW: SessionMeta = {
  ...base,
  id: VIEW_ID,
  name: 'New session',
  nameAuto: true,
  model: 'claude-sonnet-5-5',
  permissionMode: 'auto',
  status: 'idle',
  createdAt: 1795434544999,
  updatedAt: 1795527704121,
  workflow: VIEW_WORKFLOW,
} as SessionMeta;

type Row = [name: string, created: number, costUsd: number, durationMs: number, readOnly?: boolean];

const row = (id: string, [name, created, costUsd, durationMs, readOnly]: Row): SessionMeta => ({
  ...base,
  id,
  name,
  createdAt: created,
  totalCostUsd: costUsd,
  totalTokens: Math.round(costUsd * 1_000_000),
  totalDurationMs: durationMs,
  ...(readOnly ? { readOnly: true } : {}),
});

/** The live list, most recent activity first. */
const LIVE: Row[] = [
  ['Counting UI components', day(11, 20), 1.19, 70_260_000],
  ['Feasibility question about adding a feature', day(11, 15), 11.41, 1_384_000, true],
  ['LensApp organic user acquisition strategy', day(9, 29), 39.07, 2_844_000, true],
];

/** Archived, the first page the page showed, most recent activity first. */
const ARCHIVED_SHOWN: Row[] = [
  ['Review and commit uncommitted UI changes', day(11, 24), 4.99, 748_000, true],
  ['Blank session with workflow picker', day(11, 23), 11.12, 1_703_000, true],
  ['Adjust implementation prompt: auto-run post-implementation c', day(11, 21), 2.19, 169_000, true],
  ['Shared machine share link prompt', day(11, 20), 3.52, 456_000, true],
  ['Test Plan for Logo Redesign', day(11, 16), 0.18, 28_000],
  ['Modern Composer Design Options', day(11, 18), 2.34, 350_000],
  ['Plan mode chat can edit plan', day(11, 15), 2.6, 1_089_000],
  ['Counting project icons', day(11, 20), 0.31, 39_000],
  ['Counting UI components in codebase', day(11, 20), 0.46, 66_000],
  ['Streaming agent checklist UI', day(11, 20), 18.66, 3_261_000, true],
  ['Improve Context Agent Step', day(11, 20), 1.17, 124_000],
  ['Collapsing Workflow Step Prompts in Transcript', day(11, 20), 6.07, 1_427_000, true],
  ['Rename sessions via inline title editing', day(11, 20), 4.04, 498_000],
  ['Changelog agent prompt: dedupe desktop entries', day(11, 20), 2.41, 298_000],
  ['Counting UI components in project', day(11, 20), 0.28, 31_000],
  ['Counting UI components in project', day(11, 20), 0.27, 32_000],
  ['Counting UI components in project', day(11, 20), 0.22, 15_000],
  ['Counting UI components in project', day(11, 20), 0.2, 7_000],
  ['Counting icons in project', day(11, 20), 0.29, 33_000],
  ['Live HTML previews in chat', day(11, 15), 25.25, 2_742_000],
];

const LIVE_ROWS = LIVE.map((r, i) => ({
  ...row(`capture-1795531121256-live-${i + 1}`, r),
  updatedAt: NOW - (i + 1) * HOUR,
}));

const GROUP_ID = 'capture-1795531121256-future-work';

/** "Future work (6)": folded on the page, so its rows' names never showed. */
const FUTURE_WORK: SessionMeta[] = Array.from({ length: 6 }, (_, i) => ({
  ...base,
  id: `capture-1795531121256-future-${i + 1}`,
  name: `Future work idea ${i + 1}`,
  status: 'idle',
  groupId: GROUP_ID,
  interruptedAt: day(11, 1),
  updatedAt: day(11, 1) - i * 60_000,
}));

const ARCHIVED_ROWS = ARCHIVED_SHOWN.map((r, i) => ({
  ...row(`capture-1795531121256-archived-${i + 1}`, r),
  archived: true,
  updatedAt: NOW - (10 + i) * HOUR,
}));

/**
 * The rest of "Archived (407)", below "Show 20 more of 387": not shown, so
 * these stand in. Three of them are the runs the picker's Recent row reads:
 * Implement v2 two hours ago, the other two 123 and 124 days back.
 */
const RUNS: [WorkflowDef, number][] = [
  [IMPLEMENT_V2, CLOCK - 2 * HOUR],
  [IMPLEMENT_CONTINUE, CLOCK - 123 * DAY],
  [PLAN_TO_REVIEW, CLOCK - 124 * DAY],
];
const ARCHIVED_REST: SessionMeta[] = Array.from({ length: 387 }, (_, i) => {
  const run = RUNS[i];
  return {
    ...base,
    id: `capture-1795531121256-archived-rest-${i + 1}`,
    name: `Archived session ${i + 1}`,
    archived: true,
    createdAt: run ? run[1] : day(8, 1),
    updatedAt: day(8, 1) - i * 60_000,
    ...(run ? { workflow: pending(run[0], true) } : {}),
  };
});

/** "23 sessions in another checkout": the same repo, cloned elsewhere. */
const ELSEWHERE: SessionMeta[] = Array.from({ length: 23 }, (_, i) => ({
  ...base,
  id: `capture-1795531121256-elsewhere-${i + 1}`,
  name: `Session in another checkout ${i + 1}`,
  cwd: OTHER_CHECKOUT,
  createdAt: day(7, 1),
}));

const SESSIONS: SessionMeta[] = [
  ...LIVE_ROWS,
  ...FUTURE_WORK,
  ...ARCHIVED_ROWS,
  ...ARCHIVED_REST,
  ...ELSEWHERE,
  VIEW,
];

// ---------------------------------------------------------------------------
// Header and window
// ---------------------------------------------------------------------------

export const account = { imageUrl: avatar };

/**
 * The page's window: 1512 wide, 691 under the header, the main column 1232.
 * The picker's scroll area was 510 tall above the composer; the stepper spans
 * the main column, where the composer centres itself at 920.
 */
export const layout = {
  '--kubi-window-width': '1512px',
  '--kubi-shell-height': '691px',
  '--kubi-main-width': '1232px',
  '--kubi-composer-column': '1232px',
  '--kubi-picker-height': '510px',
  // SessionView's .stack sets this for the picker; on the canvas that parent is a captured frame.
  '--stepper-slot': '68px',
};

/** "Future work" was folded; Archived was open. */
export const storage = {
  'lines.collapsedGroups': { [PROJECT_KEY]: [GROUP_ID] },
};

/**
 * The capture dropped the nested fields Kubi could not carry: the open
 * session's attached workflow and the stepper's step list.
 */
export function patchProps(props: Record<string, unknown>) {
  const session = props.session as SessionMeta | undefined;
  if (session?.id === VIEW_ID && !session.workflow) session.workflow = VIEW_WORKFLOW;
  const workflow = props.workflow as WorkflowDef | undefined;
  if (workflow?.id === IMPLEMENT_V2.id && !workflow.steps) workflow.steps = IMPLEMENT_V2.steps;
}

/** Store fields this page shows differently from the shared fixtures. */
export const store = {
  sessions: Object.fromEntries(SESSIONS.map((s) => [s.id, s])),
  transcripts: { [VIEW_ID]: [] },
  transcriptLoaded: Object.fromEntries(SESSIONS.map((s) => [s.id, true])),
  sessionMachine: {},
  presence: {},
  queuedPrompts: [],
  turnSpend: {},
  projects: [{ path: CWD }],
  projectKeys: { [CWD]: PROJECT_KEY },
  activeProject: CWD,
  selectedSessionId: VIEW_ID,
  sessionPrefs: { [PROJECT_KEY]: { sort: 'activity' } },
  sessionGroups: { [PROJECT_KEY]: [{ id: GROUP_ID, name: 'Future work' }] },
  sessionOrder: {},
  workflows: WORKFLOWS,
  sharedWorkflows: [],
  steps: [LIBRARY_STEP],
  sharedSteps: [],
  pinnedSteps: [PINNED_STEP],
  stepVersions: {},
  auth: CLAUDE_AUTH,
  openaiAuth: OPENAI_AUTH,
  // The Claude ring read 64 on the page, ChatGPT's 0. A window whose reset has
  // passed reads empty, so they reset from the render clock.
  usage: {
    windows: [
      { id: 'five_hour', utilization: 64, resetsAt: new Date(CLOCK + 2 * HOUR).toISOString() },
      { id: 'seven_day', utilization: 0, resetsAt: new Date(CLOCK + 6 * DAY).toISOString() },
    ],
    fetchedAt: CLOCK,
    plan: 'Max',
  },
  openaiUsage: {
    windows: [
      { id: 'primary', label: '5-hour limit', utilization: 0, resetsAt: new Date(NOW + 5 * HOUR).toISOString() },
      { id: 'secondary', label: 'Weekly', utilization: 0, resetsAt: new Date(NOW + 6 * DAY).toISOString() },
    ],
    fetchedAt: NOW,
    plan: 'Pro',
  },
};
