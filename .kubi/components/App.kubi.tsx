import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { App } from '../../web/src/App';
import {
  ASK_ANSWERED_EVENTS,
  ASK_ANSWERED_SESSION,
  ASK_PENDING_EVENTS,
  ASK_PENDING_SESSION,
  PLAN_SESSION,
  askStore,
} from '../asks';
import { withAppWindow, withSessionStore } from '../decorators';
import {
  SESSION_EMPTY,
  SESSION_IDLE,
  SESSION_RUNNING,
  SESSION_WAITING,
  SESSION_WORKFLOW,
} from '../fixtures';
import { PHONE_BUSY, SHELL_ARG_TYPES, withShellState } from '../shellState';

// The whole main page: App routes `/session/:id` (and everything else but
// /docs) to its Shell. On a desktop that is the tabbed shell: MachineRail and
// the Sidebar panel down the left (full height), the SessionTabs strip over the
// main area, and SessionView inside the rounded session card. A phone gets three
// layers instead (the machines, the Sidebar as one machine's sessions, the
// session). The Lines mark, on the rail or in a phone's corner, opens the inbox
// over either. Shell is not exported, so App is the component.
//
// Each story pins its own selection with `parameters.store`, so two App
// instances on the canvas never pull each other's URL along (the Shell syncs
// URL and store both ways). `router.initialEntries` is the URL it opens at. A
// phone or an inbox story does both with its args (see shellState.tsx), so it is
// the same on the canvas.
const at = (sessionId: string | null) => ({
  router: { initialEntries: [sessionId ? `/session/${sessionId}` : '/'] },
  store: { selectedSessionId: sessionId },
});

export default {
  component: App,
  title: 'Shell/App',
  argTypes: SHELL_ARG_TYPES,
  decorators: [withShellState, withAppWindow, withSessionStore],
  parameters: at(SESSION_IDLE.id),
};

export const SessionOpen = {};
export const Running = { parameters: at(SESSION_RUNNING.id) };
export const WaitingPermission = { parameters: at(SESSION_WAITING.id) };
export const WorkflowRun = { parameters: at(SESSION_WORKFLOW.id) };
export const NewSession = { parameters: at(SESSION_EMPTY.id) };
export const NoSessionSelected = { parameters: at(null) };
export const NoProjectOpen = {
  parameters: {
    router: { initialEntries: ['/'] },
    store: { selectedSessionId: null, projects: [], activeProject: null },
  },
};
export const Offline = {
  parameters: {
    ...at(SESSION_IDLE.id),
    store: { selectedSessionId: SESSION_IDLE.id, connectionStatus: 'offline' },
  },
};

/** One extra session, open and selected, for this instance only (see asks.ts). */
const withSession = (session: SessionMeta, events: TranscriptEvent[]) => ({
  router: { initialEntries: [`/session/${session.id}`] },
  store: askStore(session, events),
});

/** A real two-question AskUserQuestion, waiting on the answer (see asks.ts). */
export const AskPending = { parameters: withSession(ASK_PENDING_SESSION, ASK_PENDING_EVENTS) };
/** The same questions answered, the agent carrying on. */
export const AskAnswered = { parameters: withSession(ASK_ANSWERED_SESSION, ASK_ANSWERED_EVENTS) };

// The inbox beside the logo, and shut again. In Preview it is the app itself, and answers count.
export const Inbox = { args: { inbox: 'open' } };
export const InboxShut = { args: { inbox: 'shut' } };

// On a phone. In Preview it is the app itself: tap the logo, the arrow or an edge.
export const PhoneSession = { args: { phone: 'session' } };
export const PhoneSessions = { args: { phone: 'sessions' } };
export const PhoneMachines = { args: { phone: 'machines' } };
export const PhoneInbox = { args: { phone: 'session', inbox: 'open' } };
/** What the agent can stop on, and what can pile up above the prompt. */
export const PhonePermission = { args: { phone: 'session', sessionId: SESSION_WAITING.id } };
export const PhoneQuestion = { args: { phone: 'session', sessionId: ASK_PENDING_SESSION.id } };
export const PhonePlan = { args: { phone: 'session', sessionId: PLAN_SESSION.id } };
export const PhoneBusy = { args: { phone: 'session', sessionId: PHONE_BUSY.id } };
export const PhoneWorkflow = { args: { phone: 'session', sessionId: SESSION_WORKFLOW.id } };
/** Another machine, on its way up and out of reach. */
export const PhoneConnecting = { args: { phone: 'connecting' } };
export const PhoneOffline = { args: { phone: 'offline' } };
/** `scheme: 'light'` goes with any of them. */
export const PhoneLight = { args: { phone: 'session', sessionId: PHONE_BUSY.id, scheme: 'light' } };
