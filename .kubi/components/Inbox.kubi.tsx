import type { ComponentType, CSSProperties } from 'react';
import { Inbox } from '../../web/src/components/Inbox';
import styles from '../../web/src/components/Inbox.module.css';
import { withSessionStore } from '../decorators';
import { SHELL_ARG_TYPES, withShellState } from '../shellState';

// What the logo opens on a desktop: every session that wants something, the first of them open to
// answer where it is listed, then what has finished. InboxButton puts it beside the logo; here it is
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
export const Empty = { args: { news: 'none' } };
export const Light = { args: { scheme: 'light' } };
