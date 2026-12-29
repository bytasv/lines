import { useRef } from 'react';
import { composerOutline } from '../lib/composerOutline';
import { MOD } from '../lib/platform';
import { useComposerShape, type ComposerTabsAt } from '../lib/useComposerShape';
import styles from './Composer.module.css';

/** Half the line's width: the line runs just inside the edge, not across it. */
const INSET = 0.5;

/**
 * Shown while the paste key is held and a paste would land in the composer: a line along
 * its edge, up around the open tab as well, and the keys on that line. Nothing is laid
 * over the prompt. Stays mounted and fades. `what`: what can be
 * pasted. `tabs` as in ComposerLight.
 */
export function ComposerPasteHint({ active, what = 'attachment', tabs }: { active: boolean; what?: string; tabs?: ComposerTabsAt }) {
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<SVGPathElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  useComposerShape(root, tabs, (shape) => {
    root.current!.style.height = `${shape.up + shape.height}px`;
    line.current?.setAttribute('d', composerOutline(shape, -INSET));
    keys.current!.style.top = `${shape.up}px`;
  });
  return (
    <div ref={root} className={styles.paste} data-active={active || undefined} data-tabs={!!tabs || undefined} aria-hidden>
      {tabs && (
        <svg className={styles.pasteLine}>
          <path ref={line} transform={`translate(${INSET} ${INSET})`} />
        </svg>
      )}
      <div ref={keys} className={styles.pasteKeys}>
        <kbd>{MOD}V</kbd>
        paste {what}
      </div>
    </div>
  );
}
