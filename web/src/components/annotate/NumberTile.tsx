import type { CSSProperties } from 'react';
import { markPath, type AnnotationKind, type AnnotationPoint } from '@lines/shared';
import styles from './annotate.module.css';

/**
 * How annotations are drawn: black ink with a white edge, so they read on a white page and on a
 * dark one alike. The number is a small square whose one sharp corner stands on the spot it means,
 * so it covers nothing of it. It has the same shape on the canvas (Kubi draws its own), over the
 * message box and in a sent message.
 */

/** `quiet`: in the chat. `picked` turns it over: dark on white. `off`: another one is pointed at. */
export function NumberTile({ n, size = 18, quiet, picked, off }: { n: number; size?: number; quiet?: boolean; picked?: boolean; off?: boolean }) {
  return (
    <span className={styles.tile} data-quiet={quiet || undefined} data-picked={picked || undefined} data-off={off || undefined} style={{ '--tile': `${size}px` } as CSSProperties}>
      {n}
    </span>
  );
}

/** A line, circle or stroke, in the units of the SVG it is in; `ink` is in px on screen. */
export function MarkStroke({ kind, pts, ink = 2.6, off }: { kind: AnnotationKind; pts: readonly AnnotationPoint[]; ink?: number; off?: boolean }) {
  const d = markPath(kind, pts);
  if (!d) return null;
  return (
    <g className={styles.stroke} data-off={off || undefined}>
      <path d={d} stroke="#fff" strokeWidth={ink * 2.4} />
      <path d={d} stroke="#111" strokeWidth={ink} />
    </g>
  );
}
