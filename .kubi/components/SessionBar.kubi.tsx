import type { ComponentType } from 'react';
import { SessionBar } from '../../web/src/components/SessionBar';
import { PLAN_SESSION } from '../asks';
import { withSessionStore } from '../decorators';
import { SESSION_IDLE, SESSION_RUNNING } from '../fixtures';
import { PhoneLayout } from '../mocks/layout';
import { SHELL_ARG_TYPES, withShellState } from '../shellState';

// A phone's bar over an open session: the way back, how it is going, its name and place,
// then its plan, designs and menu. The left corner stays free for the logo (PhoneInboxButton).

const withPhoneWidth = (Story: ComponentType) => (
  <PhoneLayout>
    <div style={{ width: 390, background: 'var(--lines-chrome)' }}>
      <Story />
    </div>
  </PhoneLayout>
);

export default {
  component: SessionBar,
  title: 'Shell/SessionBar',
  argTypes: {
    phone: SHELL_ARG_TYPES.phone,
    sessionId: SHELL_ARG_TYPES.sessionId,
    scheme: SHELL_ARG_TYPES.scheme,
  },
  args: { phone: 'session', sessionId: SESSION_IDLE.id },
  decorators: [withPhoneWidth, withShellState, withSessionStore],
};

export const Idle = {};
export const Running = { args: { sessionId: SESSION_RUNNING.id } };
export const PlanWaiting = { args: { sessionId: PLAN_SESSION.id } };
