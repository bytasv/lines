import type { ComponentType } from 'react';
import type { ReplySuggestionsData, TranscriptEvent } from '@lines/shared';
import { SuggestedReplies } from '../../web/src/components/SuggestedReplies';
import { withSessionStore } from '../decorators';
import { SESSION_IDLE } from '../fixtures';
import { PhoneLayout } from '../mocks/layout';
import { StoreOverrides } from '../mocks/store';

/** A turn that just ended, and the replies offered for it. */
const offering = (...replies: string[]): TranscriptEvent[] => offered({ replies });
const offered = (data: Omit<ReplySuggestionsData, 'resultSeq'>): TranscriptEvent[] => [
  { seq: 1, ts: 0, kind: 'sdk', data: { type: 'result', subtype: 'success' } },
  { seq: 2, ts: 0, kind: 'reply-suggestions', data: { resultSeq: 1, ...data } },
];

const QUICK_VIEW = { quickView: true };

// Short replies under the agent's last message, sent as they read. Here a tap fills the pill and,
// with no message coming back, lets go of it after four seconds.
export default {
  component: SuggestedReplies,
  title: 'Transcript/SuggestedReplies',
  argTypes: {
    events: { type: 'array' },
    available: { type: 'boolean' },
    phone: { type: 'boolean' },
    quickView: { type: 'boolean' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { session: SESSION_IDLE, events: offering('Yes, commit and push', 'Commit only'), available: true },
  decorators: [
    (Story: ComponentType, context?: { args?: { quickView?: boolean } }) =>
      context?.args?.quickView ? (
        <StoreOverrides value={QUICK_VIEW}>
          <Story />
        </StoreOverrides>
      ) : (
        <Story />
      ),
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
// In Quick view, when the short version does not say what the replies are for.
export const WithWhatTheyAnswer = {
  args: {
    quickView: true,
    events: offered({
      about: 'Takes 1 and 3 are still there from before and can be removed.',
      replies: ['Yes, remove takes 1 and 3'],
    }),
  },
};
export const OnThePhone = { args: { phone: true } };
export const Light = { args: { scheme: 'light' } };
