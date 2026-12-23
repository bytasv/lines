import { SidebarEdge } from '../../web/src/components/SidebarEdge';
import { withSessionStore } from '../decorators';
import { SESSION_IDLE, SESSION_RUNNING, SESSION_WAITING, SESSION_WORKFLOW } from '../fixtures';
import { PhoneShell, type PhoneShellProps } from '../proposals/phone/PhoneShell';

// Phone navigation proposals (design only, .kubi/proposals/phone): a whole phone
// you can swipe. The session inside is the app's own SessionView with its real
// stepper, transcript and composer; the lists around it are new.
//
// A definition has to name one of the app's own components, so this one names
// SidebarEdge, what a desktop opens the projects panel with; `render` draws the
// proposal. Canvas instances go through this default render with their args.
export default {
  component: SidebarEdge,
  render: (args: PhoneShellProps) => <PhoneShell {...args} />,
  title: 'Proposals/PhoneShell',
  description:
    'Phone navigation proposals. Drag sideways or tap to move: "levels" are full screens (session, sessions, machines), "layers" leave the edge of each one in sight, "deck" swipes between open sessions, "today" is the phone as it is now.',
  argTypes: {
    nav: { control: 'select', options: ['levels', 'layers', 'deck', 'today'] },
    at: { control: 'select', options: ['machines', 'sessions', 'session', 'open', 'all'] },
    sessionId: { type: 'string' },
    held: { type: 'number' },
  },
  args: { nav: 'levels', at: 'session', sessionId: SESSION_RUNNING.id },
  decorators: [withSessionStore],
};

export const LevelsSession = {};
export const LevelsSwiping = { args: { held: 1.55 } };
export const LevelsSessions = { args: { at: 'sessions' } };
export const LevelsMachines = { args: { at: 'machines' } };
export const LevelsWorkflow = { args: { sessionId: SESSION_WORKFLOW.id } };

export const LayersSession = { args: { nav: 'layers' } };
export const LayersSessions = { args: { nav: 'layers', at: 'sessions' } };
export const LayersMachines = { args: { nav: 'layers', at: 'machines' } };

export const DeckSession = { args: { nav: 'deck' } };
export const DeckSwiping = { args: { nav: 'deck', held: 0.4 } };
export const DeckOpen = { args: { nav: 'deck', at: 'open' } };
export const DeckAll = { args: { nav: 'deck', at: 'all' } };

export const TodaySession = { args: { nav: 'today' } };
export const TodaySessions = { args: { nav: 'today', at: 'sessions' } };

export const NeedsYou = { args: { sessionId: SESSION_WAITING.id } };
export const Finished = { args: { sessionId: SESSION_IDLE.id } };
