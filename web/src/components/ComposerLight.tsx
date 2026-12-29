import { useRef } from 'react';
import { composerOutline } from '../lib/composerOutline';
import { useComposerShape, type ComposerTabsAt } from '../lib/useComposerShape';
import styles from './Composer.module.css';

/** How far past the edge each of the two goes, as `.halo` and `.ring` have it. */
const HALO = 2;
const RING = 1;

/**
 * The light that runs around the composer while something is in progress: a thin ring just
 * outside its edge, and a blurred halo behind that (`halo`). It stands before the card in
 * the DOM, which covers all of it but the edge.
 *
 * Under tabs it goes up around the open one too. No border has that shape, so it is
 * measured and cut out. `under`: the card below the tabs' own block, or nothing while that
 * is hidden and the block has a card of its own. `open`: which tab it is.
 */
export function ComposerLight({ exiting, halo, dropping, tabs }: { exiting: boolean; halo: boolean; dropping?: boolean; tabs?: ComposerTabsAt }) {
  const root = useRef<HTMLDivElement>(null);
  const haloCut = useRef<HTMLDivElement>(null);
  const ringCut = useRef<HTMLDivElement>(null);
  useComposerShape(
    root,
    tabs,
    (shape) => {
      root.current!.style.height = `${shape.up + shape.height}px`;
      if (haloCut.current) haloCut.current.style.clipPath = `path("${composerOutline(shape, HALO)}")`;
      ringCut.current!.style.clipPath = `path("${composerOutline(shape, RING)}")`;
    },
    halo,
  );

  const leaving = exiting || undefined;
  const ring = <div className={`${styles.spinner} ${styles.ringSpinner}`} />;
  const glow = <div className={`${styles.spinner} ${styles.haloSpinner}`} />;
  if (!tabs?.open)
    return (
      <>
        {halo && (
          <div className={styles.halo} data-exiting={leaving} aria-hidden>
            {glow}
          </div>
        )}
        <div className={styles.ring} data-exiting={leaving} aria-hidden>
          {ring}
        </div>
      </>
    );
  return (
    <div ref={root} className={styles.around} data-drop={dropping || undefined} aria-hidden>
      {halo && (
        <div className={styles.halo} data-exiting={leaving}>
          {/* Cut first and blurred after. */}
          <div ref={haloCut} className={styles.cut}>
            {glow}
          </div>
        </div>
      )}
      <div className={styles.ring} data-exiting={leaving}>
        <div ref={ringCut} className={styles.cut}>
          {ring}
        </div>
      </div>
    </div>
  );
}
