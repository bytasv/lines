import { useEffect, useMemo, useState } from 'react';
import type { SessionMeta } from '@lines/shared';
import { RailTab } from '../../web/src/components/RailTab';
import { ASK_ANSWERED_SESSION, ASK_PENDING_SESSION } from '../asks';
import { withSessionStore } from '../decorators';
import { SESSION_IDLE } from '../fixtures';
import { StoreOverrides } from '../mocks/store';
import { NotchRoom, type Room } from '../proposals/handle/NotchRoom';

// The rail's foot, where closed side panels wait: grown out of the machine rail
// while the projects panel is hidden, or a cut in the session card beside the
// open panel when only the chat (beside a Design pane) is. App.tsx puts it at
// the navbar's right edge; here a piece of the rail, the panel and the card
// around it stand in for the window's bottom-left corner.

/** Args, not parameters: a canvas instance gets args only (see askState.tsx). */
interface Args {
  /** The projects panel is hidden. */
  projects?: boolean;
  /** The chat beside the Design pane is hidden. */
  chat?: boolean;
  claude?: 'idle' | 'working' | 'asks' | 'done';
  /** The tab alone, to lay over a window's corner: the rail ends 20px in from the left. */
  bare?: boolean;
  /** Design only: a window's corner with the chat open, one way for the message box and the tab to share it. */
  room?: Room;
  chatWidth?: number;
}

const SESSIONS: Record<NonNullable<Args['claude']>, SessionMeta> = {
  idle: SESSION_IDLE,
  working: ASK_ANSWERED_SESSION,
  asks: ASK_PENDING_SESSION,
  done: { ...ASK_ANSWERED_SESSION, status: 'done', turnStartedAt: undefined },
};

function Corner({ projects = true, chat = true, claude = 'working', bare }: Args) {
  // In Preview a click opens the panel, as in the app.
  const [hidden, setHidden] = useState({ projects, chat });
  useEffect(() => setHidden({ projects, chat }), [projects, chat]);
  const session = SESSIONS[claude];
  const store = useMemo(
    () => ({
      sessions: { [session.id]: session },
      designSession: session.id,
      chatHidden: (hidden.chat ? { [session.id]: true } : {}) as Record<string, true>,
      setProjectsHidden: (next: boolean) => setHidden((h) => ({ ...h, projects: next })),
      setChatHidden: (_id: string, next: boolean) => setHidden((h) => ({ ...h, chat: next })),
    }),
    [session, hidden.chat],
  );
  const left = hidden.projects ? 68 : 188;
  if (bare) {
    return (
      <StoreOverrides value={store}>
        <div style={{ position: 'relative', width: 240, height: 100, overflow: 'hidden' }}>
          <div style={{ position: 'absolute', inset: '0 auto 0 0', width: 20 }}>
            <RailTab projects={hidden.projects} />
          </div>
        </div>
      </StoreOverrides>
    );
  }
  return (
    <StoreOverrides value={store}>
      <div style={{ position: 'relative', width: 480, height: 200, overflow: 'hidden', background: 'var(--lines-chrome)' }}>
        <div className="lines-shell-card" style={{ position: 'absolute', inset: `0 0 8px ${left + 12}px`, height: 'auto' }} />
        <div style={{ position: 'absolute', inset: '0 auto 0 0', width: left, display: 'flex' }}>
          <div className="lines-rail" />
          <RailTab projects={hidden.projects} />
        </div>
      </div>
    </StoreOverrides>
  );
}

export default {
  component: RailTab,
  render: (args: Args) => (args.room ? <NotchRoom room={args.room} chatWidth={args.chatWidth} /> : <Corner {...args} />),
  title: 'Shell/RailTab',
  argTypes: {
    projects: { type: 'boolean' },
    chat: { type: 'boolean' },
    claude: { control: 'select', options: ['idle', 'working', 'asks', 'done'] },
    bare: { type: 'boolean' },
    room: { control: 'select', options: [undefined, 'now', 'beside', 'corner', 'over', 'slim'] },
    chatWidth: { type: 'number' },
  },
  args: { projects: true, chat: true, claude: 'working' },
  decorators: [withSessionStore],
};

export const BothClosed = {};
export const ProjectsClosed = { args: { chat: false } };
/** Cut into the card, beside the open projects panel. */
export const ChatClosed = { args: { projects: false } };
export const ClaudeAsks = { args: { claude: 'asks' } };
export const ClaudeAsksBesidePanel = { args: { projects: false, claude: 'asks' } };
export const ClaudeDone = { args: { claude: 'done' } };
