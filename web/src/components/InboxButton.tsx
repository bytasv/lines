import { useRef, type CSSProperties } from 'react';
import { Popover, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { useLocation, useNavigate } from 'react-router-dom';
import { isLinesSession } from '@lines/shared';
import { linesActivity } from '../lib/lines';
import { coveredByOverlay, dialogOpen, MOD } from '../lib/platform';
import type { InboxCount } from '../lib/inbox';
import { dictatingIn, useInboxCount } from '../lib/useInbox';
import { useStore } from '../store';
import { BrandMark, LOCAL_BUILD_NOTE } from './BrandMark';
import { Inbox } from './Inbox';
import styles from './Inbox.module.css';
import { LinesGlow } from './LinesMark';
import { LinesFoot, LinesTalk, useLinesPanel } from './LinesTalk';

/** "Inbox", with what is in it, for a screen reader: the marks are only drawn. */
export function inboxName({ waiting, finished }: InboxCount): string {
  if (waiting > 0) return `Inbox, ${waiting} need${waiting === 1 ? 's' : ''} you`;
  return finished ? 'Inbox, something finished' : 'Inbox';
}

/**
 * The Lines mark as the way into the inbox: how many sessions need you on its corner,
 * or a green dot once something has finished. ⌘J opens it too, and closes it.
 *
 * On the machine rail, and in the documentation's header, which has no rail.
 */
export function InboxButton({ placement }: { placement: 'rail' | 'header' }) {
  const open = useStore((s) => s.inboxOpen);
  const setOpen = useStore((s) => s.setInboxOpen);
  const showSession = useStore((s) => s.showSession);
  const setLinesTalk = useStore((s) => s.setLinesTalk);
  // Under a full-screen Preview, as under a dialog, it would open unseen.
  const previewing = useStore((s) => s.previewSession !== null);
  const count = useInboxCount();
  const { lines, talking } = useLinesPanel();
  const conversing = useStore((s) => s.conversation !== null && s.conversation.sessionId === lines?.id);
  const navigate = useNavigate();
  const onDocs = useLocation().pathname.startsWith('/docs');
  const dropdown = useRef<HTMLDivElement>(null);
  /** What had the keyboard before, to give it back. */
  const before = useRef<HTMLElement | null>(null);

  const show = () => {
    before.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    if (dropdown.current?.contains(document.activeElement)) before.current?.focus({ preventScroll: true });
  };
  /** Something opened from the list lies over it, or it is listening: a click outside, or Esc, is not for it. */
  const held = () => conversing || dictatingIn(dropdown.current) || coveredByOverlay(dropdown.current);
  const toggle = () => {
    if (open) close();
    else if (!previewing && !dialogOpen()) show();
  };
  // Not ignored in text fields: it has to work from the composer.
  useHotkeys([['mod+J', toggle]], [], true);

  const leaveFor = (id: string) => {
    setOpen(false);
    showSession(id, { asSession: true });
    if (onDocs) navigate(`/session/${id}`);
  };

  const name = inboxName(count);
  const rail = placement === 'rail';
  return (
    <Popover
      opened={open}
      // Only a click outside comes through here: Esc is handled below.
      onChange={(next) => !next && !held() && setOpen(false)}
      closeOnEscape={false}
      position={rail ? 'right-start' : 'bottom-start'}
      offset={rail ? { mainAxis: 22, crossAxis: 1 } : 10}
      // Under every modal (200): the diff of an edit opens from a card in here.
      zIndex={180}
      transitionProps={{ transition: rail ? POP_RIGHT : POP_DOWN, duration: 180, timingFunction: 'cubic-bezier(0.32, 0.72, 0, 1)' }}
      classNames={{ dropdown: styles.popover }}
    >
      <Popover.Target>
        <Tooltip
          label={
            <Stack gap={2}>
              <Text size="xs">
                {name} ({MOD}J)
              </Text>
              {import.meta.env.DEV && (
                <Text size="xs" c="dimmed">
                  {LOCAL_BUILD_NOTE}
                </Text>
              )}
            </Stack>
          }
          position={rail ? 'right' : 'bottom'}
          withArrow
          openDelay={250}
          multiline
          maw={240}
          disabled={open}
        >
          <UnstyledButton
            className={styles.logo}
            data-lit={open || undefined}
            aria-label={name}
            aria-expanded={open}
            onClick={toggle}
          >
            <span className={styles.plate}>
              <BrandMark bare height={rail ? 26 : 24} />
              <LinesGlow activity={linesActivity({ status: lines?.status })} />
              {count.waiting > 0 ? (
                <span className={`lines-rail-badge ${styles.count}`} data-tone="attention">
                  {count.waiting > 9 ? '9+' : count.waiting}
                </span>
              ) : (
                count.finished && <span className={styles.dot} />
              )}
            </span>
          </UnstyledButton>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown
        ref={dropdown}
        data-lines-panel
        // Under the header it starts further down the window than beside the rail.
        style={rail ? undefined : ({ '--inbox-edges': '66px' } as CSSProperties)}
        onKeyDown={(e) => {
          // On its way up, so a card inside has had its own use of the key. What a card
          // opened over the page sends its keys through here too, and keeps them.
          if (e.key !== 'Escape' || e.defaultPrevented || !dropdown.current?.contains(e.target as Node) || held()) return;
          e.preventDefault();
          close();
        }}
      >
        <Inbox
          away={talking}
          onOpen={(id) => {
            if (isLinesSession(useStore.getState().sessions[id])) {
              setLinesTalk(id);
              return;
            }
            leaveFor(id);
          }}
        />
        {lines && talking && <LinesTalk key={lines.id} session={lines} onFull={() => leaveFor(lines.id)} />}
        {lines && <LinesFoot session={lines} talking={talking} />}
      </Popover.Dropdown>
    </Popover>
  );
}

const POP_RIGHT = {
  in: { opacity: 1, transform: 'none' },
  out: { opacity: 0, transform: 'translateX(-6px) scale(0.985)' },
  common: { transformOrigin: '0 19px' },
  transitionProperty: 'opacity, transform',
};
const POP_DOWN = { ...POP_RIGHT, out: { opacity: 0, transform: 'translateY(-6px)' }, common: { transformOrigin: '0 0' } };
