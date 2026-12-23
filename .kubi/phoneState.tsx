import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import type { PhoneView } from '../web/src/lib/phoneLayers';
import { useStore } from '../web/src/store';
import { PLAN_CARD_EVENTS } from './askState';
import { ASK_PENDING_EVENTS, ASK_PENDING_SESSION, PLAN_SESSION } from './asks';
import {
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
import { StoreOverrides } from './mocks/store';

type State = ReturnType<typeof useStore.getState>;

/**
 * The app on a phone, by args: a canvas instance gets a story's args and never its parameters (see
 * askState.tsx). The phone itself is `withAppWindow` in ./decorators.
 */
export interface PhoneArgs {
  /** What is in front: a view (lib/phoneLayers), or the sessions of a machine that is being opened. */
  phone?: PhoneView | 'connecting' | 'offline';
  /** The selected session, one of the ones below. */
  sessionId?: string;
  scheme?: 'light';
}

export const PHONE_ARG_TYPES = {
  phone: {
    control: 'select',
    options: [undefined, 'machines', 'sessions', 'session', 'open', 'connecting', 'offline'],
  },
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

/** The sessions on the phone, how many minutes ago each last moved, and what was said in the ones the store is not seeded with. */
const SESSIONS: [session: SessionMeta, minutes: number, events?: TranscriptEvent[]][] = [
  [SESSION_RUNNING, 0],
  [SESSION_WAITING, 2],
  [ASK_PENDING_SESSION, 4, ASK_PENDING_EVENTS],
  [PLANNING, 9, PLAN_CARD_EVENTS],
  [PHONE_BUSY, 0, TASKS_EVENTS],
  [SESSION_OTHER_PROJECT, 6],
  [SESSION_WORKFLOW, 0],
  [SESSION_IDLE, 14],
  [SESSION_FAILED, 1440],
];
const OPEN = [SESSION_RUNNING, SESSION_WAITING, PHONE_BUSY, SESSION_OTHER_PROJECT, SESSION_WORKFLOW].map((s) => s.id);

const OPENING = { connecting: FIXTURE_DEVICES[2].id, offline: DEVICE_MINI };

/** Called once the decorators' import has seeded the store. */
function startAt(phone: NonNullable<PhoneArgs['phone']>, sessionId: string): Partial<State> {
  const now = Date.now();
  const byId = <T,>(value: (entry: (typeof SESSIONS)[number]) => T) =>
    Object.fromEntries(SESSIONS.map((entry) => [entry[0].id, value(entry)]));
  const { transcripts } = useStore.getState();
  const opening = phone === 'connecting' || phone === 'offline' ? OPENING[phone] : null;
  return {
    // The fixtures' clock stands in October: here a turn has only just started.
    sessions: byId(([session, minutes]) => ({
      ...session,
      updatedAt: now - minutes * 60_000,
      ...(session.status === 'running' ? { turnStartedAt: now - 42_000 } : {}),
    })),
    transcripts: byId(([session, , events]) => events ?? transcripts[session.id] ?? []),
    transcriptLoaded: byId(() => true),
    sessionMachine: byId(() => DEVICE_ID),
    activeProject: FIXTURE_PROJECTS[0].path,
    activeFileTab: null,
    selectedSessionId: sessionId,
    sessionTabs: [...OPEN.map((id) => ({ id })), ...(OPEN.includes(sessionId) ? [] : [{ id: sessionId, preview: true as const }])],
    phoneView: opening ? 'sessions' : (phone as PhoneView),
    phoneLetGo: null,
    // Dated ahead: a still frame stays in the first seconds, before the way out is offered.
    phoneOpening: opening ? { deviceId: opening, since: now + 20 * 86_400_000 } : null,
  };
}

const nothing = () => {};
/** What the shell does by itself as it comes up. A phone nobody touches leaves the store the canvas shares alone. */
const UNTOUCHED: Partial<State> = {
  selectSession: nothing,
  openSessionTab: nothing,
  setActiveProject: nothing,
  setPhoneView: nothing,
};

/**
 * The store for one phone. It is drawn from a copy of its own (mocks/store), so that several stand
 * side by side in different states. A press on it lends it the app's store, and from then on what is
 * tapped is what the app does, until a press elsewhere puts the canvas's own back.
 */
function PhoneStore({ start, children }: { start: () => Partial<State>; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(start);
  const [lent, setLent] = useState(false);
  /** The canvas's, while this phone has it. */
  const canvas = useRef<State | null>(null);

  const borrow = () => {
    if (canvas.current) return;
    canvas.current = useStore.getState();
    useStore.setState(own);
    setLent(true);
  };
  useEffect(() => {
    if (!lent) return;
    const onDown = (e: PointerEvent) => {
      const before = canvas.current;
      if (!before || (root.current && e.composedPath().includes(root.current))) return;
      const mine = Object.entries(useStore.getState()).filter(([key, value]) => key in own || value !== before[key as keyof State]);
      // Back on its own copy first, or it would follow the canvas's.
      flushSync(() => {
        setOwn(Object.fromEntries(mine));
        setLent(false);
      });
      canvas.current = null;
      useStore.setState(before, true);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [lent, own]);
  // Taken off the canvas while it is used.
  useEffect(
    () => () => {
      if (canvas.current) useStore.setState(canvas.current, true);
    },
    [],
  );

  const drawn = useMemo(() => ({ ...own, ...UNTOUCHED }), [own]);
  return (
    <div ref={root} style={{ display: 'contents' }} onPointerDownCapture={borrow}>
      <StoreOverrides value={lent ? null : drawn}>{children}</StoreOverrides>
    </div>
  );
}

/** The shell follows its URL, and the island's router starts where the definition says: there first, then the app. */
function AtSession({ id, children }: { id: string; children: ReactNode }) {
  const path = `/session/${id}`;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const arrived = useRef(false);
  arrived.current ||= pathname === path;
  useLayoutEffect(() => {
    void navigate(path, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return arrived.current ? children : null;
}

/** The app as a phone has it, with the `phone` arg. */
export const withPhoneState = (Story: ComponentType, context?: { args?: PhoneArgs }) => {
  const { phone, sessionId = SESSION_RUNNING.id } = context?.args ?? {};
  if (!phone) return <Story />;
  return (
    <AtSession key={`${phone} ${sessionId}`} id={sessionId}>
      <PhoneStore start={() => startAt(phone, sessionId)}>
        <Story />
      </PhoneStore>
    </AtSession>
  );
};
