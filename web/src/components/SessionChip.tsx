import type { ReactNode } from 'react';
import { Tooltip, UnstyledButton } from '@mantine/core';
import { sessionStatusWords } from '../lib/format';
import { useIsPhone } from '../lib/layout';
import { useStore } from '../store';
import { SessionStatusIcon } from './SessionStatusIcon';
import classes from './SessionChip.module.css';

/**
 * Another session, named inside a sentence: a live status mark, its current name, and
 * a click that opens it. ⌘-click opens it in a background tab, as a sidebar row does.
 * The status in words is in the tooltip and the accessible name, out of the sentence.
 *
 * `fallback` shows for a session this browser does not hold: deleted since, or one
 * a guest was not invited to. Plain text, because there is nothing to open.
 */
export function SessionChip({ sessionId, fallback }: { sessionId: string; fallback: ReactNode }) {
  const session = useStore((s) => s.sessions[sessionId]);
  const isPhone = useIsPhone();
  if (!session) return <span>{fallback}</span>;
  const status = sessionStatusWords(session);
  return (
    <Tooltip label={`${session.name} · ${status} · ${session.cwd}`} openDelay={400} withArrow>
      <UnstyledButton
        className={classes.chip}
        aria-label={`${session.name}, ${status}`}
        onClick={(e) => {
          const store = useStore.getState();
          if (!isPhone && (e.metaKey || e.ctrlKey)) store.openSessionTab(sessionId);
          else store.showSession(sessionId);
        }}
      >
        <span className={classes.mark}>
          <SessionStatusIcon session={session} />
        </span>
        <span className={classes.name}>{session.name}</span>
      </UnstyledButton>
    </Tooltip>
  );
}
