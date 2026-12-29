import type { WorkflowDef } from '@lines/shared';
import { WorkflowRunModal } from '../../web/src/components/workflow/WorkflowRunModal';
import { withSessionStore } from '../decorators';
import { WORKFLOW_IMPLEMENT } from '../fixtures';

// Model, effort and goal of each step, for one run: opened from a workflow's card and from the header, before
// the first prompt and mid-run. Steps that ran or are running are shown but locked.

/** Its last step only runs a package: no model, effort or goal. */
const WITH_PACKAGE: WorkflowDef = {
  ...WORKFLOW_IMPLEMENT,
  id: 'wf_fixture_package',
  steps: WORKFLOW_IMPLEMENT.steps.map((s, i, all) =>
    i === all.length - 1 ? { ...s, packageTool: { packageId: 'fixture', tool: 'final', mode: 'run' as const } } : s,
  ) as WorkflowDef['steps'],
};

export default {
  component: WorkflowRunModal,
  title: 'Workflow/WorkflowRunModal',
  description: 'The per-step settings of one run. The Single run window shows the same rows.',
  argTypes: {
    opened: { type: 'boolean' },
    workflow: { type: 'object' },
    initialOverrides: { type: 'array' },
    lockedIndices: { type: 'array' },
    confirmLabel: { type: 'string' },
    onConfirm: { action: 'confirmed' },
    onClose: { action: 'closed' },
  },
  args: { opened: true, workflow: WORKFLOW_IMPLEMENT, confirmLabel: 'Apply' },
  decorators: [withSessionStore],
};

export const Untouched = {};
export const OneChanged = { args: { initialOverrides: [null, { reasoningEffort: 'max' }] } };
export const WithGoal = {
  args: {
    initialOverrides: [null, null, { goal: { condition: 'Every server test passes', maxTurns: 10, onMet: 'advance' } }],
  },
};
export const SwitchesProvider = { args: { initialOverrides: [null, { model: 'gpt-6-sol' }] } };
export const MidRun = { args: { lockedIndices: [0, 1] } };
export const PackageStep = { args: { workflow: WITH_PACKAGE } };
