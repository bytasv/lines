import { useRef } from 'react';
import { COMPOSER_EDGE, composerOutline } from '../lib/composerOutline';
import { MOD } from '../lib/platform';
import { useComposerShape } from '../lib/useComposerShape';
import styles from './Composer.module.css';

/** Half the line's width: the line runs just inside the edge, not across it. */
const HALF = 0.5;

/**
 * Shown while the paste key is held and a paste would land in the composer: a line along
 * its edge, up around the open tab as well, and the keys on that line. Nothing is laid
 * over the prompt. Stays mounted and fades. `what`: what can be
 * pasted. `open` as in ComposerLight, whose light shows through the line.
 */
export function ComposerPasteHint({ active, what = 'attachment', open }: { active: boolean; what?: string; open?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<SVGPathElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  useComposerShape(root, open, (shape) => {
    line.current!.setAttribute('d', composerOutline(shape, COMPOSER_EDGE + HALF));
    keys.current!.style.top = `${shape.up + COMPOSER_EDGE}px`;
  });
  return (
    <div ref={root} className={styles.paste} data-active={active || undefined} aria-hidden>
      <svg className={styles.pasteLine}>
        <path ref={line} />
      </svg>
      <div ref={keys} className={styles.pasteKeys}>
        <kbd>{MOD}V</kbd>
        paste {what}
      </div>
    </div>
  );
}
