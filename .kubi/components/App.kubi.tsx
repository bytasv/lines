import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { App } from '../../web/src/App';
import {
  ASK_ANSWERED_EVENTS,
  ASK_ANSWERED_SESSION,
  ASK_PENDING_EVENTS,
  ASK_PENDING_SESSION,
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

// The whole main page: App routes `/session/:id` (and everything else but
// /docs) to its Shell. On a desktop that is the tabbed shell: MachineRail and
// the Sidebar panel down the left (full height), the SessionTabs strip over the
// main area, and SessionView inside the rounded session card. A phone gets
// ProjectTabs in a header bar and the Sidebar as a drawer instead. Shell is not
// exported, so App is the component.
//
// Each story pins its own selection with `parameters.store`, so two App
// instances on the canvas never pull each other's URL along (the Shell syncs
// URL and store both ways). `router.initialEntries` is the URL it opens at.
const at = (sessionId: string | null) => ({
  router: { initialEntries: [sessionId ? `/session/${sessionId}` : '/'] },
  store: { selectedSessionId: sessionId },
});

export default {
  component: App,
  title: 'Shell/App',
  decorators: [withAppWindow, withSessionStore],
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
