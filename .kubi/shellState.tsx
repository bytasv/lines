import { useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import type { PhoneView } from '../web/src/lib/phoneLayers';
import { useStore } from '../web/src/store';
import { PLAN_CARD_EVENTS } from './askState';
import { ASK_PENDING_EVENTS, ASK_PENDING_SESSION, PLAN_SESSION } from './asks';
import {
  CONVERSATION_EVENTS,
  DEVICE_ID,
  DEVICE_MINI,
  FIXTURE_DEVICES,
  FIXTURE_PROJECTS,
  SESSION_FAILED,
  SESSION_IDLE,
  SESSION_OTHER_PROJECT,
  SESSION_QUEUE_LONG,
  SESSION_RUNNING,
  SESSION_TASKS,
  SESSION_WAITING,
  SESSION_WORKFLOW,
  TASKS_EVENTS,
} from './fixtures';
import { OwnStore } from './ownStore';

type State = ReturnType<typeof useStore.getState>;

/**
 * The shell at one busy moment, by args: a canvas instance gets a story's args and never its
 * parameters (see askState.tsx). What it stands in, a phone or a desktop's window, is
 * `withAppWindow` in ./decorators.
 */
export interface ShellArgs {
  /** On a phone, and what is in front: a view (lib/phoneLayers), or the sessions of a machine that is being opened. */
  phone?: PhoneView | 'connecting' | 'offline';
  /** The inbox. Shut unless it says so. */
  inbox?: 'open' | 'shut';
  /** What there is for the user: only what has finished, or nothing (the open tabs stay). Without it, all of it. */
  news?: 'finished' | 'none';
  /** The selected session, one of the ones below. */
  sessionId?: string;
  scheme?: 'light';
}

export const SHELL_ARG_TYPES = {
  phone: { control: 'select', options: [undefined, 'machines', 'sessions', 'session', 'connecting', 'offline'] },
  inbox: { control: 'select', options: [undefined, 'open', 'shut'] },
  news: { control: 'select', options: [undefined, 'finished', 'none'] },
  sessionId: { type: 'string' },
  scheme: { control: 'select', options: [undefined, 'light'] },
};

/** Everything that can sit above the prompt at once: a folded queue, background tasks, a running turn. */
export const PHONE_BUSY: SessionMeta = {
  ...SESSION_QUEUE_LONG,
  // Longer than a phone's line, as a session's own title often is.
  name: 'Polish plan card padding, icon size and light theme',
  backgroundTasks: SESSION_TASKS.backgroundTasks,
};
/** Design mode keeps the plan's full screen from opening itself. */
const PLANNING: SessionMeta = { ...PLAN_SESSION, planDesign: true };

/** The three-step run, stopped for a look at what its second step did. */
const PARKED: SessionMeta = {
  ...SESSION_WORKFLOW,
  id: 'kubi-session-parked',
  name: 'Cap the reconnect delay',
  status: 'waiting-approval',
  turnStartedAt: undefined,
  workflow: {
    ...SESSION_WORKFLOW.workflow!,
    stepStatuses: ['done', 'waiting-approval', 'pending'],
    stepCostsUsd: [0.38, 0.61],
    stepDurationsMs: [212_000, 388_000],
  },
};

/** Nothing going on, and nothing to tell. */
const AT_REST: SessionMeta = { ...SESSION_IDLE, id: 'kubi-session-at-rest', name: 'Document the relay flags', status: 'idle' };

/** The sessions there are, how many minutes ago each last moved, and what was said in the ones the store is not seeded with. */
const SESSIONS: [session: SessionMeta, minutes: number, events?: TranscriptEvent[]][] = [
  [SESSION_RUNNING, 0],
  [SESSION_WAITING, 2],
  [ASK_PENDING_SESSION, 4, ASK_PENDING_EVENTS],
  [PLANNING, 9, PLAN_CARD_EVENTS],
  [PHONE_BUSY, 0, TASKS_EVENTS],
  [SESSION_OTHER_PROJECT, 6],
  [SESSION_WORKFLOW, 0],
  [SESSION_IDLE, 14],
  [PARKED, 22, CONVERSATION_EVENTS],
  [AT_REST, 35, CONVERSATION_EVENTS],
  [SESSION_FAILED, 1440],
];
const OPEN = [SESSION_RUNNING, SESSION_WAITING, PHONE_BUSY, SESSION_OTHER_PROJECT, SESSION_WORKFLOW].map((s) => s.id);
/** With the inbox up: one at rest too, and one that failed and was marked seen. The rest have no tab. */
const OPEN_IN_INBOX = [SESSION_RUNNING, SESSION_WAITING, ASK_PENDING_SESSION, SESSION_OTHER_PROJECT, SESSION_IDLE, AT_REST, SESSION_FAILED].map((s) => s.id);
const SEEN = new Set([SESSION_FAILED.id]);
/** Taken out of the inbox. */
const HIDDEN = new Set([SESSION_WORKFLOW.id]);

const OPENING = { connecting: FIXTURE_DEVICES[2].id, offline: DEVICE_MINI };

/** One that has nothing for the user any more: answered, seen, or on with its work. */
function settled(session: SessionMeta): SessionMeta {
  const { workflow } = session;
  if (session.status === 'running') return session;
  if (session.status === 'waiting-approval') return { ...session, workflow: { ...workflow!, parkSeen: true } };
  return { ...session, status: 'idle', pendingPermissionTool: undefined, errorMessage: undefined };
}

/** Called once the decorators' import has seeded the store. */
function startAt({ phone, inbox, news, sessionId = SESSION_RUNNING.id }: ShellArgs): Partial<State> {
  const now = Date.now();
  const finished = ({ status }: SessionMeta) => status === 'done' || status === 'waiting-approval';
  const over = (session: SessionMeta) => news === 'none' || (news === 'finished' && !finished(session));
  const byId = <T,>(value: (entry: (typeof SESSIONS)[number]) => T) =>
    Object.fromEntries(SESSIONS.map((entry) => [entry[0].id, value(entry)]));
  const { transcripts } = useStore.getState();
  const opening = phone === 'connecting' || phone === 'offline' ? OPENING[phone] : null;
  return {
    // The fixtures' clock stands in October: here a turn has only just started.
    sessions: byId(([session, minutes]) => ({
      ...(over(session) ? settled(session) : session),
      updatedAt: now - minutes * 60_000,
      activeAt: now - minutes * 60_000,
      ...(SEEN.has(session.id) ? { seenAt: now - minutes * 60_000 } : {}),
      ...(HIDDEN.has(session.id) ? { inboxHidden: true as const } : {}),
      ...(session.status === 'running' ? { turnStartedAt: now - 42_000 } : {}),
    })),
    transcripts: byId(([session, , events]) => events ?? transcripts[session.id] ?? []),
    transcriptLoaded: byId(() => true),
    sessionMachine: byId(() => DEVICE_ID),
    activeProject: FIXTURE_PROJECTS[0].path,
    activeFileTab: null,
    selectedSessionId: sessionId,
    sessionTabs: [...new Set([...(inbox === 'open' ? OPEN_IN_INBOX : OPEN), sessionId])].map((id) => ({ id })),
    inboxOpen: inbox === 'open',
    phoneView: phone ? (opening ? 'sessions' : (phone as PhoneView)) : null,
    phoneLetGo: null,
    // Dated ahead: a still frame stays in the first seconds, before the way out is offered.
    phoneOpening: opening ? { deviceId: opening, since: now + 20 * 86_400_000 } : null,
  };
}

/** The shell follows its URL, and the island's router starts where the definition says: there first, then the app. */
function AtSession({ id, children }: { id: string; children: ReactNode }) {
  const path = `/session/${id}`;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const arrived = useRef(false);
  arrived.current ||= pathname === path;
  // Not a layout effect: the router only listens once its own, which runs after those in here, has.
  useEffect(() => {
    void navigate(path, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return arrived.current ? children : null;
}

/** The app at that moment, with the `phone` arg or the `inbox` one. */
export const withShellState = (Story: ComponentType, context?: { args?: ShellArgs }) => {
  const args = context?.args ?? {};
  const { phone, inbox, news, sessionId = SESSION_RUNNING.id } = args;
  if (!phone && !inbox) return <Story />;
  return (
    <AtSession key={`${phone} ${inbox} ${news} ${sessionId}`} id={sessionId}>
      <OwnStore start={() => startAt(args)}>
        <Story />
      </OwnStore>
    </AtSession>
  );
};
