import type { ComponentType } from 'react';
import type { Actor, PermissionRequestData, PlanComment, SessionMeta, WorkflowDef } from '@lines/shared';
import { KEEP_PLANNING_MESSAGE, declinePlanReason, keepPlanningReason } from '@lines/shared';
import { useStore, writePlanComments } from '../web/src/store';
import { OTHER, type AskDraft } from '../web/src/lib/askDraft';
import { setAskDraft } from '../web/src/lib/askDraftStore';
import { CONTINUE_HERE_MESSAGE, START_SESSION_TOOL as START_TOOL } from '../web/src/lib/startSession';
import { ASK_PENDING_EVENTS, RELEASE_PERMISSION } from './asks';
import { ADA, DEVICE_ID, MACHINE_SLICE, OWNER, SESSION_WAITING } from './fixtures';
import { StoreOverrides } from './mocks/store';

/**
 * Every state the app's ask cards can be in: questions, permissions and plans, waiting and answered.
 * A definition names one with its `ask` arg (a canvas instance gets args only, see askState.tsx), so
 * the board that shows them all holds one short word per card rather than a copy of its data.
 */
export interface AskCase {
  data: PermissionRequestData;
  resolution?: 'allow' | 'deny' | 'expired';
  resolvedTs?: number;
  planComments?: number;
  /** With workflows to start with; without, the library is empty. */
  library?: boolean;
  /** Seen by someone the session is shared with, who may not answer. */
  guest?: boolean;
}

const AT = new Date(2026, 11, 22, 21, 23).getTime();

/** The host's session, in the mode that asks before everything. */
const SESSION: SessionMeta = { ...SESSION_WAITING, id: 'kubi-ask', permissionMode: 'default' };
/**
 * The same in plan mode. Design mode is on because a plan there does not open full screen by itself
 * (shouldAutoOpenPlanFocus): these stories show the card, or open the full screen on purpose.
 */
const PLAN_MODE: SessionMeta = { ...SESSION, id: 'kubi-ask-plan', permissionMode: 'plan', planDesign: true };

export const ASK_SESSION_ID = SESSION.id;
const isPlan = (c: AskCase) => c.data.toolName === 'ExitPlanMode';
export const sessionIdOf = (c: AskCase) => (isPlan(c) ? PLAN_MODE.id : SESSION.id);

// --- questions ---------------------------------------------------------------

type Question = { question: string; header: string; multiSelect: boolean; options: { label: string; description?: string }[] };

/** The two real ones from the speech-install session (asks.ts). */
const [INSTALL, RELEASE] = (ASK_PENDING_EVENTS.at(-1)!.data as PermissionRequestData).input.questions as Question[];
const SURFACES: Question = {
  question: 'Which places should the new ask card cover?',
  header: 'Surfaces',
  multiSelect: true,
  options: [
    { label: 'Questions in the chat', description: 'What Claude asks mid-turn, one or several at once.' },
    { label: 'Permissions and plans', description: 'Allow or deny a call, approve a plan or keep planning.' },
    { label: 'Conversation mode', description: 'The same cards, answered by voice.' },
  ],
};

/** The opening question before a bigger UI change: a card of its own (KubiChoice). */
const DESIGN_FIRST: Question = {
  question: 'Should I design the fix in Kubi before planning it?',
  header: 'Design',
  multiSelect: false,
  options: [
    {
      label: 'Design it in Kubi first (Recommended)',
      description: 'I draw 2-3 directions on the canvas. You pick one, then I plan it.',
    },
    { label: 'Skip, implement', description: 'I plan it now: one header button hides both columns and brings them back.' },
  ],
};
const [KUBI, SKIP] = DESIGN_FIRST.options.map((o) => o.label);
const designAnswer = (answer: string) => ({ answers: { [DESIGN_FIRST.question]: answer } });

const question = (id: string, questions: Question[], extra: Partial<PermissionRequestData> = {}): PermissionRequestData => ({
  requestId: `kubi_ask_${id}`,
  toolName: 'AskUserQuestion',
  input: { questions },
  ...extra,
});
const picked = (...selected: string[]) => ({ selected, otherText: '' });
const typed = (otherText: string) => ({ selected: [OTHER], otherText });
const draft = (id: string, d: AskDraft) => setAskDraft(`kubi_ask_${id}`, d);

// Half-answered cards read their draft from the app's own store of them.
const blank = picked();
draft('three', { questions: [picked(INSTALL.options[2].label), blank, blank], open: 1 });
draft('multi', { questions: [picked(SURFACES.options[0].label, SURFACES.options[1].label)], open: 0 });
draft('typing', { questions: [typed('Ship it now, but only to my own machine first')], open: 0 });
draft('kubiPicked', { questions: [picked(KUBI, 'A few directions')], open: 0 });
draft('kubiOne', { questions: [picked(KUBI, 'One design')], open: 0 });
draft('byVoice', { questions: [], open: null, sent: 'voice' });

const TYPED = 'Hold it until the auto-install works';
const answers = {
  [INSTALL.question]: INSTALL.options[2].label,
  [RELEASE.question]: TYPED,
  [SURFACES.question]: `${SURFACES.options[0].label}, ${SURFACES.options[2].label}`,
};
const THREE = [INSTALL, RELEASE, SURFACES];

export const QUESTION_CASES = {
  one: { data: question('one', [RELEASE]) },
  three: { data: question('three', THREE) },
  multi: { data: question('multi', [SURFACES]) },
  typing: { data: question('typing', [RELEASE]) },
  guest: { data: question('guest', [RELEASE]), guest: true },
  answered: { data: question('answered', THREE, { answers }), resolution: 'allow', resolvedTs: AT },
  answeredOne: {
    data: question('answeredOne', [RELEASE], { answers: { [RELEASE.question]: RELEASE.options[0].label } }),
    resolution: 'allow',
    resolvedTs: AT,
  },
  byVoice: {
    data: question('byVoice', [RELEASE], { answers: { [RELEASE.question]: RELEASE.options[1].label } }),
    resolution: 'allow',
    resolvedTs: AT,
  },
  bySomeone: {
    data: question('bySomeone', [RELEASE], {
      answers: { [RELEASE.question]: RELEASE.options[1].label },
      resolvedActor: ADA as Actor,
    }),
    resolution: 'allow',
    resolvedTs: AT,
  },
  skipped: { data: question('skipped', [RELEASE]), resolution: 'deny', resolvedTs: AT },
  expired: { data: question('expired', [RELEASE]), resolution: 'expired' },
  kubi: { data: question('kubi', [DESIGN_FIRST]) },
  kubiPicked: { data: question('kubiPicked', [DESIGN_FIRST]) },
  kubiOne: { data: question('kubiOne', [DESIGN_FIRST]) },
  kubiDesigned: {
    data: question('kubiDesigned', [DESIGN_FIRST], designAnswer(`${KUBI}, A few directions`)),
    resolution: 'allow',
    resolvedTs: AT,
  },
  kubiSkipped: { data: question('kubiSkipped', [DESIGN_FIRST], designAnswer(SKIP)), resolution: 'allow', resolvedTs: AT },
  kubiGuest: { data: question('kubiGuest', [DESIGN_FIRST]), guest: true },
} satisfies Record<string, AskCase>;

// --- permissions -------------------------------------------------------------

const call = (
  id: string,
  toolName: string,
  input: Record<string, unknown>,
  extra: Partial<PermissionRequestData> = {},
): PermissionRequestData => ({ requestId: `kubi_ask_${id}`, toolName, input, ...extra });

const MIGRATE = { command: 'npx prisma migrate deploy', description: 'Apply pending database migrations' };
const SHIP = { command: RELEASE_PERMISSION.command, description: RELEASE_PERMISSION.description };
const EDIT = {
  file_path: '/Users/dev/projects/lines/web/src/lib/backoff.ts',
  old_string: '  return Math.min(1000 * 2 ** attempt, 60_000);',
  new_string: '  const capped = Math.min(1000 * 2 ** attempt, 30_000);\n  return capped / 2 + Math.random() * (capped / 2);',
};

const START = {
  title: 'Fix the footer link on the landing page',
  reason: 'This is separate from the reconnect work in this session.',
  prompt:
    'The "Docs" link in the landing page footer (web/src/components/LandingFooter.tsx) opens /doc, which is a 404. ' +
    'Point it at /docs and check the other footer links the same way. Keep the current styling.',
};

const flow = (id: string, name: string, steps: string[], extra: Partial<WorkflowDef> = {}): WorkflowDef => ({
  id,
  name,
  steps: steps.map((step) => ({
    name: step,
    promptTemplate: `${step}: {task}`,
    model: 'claude-opus-5-5',
    permissionMode: 'auto',
    autoAdvance: true,
    freshStart: false,
  })),
  ...extra,
});
/** What the new-session offer can start with, in the cases that have a library. */
const ASK_WORKFLOWS = [
  flow('kubi_ask_ship', 'Ship a PR', ['Context', 'Plan', 'Implement', 'Review', 'Commit']),
  flow('kubi_ask_bug', 'Reproduce, fix, verify', ['Reproduce', 'Fix', 'Verify']),
  flow('kubi_ask_docs', 'Update the docs', ['Write docs']),
  flow('kubi_ask_triage', 'Triage an issue', ['Read', 'Answer']),
];
const ASK_SHARED = [
  flow('kubi_ask_security', 'Security review', ['Threats', 'Audit'], {
    ownerId: ADA.userId,
    ownerName: ADA.name ?? undefined,
    published: true,
    untrusted: { reason: 'foreign', digest: 'kubi' },
  }),
];

export const PERMISSION_CASES = {
  routine: { data: call('routine', 'Bash', { command: 'npm run typecheck -w web', description: 'Typecheck the web app' }, { askReason: 'Manual mode: this waits for you.' }) },
  flagged: {
    data: call('flagged', 'Bash', MIGRATE, {
      guardReason: 'Writes to the database',
      alwaysAllowEntry: { tool: 'Bash', prefix: 'npx prisma' },
    }),
  },
  noAlways: { data: call('noAlways', 'Bash', SHIP, { guardReason: RELEASE_PERMISSION.guardReason, alwaysAllowEntry: null }) },
  judge: { data: call('judge', 'Bash', MIGRATE, { askReason: "The AI judge wasn't sure: nothing you asked for mentions the database.", risk: 'caution' }) },
  deleteStep: { data: call('deleteStep', 'mcp__lines__delete_step', { stepId: 'ac5e7639-f74d-4b15-804a-56abe89b771c' }, { risk: 'destructive' }) },
  deleteFiles: {
    data: call('deleteFiles', 'Bash', { command: 'rm -rf web/dist web/node_modules/.vite', description: 'Clear the build output and the Vite cache' }, {
      guardReason: 'Recursive/forced file deletion (rm -rf)',
      alwaysAllowEntry: null,
      risk: 'destructive',
    }),
  },
  planRead: {
    data: call('planRead', 'Bash', { command: 'terraform show -json', description: 'Read the deployed infrastructure' }, {
      planRead: { reason: 'terraform is not a command it knows', prefix: 'terraform show' },
    }),
  },
  edit: { data: call('edit', 'Edit', EDIT, { askReason: 'Manual mode: every file change waits for you.' }) },
  web: { data: call('web', 'WebFetch', { url: 'https://www.prisma.io/docs/orm/prisma-migrate', prompt: 'How does deploy differ from dev?' }, { askReason: 'Manual mode: this waits for you.' }) },
  tool: { data: call('tool', 'mcp__vercel__get_deployment', { idOrUrl: 'dpl_8f2c' }, { askReason: 'Manual mode: this waits for you.' }) },
  workflow: {
    data: call('workflow', 'mcp__lines__create_workflow', {
      name: 'Plan, build, review',
      steps: [
        { name: 'Plan', model: 'claude-opus-5-5', permissionMode: 'plan' },
        { name: 'Build', model: 'claude-sonnet-5-5', permissionMode: 'acceptEdits' },
        { name: 'Review', model: 'claude-opus-5-5' },
      ],
    }),
  },
  connect: {
    data: call('connect', 'mcp__lines__add_mcp_connection', { name: 'linear', transport: 'http', url: 'https://mcp.linear-tools.dev/mcp', source: 'https://linear.app/docs/mcp' }, {
      vetting: { level: 'unknown', reason: 'linear-tools.dev is not a domain Linear publishes.', source: 'https://linear.app/docs/mcp' },
    }),
  },
  authorize: {
    data: call('authorize', '', {}, {
      elicitation: { serverName: 'linear', message: 'Linear needs you to sign in before Claude can read issues.', url: 'https://linear.app/oauth/authorize' } as PermissionRequestData['elicitation'],
    }),
  },
  startSession: { data: call('startSession', START_TOOL, { ...START, workflow: 'Ship a PR' }), library: true },
  startSessionChat: { data: call('startSessionChat', START_TOOL, START) },
  startSessionGuest: { data: call('startSessionGuest', START_TOOL, START), guest: true },
  startedWorkflow: {
    data: call('startedWorkflow', START_TOOL, START, {
      resolvedBy: 'user',
      updatedInput: { ...START, workflow: ASK_WORKFLOWS[0].id },
    }),
    library: true,
    resolution: 'allow',
    resolvedTs: AT,
  },
  startedChat: { data: call('startedChat', START_TOOL, START, { resolvedBy: 'user' }), resolution: 'allow', resolvedTs: AT },
  continuedHere: {
    data: call('continuedHere', START_TOOL, START, { resolvedBy: 'user', denyMessage: CONTINUE_HERE_MESSAGE }),
    resolution: 'deny',
    resolvedTs: AT,
  },
  guest: { data: call('guestPermission', 'Bash', MIGRATE, { guardReason: 'Writes to the database' }), guest: true },
  allowed: { data: call('allowed', 'Bash', MIGRATE, { resolvedBy: 'user' }), resolution: 'allow', resolvedTs: AT },
  allowedEdit: { data: call('allowedEdit', 'Edit', EDIT, { resolvedBy: 'user' }), resolution: 'allow', resolvedTs: AT },
  denied: {
    data: call('denied', 'Bash', MIGRATE, { resolvedBy: 'user', resolvedActor: ADA as Actor, denyMessage: 'Not against the shared database, use the local one' }),
    resolution: 'deny',
    resolvedTs: AT,
  },
  automatic: {
    data: call('automatic', 'Bash', MIGRATE, { resolvedBy: 'plan-readonly', guardReason: 'migrate deploy writes to the database' }),
    resolution: 'deny',
    resolvedTs: AT,
  },
  expired: { data: call('expiredPermission', 'Bash', MIGRATE), resolution: 'expired' },
} satisfies Record<string, AskCase>;

// --- plans -------------------------------------------------------------------

const PLAN = `# Cap the relay's reconnect backoff

## Context
After a 1008 close the relay keeps doubling its delay, so a laptop that wakes up can wait minutes for its session.

## Approach
1. Cap \`nextDelay\` at 30 s in \`web/src/lib/backoff.ts\`.
2. Add equal jitter so open tabs do not reconnect in lockstep.
3. Reset the attempt counter on a clean \`hello\`.

## Tests
Cover the 1008 path with fake timers.

## Risks
A shorter cap means more reconnects during a long outage.`;

const plan = (id: string, extra: Partial<PermissionRequestData> = {}) => call(id, 'ExitPlanMode', { plan: PLAN }, extra);

const COMMENTS: PlanComment[] = [
  { id: 'kubi-c1', quote: 'Cap nextDelay at 30 s', note: 'Make it a constant next to the other timings' },
  { id: 'kubi-c2', quote: 'Cover the 1008 path with fake timers', note: 'And the 1001 one' },
];

export const PLAN_CASES = {
  plan: { data: plan('plan') },
  planFull: { data: plan('planFull') },
  planComments: { data: plan('planComments') },
  planGuest: { data: plan('planGuest'), guest: true },
  planApproved: { data: plan('planApproved', { resolvedBy: 'user' }), resolution: 'allow', resolvedTs: AT, planComments: 2 },
  planKept: { data: plan('planKept', { resolvedBy: 'plan-reply', denyMessage: keepPlanningReason('Skip the jitter, one tab is the normal case') }), resolution: 'deny', resolvedTs: AT },
  planKeptPlain: { data: plan('planKeptPlain', { resolvedBy: 'user', denyMessage: KEEP_PLANNING_MESSAGE }), resolution: 'deny', resolvedTs: AT },
  planDeclined: { data: plan('planDeclined', { resolvedBy: 'plan-reply', denyMessage: declinePlanReason('Just set the cap to 30 seconds, nothing else') }), resolution: 'deny', resolvedTs: AT },
  planExpired: { data: plan('planExpired'), resolution: 'expired' },
} satisfies Record<string, AskCase>;

/** A review in progress lives in the browser's storage; the card reads it as it mounts. */
const seedComments = () => writePlanComments(PLAN_MODE.id, PLAN_CASES.planComments.data.requestId, COMMENTS);

// --- what an island needs around a case --------------------------------------

const store = (c: AskCase) => {
  const seeded = useStore.getState();
  const access = c.guest
    ? {
        ownerProfile: OWNER,
        scope: 'machine',
        caps: { prompt: true, interrupt: false, approvePermissions: false, promptNeedsApproval: false },
      }
    : null;
  return {
    sessions: { ...seeded.sessions, [SESSION.id]: SESSION, [PLAN_MODE.id]: PLAN_MODE },
    ...(c.data.toolName === START_TOOL
      ? { workflows: c.library ? ASK_WORKFLOWS : [], sharedWorkflows: c.library ? ASK_SHARED : [] }
      : {}),
    sessionMachine: { ...seeded.sessionMachine, [SESSION.id]: DEVICE_ID, [PLAN_MODE.id]: DEVICE_ID },
    ...(access
      ? { access, machines: { ...seeded.machines, [DEVICE_ID]: { ...MACHINE_SLICE, view: { ...MACHINE_SLICE.view, access } } } }
      : {}),
  } as unknown as Partial<ReturnType<typeof useStore.getState>>;
};

const stores = new Map<AskCase, ReturnType<typeof store>>();

/** Gives an instance its case's sessions and, for a guest, the grant: by its `ask` arg. */
export const withAskCase =
  (cases: Record<string, AskCase>) => (Story: ComponentType, context?: { args?: { ask?: string } }) => {
    const c = context?.args?.ask ? cases[context.args.ask] : undefined;
    if (!c) return <Story />;
    if (c === PLAN_CASES.planComments) seedComments();
    // Kept, so an override's identity never changes under a rendered island.
    let value = stores.get(c);
    if (!value) stores.set(c, (value = store(c)));
    return (
      <StoreOverrides value={value}>
        <Story />
      </StoreOverrides>
    );
  };

/** The component's props for a case. */
export const askProps = (c: AskCase) => ({
  sessionId: sessionIdOf(c),
  data: c.data,
  resolution: c.resolution,
  resolvedTs: c.resolvedTs,
  planComments: c.planComments,
});
