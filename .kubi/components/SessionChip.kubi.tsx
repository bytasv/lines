import { SessionChip } from '../../web/src/components/SessionChip';
import { withSessionStore } from '../decorators';

export default {
  component: SessionChip,
  title: 'Transcript/SessionChip',
  argTypes: {
    sessionId: { type: 'string' },
    fallback: { type: 'string' },
  },
  args: { sessionId: 'kubi-session-running', fallback: 'another session' },
  decorators: [
    withSessionStore,
    (Story: React.ComponentType) => (
      <div style={{ maxWidth: 720, fontSize: 14, lineHeight: 1.55 }}>
        Another session <Story /> has uncommitted changes in <code>server/src/auth.ts</code>.
      </div>
    ),
  ],
};

export const Running = {};
export const NeedsPermission = { args: { sessionId: 'kubi-session-waiting' } };
export const Idle = { args: { sessionId: 'kubi-session-empty' } };
export const Failed = { args: { sessionId: 'kubi-session-failed' } };
export const Unknown = { args: { sessionId: 'kubi-session-gone' } };
