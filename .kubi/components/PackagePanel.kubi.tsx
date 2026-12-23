import type { SessionMeta, WorkflowDef, WorkflowPackage, WorkflowState } from '@lines/shared';
import { PackagePanel } from '../../web/src/components/workflow/PackagePanel';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { SESSION_WORKFLOW } from '../fixtures';

/**
 * What a workflow with packages asks for around a run: its inputs before the
 * run starts (Video Studio's formats and length), and its OK to run a package's
 * own program on the machine.
 */
const DIGEST = '7c1e0b06c9f7abae8a7ba2d910d031fa1fe0d8e2b6f4a9c3517e80d2f6b9a4c1';
const pack = (extra: Partial<WorkflowPackage>): WorkflowPackage => ({
  // STUDIO_ID, spelled out: a canvas instance gets its args as plain data.
  id: 'lines-video-studio',
  ownerId: 'lines',
  version: '1.4.0',
  digest: DIGEST,
  tools: [],
  files: {},
  ...extra,
});

const STUDIO = pack({
  inputs: [{ name: 'formats', label: 'Video formats', options: ['landscape', 'vertical', 'square'], initial: ['landscape'] }],
});
const REPORT = pack({
  id: 'weekly-report',
  ownerId: 'user_ada',
  inputs: [
    { name: 'repo', label: 'Repository', initial: ['lines'] },
    { name: 'sections', label: 'What should the report cover?', options: ['Merged PRs', 'Open bugs', 'Spend'], initial: ['Merged PRs', 'Spend'] },
  ],
});

const run = (def: Partial<WorkflowDef>, state: Partial<WorkflowState>): { session: SessionMeta; workflow: WorkflowDef } => {
  const workflow = { ...SESSION_WORKFLOW.workflow!.def!, ...def } as WorkflowDef;
  return {
    workflow,
    session: {
      ...SESSION_WORKFLOW,
      id: 'kubi-session-packages',
      status: 'idle',
      workflow: { ...SESSION_WORKFLOW.workflow!, stepIndex: 0, stepStatuses: ['pending', 'pending', 'pending'], ...state, def: workflow },
    },
  };
};

export default {
  component: PackagePanel,
  title: 'Workflow/PackagePanel',
  argTypes: { session: { type: 'object' }, workflow: { type: 'object' }, ...ASK_SURFACE_ARG_TYPES },
  args: run({ name: 'Video Studio', packages: [STUDIO] }, { started: false }),
  decorators: [withSessionStore, withAskSurface(0)],
};

export const VideoFormats = {};
export const RunSettings = { args: run({ name: 'Weekly report', packages: [REPORT] }, { started: false }) };
export const RunOnThisMachine = {
  args: run(
    { name: 'Weekly report', packages: [REPORT] },
    { packageRun: { nativeRequest: { digest: DIGEST, tool: 'collect', token: 'kubi', entry: 'bin/collect.mjs' } } },
  ),
};
