import type { SessionMeta } from '@lines/shared';
import { StudioConceptQuestion } from '../../web/src/components/workflow/WorkflowChoices';
import type { TranscriptItem } from '../../web/src/lib/transcript';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { SESSION_WORKFLOW } from '../fixtures';

// Video Studio's concept pick: the workflow's own choice, not a tool question, shown at the end of the
// transcript once the three pitches are in. The titles are read off the pitches themselves.
const PITCHES = [
  'A. The frozen screen',
  'B. Two terminals',
  'C. Night shift',
].join('\n\n');

const items = [{ kind: 'assistant', key: 'kubi-pitches', blocks: [{ type: 'text', text: PITCHES }] }] as TranscriptItem[];
const studio = (pitch?: string): SessionMeta =>
  ({
    ...SESSION_WORKFLOW,
    id: 'kubi-session-studio',
    status: 'waiting-approval',
    workflow: {
      ...SESSION_WORKFLOW.workflow!,
      def: { ...SESSION_WORKFLOW.workflow!.def!, name: 'Video Studio' },
      packageRun: { pitch },
    },
  }) as SessionMeta;

export default {
  component: StudioConceptQuestion,
  title: 'Workflow/StudioConceptQuestion',
  argTypes: { session: { type: 'object' }, items: { type: 'array' }, ...ASK_SURFACE_ARG_TYPES },
  args: { session: studio('B'), items, approvalInQuestion: true, connected: true },
  decorators: [withSessionStore, withAskSurface(16)],
};

export const Picked = {};
export const NothingPicked = { args: { session: studio() } };
