import type { ComponentType } from 'react';
import { SessionTabs } from '../../web/src/components/SessionTabs';
import { withAskState } from '../askState';
import { withSessionStore } from '../decorators';
import {
  SESSION_CODEX,
  SESSION_FAILED,
  SESSION_IDLE,
  SESSION_OTHER_PROJECT,
  SESSION_QUEUED,
  SESSION_RUNNING,
  SESSION_STEERING,
  SESSION_WAITING,
} from '../fixtures';
import { OwnStore } from '../ownStore';

// The desktop shell's header: the session tab strip over the session card, the
// tabs sitting on its bottom edge and opening into the card (App.tsx). It runs
// across the main area only — the rail and the projects panel take the full
// height beside it — and fills the width it is given.

/** The strip's box: App.tsx's 54px tab bar in the shell's own colour, as wide as the main area it sits over. */
const withTabBar = (Story: ComponentType) => (
  <div style={{ height: 54, display: 'flex', flexDirection: 'column', background: 'var(--lines-chrome)' }}>
    <Story />
  </div>
);

/** The Lines project's groups, with the fixture sessions parked in each. */
const GROUPS = [
  { group: { id: 'tabs-reconnect', name: 'Reconnect', color: 'violet' as const }, sessions: [SESSION_IDLE, SESSION_RUNNING, SESSION_QUEUED] },
  { group: { id: 'tabs-release', name: 'Release', color: 'teal' as const }, sessions: [SESSION_FAILED, SESSION_CODEX] },
  { group: { id: 'tabs-later', name: 'Later', color: 'orange' as const }, sessions: [SESSION_STEERING] },
];

/** Which session is on screen: one in a group, or a loose one. `folded` is the first with two groups folded. */
type Grouped = 'open' | 'rest' | 'folded';

function groupedStore(state: Grouped) {
  const grouped = GROUPS.flatMap(({ group, sessions }) => sessions.map((s) => ({ ...s, groupId: group.id })));
  const all = [SESSION_WAITING, ...grouped, SESSION_OTHER_PROJECT];
  return {
    sessions: Object.fromEntries(all.map((s) => [s.id, s])),
    sessionGroups: { [SESSION_IDLE.cwd]: GROUPS.map(({ group }) => group) },
    sessionTabs: all.map(({ id }) => ({ id })),
    foldedTabGroups: state === 'folded' ? ['tabs-reconnect', 'tabs-release'] : ['tabs-later'],
    selectedSessionId: state === 'rest' ? SESSION_WAITING.id : SESSION_RUNNING.id,
    activeFileTab: null,
    activeAssetTab: null,
  };
}

/** Session groups in the strip, by an arg: a canvas instance gets no parameters (askState.tsx). It works, on a store of its own. */
const withGroups = (Story: ComponentType, context?: { args?: { groups?: Grouped } }) => {
  const groups = context?.args?.groups;
  if (!groups) return <Story />;
  return (
    <OwnStore key={groups} start={() => groupedStore(groups)}>
      <Story />
    </OwnStore>
  );
};

export default {
  component: SessionTabs,
  title: 'Shell/SessionTabs',
  argTypes: {
    askState: { control: 'select', options: [undefined, 'pending', 'answered', 'release', 'plan'] },
    groups: { control: 'select', options: [undefined, 'open', 'rest', 'folded'] },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  decorators: [withTabBar, withGroups, withAskState, withSessionStore],
};

/** Three seeded sessions open, the idle one active (a preview only: a parameter, not an arg). */
export const ThreeTabs = {
  parameters: {
    store: {
      activeFileTab: null,
      selectedSessionId: SESSION_IDLE.id,
      sessionTabs: [{ id: SESSION_IDLE.id }, { id: SESSION_WAITING.id }, { id: SESSION_RUNNING.id }],
    },
  },
};
/** The sidebar's groups in the strip, with a session of the first on screen and the last one folded. */
export const Groups = { args: { groups: 'open' } };
/** The same, with a loose tab on screen: every group is a groove in its own tint. */
export const GroupsAtRest = { args: { groups: 'rest' } };
/** Folded: the session on screen keeps its tab, the rest are a count. */
export const GroupsFolded = { args: { groups: 'folded' } };
/** The real speech-install session (see asks.ts) as the first, active tab, waiting on its questions. */
export const AskPending = { args: { askState: 'pending' } };
/** The same session after the answers, running again. */
export const AskAnswered = { args: { askState: 'answered' } };
/** The same session stopped on its release permission. */
export const Release = { args: { askState: 'release' } };
/** The Q&A design session waiting on its plan. */
export const Plan = { args: { askState: 'plan' } };
