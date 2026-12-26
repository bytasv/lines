import { useEffect, useRef } from 'react';
import type { LinesActivity } from '../lib/lines';
import { BrandMark } from './BrandMark';
import styles from './LinesMark.module.css';

/**
 * What goes on around the Lines logo, laid over its plate: the ring of a running
 * session's composer while Lines is at work, or a glow as loud as whoever is talking.
 * In the rail and a phone's corner as in the field, so it can be seen at work with the
 * panel shut.
 */
export function LinesGlow({ activity, level }: { activity: LinesActivity; level?: (() => number) | null }) {
  const el = useRef<HTMLSpanElement>(null);
  const voiced = activity === 'you' || activity === 'lines';
  const read = useRef(level);
  read.current = level;
  // Straight on the element: a React render per frame would be wasted work (as ConversationPanel).
  useEffect(() => {
    if (!voiced) return;
    const set = (value: number) => el.current?.style.setProperty('--level', value.toFixed(3));
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      set(0.3);
      return;
    }
    let frame = 0;
    let shown = 0;
    const draw = () => {
      shown += ((read.current?.() ?? 0) - shown) * 0.3;
      set(shown);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [voiced]);
  return (
    <span ref={el} className={styles.glow} data-activity={activity} aria-hidden>
      <span className={styles.halo} />
      <span className={styles.ring}>
        <i />
      </span>
    </span>
  );
}

/** The logo as the one sign of what Lines is doing: in its field, and in the voice bar. */
export function LinesMark({
  activity,
  level,
  phone,
}: {
  activity: LinesActivity;
  level?: (() => number) | null;
  phone?: boolean;
}) {
  return (
    <span className={styles.plate} data-lines-mark={activity}>
      <BrandMark bare plain height={phone ? 20 : 18} />
      <LinesGlow activity={activity} level={level} />
    </span>
  );
}
