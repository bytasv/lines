import { useLayoutEffect, useMemo, useRef } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import { IconDots, IconX } from '@tabler/icons-react';
import type { SessionTabRef } from '@lines/shared';
import { primeKeyboard } from '../lib/keyboardPrimer';
import { lastSaid } from '../lib/lastSaid';
import { openSessions } from '../lib/sessionTabs';
import { useExitDelay } from '../lib/useExitDelay';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { useWaitingCount } from '../lib/useWaitingCount';
import { useStore } from '../store';
import {
  NewSessionTile,
  OnlineDot,
  PHONE_PALETTE,
  PhoneBack,
  PhoneBar,
  PhoneIconButton,
  PhoneNotice,
  StatusLine,
  StatusMark,
} from './PhoneBar';
import styles from './Phone.module.css';

const MORPH_MS = 380;
const MORPH_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** The rows' own corners. */
const ROW_RADIUS = 12;

/**
 * What a phone's counter opens: the open sessions, from any machine, a full-width
 * row each. It lies over the lists and under the session, which shrinks into its
 * row as this comes up and grows back out of the one that is picked.
 */
export function OpenSessions() {
  const shown = useStore((s) => s.phoneView === 'open');
  const toSession = useStore((s) => s.phoneView === 'session');
  const current = useStore((s) => s.selectedSessionId);
  // Kept while the session grows back, or while it slides off the list under it.
  const leaving = useExitDelay(shown, 420) !== 'hidden';
  const list = useRef<HTMLDivElement>(null);
  useMorph(list, shown, toSession, current);
  if (!shown && !leaving) return null;
  return (
    <section
      ref={list}
      className={`${PHONE_PALETTE} ${styles.over}`}
      data-aside={(!shown && !toSession) || undefined}
      aria-label="Open sessions"
      inert={!shown}
    >
      <List />
    </section>
  );
}

function List() {
  const tabs = useStore((s) => s.sessionTabs);
  const open = useMemo(() => openSessions(tabs), [tabs]);
  const ids = useMemo(() => open.map((t) => t.id), [open]);
  const waiting = useWaitingCount({ among: ids });
  const current = useStore((s) => s.selectedSessionId);
  const setPhoneView = useStore((s) => s.setPhoneView);
  const closeOthers = useStore((s) => s.closeOtherSessionTabs);
  const requestNewSession = useStore((s) => s.requestNewSession);
  const labels = useSessionTabLabels();
  return (
    <>
      <PhoneBar
        lead={
          <PhoneBack
            label={current ? 'Back to the session' : 'Back to the sessions'}
            onClick={() => setPhoneView(current ? 'session' : 'sessions')}
          />
        }
        title="Open sessions"
        meta={waiting > 0 ? `${open.length} open · ${waiting} waiting on you` : `${open.length} open`}
      >
        <NewSessionTile
          onClick={() => {
            primeKeyboard();
            requestNewSession();
          }}
        />
        <Menu position="bottom-end" width={170}>
          <Menu.Target>
            <PhoneIconButton label="Open sessions actions">
              <IconDots size={18} />
            </PhoneIconButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item disabled={open.length < 2 || !current} onClick={closeOthers}>
              Close others
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </PhoneBar>
      <PhoneNotice />
      <div className={styles.scroll}>
        <div className={styles.jumps}>
          {open.map((tab) => (
            <Row key={tab.id} tab={tab} current={tab.id === current} labels={labels} />
          ))}
          {open.length === 0 && <p className={styles.none}>No open sessions</p>}
        </div>
      </div>
    </>
  );
}

/** The whole title, how it is going, and the last thing said, in a session this browser has loaded. */
function Row({
  tab,
  current,
  labels,
}: {
  tab: SessionTabRef;
  current: boolean;
  labels: ReturnType<typeof useSessionTabLabels>;
}) {
  const session = useStore((s) => s.sessions[tab.id]);
  const events = useStore((s) => s.transcripts[tab.id]);
  const primary = useStore((s) => s.primaryDeviceId);
  const showSession = useStore((s) => s.showSession);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  const deviceId = useStore((s) => s.sessionMachine[tab.id]) ?? tab.deviceId;
  const last = useMemo(() => (events ? lastSaid(events) : null), [events]);
  const name = session?.name ?? tab.name ?? 'Session';
  // The machine only where it is another one: the bar behind this says which this is.
  const machine = labels.showMachine && deviceId !== primary ? labels.machineNameOf(deviceId) : null;
  const project = session ? labels.projectLabelOf(session) : tab.project;
  const place = [project, machine].filter(Boolean).join(' · ');
  const away = labels.awayOf(tab);
  return (
    <div className={styles.jump} data-session={tab.id} data-current={current || undefined}>
      <UnstyledButton className={styles.jumpPick} aria-current={current || undefined} onClick={() => showSession(tab.id)}>
        <span className={styles.mark}>{session ? <StatusMark session={session} /> : <OnlineDot on={false} />}</span>
        <span className={styles.rowText}>
          <span className={styles.jumpName}>{name}</span>
          <span className={styles.rowMeta}>
            {session && !away ? (
              <StatusLine session={session} detail={null} project={place} />
            ) : (
              [away, place].filter(Boolean).join(' · ')
            )}
          </span>
          {last && <span className={styles.jumpLast}>{last}</span>}
        </span>
      </UnstyledButton>
      <UnstyledButton
        className={styles.jumpClose}
        aria-label={`Close ${name}`}
        onClick={() => closeSessionTab(tab.id, { alone: true })}
      >
        <IconX size={14} />
      </UnstyledButton>
    </div>
  );
}

/**
 * Plays the session's layer into its row as the list comes up, and out of the
 * picked one as it goes. The layer is moved and clipped, never scaled: the
 * transcript measures its rows to hold the reader's place, and a scaled measure
 * would move the text.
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
    if (!list.current || !shell || !session || (!shown && !toSession)) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const row = [...list.current.querySelectorAll<HTMLElement>('[data-session]')].find((el) => el.dataset.session === current);
    row?.scrollIntoView({ block: 'nearest' });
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

/** The session's layer cut down to `row`: what is left of it starts at its own bar, under the status bar. */
function rowFrame(shell: HTMLElement, row: HTMLElement): Keyframe {
  const box = shell.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  // On Kubi's canvas the shell can be zoomed: from screen pixels to its own.
  const zoom = box.width / shell.offsetWidth || 1;
  const [left, top] = [(rect.left - box.left) / zoom, (rect.top - box.top) / zoom];
  const [width, height] = [rect.width / zoom, rect.height / zoom];
  const bar = row.closest('section')?.querySelector('header');
  const above = bar ? parseFloat(getComputedStyle(bar).paddingTop) : 0;
  const right = shell.offsetWidth - width;
  const bottom = shell.offsetHeight - above - height;
  return {
    transform: `translate(${left}px, ${top - above}px)`,
    clipPath: `inset(${above}px ${right}px ${bottom}px 0px round ${ROW_RADIUS}px)`,
  };
}
