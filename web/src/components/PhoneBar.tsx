import type { ComponentPropsWithRef, CSSProperties, ReactNode } from 'react';
import { Loader, UnstyledButton } from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { IconChevronLeft, IconEdit, IconX } from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { useCan } from '../lib/can';
import { formatAgo, sessionActivityAt, sessionRowMeta, sessionStatusDetail } from '../lib/format';
import { usePushPrompt } from '../lib/usePushPrompt';
import { useStore } from '../store';
import cs from './Composer.module.css';
import styles from './Phone.module.css';

/** What the phone's own surfaces draw with: the composer's colours and a few more. */
export const PHONE_PALETTE = `${cs.palette} ${styles.phone}`;

/**
 * The bar every phone screen starts with, 48px under the status bar: where you are,
 * and what there is to do here. A screen of the shell leaves its left corner to the
 * logo, which stands over them all (`PhoneInboxButton`), and goes a level up from its
 * title; one outside the shell (settings, the documentation) has a `lead` of its own.
 */
export function PhoneBar({
  lead,
  corner,
  up,
  mark,
  title,
  meta,
  children,
}: {
  lead?: ReactNode;
  /** The logo's corner is left free. */
  corner?: boolean;
  /** One level up. The arrow and the title are one button, or the arrow alone while the title is typed in (`apart`). */
  up?: { label: string; go: () => void; apart?: boolean };
  /** Before the title: how a session is going. */
  mark?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
}) {
  const heading = (
    <span className={styles.heading} data-flush={!lead || undefined}>
      <span className={styles.title}>
        {mark}
        {typeof title === 'string' ? <span className={styles.titleText}>{title}</span> : title}
      </span>
      {meta && <span className={styles.meta}>{meta}</span>}
    </span>
  );
  return (
    <header className={`${PHONE_PALETTE} ${styles.bar}`} data-corner={corner || undefined}>
      {lead}
      {up ? (
        <>
          <UnstyledButton className={styles.up} data-apart={up.apart || undefined} aria-label={up.label} onClick={up.go}>
            {/* Slides into the logo's empty corner, and points forward, once its layer is aside (useLayerSwipe). */}
            <span className={styles.turn} data-layer-turn="">
              <IconChevronLeft size={20} stroke={2} />
            </span>
            {!up.apart && heading}
          </UnstyledButton>
          {up.apart && heading}
        </>
      ) : (
        heading
      )}
      {children}
    </header>
  );
}

type ButtonProps = Omit<ComponentPropsWithRef<'button'>, 'aria-label' | 'className'> & { label: string };

/** A quiet round button in a bar. Takes a ref and a menu's props, so it can open one. */
export function PhoneIconButton({ label, children, ...rest }: ButtonProps) {
  return (
    <UnstyledButton {...rest} className={styles.icon} aria-label={label}>
      {children}
    </UnstyledButton>
  );
}

/** The way back of a screen outside the shell, left of the title. */
export function PhoneBack({ label, ...rest }: ButtonProps) {
  return (
    <UnstyledButton {...rest} className={styles.lead} aria-label={label}>
      <IconChevronLeft size={22} stroke={2} />
    </UnstyledButton>
  );
}

/** The desktop panel's pencil. Spins until the session it asked for is there, or could not be made. */
export function NewSessionTile({ onClick }: { onClick: () => void }) {
  const canCreate = useCan('createSessions');
  const activeProject = useStore((s) => s.activeProject);
  const busy = useStore((s) => (s.pendingCreate || s.worktreePending) && !s.actionError);
  if (!canCreate) return null;
  return (
    <UnstyledButton
      className={`${styles.lead} ${styles.new}`}
      aria-label="New session"
      disabled={!activeProject || busy}
      onClick={onClick}
    >
      <span>{busy ? <Loader size={13} color="currentColor" /> : <IconEdit size={16} />}</span>
    </UnstyledButton>
  );
}

/** Why the last thing asked for did not happen, under a list's bar. About one action, not a state: a tap dismisses it. */
export function PhoneNotice() {
  const error = useStore((s) => s.actionError);
  const setActionError = useStore((s) => s.setActionError);
  if (!error) return null;
  return (
    <div className={styles.notice} role="alert" onClick={() => setActionError(null)}>
      {error}
    </div>
  );
}

/**
 * Alerts are on, but this device was never asked to show notifications: the switch is
 * synced, the permission is not. Dismissed once, it stays away on this device.
 */
export function PushNotice() {
  const prompt = usePushPrompt();
  const setAlertsEnabled = useStore((s) => s.setAlertsEnabled);
  const [dismissed, setDismissed] = useLocalStorage({
    key: 'lines.pushNoticeDismissed',
    defaultValue: false,
    getInitialValueInEffect: false,
  });
  if (prompt !== 'ask' || dismissed) return null;
  return (
    <div className={`${PHONE_PALETTE} ${styles.push}`} role="status">
      <span className={styles.pushText}>Notifications are off on this device</span>
      {/* iOS asks only from within the tap itself. */}
      <UnstyledButton className={styles.pushOn} onClick={() => void setAlertsEnabled(true)}>
        Turn on
      </UnstyledButton>
      <PhoneIconButton label="Dismiss" onClick={() => setDismissed(true)}>
        <IconX size={14} stroke={2} />
      </PhoneIconButton>
    </div>
  );
}

/** How many sessions wait on you; nothing at none. */
export function Count({ n }: { n: number }) {
  return n > 0 ? <span className={styles.count}>{n > 99 ? '99+' : n}</span> : null;
}

/** Whether a machine can be reached, as a dot before its state in words. */
export function OnlineDot({ on }: { on: boolean }) {
  return <span className={styles.online} data-off={!on || undefined} />;
}

/** How a session is going, as the lists mark it. */
export function StatusMark({ session }: { session: SessionMeta }) {
  if (session.status === 'running') return <Loader size={10} style={{ flex: 'none' }} />;
  const meta = sessionRowMeta(session);
  return (
    <span
      className="status-dot"
      data-pulse={meta.actionable || undefined}
      style={
        {
          '--status-dot-color': `var(--mantine-color-${meta.color}-6)`,
          '--status-pulse-color': `var(--mantine-color-${meta.color}-5)`,
        } as CSSProperties
      }
    />
  );
}

/**
 * The line under a session's name: how it is going, what it waits on, how much is
 * queued and when it last moved. The mark beside the name has the colour already,
 * so the words take one only when the session waits on you, or failed.
 */
export function StatusLine({
  session,
  words,
  detail = sessionStatusDetail(session),
  project,
}: {
  session: SessionMeta;
  /** In place of the status's own words, for a state it does not know (a finished workflow). */
  words?: string;
  detail?: string | null;
  /** Names the project too, in a list across projects. */
  project?: string;
}) {
  const meta = sessionRowMeta(session);
  const queued = session.queued?.length ?? 0;
  const rest = [detail, queued > 0 && `${queued} queued`, project, formatAgo(sessionActivityAt(session))];
  return (
    <>
      <span className={meta.actionable ? styles.needs : undefined} data-tone={meta.color}>
        {words ?? meta.label.charAt(0).toUpperCase() + meta.label.slice(1)}
      </span>
      {rest.filter(Boolean).map((part) => ` · ${part}`)}
    </>
  );
}
