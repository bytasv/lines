import type { ComponentType } from 'react';
import type { TranscriptEvent } from '@lines/shared';
import { SuggestedReplies } from '../../web/src/components/SuggestedReplies';
import { withSessionStore } from '../decorators';
import { SESSION_IDLE } from '../fixtures';
import { PhoneLayout } from '../mocks/layout';

/** A turn that just ended, and the replies offered for it. */
const offering = (...replies: string[]): TranscriptEvent[] => [
  { seq: 1, ts: 0, kind: 'sdk', data: { type: 'result', subtype: 'success' } },
  { seq: 2, ts: 0, kind: 'reply-suggestions', data: { resultSeq: 1, replies } },
];

// Short replies under the agent's last message, sent as they read. Here a tap fills the pill and,
// with no message coming back, lets go of it after four seconds.
export default {
  component: SuggestedReplies,
  title: 'Transcript/SuggestedReplies',
  argTypes: {
    events: { type: 'array' },
    available: { type: 'boolean' },
    phone: { type: 'boolean' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { session: SESSION_IDLE, events: offering('Yes, commit and push', 'Commit only'), available: true },
  decorators: [
    (Story: ComponentType, context?: { args?: { phone?: boolean } }) =>
      context?.args?.phone ? (
        <PhoneLayout>
          <div style={{ maxWidth: 358 }}>
            <Story />
          </div>
        </PhoneLayout>
      ) : (
        <Story />
      ),
    withSessionStore,
  ],
};

export const TwoReplies = {};
export const ThreeOptions = { args: { events: offering('1, the list', '2, two panes', '3, one at a time') } };
export const One = { args: { events: offering('Done') } };
export const OnThePhone = { args: { phone: true } };
export const Light = { args: { scheme: 'light' } };
