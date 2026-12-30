import { useEffect, useRef, type KeyboardEvent } from 'react';
import { CloseButton, UnstyledButton } from '@mantine/core';
import composer from '../Composer.module.css';
import { NumberTile } from './NumberTile';
import styles from './annotate.module.css';

/** One annotation that waits to be sent: its number and the line to write its comment on. */
export interface AnnotationRow {
  id: string;
  n: number;
  comment: string;
  /** What it is on, by name. */
  on: string;
  /** What it was drawn on is no longer there. */
  gone?: boolean;
  /** Which picture it is on, where there are several and each counts its own. */
  among?: string;
}

/**
 * The annotations over the prompt. Enter in a line is done with it, Backspace in an empty one takes
 * the annotation off: nothing is written there, so the key is about the annotation, as on the canvas.
 */
export function AnnotationLines({
  rows,
  picked,
  editing,
  hint,
  onEdit,
  onComment,
  onRemove,
  onUndo,
  onHot,
  onDone,
  onShow,
}: {
  rows: readonly AnnotationRow[];
  picked: string | null;
  editing: string | null;
  /** While drawing with nothing drawn yet: says where the comments go. */
  hint?: boolean;
  onEdit: (id: string | null) => void;
  onComment: (id: string, comment: string) => void;
  onRemove: (id: string) => void;
  onUndo: () => void;
  onHot: (id: string | null) => void;
  /** Enter or Esc in a line: the keyboard goes back to what is drawn on. */
  onDone?: () => void;
  /** Its number is pressed: show where it is. */
  onShow?: (id: string) => void;
}) {
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  useEffect(() => {
    const field = editing ? fields.current.get(editing) : undefined;
    if (!field || document.activeElement === field) return;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'nearest' });
  }, [editing]);
  // The last one is the new one, and may be under the edge.
  const list = useRef<HTMLDivElement>(null);
  const count = useRef(rows.length);
  useEffect(() => {
    if (rows.length > count.current) list.current?.scrollTo({ top: list.current.scrollHeight });
    count.current = rows.length;
  }, [rows.length]);
  // Gone from under the pointer: nothing says that it left.
  useEffect(() => () => onHot(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>, id: string) => {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.currentTarget.value) {
      e.preventDefault();
      onRemove(id);
      onDone?.();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.currentTarget.value) {
      // Nothing typed here to take back.
      e.preventDefault();
      onUndo();
    } else if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey && !mod)) {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur();
      onEdit(null);
      onDone?.();
    }
  };

  if (!rows.length)
    return hint ? (
      <div className={`${composer.palette} ${styles.lines}`} data-testid="annotations-hint">
        <div className={`${styles.row} ${styles.first}`}>Draw on it, then say here what should change</div>
      </div>
    ) : null;
  return (
    <div ref={list} className={`${composer.palette} ${styles.lines}`} data-testid="annotations">
      {rows.map(({ id, n, comment, on, gone, among }) => (
        <div key={id} className={styles.row} data-picked={id === picked || undefined} onPointerEnter={() => onHot(id)} onPointerLeave={() => onHot(null)}>
          <UnstyledButton className={styles.number} aria-label={`Show annotation ${n}`} onClick={() => onShow?.(id)}>
            <NumberTile n={n} quiet picked={id === picked} />
          </UnstyledButton>
          <textarea
            ref={(el) => {
              if (el) fields.current.set(id, el);
              else fields.current.delete(id);
            }}
            rows={1}
            value={comment}
            placeholder={`${on}: what should change?`}
            aria-label={`Comment on annotation ${n}`}
            title={on}
            onFocus={() => onEdit(id)}
            onChange={(e) => onComment(id, e.currentTarget.value)}
            onKeyDown={(e) => onKeyDown(e, id)}
          />
          {among && <span className={styles.gone}>{among}</span>}
          {gone && <span className={styles.gone}>No longer in the design</span>}
          <CloseButton size="xs" aria-label={`Remove annotation ${n}`} onClick={() => onRemove(id)} />
        </div>
      ))}
    </div>
  );
}
