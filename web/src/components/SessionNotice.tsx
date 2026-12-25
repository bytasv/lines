import type { ReactNode } from 'react';
import cs from './Composer.module.css';
import styles from './SessionNotice.module.css';

/**
 * A notice about the open session, above its transcript: interrupted, failed, or
 * running on another machine. It brings the transcript's column itself, so no
 * notice is ever wider than the conversation. Only the icon carries the tone.
 */
export function SessionNotice({
  tone,
  icon,
  children,
  actions,
}: {
  tone: 'attention' | 'error' | 'neutral';
  icon: ReactNode;
  children: ReactNode;
  /** Buttons at the right edge; on a line of their own where the card is narrow. */
  actions?: ReactNode;
}) {
  return (
    <div className={`${cs.palette} ${styles.slot} lines-transcript-column`}>
      <div className={styles.card} data-testid="session-notice" role={tone === 'error' ? 'alert' : 'status'}>
        <div className={styles.row}>
          <span className={styles.icon} data-tone={tone}>
            {icon}
          </span>
          <div className={styles.text}>{children}</div>
          {actions && <div className={styles.actions}>{actions}</div>}
        </div>
      </div>
    </div>
  );
}
