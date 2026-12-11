import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { IconArrowsHorizontal, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { MOD } from '../lib/platform';

/** How long the pointer rests on an open edge before its tab shows (the line shows at once). */
const HOVER_DELAY_MS = 400;
/** Pointer travel that turns a press into a drag rather than a click. */
const DRAG_THRESHOLD_PX = 3;
/** One arrow-key press of keyboard resizing. */
const NUDGE_PX = 16;

/**
 * The projects panel's edge, in the gap between the panel and the session card
 * (desktop shell), the window's full height. One control for both things the
 * edge does:
 *
 * - a click folds the panel away, or brings it back once folded;
 * - a press and drag resizes it, and dragging far enough left folds it.
 *
 * Both states' handles are dressed alike, in the rail's own colour with its
 * faint edge line and soft shadow, and sit at the pointer while it is on the
 * edge. They differ in shape and in when they show:
 *
 * - Open: out of sight until the pointer is on the edge, which lights a 1px
 *   line at once; resting there brings up a round ‹ pill on the line. A press
 *   turns it into ↔, the drag.
 * - Folded: no line, and a › tab grown from the rail's edge, always there,
 *   mid-height when the pointer is elsewhere. It stays › while pressed; a drag
 *   that unfolds the panel hands over to the open edge's ↔.
 *
 * Keyboard: Enter or Space folds and unfolds, the arrows resize.
 */
export function SidebarEdge({
  collapsed,
  width,
  max,
  onToggle,
  onDrag,
  onDragEnd,
  onNudge,
}: {
  collapsed: boolean;
  /** The panel's width, for assistive tech. */
  width: number;
  max: number;
  onToggle: () => void;
  /** The pointer's x while a drag is under way. */
  onDrag: (clientX: number) => void;
  onDragEnd: () => void;
  onNudge: (delta: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** The pointer is on the edge: the hairline. */
  const [hovered, setHovered] = useState(false);
  /** It has rested there a moment: the pill. */
  const [shown, setShown] = useState(false);
  const [pressed, setPressed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressing = useRef(false);
  /** The pill, or folded the tab: moved by hand, not through React state. */
  const marker = useRef<HTMLSpanElement>(null);
  /** The edge's box, measured once per visit: it does not move while hovered. */
  const box = useRef<DOMRect | null>(null);
  const frame = useRef<number | null>(null);
  const markerY = useRef<number | null>(null);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(
    () => () => {
      clearTimer();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  /**
   * The pill (or, folded, the tab) follows the pointer up and down the edge,
   * kept clear of its ends. At most one style write per frame, straight to the
   * element: re-rendering on every mousemove, and easing each step, is what
   * made the folded tab trail the pointer.
   */
  const placeMarker = (clientY: number) => {
    const rect = box.current ?? ref.current?.getBoundingClientRect() ?? null;
    if (!rect) return;
    box.current = rect;
    markerY.current = Math.min(rect.height - 24, Math.max(24, clientY - rect.top));
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (marker.current && markerY.current !== null) marker.current.style.top = `${markerY.current}px`;
    });
  };
  /** Back to mid-height (the stylesheet's), eased there by its transition. */
  const releaseMarker = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    markerY.current = null;
    box.current = null;
    if (marker.current) marker.current.style.top = '';
  };

  const onMouseEnter = (e: ReactMouseEvent) => {
    box.current = ref.current?.getBoundingClientRect() ?? null;
    placeMarker(e.clientY);
    setHovered(true);
    clearTimer();
    timer.current = setTimeout(() => setShown(true), HOVER_DELAY_MS);
  };
  const onMouseMove = (e: ReactMouseEvent) => {
    if (!pressing.current) placeMarker(e.clientY);
  };
  const onMouseLeave = () => {
    clearTimer();
    if (pressing.current) return;
    setHovered(false);
    setShown(false);
    if (collapsed) releaseMarker();
  };

  const onMouseDown = (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    clearTimer();
    placeMarker(e.clientY);
    pressing.current = true;
    setPressed(true);
    setHovered(true);
    setShown(true);
    const startX = e.clientX;
    let dragging = false;
    // The resize cursor and no text selection for the whole press, wherever the
    // pointer wanders while it is down.
    const body = document.body.style;
    const before = { cursor: body.cursor, userSelect: body.userSelect };
    body.cursor = 'ew-resize';
    body.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      if (!dragging && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
      dragging = true;
      onDrag(ev.clientX);
    };
    const onUp = (ev: MouseEvent) => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      body.cursor = before.cursor;
      body.userSelect = before.userSelect;
      pressing.current = false;
      setPressed(false);
      // Either way the edge may have moved (a drag resizes, a click folds), so
      // the next hover measures it afresh.
      box.current = null;
      if (dragging) {
        onDragEnd();
        // Released over the edge: line and pill stay; anywhere else they go.
        const rect = ref.current?.getBoundingClientRect();
        const inside =
          !!rect &&
          ev.clientX >= rect.left &&
          ev.clientX <= rect.right &&
          ev.clientY >= rect.top &&
          ev.clientY <= rect.bottom;
        setHovered(inside);
        setShown(inside);
        if (!inside) releaseMarker();
      } else {
        // A click: the edge moves with the panel, away from the pointer.
        setHovered(false);
        setShown(false);
        releaseMarker();
        onToggle();
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onToggle();
    } else if (!collapsed && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      onNudge(e.key === 'ArrowLeft' ? -NUDGE_PX : NUDGE_PX);
    }
  };

  const label = collapsed
    ? `Show projects (${MOD}B)`
    : `Projects panel edge: click to collapse (${MOD}B), drag to resize`;
  const drag = <IconArrowsHorizontal size={13} stroke={2.2} />;

  return (
    <div
      ref={ref}
      className="lines-sidebar-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={collapsed ? 0 : width}
      aria-valuemin={0}
      aria-valuemax={max}
      tabIndex={0}
      data-hover={hovered || undefined}
      data-shown={shown || undefined}
      data-pressed={pressed || undefined}
      data-collapsed={collapsed || undefined}
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      onMouseDown={onMouseDown}
      onKeyDown={onKeyDown}
    >
      {/* Placed by placeMarker; with no style of their own here, a re-render
          never undoes that. Keyed so a fold swaps the element and its position
          starts afresh. */}
      {collapsed ? (
        // At the pointer while it is on the edge, else mid-height.
        <span key="folded" ref={marker} className="lines-sidebar-edge-tab" aria-hidden>
          <IconChevronRight size={12} stroke={2.4} />
        </span>
      ) : (
        <span key="open" ref={marker} className="lines-sidebar-edge-pill" aria-hidden>
          {pressed ? drag : <IconChevronLeft size={12} stroke={2.4} />}
        </span>
      )}
    </div>
  );
}
