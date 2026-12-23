import { Transcript } from '../../web/src/components/Transcript';
import {
  ASK_ANSWERED_SESSION,
  ASK_LEAD_EVENTS,
  ASK_PENDING_SESSION,
  ASK_TAIL_EVENTS,
  PLAN_LEAD_EVENTS,
  PLAN_SESSION,
  RELEASE_LEAD_EVENTS,
  RELEASE_SESSION,
} from '../asks';
import { withAskState } from '../askState';
import { withSessionStore, withTranscriptPane } from '../decorators';
import {
  CONVERSATION_EVENTS,
  FAILED_EVENTS,
  MCP_EVENTS,
  RUNNING_EVENTS,
  SESSION_EMPTY,
  SESSION_FAILED,
  SESSION_IDLE,
  SESSION_RUNNING,
  SESSION_WAITING,
  WAITING_EVENTS,
} from '../fixtures';

export default {
  component: Transcript,
  title: 'Transcript/Transcript',
  argTypes: {
    sessionId: { type: 'string' },
    events: { type: 'array' },
    stepCount: { type: 'number' },
    askState: { control: 'select', options: [undefined, 'pending', 'answered', 'release', 'plan'] },
    paneHeight: { control: 'select', options: [undefined, 'auto'] },
  },
  args: {
    sessionId: SESSION_IDLE.id,
    events: CONVERSATION_EVENTS,
  },
  decorators: [withTranscriptPane, withAskState, withSessionStore],
};

export const Conversation = {};
export const Running = { args: { sessionId: SESSION_RUNNING.id, events: RUNNING_EVENTS } };
export const WaitingPermission = { args: { sessionId: SESSION_WAITING.id, events: WAITING_EVENTS } };
export const FailedTurn = { args: { sessionId: SESSION_FAILED.id, events: FAILED_EVENTS } };
export const Empty = { args: { sessionId: SESSION_EMPTY.id, events: [] } };
// The idle session's meta with an MCP turn: the events are the story's, not the store's.
export const McpCalls = { args: { sessionId: SESSION_IDLE.id, events: MCP_EVENTS } };
// A real session up to the point its agent asked two questions (see asks.ts): the part
// above a question surface designed in Kubi. The session's state rides the `askState`
// arg (see askState.tsx); `paneHeight: 'auto'` gives it its content's height, so the
// whole lead-up shows above the designed part, on the canvas as in the preview.
export const AskLead = {
  args: { sessionId: ASK_PENDING_SESSION.id, events: ASK_LEAD_EVENTS, askState: 'pending', paneHeight: 'auto' },
};
// What the agent said after the answers: the part below a designed answered record.
export const AskTail = {
  args: { sessionId: ASK_ANSWERED_SESSION.id, events: ASK_TAIL_EVENTS, askState: 'answered', paneHeight: 'auto' },
};
// The same session later, up to the ship command it asks permission for (see asks.ts).
export const ReleaseLead = {
  args: { sessionId: RELEASE_SESSION.id, events: RELEASE_LEAD_EVENTS, askState: 'release', paneHeight: 'auto' },
};
// The Q&A design session in plan mode, up to the plan card (see asks.ts).
export const PlanLead = {
  args: { sessionId: PLAN_SESSION.id, events: PLAN_LEAD_EVENTS, askState: 'plan', paneHeight: 'auto' },
};
