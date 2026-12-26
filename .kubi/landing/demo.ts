import { DEFAULT_MODELS, type SessionMeta, type TranscriptEvent } from '@lines/shared';
import { useStore } from '../../web/src/store';
import { DEVICE_ID, DEVICE_MINI, MACHINE_SLICE, SESSION_IDLE } from '../fixtures';

// The landing page's example: one afternoon on Juno, a made-up team calendar. Claude
// redesigns the onboarding on the canvas, Codex builds it, and other sessions run beside
// it on two machines. Names, paths and figures are invented; the words the app itself
// says around them (labels, markers, buttons) are the app's own.

type State = ReturnType<typeof useStore.getState>;

const NOW = Date.now();
const MINUTE = 60_000;
const HOME = '/Users/sam/code';
const WEB = `${HOME}/juno-web`;
const API = `${HOME}/juno-api`;
const MOBILE = `${HOME}/juno-mobile`;
const PROJECTS = [{ path: WEB }, { path: API }, { path: MOBILE }];

const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5-6';
const SOL = 'gpt-6.2-sol';
const ASTRA = 'gpt-6.3-astra';

// --- sessions ------------------------------------------------------------------

function session(
  id: string,
  name: string,
  cwd: string,
  model: string,
  status: SessionMeta['status'],
  minutes: number,
  extra: Partial<SessionMeta> = {},
): SessionMeta {
  const claude = model.startsWith('claude');
  return {
    ...SESSION_IDLE,
    id: `landing-${id}`,
    name,
    cwd,
    model,
    status,
    createdAt: NOW - (minutes + 40) * MINUTE,
    updatedAt: NOW - minutes * MINUTE,
    turnStartedAt: status === 'running' ? NOW - 48_000 : undefined,
    totalCostUsd: 0.84,
    lastCostUsd: 0.31,
    ...(claude ? {} : { claudeSessionId: undefined, codexThreadId: `landing-thread-${id}`, contextSummary: undefined }),
    ...extra,
  };
}

const ONBOARDING = session('onboarding', 'Redesign onboarding', WEB, OPUS, 'done', 1);
const SAFARI = session('safari', 'Fix calendar drag in Safari', WEB, SOL, 'running', 0);
const BILLING = session('billing', 'Review the billing diff', WEB, SONNET, 'done', 12);
const WEEK = session('week', 'Speed up the week view', WEB, SOL, 'done', 55);
const INVITES = session('invites', 'Rate limit team invites', API, ASTRA, 'running', 0);
const DRAFTS = session('drafts', 'Keep drafts offline', MOBILE, SONNET, 'running', 0);
const POSTGRES = session('postgres', 'Move sessions to Postgres', API, OPUS, 'waiting-permission', 2, {
  pendingPermissionTool: 'Bash',
});

/** Where each runs: most on the laptop, the migration on the mini. */
const ON_MINI = new Set([POSTGRES.id]);

// --- what was said ---------------------------------------------------------------

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown) =>
  ({ seq: ++seq, ts: NOW - 30 * MINUTE + seq * 5_000, kind, data }) as TranscriptEvent;
const init = (model: string) => ev('sdk', { type: 'system', subtype: 'init', model });
const asks = (text: string) => ev('user', { text });
const says = (...content: unknown[]) => ev('sdk', { type: 'assistant', message: { content } });
const text = (value: string) => ({ type: 'text', text: value });
const call = (id: string, name: string, input: Record<string, unknown>) => ({
  type: 'tool_use',
  id: `toolu_landing_${id}`,
  name,
  input,
});
const gives = (...pairs: [id: string, content: string][]) =>
  ev('sdk', {
    type: 'user',
    message: {
      content: pairs.map(([id, content]) => ({ type: 'tool_result', tool_use_id: `toolu_landing_${id}`, content })),
    },
  });
const ends = (usd: number, seconds: number) =>
  ev('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: seconds * 1000, total_cost_usd: usd });

const ASKED = [init(OPUS), asks('Redesign our onboarding. People drop off at the second step.')];

const DREW = [
  ...ASKED,
  says(
    text('Reading the onboarding flow and where people leave it.'),
    call('flow', 'Read', { file_path: 'src/onboarding/Flow.tsx' }),
    call('two', 'Read', { file_path: 'src/onboarding/StepTwo.tsx' }),
    call('events', 'Grep', { pattern: 'onboarding_step', path: 'src' }),
  ),
  gives(['flow', 'export function Flow() { … }'], ['two', 'export function StepTwo() { … }'], ['events', 'src/analytics.ts:41']),
  says(text('Checking which components the app already has.'), call('list', 'mcp__lines__list_components', {})),
  gives(['list', '38 live components']),
  says(
    text('Drawing three directions with them on the canvas.'),
    call('draw', 'mcp__lines__render_design', {
      frames: [{ name: 'One question' }, { name: 'Checklist' }, { name: 'Templates' }],
    }),
  ),
  gives(['draw', 'Drawn in Kubi: 3 frames.']),
  says(
    text(
      'Step two asks for six things at once. Three ways out, all made from your own components:\n\n' +
        '1. **One question** asks only what the calendar needs to open.\n' +
        '2. **Checklist** opens the calendar right away and keeps setup under it.\n' +
        '3. **Templates** starts from a week that is already filled in.\n\n' +
        'I would pick the checklist. Nothing stands between people and their calendar.',
    ),
  ),
  ends(0.31, 74),
];

const PICKED = [
  ...DREW,
  asks('Checklist. Drop the photo step.'),
  says(
    text('Taking the photo step off the checklist.'),
    call('redraw', 'mcp__lines__render_design', { frames: [{ name: 'Checklist' }] }),
  ),
  gives(['redraw', 'Drawn in Kubi: 1 frame.']),
  says(text('Done. Two things are left to do, and the week stays in view above them.')),
  ends(0.09, 21),
];

/** The same session, handed from Claude to Codex for the build. */
const BUILT = [
  init(OPUS),
  asks('Checklist it is. Codex can build it.'),
  ev('provider-switch', { from: OPUS, to: SOL, summarized: true }),
  asks('You are picking up a session from another agent. The approved design is the checklist.'),
  asks('Build the checklist from the approved design.'),
  says(
    text('Replacing step two with the checklist.'),
    call('edit', 'Edit', {
      file_path: 'src/onboarding/Flow.tsx',
      old_string: '  return <StepTwo onNext={next} />;',
      new_string: '  return (\n    <>\n      <Week events={events} />\n      <Checklist tasks={tasks} />\n    </>\n  );',
    }),
    call('new', 'Write', {
      file_path: 'src/onboarding/Checklist.tsx',
      content: 'export function Checklist({ tasks }: Props) {\n  return tasks.map((task) => <Task key={task.id} {...task} />);\n}\n',
    }),
  ),
  gives(['edit', 'Updated.'], ['new', 'Created.']),
  says(text('Running the onboarding tests.'), call('test', 'Bash', { command: 'npm test -- onboarding', description: 'Run the onboarding tests' })),
  gives(['test', '14 passed']),
  says(text('The checklist is in and step two is gone. All 14 onboarding tests pass.')),
  ends(0.42, 186),
];

const MIGRATES = [
  init(OPUS),
  asks('Move session storage to Postgres, then migrate staging.'),
  says(
    text('Writing the schema and moving the queries over.'),
    call('schema', 'Edit', { file_path: 'prisma/schema.prisma', old_string: '', new_string: 'model Session {\n  id String @id\n}\n' }),
    call('queries', 'Edit', { file_path: 'src/sessions.ts', old_string: 'redis.get(key)', new_string: 'db.session.findUnique({ where: { id } })' }),
  ),
  gives(['schema', 'Updated.'], ['queries', 'Updated.']),
  says(
    text('The code is ready. Staging still needs its migration.'),
    call('migrate', 'Bash', { command: 'npx prisma migrate deploy', description: 'Apply the migration to staging' }),
  ),
  ev('permission', {
    requestId: 'perm_landing_migrate',
    toolName: 'Bash',
    input: { command: 'npx prisma migrate deploy', description: 'Apply the migration to staging' },
    guardReason: 'Writes to the database',
  }),
];

const REPRODUCES = [
  init(SOL),
  asks('Dragging an event jumps a day in Safari.'),
  says(text('Reproducing the jump with a recorded touch trace.'), call('trace', 'Bash', { command: 'npm run trace -- drag-safari', description: 'Replay the Safari drag' })),
  gives(['trace', 'day +1 at frame 14']),
  says(text('Safari reports the pointer in page pixels. Converting it before the snap.'), call('snap', 'Edit', { file_path: 'src/calendar/drag.ts', old_string: 'e.pageX', new_string: 'toGrid(e.clientX)' })),
];

const LIMITS = [
  init(ASTRA),
  asks('Limit team invites to 20 a day per workspace.'),
  says(text('Adding the limit to the invite route.'), call('limit', 'Edit', { file_path: 'src/routes/invites.ts', old_string: 'await send(invite)', new_string: 'await limit(workspace.id)\nawait send(invite)' })),
  gives(['limit', 'Updated.']),
  says(text('Covering the daily window with tests.'), call('cover', 'Bash', { command: 'npm test -- invites', description: 'Run the invite tests' })),
];

const REVIEWS = [
  init(SONNET),
  asks('Review the billing diff before I merge it.'),
  says(text('Reading the diff and the code around it.'), call('diff', 'Bash', { command: 'git diff main...billing', description: 'Read the billing diff' })),
  gives(['diff', '6 files changed']),
  says(text('One thing to fix: a refund on the last day of the month is counted twice. The rest is fine to merge.')),
  ends(0.12, 38),
];

const WAITING_TO_START = [init(SONNET), asks('Keep unsent drafts when the phone goes offline.')];

/** What a picture shows: a session, and how far it has got. */
export type Scene = 'asked' | 'drew' | 'picked' | 'built' | 'migrates' | 'safari' | 'invites' | 'billing';

const SCENES: Record<Scene, [SessionMeta, TranscriptEvent[]]> = {
  asked: [{ ...ONBOARDING, status: 'running', turnStartedAt: NOW - 9_000 }, ASKED],
  drew: [ONBOARDING, DREW],
  picked: [ONBOARDING, PICKED],
  built: [
    { ...ONBOARDING, model: SOL, claudeSessionId: undefined, codexThreadId: 'landing-thread-build', contextSummary: undefined },
    BUILT,
  ],
  migrates: [POSTGRES, MIGRATES],
  safari: [SAFARI, REPRODUCES],
  invites: [INVITES, LIMITS],
  billing: [BILLING, REVIEWS],
};

const TRANSCRIPTS: Record<string, TranscriptEvent[]> = {
  [SAFARI.id]: REPRODUCES,
  [INVITES.id]: LIMITS,
  [BILLING.id]: REVIEWS,
  [POSTGRES.id]: MIGRATES,
  [WEEK.id]: REVIEWS,
  [DRAFTS.id]: WAITING_TO_START,
};

const TABS = [ONBOARDING, SAFARI, POSTGRES].map((s) => ({ id: s.id }));

const nothing = () => {};
/** What the shell and its parts do by themselves as they come up: a picture leaves the canvas's store alone. */
const UNTOUCHED = {
  selectSession: nothing,
  openSessionTab: nothing,
  setActiveProject: nothing,
  setPhoneView: nothing,
  noteSessionTabLabels: nothing,
} as unknown as Partial<State>;

const built = new Map<string, Partial<State>>();

/** The store one picture reads. Built once per scene, after the decorators' import has seeded the app's own. */
export function sceneStore(scene: Scene, phoneView?: State['phoneView']): Partial<State> {
  const key = `${scene} ${phoneView ?? ''}`;
  const known = built.get(key);
  if (known) return known;
  const [selected, events] = SCENES[scene];
  const sessions = [ONBOARDING, SAFARI, BILLING, WEEK, INVITES, DRAFTS, POSTGRES].map((s) =>
    s.id === selected.id ? selected : s,
  );
  const byId = <T,>(value: (s: SessionMeta) => T) => Object.fromEntries(sessions.map((s) => [s.id, value(s)]));
  // On a phone the machine being looked at is the one the session runs on.
  const machine = phoneView && ON_MINI.has(selected.id) ? DEVICE_MINI : DEVICE_ID;
  const view = { ...MACHINE_SLICE.view, projects: PROJECTS, models: DEFAULT_MODELS };
  const store = {
    ...UNTOUCHED,
    models: DEFAULT_MODELS,
    sessions: byId((s) => s),
    transcripts: { ...TRANSCRIPTS, [ONBOARDING.id]: DREW, [selected.id]: events },
    transcriptLoaded: byId(() => true),
    sessionMachine: byId((s) => (ON_MINI.has(s.id) ? DEVICE_MINI : DEVICE_ID)),
    primaryDeviceId: machine,
    machines: {
      [DEVICE_ID]: { ...MACHINE_SLICE, view },
      [DEVICE_MINI]: { ...MACHINE_SLICE, deviceId: DEVICE_MINI, local: false, view },
    },
    projects: PROJECTS,
    projectKeys: {},
    recentDirs: [],
    activeProject: selected.cwd,
    activeFileTab: null,
    selectedSessionId: selected.id,
    sessionTabs: TABS.some((t) => t.id === selected.id) ? TABS : [{ id: selected.id }, ...TABS],
    presence: {},
    queuedPrompts: [],
    ...(phoneView ? { phoneView, phoneLetGo: null, phoneOpening: null } : {}),
  } as unknown as Partial<State>;
  built.set(key, store);
  return store;
}

export const sceneSession = (scene: Scene) => SCENES[scene][0];
export const sceneEvents = (scene: Scene) => SCENES[scene][1];
