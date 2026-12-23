import { SessionView } from '../../web/src/components/SessionView';
import { ASK_ANSWERED_SESSION, ASK_PENDING_SESSION, PLAN_SESSION, RELEASE_SESSION } from '../asks';
import { withAskState } from '../askState';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withMainArea, withSessionStore } from '../decorators';
import {
  DEVICE_ID,
  MACHINE_SLICE,
  SESSION_CODEX,
  SESSION_EMPTY,
  SESSION_FAILED,
  SESSION_IDLE,
  SESSION_QUEUED,
  SESSION_RUNNING,
  SESSION_WAITING,
  SESSION_WORKFLOW,
} from '../fixtures';

// The main area with a session open: its header (path, name, who else is here,
// share and diff actions, machine dot), the workflow stepper when it runs one,
// the transcript, the queue rows and the composer.
export default {
  component: SessionView,
  title: 'Shell/SessionView',
  argTypes: {
    sessionId: { type: 'string' },
    askState: {
      control: 'select',
      options: [undefined, 'pending', 'answered', 'permission', 'permissionDone', 'planCard', 'planDone'],
    },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: {
    sessionId: SESSION_IDLE.id,
  },
  decorators: [withMainArea, withAskState, withSessionStore, withAskSurface()],
};

/** Grace and Linus are in this one too. */
export const Idle = {};
export const Running = { args: { sessionId: SESSION_RUNNING.id } };
export const WaitingPermission = { args: { sessionId: SESSION_WAITING.id } };
export const FailedTurn = { args: { sessionId: SESSION_FAILED.id } };
export const WorkflowRun = { args: { sessionId: SESSION_WORKFLOW.id } };
export const Queued = { args: { sessionId: SESSION_QUEUED.id } };
export const NewSession = { args: { sessionId: SESSION_EMPTY.id } };
export const Codex = { args: { sessionId: SESSION_CODEX.id } };
export const MachineOffline = {
  parameters: {
    store: { machines: { [DEVICE_ID]: { ...MACHINE_SLICE, machineOffline: true } } },
  },
};
/** A real two-question AskUserQuestion, waiting on the answer (see asks.ts; state via the arg). */
export const AskPending = { args: { sessionId: ASK_PENDING_SESSION.id, askState: 'pending' } };
/** The same questions answered, the agent carrying on. */
export const AskAnswered = { args: { sessionId: ASK_ANSWERED_SESSION.id, askState: 'answered' } };
/** The same session later, stopped on the ship command, then after it was allowed. */
export const PermissionPending = { args: { sessionId: RELEASE_SESSION.id, askState: 'permission' } };
export const PermissionAnswered = { args: { sessionId: RELEASE_SESSION.id, askState: 'permissionDone' } };
/**
 * A plan waiting, then approved. It opens full screen by itself where the page has focus, so the story
 * opens and closes it: from then on it stays the card in the transcript.
 */
export const PlanPending = {
  args: { sessionId: PLAN_SESSION.id, askState: 'planCard', frameHeight: 744, press: ['Full screen', 'Exit focus'] },
};
export const PlanAnswered = { args: { sessionId: PLAN_SESSION.id, askState: 'planDone' } };
