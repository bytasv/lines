import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconArrowRight, IconCheck, IconChevronRight, IconCircleCheck, IconEye, IconInbox, IconInboxOff, IconX, type Icon } from '@tabler/icons-react';
import {
  ASSET_DELETE_TOOL,
  assetsToDelete,
  GEN_PROPOSE_TOOL,
  isLinesSession,
  isStudio,
  packageStepReady,
  type PermissionRequestData,
  type SessionMeta,
  type SessionTabRef,
  type TranscriptEvent,
} from '@lines/shared';
import { useCanOnSession } from '../lib/can';
import { formatAgo, sessionActivityAt, sessionRowMeta, sessionStatusDetail } from '../lib/format';
import { kindNow, openRequest, planEdited, type InboxEntry, type InboxFilter } from '../lib/inbox';
import { lastSaid } from '../lib/lastSaid';
import { useIsPhone } from '../lib/layout';
import { sessionActions } from '../lib/sessionActions';
import { START_SESSION_TOOL } from '../lib/startSession';
import { genGist } from '../lib/genCard';
import { toolSummary } from '../lib/toolFields';
import { dictatingIn, useInbox, useInboxFold, useKeptScroll, verdictOf, type InboxSection, type OpenInbox } from '../lib/useInbox';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { useStepResolver } from '../lib/useStepResolver';
import { headerView } from '../lib/workflowHeader';
import { useStore } from '../store';
import { send } from '../ws';
import { AskCard, askStyles } from './AskCard';
import cs from './Composer.module.css';
import styles from './Inbox.module.css';
import { InboxReply } from './InboxReply';
import { PermissionPrompt } from './PermissionPrompt';
import { OnlineDot, StatusMark } from './PhoneBar';
import { PillSwitch } from './PillSwitch';
import { PlanAsk, planParts } from './PlanAsk';
import { PressTooltip } from './PressTooltip';

/** As much of what the agent last said as a row has room for, once it is open. */
const SAID_CHARS = 500;

// --- what a row shows, on a desktop and on a phone ----------------------------

export interface RowState {
  session: SessionMeta;
  /** What came of it, once its session was dealt with. */
  verdict: string | null;
  /** The request to answer here. Null for what asks none, or one that only its own session can show. */
  ask: PermissionRequestData | null;
  events: readonly TranscriptEvent[] | undefined;
  loaded: boolean;
  /** One line for a closed row: the command, the question, the plan's name, the last words. */
  gist: string | null;
  /** The gist is code. */
  code: boolean;
}

function gistOf(entry: InboxEntry, session: SessionMeta, ask: PermissionRequestData | null, events: RowState['events']): string | null {
  switch (entry.kind) {
    case null:
      return null;
    case 'permission':
    case 'question': {
      if (!ask) return sessionStatusDetail(session);
      if (ask.elicitation) return ask.elicitation.message || null;
      if (ask.toolName === START_SESSION_TOOL) return typeof ask.input.title === 'string' ? ask.input.title : null;
      if (ask.toolName === GEN_PROPOSE_TOOL) return genGist(ask.input);
      if (ask.toolName === ASSET_DELETE_TOOL) return `Delete ${assetsToDelete(ask.input).map((a) => a.name).join(', ')}`;
      return toolSummary({ type: 'tool', id: ask.requestId, name: ask.toolName, input: ask.input }) || null;
    }
    case 'plan':
      return ask && planParts(String(ask.input.plan ?? '')).title;
    case 'failed':
      return session.errorMessage ?? null;
    default:
      return events ? lastSaid(events) : null;
  }
}

/** The tab a row stands for; none in the section of those that are not open. */
export function useRowTab(entry: InboxEntry): SessionTabRef | undefined {
  return useStore((s) => (entry.open ? s.sessionTabs.find((tab) => tab.id === entry.id) : undefined));
}

/** Null while the session is not here: gone, or an open one on a machine this browser has not reached. */
export function useRowState(entry: InboxEntry, inbox: OpenInbox): RowState | null {
  const { id } = entry;
  const session = useStore((s) => s.sessions[id]);
  const events = useStore((s) => s.transcripts[id]);
  const loaded = useStore((s) => s.transcriptLoaded[id] === true);
  const dealt = inbox.dealt(id);
  const open = useMemo(() => (session ? openRequest(session, events, loaded) : null), [session, events, loaded]);
  // The last one it showed is what the answer is looked up by. It stays while the row folds, and
  // before that: its answer is in the transcript a moment before the session has gone on.
  const last = useRef<{ ask: PermissionRequestData; session: SessionMeta } | null>(null);
  if (open) last.current = { ask: open, session };
  const stays = dealt || last.current?.session === session;
  const ask = open ?? (stays && last.current ? last.current.ask : null);
  return useMemo(() => {
    if (!session) return null;
    return {
      session,
      events,
      loaded,
      ask,
      verdict: dealt ? verdictOf(session, inbox.told(id), ask, events) : null,
      gist: gistOf(entry, session, ask, events),
      code: ask?.toolName === 'Bash',
    };
    // `told` belongs to the inbox, which renders its rows whenever that changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry, session, events, loaded, ask, dealt, inbox.told(id)]);
}

/** Opens and closes the height of what it holds. That is only there while it can be seen: a card takes the focus as it mounts. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const [there, setThere] = useState(open);
  // The keyboard does not fold away with what had it: the list takes it, for Esc and Tab to go on from.
  useLayoutEffect(() => {
    if (open || !el.current?.contains(document.activeElement)) return;
    el.current.closest<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (open) {
      setThere(true);
      return;
    }
    const timer = setTimeout(() => setThere(false), 240);
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <div ref={el} className={styles.fold} data-open={open || undefined} inert={!open}>
      <div>{(open || there) && children}</div>
    </div>
  );
}

/** One line, and the one thing to do about it. */
export function Move({ text, label, onClick }: { text: string; label: string; onClick: () => void }) {
  const phone = useIsPhone();
  return (
    <AskCard label={text} className={styles.card} phone={phone} testId="inbox-move">
      <div className={`${askStyles.actions} ${styles.move}`}>
        <span>{text}</span>
        <UnstyledButton className={cs.primaryButton} onClick={onClick}>
          {label}
        </UnstyledButton>
      </div>
    </AskCard>
  );
}

/**
 * A finished step, and its approval where that is nothing but a yes: what the step row
 * of the session would ask about first, or offer in another form, is left to it.
 */
function StepAsk({ session, inbox, onOpen }: { session: SessionMeta; inbox: OpenInbox; onOpen: () => void }) {
  const { findWorkflow, resolveStepContent } = useStepResolver();
  // Steps are looked up in the library of the machine on screen.
  const here = useOtherMachine(session.id) === undefined;
  const state = session.workflow;
  const workflow = state && (state.def ?? findWorkflow(state.workflowId));
  const at = state?.stepIndex ?? 0;
  const content = workflow?.steps[at] && resolveStepContent(workflow.steps[at]);
  const next = workflow?.steps[at + 1] && (resolveStepContent(workflow.steps[at + 1])?.name ?? 'the next step');
  const button =
    here && state && workflow
      ? headerView({
          state,
          status: session.status,
          backgroundCount: session.backgroundTasks?.length ?? 0,
          interruptedAt: session.interruptedAt,
          choosingConcept: isStudio(workflow) && at === 0,
          packageBlocked: !packageStepReady(state, workflow, content),
          planDesign: session.permissionMode === 'plan' && session.planDesign === true,
          rendersNext: isStudio(workflow) && at === 1,
        }).button
      : null;
  const plain = button?.kind === 'approve' && !button.confirm && !button.busy && !button.disabled;
  const done = `${content?.name ?? `Step ${at + 1}`} is finished.`;
  if (!plain) return <Move text={done} label="Open session" onClick={onOpen} />;
  return (
    <Move
      text={next ? `${done} Next is ${next}.` : `${done} It is the last step.`}
      label={button.label}
      onClick={() => {
        if (!send({ type: 'workflowApprove', sessionId: session.id, stepIndex: at })) return;
        inbox.tell(session.id, next ? `Approved. ${next} is next` : 'Approved');
      }}
    />
  );
}

/** What is asked, in the app's own card for it. */
function Ask({ entry, row, inbox, onOpen }: BodyProps) {
  const { session, ask, events, loaded } = row;
  const { id } = session;
  const tell = (type: 'retryTurn' | 'continueTurn', words: string) => {
    if (send({ type, sessionId: id })) inbox.tell(id, words);
  };
  switch (entry.kind) {
    case 'interrupted':
      return <Move text="Stopped when the app closed." label="Continue" onClick={() => tell('continueTurn', 'Going on')} />;
    case 'failed':
      return session.errorKind === 'auth' ? (
        <Move text={session.errorMessage ?? 'Sign in to go on.'} label="Open session" onClick={onOpen} />
      ) : (
        <Move text={session.errorMessage ?? 'The turn failed.'} label="Retry" onClick={() => tell('retryTurn', 'Trying again')} />
      );
    case 'parked':
      return <StepAsk session={session} inbox={inbox} onOpen={onOpen} />;
    case 'done':
    case null:
      return null;
    default:
      if (ask && entry.kind === 'plan') return <PlanAsk key={ask.requestId} sessionId={id} data={ask} />;
      if (ask) return <PermissionPrompt key={ask.requestId} sessionId={id} data={ask} docked={{ more: 0 }} />;
      if (!loaded || !events) return <p className={styles.wait}>Loading…</p>;
      return (
        <Move
          text={entry.kind === 'plan' ? 'Read this plan in its session.' : 'Answer this one in its session.'}
          label="Open session"
          onClick={onOpen}
        />
      );
  }
}

interface BodyProps {
  entry: InboxEntry;
  row: RowState;
  inbox: OpenInbox;
  onOpen: () => void;
}

/** An open row: what the agent said, what it asks, and a line back. */
export function InboxBody(props: BodyProps) {
  const { row, inbox } = props;
  const { session, events, loaded } = row;
  const theirs = inbox.isTheirs(session.id);
  const kind = props.entry.kind ?? (theirs ? null : kindNow(session));
  const entry = { ...props.entry, kind };
  // A plan the card cannot show as it is now is for its own session to show.
  const unread =
    kind === 'plan' &&
    row.ask !== null &&
    (!String(row.ask.input.plan ?? '').trim() || planEdited(events, row.ask.requestId));
  const ask = unread ? null : row.ask;
  const said = useMemo(() => {
    // What a failed turn ended on is the error, which stands in its card.
    const talk =
      kind === 'failed' ? events?.filter((e) => e.kind !== 'sdk' || (e.data as { type?: string }).type !== 'result') : events;
    return talk ? lastSaid(talk, { max: SAID_CHARS, lines: true }) : null;
  }, [kind, events]);
  const talk = said ? <p className={styles.said}>{said}</p> : !loaded && !kind && <p className={styles.wait}>Loading…</p>;
  // Run by the installed app, or on somebody else's machine: shown here, and answered there.
  if (session.readOnly || theirs) return <div className={styles.body}>{talk}</div>;
  const asks = kind === 'permission' || kind === 'question' || kind === 'plan';
  // A question has a line of its own for that. A sign-in takes no words, and what is not
  // here to be answered cannot be answered with words either.
  const replies =
    kind !== 'question' && !(asks && (!ask || ask.elicitation)) && !(kind === 'failed' && session.errorKind === 'auth');
  // Dealt with elsewhere while somebody writes: what they write is a message now.
  const late = inbox.held && inbox.current === entry.id && kind !== 'question';
  return (
    <div className={styles.body}>
      {talk}
      {!late && <Ask {...props} entry={entry} row={{ ...row, ask }} />}
      {replies && (
        <InboxReply
          session={session}
          kind={late || !kind ? 'done' : kind}
          ask={late ? null : ask}
          onSent={(words) => {
            inbox.tell(session.id, `You: “${words}”`);
            // One that wanted nothing has no line to say so in: that it folds is the sign.
            if (!props.entry.kind) inbox.setCurrent(null);
          }}
        />
      )}
    </div>
  );
}

function Act({ icon: Glyph, size = 16, tip, label, onClick }: { icon: Icon; size?: number; tip: string; label: string; onClick: () => void }) {
  return (
    <PressTooltip label={tip} openDelay={250} position="top" offset={4}>
      <UnstyledButton className={styles.act} aria-label={label} onClick={onClick}>
        <Glyph size={size} />
      </UnstyledButton>
    </PressTooltip>
  );
}

/** A row's corner: what to do with the session without going there. Once completed, only taking that back. */
export function InboxActs({
  name,
  completed,
  onComplete,
  onSeen,
  hidden = false,
  onHide,
  onUndo,
  onOpen,
  onClose,
}: {
  name: string;
  completed: boolean;
  /** Only for a session that is not working. */
  onComplete?: () => void;
  /** Only for one that wants something. */
  onSeen?: () => void;
  /** It is out of the inbox: `onHide` puts it back. */
  hidden?: boolean;
  onHide?: () => void;
  onUndo: () => void;
  onOpen?: () => void;
  onClose?: () => void;
}) {
  if (completed) {
    return (
      <span className={styles.acts} data-stays>
        <UnstyledButton className={`${cs.ghostButton} ${styles.undo}`} onClick={onUndo}>
          Undo
        </UnstyledButton>
      </span>
    );
  }
  return (
    <span className={styles.acts}>
      {onComplete && <Act icon={IconCircleCheck} tip="Mark completed" label={`Mark ${name} completed`} onClick={onComplete} />}
      {onSeen && <Act icon={IconEye} tip="Mark seen" label={`Mark ${name} seen`} onClick={onSeen} />}
      {onHide &&
        (hidden ? (
          <Act icon={IconInbox} tip="Show in inbox" label={`Show ${name} in the inbox`} onClick={onHide} />
        ) : (
          <Act icon={IconInboxOff} tip="Hide from inbox" label={`Hide ${name} from the inbox`} onClick={onHide} />
        ))}
      {onOpen && <Act icon={IconArrowRight} size={15} tip="Go to session" label={`Go to ${name}`} onClick={onOpen} />}
      {onClose && <Act icon={IconX} size={14} tip="Close tab" label={`Close ${name}`} onClick={onClose} />}
    </span>
  );
}

/** Which sessions are listed, over the list. */
export function InboxFilterSwitch({ inbox, onPick, fullWidth }: { inbox: OpenInbox; onPick: () => void; fullWidth?: boolean }) {
  const { filter, setFilter, hiddenCount } = inbox;
  return (
    <PillSwitch<InboxFilter>
      aria-label="Which sessions to list"
      fullWidth={fullWidth}
      size={fullWidth ? 'lg' : 'md'}
      value={filter}
      onChange={(next) => {
        onPick();
        setFilter(next);
      }}
      items={[
        { value: 'visible', label: 'Inbox' },
        { value: 'hidden', label: hiddenCount ? `Hidden ${hiddenCount}` : 'Hidden' },
      ]}
    />
  );
}

const SECTION_TITLES: Record<InboxSection, string> = { open: 'Open', rest: 'Not open' };

/**
 * A section under its title, which folds it away and says how many are in there then. Nothing
 * without rows. Those that are not open can be hidden all at once, and hidden ones put back.
 */
export function InboxSectionList({
  section,
  rows,
  inbox,
  className,
  children,
}: {
  section: InboxSection;
  rows: readonly InboxEntry[];
  inbox: OpenInbox;
  className: string;
  children: ReactNode;
}) {
  const [folded, toggle] = useInboxFold(section);
  if (rows.length === 0) return null;
  const { filter, canHide, isHidden, hide } = inbox;
  const back = filter === 'hidden';
  const movable = section === 'rest' || back ? rows.filter(({ id }) => canHide(id) && isHidden(id) === back) : [];
  return (
    <>
      <div className={className}>
        <UnstyledButton
          className={styles.title}
          aria-expanded={!folded}
          // A recording in one of its rows would be lost with the row.
          onClick={(e) => !dictatingIn(e.currentTarget.closest('[aria-label="Inbox"]')) && toggle()}
        >
          {SECTION_TITLES[section]}
          {folded && <span>{rows.length}</span>}
          <IconChevronRight size={12} stroke={2.2} />
        </UnstyledButton>
        {movable.length > 0 && (
          <UnstyledButton
            className={`${cs.ghostButton} ${styles.moveAll}`}
            onClick={(e) => {
              toList(e.currentTarget);
              for (const { id } of movable) hide(id, !back);
            }}
          >
            {back ? 'Show all' : 'Hide all'}
          </UnstyledButton>
        )}
      </div>
      {!folded && children}
    </>
  );
}

/** What an empty list says. */
export function emptyWords({ filter, hiddenCount }: OpenInbox): string {
  if (filter === 'hidden') return 'No hidden sessions';
  return hiddenCount ? 'Everything here is hidden' : 'No open sessions';
}

/** Whether a session can be marked completed here, by the rules of its own menu, and is not at work. */
export function useCanComplete(id: string, unreachable = false): boolean {
  const session = useStore((s) => s.sessions[id]);
  const mayManage = useCanOnSession(id, 'manageSessions');
  if (!session || session.status === 'running') return false;
  const rights = { mayManage, mayDelete: false, hasGroupKey: false, unreachable };
  const { showManage, disabled, ending } = sessionActions(session, rights);
  return showManage && !disabled && ending === 'started';
}

// --- the desktop's list --------------------------------------------------------

/** The machine a session runs on, when it is not the one on screen. */
export function useOtherMachine(id: string): string | undefined {
  return useStore((s) => {
    const deviceId = s.sessionMachine[id];
    return deviceId === (s.primaryDeviceId ?? '') ? undefined : deviceId;
  });
}

/** The list has the keyboard back, for Esc and Tab to go on from, before what had it goes away. */
const toList = (el: Element | null) => el?.closest<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });

function Row({
  entry,
  inbox,
  labels: { projectLabelOf, machineNameOf, awayOf },
  away,
  onOpen,
}: {
  entry: InboxEntry;
  inbox: OpenInbox;
  labels: ReturnType<typeof useSessionTabLabels>;
  away: boolean;
  onOpen: (id: string) => void;
}) {
  const row = useRowState(entry, inbox);
  const tab = useRowTab(entry);
  const elsewhere = useOtherMachine(entry.id);
  const ends = useCanComplete(entry.id) && entry.kind === 'done';
  const pick = useRef<HTMLButtonElement>(null);
  const { current } = inbox;
  if (!row && !tab) return null;
  const session = row?.session;
  const verdict = row?.verdict ?? null;
  const name = session?.name ?? tab?.name ?? 'Session';
  const status = session && sessionRowMeta(session);
  const wants = entry.kind !== null;
  // A tab that asks for nothing says first that its machine cannot be reached.
  const lost = !wants && tab ? awayOf(tab) : null;
  // What Lines wants, it says in its own conversation, a click away in this panel. Out of
  // sight, no card is up either: one takes the keyboard as it mounts.
  const unfolds = !!session && !lost && !isLinesSession(session);
  const open = unfolds && current === entry.id && !away && (!verdict || inbox.held);
  const show = () => onOpen(entry.id);
  const place = session
    ? [projectLabelOf(session), machineNameOf(elsewhere), formatAgo(sessionActivityAt(session))]
    : [tab?.project, machineNameOf(tab?.deviceId)];
  return (
    <div
      className={styles.row}
      data-open={open || undefined}
      data-done={verdict !== null || undefined}
      data-quiet={(!wants && session?.status !== 'running') || undefined}
      data-session={entry.id}
    >
      <UnstyledButton
        ref={pick}
        className={styles.pick}
        aria-expanded={unfolds ? open : undefined}
        disabled={verdict !== null && (!entry.open || inbox.completed(entry.id))}
        onClick={() => (unfolds ? inbox.setCurrent(open ? null : entry.id) : show())}
      >
        <span className={styles.mark}>
          {verdict ? <IconCheck size={13} stroke={2.5} /> : session ? <StatusMark session={session} /> : <OnlineDot on={false} />}
        </span>
        <span className={styles.text}>
          <span className={styles.top}>
            <span className={styles.name}>{name}</span>
            <span className={styles.corner}>{place.filter(Boolean).join(' · ')}</span>
          </span>
          <span className={styles.meta}>
            {verdict ?? (
              <>
                <span className={styles.word} data-tone={status?.color}>
                  {lost ?? (status ? status.label.charAt(0).toUpperCase() + status.label.slice(1) : 'Not connected')}
                </span>
                {!open && row?.gist && (
                  <span className={styles.gist} data-code={row.code || undefined}>
                    {row.gist}
                  </span>
                )}
              </>
            )}
          </span>
        </span>
      </UnstyledButton>
      <InboxActs
        name={name}
        completed={inbox.completed(entry.id)}
        onComplete={ends && !verdict ? () => inbox.complete(entry.id) : undefined}
        onSeen={
          inbox.canMarkSeen(entry.id)
            ? () => {
                toList(pick.current);
                inbox.markSeen(entry.id);
              }
            : undefined
        }
        hidden={inbox.isHidden(entry.id)}
        onHide={
          inbox.canHide(entry.id)
            ? () => {
                toList(pick.current);
                inbox.hide(entry.id, !inbox.isHidden(entry.id));
              }
            : undefined
        }
        onUndo={() => inbox.undo(entry.id)}
        onOpen={show}
      />
      {row && (
        <Fold open={open}>
          <InboxBody entry={entry} row={row} inbox={inbox} onOpen={show} />
        </Fold>
      )}
    </div>
  );
}

/**
 * What the logo opens on a desktop: the open sessions, then the others that want something, each
 * to answer where it is listed. It stays as it was, `away`, while the conversation with Lines is in its place.
 */
export function Inbox({ away = false, onOpen }: { away?: boolean; onOpen: (id: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const inbox = useInbox(root);
  const labels = useSessionTabLabels();
  // Only what goes wrong in here: an older notice is about something else.
  const error = useStore((s) => s.actionError);
  const [before] = useState(error);
  // Before a card in it mounts, which may then take the keyboard from here.
  useLayoutEffect(() => {
    if (!away) root.current?.focus({ preventScroll: true });
  }, [away]);
  useKeptScroll(root, !away && inbox.filter === 'visible');
  const { markAllSeen } = inbox;
  const section = (name: InboxSection, rows: InboxEntry[]) => (
    <InboxSectionList section={name} rows={rows} inbox={inbox} className={styles.label}>
      {rows.map((entry) => (
        <Row key={entry.id} entry={entry} inbox={inbox} labels={labels} away={away} onOpen={onOpen} />
      ))}
    </InboxSectionList>
  );
  return (
    <div ref={root} className={`${cs.palette} ${styles.list}`} tabIndex={-1} hidden={away} aria-label="Inbox" role="group" data-testid="inbox">
      <div className={styles.head}>
        <InboxFilterSwitch inbox={inbox} onPick={() => root.current?.scrollTo(0, 0)} />
        <UnstyledButton
          className={cs.ghostButton}
          disabled={!markAllSeen}
          onClick={() => {
            toList(root.current);
            markAllSeen?.();
          }}
        >
          Mark all seen
        </UnstyledButton>
      </div>
      {error && error !== before && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {section('open', inbox.rows.filter((row) => row.open))}
      {section('rest', inbox.rows.filter((row) => !row.open))}
      {inbox.rows.length === 0 && <p className={styles.empty}>{emptyWords(inbox)}</p>}
    </div>
  );
}
