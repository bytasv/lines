import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Popover } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { annotationOn, annotationsWord, type Annotation } from '@lines/shared';
import { useAttachmentUrl } from '../../lib/files';
import { peekAnnotations } from '../../lib/annotations';
import composer from '../Composer.module.css';
import { NumberTile } from './NumberTile';
import styles from './annotate.module.css';

const OPEN_MS = 90;
const CLOSE_MS = 140;

export interface SaidAnnotation {
  id: string;
  n: number;
  comment: string;
  on: string;
  /** A close-up with its number on it; without one the number stands alone. */
  picture?: ReactNode;
}

/**
 * The annotations of a sent message, folded to one line of text. It opens on hover or focus, and
 * with a tap where there is no pointer to hover with.
 */
export function AnnotationsLine({ items, onPoint }: { items: readonly SaidAnnotation[]; /** Open, and which one is pointed at; null once closed. */ onPoint?: (at: { hot: string | null } | null) => void }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const opened = useRef(false);
  const point = useRef(onPoint);
  point.current = onPoint;
  const show = (next: boolean) => {
    clearTimeout(timer.current);
    if (opened.current === next) return;
    opened.current = next;
    setOpen(next);
    point.current?.(next ? { hot: null } : null);
  };
  const soon = (next: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => show(next), next ? OPEN_MS : CLOSE_MS);
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (opened.current) point.current?.(null);
    },
    [],
  );
  const mouse = (e: PointerEvent, next: boolean) => e.pointerType === 'mouse' && soon(next);

  if (!items.length) return null;
  const comments = items.map((a) => a.comment.trim().replace(/\s+/g, ' ')).filter(Boolean);
  return (
    <Popover opened={open} onChange={show} position="top-start" offset={8} withinPortal trapFocus={false} returnFocus={false} transitionProps={{ transition: 'pop-bottom-left', duration: 160 }} classNames={{ dropdown: `${composer.palette} ${styles.drop}` }}>
      <Popover.Target>
        <button
          type="button"
          className={`${composer.palette} ${styles.line}`}
          data-testid="annotations-line"
          aria-expanded={open}
          onPointerEnter={(e) => mouse(e, true)}
          onPointerLeave={(e) => mouse(e, false)}
          onPointerUp={(e) => e.pointerType !== 'mouse' && show(!opened.current)}
          onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(true)}
          onBlur={() => show(false)}
          onClick={(e) => e.stopPropagation()}
        >
          <span className={styles.strong}>{annotationsWord(items.length)}</span>
          <span className={styles.words}>{comments.join(' · ') || [...new Set(items.map((a) => a.on))].join(', ')}</span>
          <IconChevronDown size={12} />
        </button>
      </Popover.Target>
      <Popover.Dropdown onPointerEnter={(e) => mouse(e, true)} onPointerLeave={(e) => mouse(e, false)} onPointerDown={(e) => e.preventDefault()} onClick={(e) => e.stopPropagation()}>
        <div className={styles.card} data-testid="annotations-open" onPointerLeave={() => onPoint?.({ hot: null })}>
          {items.map((a) => (
            <div key={a.id} className={styles.item} onPointerEnter={() => onPoint?.({ hot: a.id })}>
              {a.picture ?? <NumberTile n={a.n} quiet />}
              <span className={styles.stack}>
                <span className={styles.comment}>{a.comment.trim() || <span className={styles.none}>No comment</span>}</span>
                <span className={styles.on}>{a.on}</span>
              </span>
            </div>
          ))}
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}

/** A stored close-up, or one that is still inline on a message not sent yet. */
function CloseUp({ picture, n }: { picture: string; n: number }) {
  const inline = picture.startsWith('data:');
  const { url, error } = useAttachmentUrl(inline ? undefined : decodeURIComponent(picture.replace(/^\/attachments\//, '')));
  if (error) return <NumberTile n={n} quiet />;
  const src = inline ? picture : url;
  return (
    <span className={styles.closeUp}>
      {src && <img src={src} alt="" />}
      <NumberTile n={n} size={17} />
    </span>
  );
}

/** Those of a design. While they are pointed at, the canvas shows them again. */
export function DesignAnnotationsLine({ sessionId, items }: { sessionId: string; items: Annotation[] | undefined }) {
  if (!items?.length) return null;
  return (
    <AnnotationsLine
      items={items.map((a, i) => ({ id: a.id, n: i + 1, comment: a.comment, on: annotationOn(a), ...(a.picture ? { picture: <CloseUp picture={a.picture} n={i + 1} /> } : {}) }))}
      onPoint={(at) => peekAnnotations(sessionId, at && { items, hot: at.hot })}
    />
  );
}
