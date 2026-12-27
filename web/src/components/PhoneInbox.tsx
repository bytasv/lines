import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import { IconCheck, IconDots, IconX } from '@tabler/icons-react';
import { isLinesSession, type SessionTabRef } from '@lines/shared';
import type { InboxEntry } from '../lib/inbox';
import { primeKeyboard } from '../lib/keyboardPrimer';
import { lastSaid } from '../lib/lastSaid';
import { linesActivity } from '../lib/lines';
import { openSessions } from '../lib/sessionTabs';
import { useExitDelay } from '../lib/useExitDelay';
import { useInbox, useInboxCount, type OpenInbox } from '../lib/useInbox';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { useStore } from '../store';
import { BrandMark } from './BrandMark';
import { Fold, InboxActs, InboxBody, useCanComplete, useOtherMachine, useRowState } from './Inbox';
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
 * A phone's inbox: what has something for the user, then the sessions that are open, each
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
  const { rows, dealt, completed } = inbox;
  const tabs = useStore((s) => s.sessionTabs);
  const current = useStore((s) => s.selectedSessionId);
  const closeOthers = useStore((s) => s.closeOtherSessionTabs);
  const requestNewSession = useStore((s) => s.requestNewSession);
  const labels = useSessionTabLabels();
  const { lines, talking } = useLinesPanel();
  const showSession = useStore((s) => s.showSession);

  const all = useMemo(() => openSessions(tabs), [tabs]);
  // One completed here has lost its tab, and stays in its place to be taken back.
  const [held, setHeld] = useState(all);
  const next = [...held.filter((t) => all.some((a) => a.id === t.id) || completed(t.id)).map((t) => all.find((a) => a.id === t.id) ?? t),
    ...all.filter((a) => !held.some((t) => t.id === a.id))];
  if (next.length !== held.length || next.some((t, i) => t !== held[i])) setHeld(next);
  const open = held.filter((t) => !rows.some((row) => row.id === t.id));

  const waiting = rows.filter((row) => row.needsYou);
  const finished = rows.filter((row) => !row.needsYou);
  const left = waiting.filter((row) => !dealt(row.id)).length;
  const news = (entries: InboxEntry[]) =>
    entries.map((entry) => <News key={entry.id} entry={entry} inbox={inbox} labels={labels} away={talking} />);
  return (
    <>
      <PhoneBar
        corner
        title="Inbox"
        meta={[left > 0 && `${left} need${left === 1 ? 's' : ''} you`, `${all.length} open`].filter(Boolean).join(' · ')}
      >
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
            <Menu.Item disabled={finished.every((row) => dealt(row.id))} onClick={inbox.markSeen}>
              Mark finished as seen
            </Menu.Item>
            <Menu.Item disabled={all.length < 2 || !current} onClick={closeOthers}>
              Close other sessions
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </PhoneBar>
      <PhoneNotice />
      <PushNotice />
      <div className={styles.scroll} hidden={talking}>
        <Section label="Needs you">{news(waiting)}</Section>
        <Section label="Finished">{news(finished)}</Section>
        <Section label="Open">
          {open.map((tab) => (
            <Open key={tab.id} tab={tab} current={tab.id === current} inbox={inbox} labels={labels} />
          ))}
        </Section>
        {rows.length + open.length === 0 && <p className={styles.none}>No open sessions</p>}
      </div>
      {lines && talking && (
        <LinesTalk key={lines.id} session={lines} phone onFull={() => showSession(lines.id, { asSession: true })} />
      )}
      {lines && <LinesFoot session={lines} talking={talking} phone />}
    </>
  );
}

function Section({ label, children }: { label: string; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <>
      <div className={styles.label}>{label}</div>
      <div className={styles.jumps}>{children}</div>
    </>
  );
}

type Labels = ReturnType<typeof useSessionTabLabels>;

/** A session with something for the user, answered where it is listed. */
function News({ entry, inbox, labels, away }: { entry: InboxEntry; inbox: OpenInbox; labels: Labels; away: boolean }) {
  const { id } = entry;
  const row = useRowState(entry, inbox);
  const showSession = useStore((s) => s.showSession);
  const elsewhere = useOtherMachine(id);
  const ends = useCanComplete(id) && entry.kind === 'done';
  const el = useRef<HTMLDivElement>(null);
  const { current, moved } = inbox;
  useEffect(() => {
    if (moved && current === id) el.current?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moved]);
  if (!row) return null;
  const { session, verdict, gist } = row;
  const open = current === id && !away && (!verdict || inbox.held);
  const show = () => showSession(id);
  const lines = isLinesSession(session);
  const place = [labels.projectLabelOf(session), labels.machineNameOf(elsewhere)].filter(Boolean).join(' · ');
  return (
    <div ref={el} className={styles.jump} data-session={id} data-open={open || undefined} data-done={verdict !== null || undefined}>
      <UnstyledButton
        className={styles.jumpPick}
        data-wide={ends || undefined}
        aria-expanded={open}
        disabled={verdict !== null}
        onClick={() => (lines ? show() : inbox.setCurrent(open ? null : id))}
      >
        <span className={styles.mark}>{verdict ? <IconCheck size={14} stroke={2.5} /> : <StatusMark session={session} />}</span>
        <span className={styles.rowText}>
          <span className={styles.jumpName}>{session.name}</span>
          <span className={styles.rowMeta}>
            {verdict ?? <StatusLine session={session} detail={null} project={place} />}
          </span>
          {!open && !verdict && gist && <span className={styles.jumpLast}>{gist}</span>}
        </span>
      </UnstyledButton>
      <div className={styles.jumpActs}>
        <InboxActs
          name={session.name}
          completed={inbox.completed(id)}
          onComplete={ends && !verdict ? () => inbox.complete(id) : undefined}
          onUndo={() => inbox.undo(id)}
          onOpen={show}
        />
      </div>
      <Fold open={open}>
        <div className={styles.jumpBody}>
          <InboxBody entry={entry} row={row} inbox={inbox} onOpen={show} />
        </div>
      </Fold>
    </div>
  );
}

/** An open session: the whole title, how it is going, and the last thing said, where this browser has loaded it. A tap goes there. */
function Open({ tab, current, inbox, labels }: { tab: SessionTabRef; current: boolean; inbox: OpenInbox; labels: Labels }) {
  const { id } = tab;
  const session = useStore((s) => s.sessions[id]);
  const events = useStore((s) => s.transcripts[id]);
  const showSession = useStore((s) => s.showSession);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  const elsewhere = useOtherMachine(id);
  const away = labels.awayOf(tab);
  const ends = useCanComplete(id, away !== null);
  const ended = inbox.completed(id);
  const last = useMemo(() => (events ? lastSaid(events) : null), [events]);
  const name = session?.name ?? tab.name ?? 'Session';
  // The machine only where it is another one: the bar behind this says which this is.
  const machine = labels.showMachine ? labels.machineNameOf(session ? elsewhere : tab.deviceId) : null;
  const place = [session ? labels.projectLabelOf(session) : tab.project, machine].filter(Boolean).join(' · ');
  return (
    <div className={styles.jump} data-session={id} data-current={current || undefined} data-done={ended || undefined}>
      <UnstyledButton
        className={styles.jumpPick}
        data-wide={ends || undefined}
        aria-current={current || undefined}
        disabled={ended}
        onClick={() => showSession(id)}
      >
        <span className={styles.mark}>
          {ended ? <IconCheck size={14} stroke={2.5} /> : session ? <StatusMark session={session} /> : <OnlineDot on={false} />}
        </span>
        <span className={styles.rowText}>
          <span className={styles.jumpName}>{name}</span>
          <span className={styles.rowMeta}>
            {ended ? (
              'Completed'
            ) : session && !away ? (
              <StatusLine session={session} detail={null} project={place} />
            ) : (
              [away, place].filter(Boolean).join(' · ')
            )}
          </span>
          {last && !ended && <span className={styles.jumpLast}>{last}</span>}
        </span>
      </UnstyledButton>
      <div className={styles.jumpActs}>
        <InboxActs
          name={name}
          completed={ended}
          onComplete={ends ? () => inbox.complete(id) : undefined}
          onUndo={() => inbox.undo(id)}
          onClose={() => closeSessionTab(id, { alone: true })}
        />
      </div>
    </div>
  );
}

/**
 * Plays the session's layer into its row as the inbox comes up over it, and out of the
 * picked one as that goes. The layer is moved and clipped, never scaled: the
 * transcript measures its rows to hold the reader's place, and a scaled measure
 * would move the text. Over a list there is no session to play with. A row further down
 * than the screen stays there: the inbox opens on what needs the user, which is on top.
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
