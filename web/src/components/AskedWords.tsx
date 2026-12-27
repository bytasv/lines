import cs from './Composer.module.css';
import styles from './LinesField.module.css';
import { LinesMark } from './LinesMark';

/**
 * What was asked on the landing page, in Lines' field with nothing left to write: while the
 * app opens, while the user signs in, and for as long as they have no computer (lib/asked.ts).
 *
 * Free of the store, like everything it is made of: the landing page draws it too, and that
 * page's build must hold none of the app.
 */
export function AskedWords({
  words,
  working = false,
  phone = false,
  className,
}: {
  words: string;
  /** Lines is on it: the ring goes round its mark. */
  working?: boolean;
  phone?: boolean;
  className?: string;
}) {
  return (
    <div
      className={[cs.palette, cs.card, styles.field, className].filter(Boolean).join(' ')}
      data-phone={phone || undefined}
      data-testid="asked-words"
      style={{ paddingBlock: phone ? 18 : 19, cursor: 'default' }}
    >
      {/* Beside the first line, however many there are, and no taller than it. */}
      <span className={styles.mark} style={{ alignSelf: 'start', marginBlock: -3 }}>
        <LinesMark activity={working ? 'working' : 'rest'} phone={phone} />
      </span>
      <span className={`${styles.text} ${styles.input}`} style={{ overflowWrap: 'anywhere' }}>
        {words}
      </span>
    </div>
  );
}
