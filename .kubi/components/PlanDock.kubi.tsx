import type { QuickReply } from '@lines/shared';
import { PlanDock } from '../../web/src/components/PlanPane';
import type { SessionPlan } from '../../web/src/lib/sessionPlans';
import { PLAN_SESSION } from '../asks';
import { withSessionStore } from '../decorators';
import { PhoneLayout } from '../mocks/layout';
import { StoreOverrides } from '../mocks/store';
import { SHORT_PLAN } from '../quick';

interface Args {
  sessionId: string;
  title: string;
  /** Its short version, shown with Quick view on. */
  quick?: QuickReply;
}

const QUICK_VIEW = { quickView: true };

function Dock({ sessionId, title, quick }: Args) {
  const plan: SessionPlan = {
    requestId: 'perm_fx_plan_dock',
    title,
    text: `# ${title}`,
    state: 'waiting',
    pending: true,
    approvable: true,
    quick,
    data: { requestId: 'perm_fx_plan_dock', toolName: 'ExitPlanMode', input: { plan: `# ${title}` } },
  };
  return (
    <PhoneLayout>
      <div style={{ width: 390, display: 'flex', flexDirection: 'column' }}>
        {quick ? (
          <StoreOverrides value={QUICK_VIEW}>
            <PlanDock sessionId={sessionId} plan={plan} events={[]} />
          </StoreOverrides>
        ) : (
          <PlanDock sessionId={sessionId} plan={plan} events={[]} />
        )}
      </div>
    </PhoneLayout>
  );
}

// A plan that waits, above a phone's composer: its title, the way to all of it, and Approve.
export default {
  component: PlanDock,
  render: (args: Args) => <Dock {...args} />,
  title: 'Transcript/PlanDock',
  argTypes: {
    sessionId: { type: 'string' },
    title: { type: 'string' },
    quick: { type: 'object' },
  },
  args: { sessionId: PLAN_SESSION.id, title: 'Cap relay reconnect backoff' },
  decorators: [withSessionStore],
};

export const Waiting = {};
export const KeyFacts = { args: { title: 'Grey gradients across the app’s main surfaces', quick: SHORT_PLAN } };
