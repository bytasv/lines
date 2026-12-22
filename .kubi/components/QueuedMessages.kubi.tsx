import { QueuedMessages } from '../../web/src/components/QueuedMessages';
import { withComposerColumn, withSessionStore } from '../decorators';
import { SESSION_QUEUE_LONG, SESSION_QUEUE_PAUSED, SESSION_QUEUED } from '../fixtures';

export default {
  component: QueuedMessages,
  title: 'Composer/QueuedMessages',
  argTypes: {
    session: { type: 'object' },
  },
  args: {
    session: SESSION_QUEUED,
  },
  decorators: [withComposerColumn, withSessionStore],
};

export const WhileRunning = {};
export const Paused = { args: { session: SESSION_QUEUE_PAUSED } };
/** Five or more start folded; click the header to open. */
export const Long = { args: { session: SESSION_QUEUE_LONG } };
export const LongPaused = {
  args: { session: { ...SESSION_QUEUE_LONG, status: 'done', turnStartedAt: undefined, queuePaused: true } },
};
