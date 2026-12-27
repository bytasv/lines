import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import css from './scroll.module.css';

/*
 * What the landing page's story is told with: how far it has been scrolled, and layers that
 * place themselves by it. A story is drawn from one number, `p`, that counts its beats: 2.5
 * is halfway from the second beat to the third.
 */

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 before `from`, 1 after `to`. */
export const ramp = (p: number, from: number, to: number) => clamp((p - from) / (to - from));
/** The same, easing in and out. */
export const glide = (p: number, from: number, to: number) => {
  const t = ramp(p, from, to);
  return t * t * (3 - 2 * t);
};
/** Up over a..b, down again over c..d. */
export const during = (p: number, a: number, b: number, c: number, d: number) => Math.min(glide(p, a, b), 1 - glide(p, c, d));
/** The last of `marks` that has been reached. */
export const reached = <T,>(p: number, marks: [from: number, value: T][]) =>
  marks.reduce((now, [from, value]) => (p >= from ? value : now), marks[0][1]);

/** A line across, up or down (halfway, or at `middle`), and across again, with round corners. */
export function bend(x: number, y: number, toX: number, toY: number, round = 26, middle = (x + toX) / 2) {
  const r = Math.min(round, Math.abs(toY - y) / 2);
  const down = Math.sign(toY - y) * r;
  if (r < 0.5) return `M ${x} ${y} H ${toX}`;
  return `M ${x} ${y} H ${middle - r} Q ${middle} ${y} ${middle} ${y + down} V ${toY - down} Q ${middle} ${toY} ${middle + r} ${toY} H ${toX}`;
}

/** Whether the reader has asked for less motion: pictures then change without moving. */
export const useCalm = () => !!useMediaQuery('(prefers-reduced-motion: reduce)', undefined, { getInitialValueInEffect: false });

/** What scrolls the page: the box it is shown in, as on Kubi's canvas, or null for the document. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  }
  return null;
}

/** How much of the gap to where the page is scrolled closes in one frame. */
const TRAIL = 0.17;

/**
 * How far `story` has gone up past the top of the view, up to `length`. It trails the page
 * a little, so that a wheel's steps read as one move.
 */
export function useStoryScroll(story: RefObject<HTMLElement | null>, length: number, calm: boolean): number {
  const [y, setY] = useState(0);
  useEffect(() => {
    const el = story.current;
    if (!el) return;
    const box = scrollerOf(el);
    const target: HTMLElement | Window = box ?? window;
    const now = () => clamp((box?.getBoundingClientRect().top ?? 0) - el.getBoundingClientRect().top, 0, length);
    let shown = now();
    let frame = 0;
    const step = () => {
      const gap = now() - shown;
      const there = calm || Math.abs(gap) < 0.4;
      shown += there ? gap : gap * TRAIL;
      frame = there ? 0 : requestAnimationFrame(step);
      setY(shown);
    };
    const moved = () => {
      frame ||= requestAnimationFrame(step);
    };
    setY(shown);
    target.addEventListener('scroll', moved, { passive: true });
    // What is above it may be another height now: a phone was turned.
    window.addEventListener('resize', moved);
    return () => {
      target.removeEventListener('scroll', moved);
      window.removeEventListener('resize', moved);
      cancelAnimationFrame(frame);
    };
  }, [story, length, calm]);
  return y;
}

/** An element's own size, as it is laid out. Before it is, the window's. */
export function useSize(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [size, setSize] = useState(() => ({ w: document.documentElement.clientWidth, h: window.innerHeight }));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      setSize((was) => (was.w === w && was.h === h ? was : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

interface LayerProps {
  x?: number;
  y?: number;
  /** Scale, from the layer's top left corner. */
  s?: number;
  /** Opacity. */
  o?: number;
  w?: number;
  h?: number;
  z?: number;
  /** Mounted ahead of being seen, so a heavy picture is ready when its moment comes. */
  near?: boolean;
  /** A picture of something: a screen reader has the words beside it. */
  picture?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/** Something at a place on the stage. What is not seen cannot be reached either. */
export function Layer({ x = 0, y = 0, s = 1, o = 1, w, h, z, near = true, picture, className, style, children }: LayerProps) {
  if (!near) return null;
  return (
    <div
      className={className ? `${css.layer} ${className}` : css.layer}
      aria-hidden={picture}
      style={{
        width: w,
        height: h,
        zIndex: z,
        opacity: o,
        visibility: o > 0.004 ? undefined : 'hidden',
        transform: `translate(${x}px, ${y}px)${s === 1 ? '' : ` scale(${s})`}`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}
