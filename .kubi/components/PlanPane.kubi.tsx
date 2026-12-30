import type { QuickReply, SessionMeta } from '@lines/shared';
import { PlanPane } from '../../web/src/components/PlanPane';
import type { PlanState, SessionPlan } from '../../web/src/lib/sessionPlans';
import { PLAN_SESSION } from '../asks';
import { withSessionStore } from '../decorators';
import { StoreOverrides } from '../mocks/store';
import { LONG_PLAN, SHORT_PLAN } from '../quick';

interface Args {
  session: SessionMeta;
  /** The plan's markdown; its first line is its title. */
  text: string;
  state: PlanState;
  /** Its short version, which the pane shows with Quick view on. */
  quick?: QuickReply;
  /** The pane's height in the island, which it fills in the app. */
  height: number;
}

const QUICK_VIEW = { quickView: true };

function Pane({ session, text, state, quick, height }: Args) {
  const plan: SessionPlan = {
    requestId: 'perm_fx_plan_pane',
    title: text.split('\n')[0].replace(/^#+\s*/, ''),
    text,
    state,
    pending: state === 'waiting',
    approvable: state === 'waiting',
    quick,
    data: { requestId: 'perm_fx_plan_pane', toolName: 'ExitPlanMode', input: { plan: text } },
  };
  const pane = (
    <div style={{ display: 'flex', height }}>
      <PlanPane session={session} plans={[plan]} onClose={() => {}} />
    </div>
  );
  return quick ? <StoreOverrides value={QUICK_VIEW}>{pane}</StoreOverrides> : pane;
}

// The plan beside the chat: its switch and versions, its text, and its approval under it.
export default {
  component: PlanPane,
  render: (args: Args) => <Pane {...args} />,
  title: 'Transcript/PlanPane',
  argTypes: {
    session: { type: 'object' },
    text: { type: 'string' },
    state: { control: 'select', options: ['waiting', 'approved', 'replaced', 'declined'] },
    quick: { type: 'object' },
    height: { type: 'number' },
  },
  args: {
    session: PLAN_SESSION,
    text:
      '# Cap relay reconnect backoff\n\n1. Cap `nextDelay` at 30 s in `web/src/lib/backoff.ts`.\n2. Add equal jitter so tabs do not reconnect in lockstep.\n3. Reset the attempt counter on a clean close.',
    state: 'waiting',
    height: 560,
  },
  decorators: [withSessionStore],
};

export const Waiting = {};
export const Approved = { args: { state: 'approved' } };
export const FactSheet = { args: { text: LONG_PLAN, quick: SHORT_PLAN, height: 500 } };
