import type { ComponentType, CSSProperties } from 'react';
import { Inbox } from '../../web/src/components/Inbox';
import styles from '../../web/src/components/Inbox.module.css';
import { withSessionStore } from '../decorators';
import { SHELL_ARG_TYPES, withShellState } from '../shellState';

// What the logo opens on a desktop: the open sessions, the last to move first and those at work on
// top, then the others that want something. A row opens at a click, to answer where it is listed;
// under the pointer it shows what can be done with it. The filter gets back what was hidden. InboxButton puts it beside the logo; here it is
// alone, on the popover's own surface.

/** The popover, in a window 800px high. */
const withPopover = (Story: ComponentType) => (
  <div className={styles.popover} style={{ width: 'max-content', '--lines-viewport': '800px' } as CSSProperties}>
    <Story />
  </div>
);

export default {
  component: Inbox,
  title: 'Shell/Inbox',
  argTypes: {
    onOpen: { action: 'opened' },
    news: SHELL_ARG_TYPES.news,
    scheme: SHELL_ARG_TYPES.scheme,
  },
  // `inbox` names the moment (shellState.tsx); in Preview an answer counts.
  args: { inbox: 'open' },
  decorators: [withPopover, withShellState, withSessionStore],
};

export const Waiting = {};
export const OnlyFinished = { args: { news: 'finished' } };
/** Only the open tabs, none with anything to mark seen. */
export const Quiet = { args: { news: 'none' } };
export const Light = { args: { scheme: 'light' } };
