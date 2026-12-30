import { PhoneInbox, PhoneInboxButton } from '../../web/src/components/PhoneInbox';
import { withAppWindow, withSessionStore } from '../decorators';
import { SHELL_ARG_TYPES, withShellState } from '../shellState';

// A phone's inbox: the open sessions, then the others that have something for you, answered where
// they are listed; an open row ends in Mark seen and Go to session. The logo in the corner opens it over every screen and is its way out. Alone here; the
// `Phone Inbox` story of App has the rest of the phone under it.
export default {
  component: PhoneInbox,
  render: () => (
    <>
      <PhoneInbox />
      <PhoneInboxButton />
    </>
  ),
  title: 'Shell/PhoneInbox',
  argTypes: { news: SHELL_ARG_TYPES.news, scheme: SHELL_ARG_TYPES.scheme },
  args: { phone: 'session', inbox: 'open' },
  decorators: [withShellState, withAppWindow, withSessionStore],
};

export const Waiting = {};
export const OnlyOpen = { args: { news: 'none' } };
export const Light = { args: { scheme: 'light' } };
