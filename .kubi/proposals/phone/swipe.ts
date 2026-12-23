import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

/** Movement before a press is read as a sideways swipe or a vertical scroll. */
const DECIDE_PX = 8;
/** Faster than this (px per ms) a short flick still moves one stop. */
const FLICK = 0.35;

/** Whether something under the finger can still scroll sideways that way itself. */
function scrollsSideways(from: Element | null, root: Element, dx: number): boolean {
  for (let el = from; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const overflow = getComputedStyle(el).overflowX;
    if (overflow !== 'auto' && overflow !== 'scroll') continue;
    if (dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
    if (dx > 0 && el.scrollLeft > 1) return true;
  }
  return false;
}

/**
 * A row of stops moved between by dragging sideways: finger, mouse, or a
 * trackpad's two-finger swipe. Dragging right goes to the stop before.
 * `position` is where to draw things now, fractional while the finger is down.
 */
export function useSwipe({
  stops,
  at,
  onSettle,
  travel,
  held,
}: {
  stops: number;
  at: number;
  onSettle: (next: number) => void;
  /** How far a finger moves for one stop, in px. */
  travel: number;
  /** Draws a swipe half way, for a still frame, until it is first touched. */
  held?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(held ?? null);
  const press = useRef<{ id: number; x: number; y: number; t: number; from: number; on: boolean } | null>(null);
  const swiped = useRef(false);
  const live = useRef({ at, stops, travel, onSettle });
  live.current = { at, stops, travel, onSettle };

  const max = stops - 1;
  const clamp = (p: number) => Math.max(0, Math.min(max, p));
  const resist = (p: number) => (p < 0 ? p * 0.22 : p > max ? max + (p - max) * 0.22 : p);
  // The canvas and Preview can be zoomed: screen pixels to layout pixels.
  const zoom = () => {
    const el = root.current;
    return el && el.offsetWidth ? el.getBoundingClientRect().width / el.offsetWidth || 1 : 1;
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    swiped.current = false;
    if (e.button !== 0 || (e.target as Element).closest('textarea, input')) return;
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, from: at, on: false };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId || !root.current) return;
    const dx = (e.clientX - p.x) / zoom();
    const dy = (e.clientY - p.y) / zoom();
    if (!p.on) {
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return;
      if (Math.abs(dy) >= Math.abs(dx) || scrollsSideways(e.target as Element, root.current, dx)) {
        press.current = null;
        return;
      }
      p.on = true;
      swiped.current = true;
      root.current.setPointerCapture(e.pointerId);
    }
    setDrag(resist(p.from - dx / travel));
  };
  const onPointerEnd = (e: ReactPointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p?.on) return;
    const dx = (e.clientX - p.x) / zoom();
    const speed = dx / Math.max(1, e.timeStamp - p.t);
    const next = Math.abs(speed) > FLICK ? p.from - Math.sign(dx) : Math.round(p.from - dx / travel);
    setDrag(null);
    onSettle(clamp(next));
  };
  // The click that ends a swipe is not a tap on whatever is under it.
  const onClickCapture = (e: ReactMouseEvent) => {
    if (!swiped.current) return;
    swiped.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  // A trackpad swipe arrives as wheel events that run on after the fingers lift,
  // so one run moves at most one stop and the rest of it is ignored.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let from: number | null = null;
    let position = 0;
    let done = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const settle = (next: number) => {
      const { stops: count, onSettle: go } = live.current;
      setDrag(null);
      go(Math.max(0, Math.min(count - 1, next)));
    };
    const onWheel = (e: WheelEvent) => {
      if (from === null && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      if (from === null && scrollsSideways(e.target as Element, el, -e.deltaX)) return;
      e.preventDefault();
      e.stopPropagation();
      if (from === null) {
        from = live.current.at;
        position = from;
        done = false;
      }
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(() => {
        if (!done) settle(Math.round(position));
        from = null;
      }, 130);
      if (done) return;
      const last = live.current.stops - 1;
      position = Math.max(from - 1, Math.min(from + 1, position + e.deltaX / live.current.travel));
      position = Math.max(-0.12, Math.min(last + 0.12, position));
      if (Math.abs(position - from) > 0.4) {
        done = true;
        settle(from + Math.sign(position - from));
        return;
      }
      setDrag(position);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (quiet) clearTimeout(quiet);
    };
  }, []);

  return {
    position: drag ?? at,
    dragging: drag !== null,
    release: () => setDrag(null),
    bind: {
      ref: root,
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onClickCapture,
    },
  };
}
