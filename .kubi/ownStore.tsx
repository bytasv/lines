import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ClientMessage, PermissionRequestData, SessionMeta, TranscriptEvent } from '@lines/shared';
import { useStore } from '../web/src/store';
import { StoreOverrides } from './mocks/store';

type State = ReturnType<typeof useStore.getState>;

const nothing = () => {};
/**
 * What the shell does by itself as it comes up, or for a press beside it. One nobody touches leaves
 * the store the canvas shares alone.
 */
const UNTOUCHED: Partial<State> = {
  selectSession: nothing,
  openSessionTab: nothing,
  setActiveProject: nothing,
  setPhoneView: nothing,
  setInboxOpen: nothing,
};

/** As long as a bridge on the same machine takes to answer. */
const ANSWER_MS = 120;

const WORKING: Partial<SessionMeta> = {
  status: 'running',
  pendingPermissionTool: undefined,
  errorMessage: undefined,
  interruptedAt: undefined,
};

/** What a message makes of its session, as far as an answer given here has to show. Null leaves it as it is. */
function madeOf(session: SessionMeta, msg: ClientMessage): Partial<SessionMeta> | null {
  const { status, workflow } = session;
  switch (msg.type) {
    case 'permissionResponse':
    case 'prompt':
    case 'retryTurn':
    case 'continueTurn':
      return { ...WORKING, turnStartedAt: Date.now(), activeAt: Date.now() };
    case 'workflowApprove': {
      const { stepIndex: i, stepStatuses } = workflow!;
      const next = stepStatuses.map((s, at) => (at === i ? 'done' : at === i + 1 ? 'running' : s));
      return { ...WORKING, turnStartedAt: Date.now(), activeAt: Date.now(), workflow: { ...workflow!, stepIndex: i + 1, stepStatuses: next } };
    }
    case 'ackSession':
      if (status === 'done') return { status: 'idle' };
      return workflow ? { workflow: { ...workflow, parkSeen: true } } : null;
    case 'markSeen':
      return { seenAt: msg.at, ...(status === 'done' ? { status: 'idle' } : {}) };
    case 'setInboxHidden':
      return { inboxHidden: msg.hidden || undefined };
    case 'completeSession':
      return { archived: true, completed: true, archivedAt: Date.now() };
    case 'unarchiveSession':
      return { archived: undefined, completed: undefined, archivedAt: undefined };
    case 'setSessionGroup':
      return { groupId: msg.groupId ?? undefined };
    default:
      return null;
  }
}

/** The other side of the chat, for the store as it is lent. */
function answer(state: State, msg: ClientMessage): Partial<State> {
  const session = 'sessionId' in msg && msg.sessionId ? state.sessions[msg.sessionId] : undefined;
  const patch = session && madeOf(session, msg);
  if (!patch) return {};
  const { id } = session;
  const sessions = { ...state.sessions, [id]: { ...session, ...patch } };
  if (msg.type !== 'permissionResponse') return { sessions };
  const events = state.transcripts[id] ?? [];
  const asked = events.find((e) => (e.data as PermissionRequestData).requestId === msg.requestId);
  const resolved: TranscriptEvent = {
    seq: (events.at(-1)?.seq ?? 0) + 1,
    ts: Date.now(),
    kind: 'permission',
    data: {
      ...(asked?.data as PermissionRequestData),
      resolution: msg.allow ? 'allow' : 'deny',
      resolvedBy: 'user',
      answers: msg.answers,
      denyMessage: msg.denyMessage,
    },
  };
  return { sessions, transcripts: { ...state.transcripts, [id]: [...events, resolved] } };
}

/**
 * A store for one island. It is drawn from a copy of its own (mocks/store), so that several stand
 * side by side in different states. A press on it lends it the app's store, and from then on what is
 * tapped is what the app does, answers included, until a press elsewhere puts the canvas's own back.
 */
export function OwnStore({ start, children }: { start: () => Partial<State>; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(start);
  const [lent, setLent] = useState(false);
  /** The canvas's, while this island has it. */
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
    const onSent = (e: Event) => {
      const msg = (e as CustomEvent<ClientMessage>).detail;
      setTimeout(() => canvas.current && useStore.setState((state) => answer(state, msg)), ANSWER_MS);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('kubi:sent', onSent);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('kubi:sent', onSent);
    };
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
