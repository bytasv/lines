import { useLayoutEffect, useRef, useState } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import { IconArrowRight, IconCheck, IconDots, IconEye, IconInbox, IconInboxOff, IconX } from '@tabler/icons-react';
import { isLinesSession } from '@lines/shared';
import type { InboxEntry } from '../lib/inbox';
import { primeKeyboard } from '../lib/keyboardPrimer';
import { linesActivity } from '../lib/lines';
import { openSessions } from '../lib/sessionTabs';
import { useExitDelay } from '../lib/useExitDelay';
import { useInbox, useInboxCount, useKeptScroll, type InboxSection, type OpenInbox } from '../lib/useInbox';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { useStore } from '../store';
import { BrandMark } from './BrandMark';
import { emptyWords, Fold, InboxActs, InboxBody, InboxFilterSwitch, InboxSectionList, useCanComplete, useOtherMachine, useRowState, useRowTab } from './Inbox';
import { inboxName } from './InboxButton';
import { LinesGlow } from './LinesMark';
import { LinesFoot, LinesTalk, useLinesPanel } from './LinesTalk';
import {
  Count,
  NewSessionTile,
  OnlineDot,
  PHONE_PALETTE,
  PhoneBar,
  PhoneIconButton,
  PhoneNotice,
  PushNotice,
  StatusLine,
  StatusMark,
} from './PhoneBar';
import styles from './Phone.module.css';

const MORPH_MS = 380;
const MORPH_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** The rows' own corners. */
const ROW_RADIUS = 12;

/**
 * The Lines mark in the corner of a phone's screens, as on the desktop's rail: one
 * button over them all, which stays put while they move. It opens the inbox, and while
 * that is up its way out stands in the same place, back to the screen under it.
 */
export function PhoneInboxButton() {
  const open = useStore((s) => s.inboxOpen);
  const setOpen = useStore((s) => s.setInboxOpen);
  const count = useInboxCount();
  const { lines } = useLinesPanel();
  return (
    <UnstyledButton
      className={`${PHONE_PALETTE} ${styles.logo}`}
      aria-label={open ? 'Close the inbox' : inboxName(count)}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      {open ? (
        <span className={styles.out}>
          <IconX size={15} stroke={2.2} />
        </span>
      ) : (
        <span className={styles.plate}>
          <BrandMark bare height={16} />
          <LinesGlow activity={linesActivity({ status: lines?.status })} />
          {count.waiting > 0 ? <Count n={count.waiting} /> : count.finished && <span className={styles.finished} />}
        </span>
      )}
    </UnstyledButton>
  );
}

/**
 * A phone's inbox: the open sessions, then the others that have something for the user, each
 * of them once. It lies over the lists and under the session, which shrinks into its row as
 * this comes up and grows back out of the one that is picked.
 */
export function PhoneInbox() {
  const shown = useStore((s) => s.inboxOpen);
  const toSession = useStore((s) => s.phoneView === 'session');
  const current = useStore((s) => s.selectedSessionId);
  // Kept while the session grows back over it, or while it goes.
  const leaving = useExitDelay(shown, MORPH_MS + 40) !== 'hidden';
  const list = useRef<HTMLDivElement>(null);
  // How it came up is settled then: the session under it may be closed from here.
  const [rises, setRises] = useState(!toSession);
  const [was, setWas] = useState(shown);
  if (was !== shown) {
    setWas(shown);
    if (shown) setRises(!toSession);
  }
  useMorph(list, shown, toSession, current);
  if (!shown && !leaving) return null;
  return (
    <section
      ref={list}
      className={`${PHONE_PALETTE} ${styles.over}`}
      data-rise={(shown && rises) || undefined}
      data-sink={(!shown && !toSession) || undefined}
      aria-label="Inbox"
      inert={!shown}
      data-lines-panel
    >
      <List root={list} />
    </section>
  );
}

function List({ root }: { root: React.RefObject<HTMLElement | null> }) {
  const inbox = useInbox(root);
  const { rows, dealt, markAllSeen } = inbox;
  const scroll = useRef<HTMLDivElement>(null);
  const tabs = useStore((s) => s.sessionTabs);
  const current = useStore((s) => s.selectedSessionId);
  const closeOthers = useStore((s) => s.closeOtherSessionTabs);
  const requestNewSession = useStore((s) => s.requestNewSession);
  const labels = useSessionTabLabels();
  const { lines, talking } = useLinesPanel();
  const showSession = useStore((s) => s.showSession);

  useKeptScroll(scroll, !talking && inbox.filter === 'visible');

  const open = openSessions(tabs).length;
  const left = rows.filter((row) => row.needsYou && !dealt(row.id)).length;
  const section = (name: InboxSection, entries: InboxEntry[]) => (
    <InboxSectionList section={name} rows={entries} inbox={inbox} className={`${styles.label} ${styles.fold}`}>
      <div className={styles.jumps}>
        {entries.map((entry) => (
          <Row key={entry.id} entry={entry} current={entry.open && entry.id === current} inbox={inbox} labels={labels} away={talking} />
        ))}
      </div>
    </InboxSectionList>
  );
  return (
    <>
      <PhoneBar
        corner
        title="Inbox"
        meta={[left > 0 && `${left} need${left === 1 ? 's' : ''} you`, `${open} open`].filter(Boolean).join(' · ')}
      >
        <UnstyledButton className={styles.seenAll} disabled={!markAllSeen} onClick={() => markAllSeen?.()}>
          Mark all seen
        </UnstyledButton>
        <NewSessionTile
          onClick={() => {
            primeKeyboard();
            requestNewSession();
          }}
        />
        <Menu position="bottom-end" width={190}>
          <Menu.Target>
            <PhoneIconButton label="Inbox actions">
              <IconDots size={18} />
            </PhoneIconButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item disabled={open < 2 || !current} onClick={closeOthers}>
              Close other sessions
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </PhoneBar>
      <PhoneNotice />
      <PushNotice />
      {!talking && (
        <div className={styles.filter}>
          <InboxFilterSwitch inbox={inbox} fullWidth onPick={() => scroll.current?.scrollTo(0, 0)} />
        </div>
      )}
      <div ref={scroll} className={styles.scroll} hidden={talking}>
        {section('open', rows.filter((row) => row.open))}
        {section('rest', rows.filter((row) => !row.open))}
        {rows.length === 0 && <p className={styles.none}>{emptyWords(inbox)}</p>}
      </div>
      {lines && talking && (
        <LinesTalk key={lines.id} session={lines} phone onFull={() => showSession(lines.id, { asSession: true })} />
      )}
      {lines && <LinesFoot session={lines} talking={talking} phone />}
    </>
  );
}

/** A session: the whole title and how it is going. A tap opens it in place, to read and to answer; one that cannot be reached is gone to. */
function Row({
  entry,
  current,
  inbox,
  labels,
  away,
}: {
  entry: InboxEntry;
  /** The session under the inbox. */
  current: boolean;
  inbox: OpenInbox;
  labels: ReturnType<typeof useSessionTabLabels>;
  away: boolean;
}) {
  const { id } = entry;
  const row = useRowState(entry, inbox);
  const tab = useRowTab(entry);
  const showSession = useStore((s) => s.showSession);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  const elsewhere = useOtherMachine(id);
  const wants = entry.kind !== null;
  // A tab that asks for nothing says first that its machine cannot be reached.
  const lost = !wants && tab ? labels.awayOf(tab) : null;
  const ends = useCanComplete(id, lost !== null) && (!wants || entry.kind === 'done');
  if (!row && !tab) return null;
  const session = row?.session;
  const verdict = row?.verdict ?? null;
  const completed = inbox.completed(id);
  const name = session?.name ?? tab?.name ?? 'Session';
  const unfolds = !!session && !lost && !isLinesSession(session);
  const open = unfolds && inbox.current === id && !away && (!verdict || inbox.held);
  const show = () => showSession(id);
  // The machine only where it is another one: the bar behind this says which this is.
  const machine = !entry.open || labels.showMachine ? labels.machineNameOf(session ? elsewhere : tab?.deviceId) : null;
  const place = [session ? labels.projectLabelOf(session) : tab?.project, machine].filter(Boolean).join(' · ');
  const onComplete = ends && !verdict ? () => inbox.complete(id) : undefined;
  const hidden = inbox.isHidden(id);
  const onHide = !completed && inbox.canHide(id) ? () => inbox.hide(id, !hidden) : undefined;
  // Between sessions that want nothing it is one tap, past the row that would open.
  const onGo = !wants && !completed ? show : undefined;
  const onClose = tab && !completed ? () => closeSessionTab(id, { alone: true }) : undefined;
  return (
    <div
      className={styles.jump}
      data-session={id}
      data-current={current || undefined}
      data-open={open || undefined}
      data-done={verdict !== null || undefined}
      data-quiet={(!wants && session?.status !== 'running') || undefined}
    >
      <UnstyledButton
        className={styles.jumpPick}
        data-corner={completed ? 2 : [onComplete, onGo, onClose].filter(Boolean).length}
        aria-current={current || undefined}
        aria-expanded={unfolds ? open : undefined}
        disabled={verdict !== null && (!entry.open || completed)}
        onClick={() => (unfolds ? inbox.setCurrent(open ? null : id) : show())}
      >
        <span className={styles.mark}>
          {verdict ? <IconCheck size={14} stroke={2.5} /> : session ? <StatusMark session={session} /> : <OnlineDot on={false} />}
        </span>
        <span className={styles.rowText}>
          <span className={styles.jumpName}>{name}</span>
          <span className={styles.rowMeta}>
            {verdict ??
              (session && !lost ? <StatusLine session={session} detail={null} project={place} /> : [lost, place].filter(Boolean).join(' · '))}
          </span>
        </span>
      </UnstyledButton>
      <div className={styles.jumpActs}>
        <InboxActs name={name} completed={completed} onComplete={onComplete} onUndo={() => inbox.undo(id)} onOpen={onGo} onClose={onClose} />
      </div>
      {row && (
        <Fold open={open}>
          <div className={styles.jumpBody}>
            <InboxBody entry={entry} row={row} inbox={inbox} onOpen={show} />
            <div className={styles.jumpMoves}>
              {inbox.canMarkSeen(id) && (
                <UnstyledButton onClick={() => inbox.markSeen(id)}>
                  <IconEye size={16} />
                  Mark seen
                </UnstyledButton>
              )}
              {onHide && (
                <UnstyledButton onClick={onHide}>
                  {hidden ? <IconInbox size={16} /> : <IconInboxOff size={16} />}
                  {hidden ? 'Show' : 'Hide'}
                </UnstyledButton>
              )}
              <UnstyledButton onClick={show}>
                <IconArrowRight size={15} />
                Go to session
              </UnstyledButton>
            </div>
          </div>
        </Fold>
      )}
    </div>
  );
}

/**
 * Plays the session's layer into its row as the inbox comes up over it, and out of the
 * picked one as that goes. The layer is moved and clipped, never scaled: the
 * transcript measures its rows to hold the reader's place, and a scaled measure
 * would move the text. Over a list there is no session to play with. A row further down
 * than the screen stays there: the inbox opens where it was left.
 */
function useMorph(
  list: React.RefObject<HTMLElement | null>,
  shown: boolean,
  toSession: boolean,
  current: string | null,
): void {
  const was = useRef(shown);
  useLayoutEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    const shell = list.current?.parentElement;
    const session = shell?.querySelector<HTMLElement>(':scope > [data-layer="2"]');
    if (!list.current || !shell || !session || !toSession) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const row = [...list.current.querySelectorAll<HTMLElement>('[data-session]')].find((el) => el.dataset.session === current);
    const whole: Keyframe = { transform: 'none', clipPath: 'inset(0px 0px 0px 0px round 0px)' };
    const small = row ? rowFrame(shell, row) : whole;
    session.animate(
      shown
        ? [{ ...whole, opacity: 1 }, { opacity: 1, offset: 0.55 }, { ...small, opacity: 0 }]
        : [{ ...small, opacity: 0 }, { opacity: 1, offset: 0.35 }, { ...whole, opacity: 1 }],
      { duration: MORPH_MS, easing: MORPH_EASE },
    );
  }, [list, shown, toSession, current]);
}

/** The session's layer cut down to `row`, or gone over the edge it is behind: what is left of it starts at its own bar, under the status bar. */
function rowFrame(shell: HTMLElement, row: HTMLElement): Keyframe {
  const box = shell.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  // On Kubi's canvas the shell can be zoomed: from screen pixels to its own.
  const zoom = box.width / shell.offsetWidth || 1;
  const [width, height] = [rect.width / zoom, rect.height / zoom];
  const left = (rect.left - box.left) / zoom;
  const top = Math.max(-height, Math.min(shell.offsetHeight, (rect.top - box.top) / zoom));
  const bar = row.closest('section')?.querySelector('header');
  const above = bar ? parseFloat(getComputedStyle(bar).paddingTop) : 0;
  const right = shell.offsetWidth - width;
  const bottom = shell.offsetHeight - above - height;
  return {
    transform: `translate(${left}px, ${top - above}px)`,
    clipPath: `inset(${above}px ${right}px ${bottom}px 0px round ${ROW_RADIUS}px)`,
  };
}
