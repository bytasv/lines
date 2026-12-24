import type { ComponentType } from 'react';
import { Sidebar } from '../../web/src/components/Sidebar';
import { withAskState } from '../askState';
import { withSessionStore, withSidebarColumn } from '../decorators';
import { FIXTURE_PROJECTS, SESSION_WORKFLOW } from '../fixtures';

// The projects panel: new-session controls, the active project's sessions
// (sorted by urgency), the archived group, and the workflow/recipe libraries. It
// reads the seeded store — the Lines project, the idle session selected. On a
// phone it is the drawer; on a desktop it is the panel beside the machine rail.

/**
 * `withSidebarColumn` (a bordered 280px column), or, with the `sidebarColumn: 'panel'`
 * arg, the desktop shell's panel: the same 280px with no border of its own (the gap
 * and the card edge separate it there), as tall as the `shellHeight` arg. Args, not
 * parameters: a canvas instance gets args only (see askState.tsx).
 */
const withSidebarBox = (
  Story: ComponentType,
  context?: { args?: { sidebarColumn?: 'panel'; shellHeight?: number } },
) =>
  context?.args?.sidebarColumn === 'panel' ? (
    <div
      style={{
        width: 280,
        height: context.args.shellHeight ?? 800,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--lines-chrome)',
      }}
    >
      <Story />
    </div>
  ) : (
    withSidebarColumn(Story)
  );

export default {
  component: Sidebar,
  title: 'Shell/Sidebar',
  argTypes: {
    onEditWorkflows: { action: 'editWorkflows' },
    onBrowseRecipes: { action: 'browseRecipes' },
    onNavigate: { action: 'navigated' },
    askState: { control: 'select', options: [undefined, 'pending', 'answered', 'release', 'plan'] },
    sidebarColumn: { control: 'select', options: [undefined, 'panel'] },
    shellHeight: { type: 'number' },
  },
  decorators: [withSidebarBox, withAskState, withSessionStore],
};

export const Sessions = {};
export const WorkflowRunSelected = {
  parameters: { store: { selectedSessionId: SESSION_WORKFLOW.id } },
};
export const OtherProject = {
  parameters: { store: { activeProject: FIXTURE_PROJECTS[1].path, selectedSessionId: 'kubi-session-other-project' } },
};
// Sidebar search open on "All sessions": the scope switcher under the field.
export const Searching = {
  parameters: {
    store: {
      sidebarSearch: { query: 'reconnect', scope: 'all', results: null, resultsFor: '', loading: false, error: null },
    },
  },
};
export const EmptyProject = {
  parameters: { store: { activeProject: FIXTURE_PROJECTS[2].path, selectedSessionId: null } },
};
// The real speech-install session (see asks.ts) selected: waiting on its questions, then running.
// As the desktop shell's panel, beside the machine rail, in a 1530px window.
export const AskPending = { args: { askState: 'pending', sidebarColumn: 'panel', shellHeight: 1530 } };
export const AskAnswered = { args: { askState: 'answered', sidebarColumn: 'panel', shellHeight: 1530 } };
// The same session stopped on its release permission; the Q&A design session waiting on its plan.
export const Release = { args: { askState: 'release', sidebarColumn: 'panel', shellHeight: 1100 } };
export const Plan = { args: { askState: 'plan', sidebarColumn: 'panel', shellHeight: 1100 } };
