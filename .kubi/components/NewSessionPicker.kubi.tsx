import type { ComponentType } from 'react';
import type { SessionMeta, WorkflowDef } from '@lines/shared';
import { NewSessionPicker } from '../../web/src/components/NewSessionPicker';
import { useStore } from '../../web/src/store';
import { withSessionStore } from '../decorators';
import { FIXTURE_PROJECTS, GRACE, MCP_CONNECTIONS, SESSION_EMPTY, SESSION_WORKFLOW } from '../fixtures';

// What an empty session shows before its first prompt: "How do you want to
// start?", the Chat card and the project's recent workflows, Browse all, the
// worktree switch, and the user's MCP connections with things to do. Clicking a
// card attaches that workflow to the session, and the button on it opens its
// steps' settings. The ws mock answers both as the bridge would.

const step = (name: string, model: string, permissionMode = 'default', extra: Record<string, unknown> = {}) => ({
  name,
  promptTemplate: `${name}: {{task}}`,
  model,
  permissionMode,
  autoAdvance: true,
  freshStart: false,
  ...extra,
});

const PBR = SESSION_WORKFLOW.workflow!.def!;

const BUG_HUNT = {
  id: 'wf_fixture_bughunt',
  name: 'Reproduce, fix, verify',
  steps: [
    step('Reproduce', 'claude-sonnet-5-5'),
    step('Fix', 'claude-opus-5-5', 'acceptEdits'),
    step('Verify', 'claude-haiku-5-5'),
  ],
} as unknown as WorkflowDef;

const SHIP = {
  id: 'wf_fixture_ship',
  name: 'Ship a PR',
  steps: [
    step('Context', 'claude-haiku-5-5'),
    step('Plan', 'claude-opus-5-5', 'plan', { autoAdvance: false }),
    step('Implement', 'claude-opus-5-5', 'acceptEdits'),
    step('Review', 'gpt-6-sol', 'default', { freshStart: true }),
    step('Commit', 'claude-haiku-5-5'),
  ],
} as unknown as WorkflowDef;

const DOCS = {
  id: 'wf_fixture_docs',
  name: 'Update the docs',
  steps: [step('Write docs', 'claude-sonnet-5-5', 'acceptEdits')],
} as unknown as WorkflowDef;

const SECURITY = {
  id: 'wf_fixture_security',
  name: 'Security review',
  ownerId: GRACE.userId,
  ownerName: GRACE.name,
  published: true,
  steps: [step('Threat model', 'claude-opus-5-5', 'plan'), step('Audit', 'gpt-6-sol')],
} as unknown as WorkflowDef;

const WORKFLOWS = [PBR, BUG_HUNT, SHIP, DOCS];
const SHARED = [SECURITY];

const fresh = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta => ({
  ...SESSION_EMPTY,
  id,
  // Unstarted: the sidebar leaves it out until its first prompt.
  nameAuto: true,
  createdAt: Date.now(),
  ...patch,
});

const PICKER = fresh('kubi-session-picker');
const PICKED = fresh('kubi-session-picker-picked', {
  workflow: {
    workflowId: SHIP.id,
    stepIndex: 0,
    stepStatuses: SHIP.steps.map(() => 'pending'),
    started: false,
    def: SHIP,
  } as SessionMeta['workflow'],
});
const CHANGED = fresh('kubi-session-picker-changed', {
  workflow: { ...PICKED.workflow!, stepOverrides: [null, { reasoningEffort: 'max' }, { goal: { condition: 'Every server test passes', maxTurns: 10, onMet: 'advance' } }] },
});
const WORKTREE = fresh('kubi-session-picker-worktree', { cwd: FIXTURE_PROJECTS[0].worktrees![0].path });

// The picker reads its selection from the session it is given, and the app hands
// it the store's copy; seed these sessions in the store so a click shows up.
useStore.setState((s) => ({
  sessions: { ...s.sessions, ...Object.fromEntries([PICKER, PICKED, CHANGED, WORKTREE].map((x) => [x.id, x])) },
}));

/** Reads the session from the store by id, as SessionView does, falling back to the arg. */
function LivePicker({ session }: { session: SessionMeta }) {
  const live = useStore((s) => s.sessions[session.id]);
  return <NewSessionPicker session={live ?? session} onEditWorkflows={() => {}} onManageConnections={() => {}} />;
}

/**
 * SessionView's main column: the picker scrolls inside a flex column. A captured
 * page sizes it with `--kubi-main-width` and `--kubi-picker-height`, a design with
 * the `paneHeight` arg (103 leaves the heading alone).
 */
const withPickerPane = (Story: ComponentType, context?: { args?: { paneHeight?: number } }) => (
  <div
    style={{
      width: 'var(--kubi-main-width, 1000px)',
      height: context?.args?.paneHeight ?? 'var(--kubi-picker-height, 560px)',
      display: 'flex',
      flexDirection: 'column',
      minHeight: 0,
    }}
  >
    <Story />
  </div>
);

export default {
  component: NewSessionPicker,
  title: 'Session/NewSessionPicker',
  group: 'Session',
  argTypes: {
    session: { type: 'object' },
    paneHeight: { type: 'number' },
  },
  args: { session: PICKER },
  render: (args: { session: SessionMeta }) => <LivePicker session={args.session} />,
  parameters: {
    store: { workflows: WORKFLOWS, sharedWorkflows: SHARED, mcpConnections: MCP_CONNECTIONS },
  },
  decorators: [withPickerPane, withSessionStore],
};

export const Default = {};

export const WorkflowPicked = { args: { session: PICKED } };

/** Two steps changed for this run: the card says so, and its button opens them. */
export const StepsChanged = { args: { session: CHANGED } };

export const InWorktree = { args: { session: WORKTREE } };

export const NoWorkflows = {
  parameters: { store: { workflows: [], sharedWorkflows: [], mcpConnections: MCP_CONNECTIONS } },
};

export const NoConnections = {
  parameters: { store: { workflows: WORKFLOWS, sharedWorkflows: SHARED, mcpConnections: [] } },
};
