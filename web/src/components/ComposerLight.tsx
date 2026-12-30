import { useRef } from 'react';
import { COMPOSER_EDGE, composerOutline } from '../lib/composerOutline';
import { useComposerShape } from '../lib/useComposerShape';
import styles from './Composer.module.css';

/** How far in from the edge each of the two goes. */
const RING = 1;
const HALO = 2;
/** The halo's own cut starts this far outside the edge, so its blur is at full strength there. */
const SPILL = 6;

/**
 * The light that runs around the composer while something is in progress: a thin ring on
 * its edge, and a blurred halo from there inwards (`halo`). It lies over the card and shows
 * nothing outside it.
 *
 * Under tabs it goes up around the open one too (`open`: which one that is). No border has
 * that shape, so it is measured and cut out, the plain card as well.
 */
export function ComposerLight({ exiting, halo, dropping, open }: { exiting: boolean; halo: boolean; dropping?: boolean; open?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const glowCut = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  useComposerShape(
    root,
    open,
    (shape) => {
      const band = (from: number, to: number) => `path(evenodd, "${composerOutline(shape, from)} ${composerOutline(shape, to)}")`;
      ring.current!.style.clipPath = band(COMPOSER_EDGE, COMPOSER_EDGE + RING);
      if (!glow.current || !glowCut.current) return;
      glow.current.style.clipPath = `path("${composerOutline(shape, COMPOSER_EDGE)}")`;
      glowCut.current.style.clipPath = band(COMPOSER_EDGE - SPILL, COMPOSER_EDGE + HALO);
    },
    halo,
  );

  const leaving = exiting || undefined;
  return (
    <div ref={root} className={styles.around} data-drop={dropping || undefined} aria-hidden>
      {halo && (
        <div ref={glow} className={styles.halo} data-exiting={leaving}>
          <div ref={glowCut} className={styles.cut}>
            <div className={`${styles.spinner} ${styles.haloSpinner}`} />
          </div>
        </div>
      )}
      <div ref={ring} className={styles.ring} data-exiting={leaving}>
        <div className={`${styles.spinner} ${styles.ringSpinner}`} />
      </div>
    </div>
  );
}
