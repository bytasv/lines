import { useEffect, useState } from 'react';
import type { WorkflowDef } from '@lines/shared';
import { WorkflowCards } from '../../web/src/components/WorkflowCards';
import { withComposerColumn, withSessionStore } from '../decorators';
import { SESSION_WORKFLOW, WORKFLOW_IMPLEMENT } from '../fixtures';

// How a session starts: the Chat card beside the workflows worth offering first, or
// every workflow with a search. It holds no choice of its own, so a click is answered here.

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;

const CONTINUE: WorkflowDef = {
  id: 'wf_fixture_continue',
  name: 'Implement (continue)',
  steps: WORKFLOW_IMPLEMENT.steps.slice(2, 5),
};
const WORKFLOWS: WorkflowDef[] = [WORKFLOW_IMPLEMENT, CONTINUE, SESSION_WORKFLOW.workflow!.def!];
const LAST_RUN = new Map(WORKFLOWS.map((w, i) => [w.id, Date.now() - [3 * MINUTE, 2 * DAY, 9 * DAY][i]!]));

interface Args {
  /** Null: Chat. */
  selectedId: string | null;
  browsing: boolean;
  label: string;
  chatNote: string;
  /** The button for the steps' settings, as on the new-session view. */
  settings: boolean;
  /** Steps of the selected workflow this run has changed. */
  changed: number;
}

function Interactive({ selectedId, browsing, settings, ...args }: Args) {
  const [picked, setPicked] = useState(selectedId);
  const [all, setAll] = useState(browsing);
  useEffect(() => setPicked(selectedId), [selectedId]);
  useEffect(() => setAll(browsing), [browsing]);
  return (
    <WorkflowCards
      {...args}
      own={WORKFLOWS}
      foreign={[]}
      shown={WORKFLOWS}
      lastRun={LAST_RUN}
      selectedId={picked}
      browsing={all}
      onBrowsing={setAll}
      onChat={() => setPicked(null)}
      onPick={(_, def) => setPicked(def.id)}
      onSettings={settings ? () => {} : undefined}
    />
  );
}

export default {
  component: WorkflowCards,
  render: (args: Args) => <Interactive {...args} />,
  title: 'Session/WorkflowCards',
  description: 'The workflow cards of the new-session view, and of the card that offers a new session from a chat.',
  argTypes: {
    selectedId: { control: 'select', options: [null, ...WORKFLOWS.map((w) => w.id)] },
    browsing: { type: 'boolean' },
    label: { type: 'string' },
    chatNote: { type: 'string' },
    settings: { type: 'boolean' },
    changed: { type: 'number' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { selectedId: null, browsing: false, settings: true, changed: 0, label: 'Workflows', chatNote: 'Use composer settings' },
  decorators: [withComposerColumn, withSessionStore],
};

export const Chat = {};
export const Picked = { args: { selectedId: WORKFLOW_IMPLEMENT.id } };
export const Changed = { args: { selectedId: WORKFLOW_IMPLEMENT.id, changed: 2 } };
/** On the card that offers a new session from a chat. */
export const StartWith = { args: { settings: false, label: 'Start with', chatNote: 'Same settings' } };
export const BrowsingAll = { args: { browsing: true } };
