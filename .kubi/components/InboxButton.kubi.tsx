import type { ComponentType, CSSProperties } from 'react';
import { InboxButton } from '../../web/src/components/InboxButton';
import { Frame } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { SHELL_ARG_TYPES, withShellState, type ShellArgs } from '../shellState';

// The Lines mark as the way into the inbox: how many sessions need you on its corner, or a green dot
// once something has finished, and lit while the inbox is open. It stands at the top of the machine
// rail, and in the documentation's header, which has no rail.

interface Args extends ShellArgs {
  placement?: 'rail' | 'header';
  /** How many times its own size, to see the marks up close. Shut only: a popover is placed in screen pixels. */
  zoom?: number;
}

/** The top of the rail, or the left end of the header, with room beside it for the list once it is open. */
const withCorner = (Story: ComponentType, context?: { args?: Args }) => {
  const { placement = 'rail', inbox, zoom } = context?.args ?? {};
  const room: CSSProperties = inbox === 'open' ? { width: 540 } : { width: 92, zoom };
  return (
    <Frame height={inbox === 'open' ? 700 : 66} style={{ ...room, background: 'var(--lines-chrome)' }}>
      {placement === 'rail' ? (
        <div style={{ height: '100%', display: 'flex' }}>
          <div className="lines-rail">
            <Story />
            <div className="lines-rail-divider" />
          </div>
        </div>
      ) : (
        <div style={{ padding: 16, '--logo-ground': 'var(--lines-chrome)' } as CSSProperties}>
          <Story />
        </div>
      )}
    </Frame>
  );
};

export default {
  component: InboxButton,
  title: 'Shell/InboxButton',
  argTypes: {
    placement: { control: 'select', options: ['rail', 'header'] },
    inbox: SHELL_ARG_TYPES.inbox,
    news: SHELL_ARG_TYPES.news,
    zoom: { type: 'number' },
    scheme: SHELL_ARG_TYPES.scheme,
  },
  args: { placement: 'rail', inbox: 'shut' },
  decorators: [withShellState, withCorner, withSessionStore],
};

export const NeedsYou = {};
export const SomethingFinished = { args: { news: 'finished' } };
export const NothingNew = { args: { news: 'none' } };
export const Open = { args: { inbox: 'open' } };
export const InTheHeader = { args: { placement: 'header' } };
