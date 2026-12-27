import { useEffect, useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import css from './Swipe.module.css';

/** A mouse can drag it as a finger swipes it. */
function useDrag() {
  const start = useRef<{ x: number; left: number } | null>(null);
  const end = (e: PointerEvent<HTMLElement>) => {
    start.current = null;
    delete e.currentTarget.dataset.dragged;
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') start.current = { x: e.clientX, left: e.currentTarget.scrollLeft };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const from = start.current;
      if (!from || Math.abs(e.clientX - from.x) < 4) return;
      e.currentTarget.dataset.dragged = '';
      e.currentTarget.scrollLeft = from.left - (e.clientX - from.x);
    },
    onPointerUp: end,
    onPointerLeave: end,
  };
}

interface SwipeProps {
  /** What is in it, for whoever cannot see it. */
  label: string;
  /** Brings this one into view. */
  to?: number;
  /** Which one is in view by now. */
  onAt?: (i: number) => void;
  /** Goes there without moving. */
  calm?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/** A row that goes sideways, one thing at a time. */
export function Swipe({ label, to, onAt, calm, className, style, children }: SwipeProps) {
  const row = useRef<HTMLDivElement>(null);
  const drag = useDrag();
  const first = useRef(true);
  const seen = () => {
    const el = row.current!;
    const middles = ([...el.children] as HTMLElement[]).map((item) => item.offsetLeft + item.offsetWidth / 2 - el.offsetLeft);
    // At the end of the row the last one is in view, however far from the middle it stops.
    const end = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
    const middle = el.scrollLeft + el.clientWidth / 2;
    const near = middles.reduce((best, m, i) => (Math.abs(m - middle) < Math.abs(middles[best] - middle) ? i : best), 0);
    onAt?.(end ? middles.length - 1 : near);
  };
  useEffect(() => {
    const el = row.current;
    const item = to === undefined ? null : (el?.children[to] as HTMLElement | undefined);
    if (el && item) {
      el.scrollTo({ left: item.offsetLeft - (el.clientWidth - item.offsetWidth) / 2, behavior: first.current || calm ? 'instant' : 'smooth' });
    }
    first.current = false;
  }, [to, calm]);
  return (
    <div
      ref={row}
      className={`${css.row} ${className ?? ''}`}
      style={style}
      tabIndex={0}
      role="group"
      aria-label={label}
      onScroll={onAt && seen}
      {...drag}
    >
      {children}
    </div>
  );
}
