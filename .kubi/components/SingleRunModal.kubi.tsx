import { SingleRunModal } from '../../web/src/components/workflow/SingleRunModal';
import { withSessionStore } from '../decorators';
import { SESSION_WORKFLOW, WORKFLOW_IMPLEMENT } from '../fixtures';

// Everything one launch uses, from a ⌘-click on the sidebar's new-session button: the workflow
// or none, models and effort, permission mode, worktree. Nothing here is kept as a default.

const WORKFLOWS = [WORKFLOW_IMPLEMENT, SESSION_WORKFLOW.workflow!.def!];

interface Args {
  /** Empty: a bare session. */
  initialWorkflowId: string;
  worktree: boolean;
}

export default {
  component: SingleRunModal,
  render: (args: Args) => (
    <SingleRunModal
      key={args.initialWorkflowId}
      {...args}
      workflows={WORKFLOWS}
      ownWorkflows={[]}
      foreignWorkflows={[]}
      resolveWorkflow={(id) => WORKFLOWS.find((w) => w.id === id)}
      defaults={{ model: 'claude-opus-5-5', permissionMode: 'auto' }}
      onConfirm={() => {}}
      onClose={() => {}}
    />
  ),
  title: 'Workflow/SingleRunModal',
  argTypes: {
    initialWorkflowId: { control: 'select', options: ['', ...WORKFLOWS.map((w) => w.id)] },
    worktree: { type: 'boolean' },
  },
  args: { initialWorkflowId: WORKFLOW_IMPLEMENT.id, worktree: false },
  decorators: [withSessionStore],
};

export const Workflow = {};
export const Bare = { args: { initialWorkflowId: '' } };
