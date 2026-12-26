import { UnstyledButton } from '@mantine/core';
import { IconArrowUpRight, IconChevronLeft } from '@tabler/icons-react';
import { isSessionActive, type SessionMeta } from '@lines/shared';
import { linesOn } from '../lib/lines';
import { useInboxCount } from '../lib/useInbox';
import { useTranscriptLoad } from '../lib/useTranscriptLoad';
import { useStore } from '../store';
import { send } from '../ws';
import cs from './Composer.module.css';
import { Move } from './Inbox';
import { LinesField } from './LinesField';
import styles from './LinesTalk.module.css';
import { PermissionDock } from './PermissionDock';
import { OfflineQueuedMessages, QueuedMessages, SendingMessages, SteeringMessages } from './QueuedMessages';
import { Transcript } from './Transcript';

const EMPTY = 'Ask what everyone is working on, start a session, or have Lines pass something on.';

/** The coordinator of the panel: the one whose conversation is open, else this machine's own. Null where there is none. */
export function useLinesPanel(): { lines: SessionMeta | null; talking: boolean } {
  const talk = useStore((s) => (s.linesTalk ? s.sessions[s.linesTalk] : undefined));
  const own = useStore((s) => linesOn(s.sessions, s.sessionMachine, s.primaryDeviceId ?? '')?.id ?? null);
  const here = useStore((s) => (own ? s.sessions[own] : undefined));
  return { lines: talk ?? here ?? null, talking: !!talk };
}

/** The conversation with Lines in the place of the inbox's list, and the way back to that. */
export function LinesTalk({ session, phone = false, onFull }: { session: SessionMeta; phone?: boolean; onFull: () => void }) {
  const { id } = session;
  const back = useStore((s) => s.setLinesTalk);
  const events = useStore((s) => s.transcripts[id]);
  const loaded = useStore((s) => s.transcriptLoaded[id]);
  const openLogin = useStore((s) => s.openLoginModal);
  const { waiting } = useInboxCount();
  useTranscriptLoad(id);
  const interrupted = !!session.interruptedAt && !isSessionActive(session.status);
  return (
    <div className={`${cs.palette} ${styles.talk}`} data-phone={phone || undefined} data-testid="lines-talk">
      <div className={styles.head}>
        <UnstyledButton onClick={() => back(null)}>
          <IconChevronLeft size={14} />
          {waiting > 0 ? (
            <>
              <span className={styles.count}>{waiting}</span> need{waiting === 1 ? 's' : ''} you
            </>
          ) : (
            'Inbox'
          )}
        </UnstyledButton>
        <UnstyledButton aria-label="Open as a session" title="Open as a session" onClick={onFull}>
          <IconArrowUpRight size={15} />
        </UnstyledButton>
      </div>
      <div className={styles.body}>
        {!loaded && !events?.length ? (
          <p className={styles.wait}>Loading…</p>
        ) : (
          <Transcript sessionId={id} events={events ?? []} empty={EMPTY} />
        )}
      </div>
      <SteeringMessages session={session} />
      <QueuedMessages session={session} />
      <OfflineQueuedMessages session={session} />
      <SendingMessages session={session} />
      {session.status === 'error' && (
        <div className={styles.move}>
          {session.errorKind === 'auth' ? (
            <Move text={session.errorMessage ?? 'Sign in to go on.'} label="Sign in" onClick={openLogin} />
          ) : (
            <Move
              text={session.errorMessage ?? 'The turn failed.'}
              label="Retry"
              onClick={() => send({ type: 'retryTurn', sessionId: id })}
            />
          )}
        </div>
      )}
      {interrupted && session.status !== 'error' && (
        <div className={styles.move}>
          <Move text="Stopped when the app closed." label="Continue" onClick={() => send({ type: 'continueTurn', sessionId: id })} />
        </div>
      )}
      {phone && <PermissionDock sessionId={id} events={events} />}
    </div>
  );
}

/** The foot of the panel, under the list as under the conversation: the line to Lines. */
export function LinesFoot({ session, talking, phone = false }: { session: SessionMeta; talking: boolean; phone?: boolean }) {
  const talk = useStore((s) => s.setLinesTalk);
  return (
    <div className={styles.foot} data-phone={phone || undefined}>
      {/* The keyboard stays with the list until the conversation is up, and on a phone until it is asked for. */}
      <LinesField key={session.id} session={session} phone={phone} focus={talking && !phone} onTalk={() => talk(session.id)} />
    </div>
  );
}
