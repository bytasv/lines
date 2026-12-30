import { useState, type ComponentProps, type ComponentType } from 'react';
import { QuickAnswer } from '../../web/src/components/QuickAnswer';
import { withSessionStore } from '../decorators';
import { PhoneLayout } from '../mocks/layout';
import { POST, SHORT, SHORT_PLAN } from '../quick';

type Args = Omit<ComponentProps<typeof QuickAnswer>, 'onToggle'>;

function Answer({ open = false, ...rest }: Args) {
  const [shown, setShown] = useState(open);
  return <QuickAnswer {...rest} open={shown} onToggle={() => setShown((v) => !v)} />;
}

// The short version of a reply or a plan: a title with its sentence, then the few things it comes down
// to, one below the other behind a round mark. The same at every width. A plan's `brief` one sits in a
// card that is there already: see PlanDock.
export default {
  component: QuickAnswer,
  render: (args: Args) => <Answer {...args} />,
  title: 'Transcript/QuickAnswer',
  argTypes: {
    quick: { type: 'object' },
    copyText: { type: 'string' },
    plan: { control: 'select', options: [undefined, 'whole', 'brief'] },
    only: { control: 'select', options: [undefined, 'head', 'list', 'switch'] },
    fullLabel: { type: 'string' },
    open: { type: 'boolean' },
    phone: { type: 'boolean' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: {
    quick: SHORT.done,
    fullLabel: 'Full reply',
  },
  decorators: [
    (Story: ComponentType, context?: { args?: { phone?: boolean } }) =>
      context?.args?.phone ? (
        <PhoneLayout>
          <div style={{ width: 358 }}>
            <Story />
          </div>
        </PhoneLayout>
      ) : (
        <Story />
      ),
    withSessionStore,
  ],
};

export const Done = {};
export const Why = { args: { quick: SHORT.why } };
export const Checked = { args: { quick: SHORT.checked } };
export const LongList = { args: { quick: SHORT.longList } };
export const Names = { args: { quick: SHORT.names } };
export const Options = { args: { quick: SHORT.options } };
export const Numbers = { args: { quick: SHORT.numbers } };
export const Steps = { args: { quick: SHORT.steps } };
export const WordsToCopy = { args: { quick: SHORT.words, copyText: POST } };
export const StillGoing = { args: { quick: SHORT.wait } };
// As a phone shows it. Beside the chat the switch is in the pane's bar: see PlanPane.
export const Plan = { args: { quick: SHORT_PLAN, plan: 'whole', fullLabel: 'Full plan', phone: true } };
export const OnThePhone = { args: { phone: true } };
export const Light = { args: { scheme: 'light' } };
