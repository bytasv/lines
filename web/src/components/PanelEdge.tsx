import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { IconArrowsHorizontal, IconChevronLeft } from '@tabler/icons-react';

/** How long the pointer rests on an open edge before its pill shows (the line shows at once). */
const HOVER_DELAY_MS = 400;
/** Pointer travel that turns a press into a drag rather than a click. */
const DRAG_THRESHOLD_PX = 3;
/** One arrow-key press of keyboard resizing. */
const NUDGE_PX = 16;

/**
 * The vertical edge of an open panel that hides away to its left: the projects
 * panel (SidebarEdge, in the gap before the session card) and the conversation
 * beside the Design pane (KubiSplit). One control for both things an edge does:
 *
 * - a click hides the panel;
 * - a press and drag resizes it, and letting go under half its narrowest width
 *   hides it, its width put back for when it returns.
 *
 * The edge exists only while its panel is open; a hidden one waits in the
 * rail's tab (RailTab). Hiding on release, not on the way, keeps the edge
 * mounted for the whole press.
 *
 * The pointer on the edge lights a 1px line at once (a `divider` edge keeps its
 * line up all the time); resting there brings up a round ‹ pill at the pointer,
 * in the rail's own colour with its faint edge line and soft shadow. A press
 * turns it into ↔, the drag, and back into ‹ where letting go would hide.
 *
 * Pointer events with capture, so a drag keeps going over an iframe (the Kubi
 * canvas) instead of stalling where the frame swallows the moves.
 *
 * Keyboard: Enter or Space hides, the arrows resize.
 *
 * Where the edge sits is the caller's (`className`): it must be positioned and
 * `var(--lines-card-gap)` wide; the line and the pill (index.css,
 * `.lines-panel-edge`) are laid out inside it.
 */
export function PanelEdge({
  width,
  min,
  max,
  label,
  divider,
  className,
  style,
  onResize,
  onResizeEnd,
  onHide,
  testId,
}: {
  /** The panel's width now: where a drag starts from. */
  width: number;
  /** Its narrowest; a drag let go under half of it hides the panel. */
  min: number;
  max: number;
  /** What assistive tech hears (the shortcut included, if any). */
  label: string;
  /** The line separates two surfaces of one colour: always shown, not only on hover. */
  divider?: boolean;
  /** Its placement. */
  className?: string;
  style?: CSSProperties;
  /** The width a drag or an arrow key asks for, as is: the caller clamps it. */
  onResize: (width: number) => void;
  /** The resize is over: the width is worth keeping. */
  onResizeEnd?: () => void;
  onHide: () => void;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** The pointer is on the edge: the hairline. */
  const [hovered, setHovered] = useState(false);
  /** It has rested there a moment: the pill. */
  const [shown, setShown] = useState(false);
  const [pressed, setPressed] = useState(false);
  /** Dragged so far in that letting go hides the panel. */
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The press under way: its pointer, where it and the panel's width started, and whether it became a drag. */
  const press = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    /** The width the drag asks for now. */
    asked: number;
    dragging: boolean;
    restore: { cursor: string; userSelect: string };
  } | null>(null);
  /** The pill: moved by hand, not through React state. */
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
      // Unmounted mid-press: give the page its cursor and selection back.
      const p = press.current;
      if (p) {
        document.body.style.cursor = p.restore.cursor;
        document.body.style.userSelect = p.restore.userSelect;
      }
    },
    [],
  );

  /**
   * The pill follows the pointer up and down the edge, kept clear of its ends.
   * At most one style write per frame, straight to the element: re-rendering on
   * every move, and easing each step, would make it trail the pointer.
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
  /** Back to mid-height (the stylesheet's). */
  const releaseMarker = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    markerY.current = null;
    box.current = null;
    if (marker.current) marker.current.style.top = '';
  };
  /**
   * A keyboard resize moves the edge out from under a pointer that did not
   * move: no leave event comes for that, so the line and the pill would stay up.
   */
  const dropHover = () => {
    clearTimer();
    setHovered(false);
    setShown(false);
    releaseMarker();
  };

  const onPointerEnter = (e: ReactPointerEvent) => {
    if (press.current) return;
    box.current = ref.current?.getBoundingClientRect() ?? null;
    placeMarker(e.clientY);
    setHovered(true);
    clearTimer();
    timer.current = setTimeout(() => setShown(true), HOVER_DELAY_MS);
  };
  const onPointerLeave = () => {
    clearTimer();
    if (press.current) return;
    setHovered(false);
    setShown(false);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary || press.current) return;
    e.preventDefault();
    clearTimer();
    placeMarker(e.clientY);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    // The resize cursor and no text selection for the whole press, wherever the
    // pointer wanders while it is down.
    const body = document.body.style;
    press.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: width,
      asked: width,
      dragging: false,
      restore: { cursor: body.cursor, userSelect: body.userSelect },
    };
    body.cursor = 'ew-resize';
    body.userSelect = 'none';
    setPressed(true);
    setHovered(true);
    setShown(true);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const p = press.current;
    if (!p) {
      placeMarker(e.clientY);
      return;
    }
    if (e.pointerId !== p.pointerId) return;
    if (!p.dragging && Math.abs(e.clientX - p.startX) < DRAG_THRESHOLD_PX) return;
    p.dragging = true;
    p.asked = p.startWidth + e.clientX - p.startX;
    setClosing(p.asked < min / 2);
    onResize(p.asked);
  };
  /** The press ends: released (a click or the end of a drag), or cancelled. */
  const endPress = (e: ReactPointerEvent, released: boolean) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    press.current = null;
    document.body.style.cursor = p.restore.cursor;
    document.body.style.userSelect = p.restore.userSelect;
    setPressed(false);
    setClosing(false);
    // A drag moved the edge, so the next hover measures it afresh.
    box.current = null;
    const shut = p.dragging && p.asked < min / 2;
    // Pulled shut: it comes back as wide as it was.
    if (shut) onResize(p.startWidth);
    if (p.dragging) onResizeEnd?.();
    if (released && (shut || !p.dragging)) {
      onHide();
      return;
    }
    // Released over the edge: line and pill stay; anywhere else they go.
    const rect = ref.current?.getBoundingClientRect();
    const inside =
      released &&
      !!rect &&
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    setHovered(inside);
    setShown(inside);
    if (!inside) releaseMarker();
  };

  // Focus shows the line and the pill (:focus-visible); a hover left over from
  // the pointer would outlive the focus once the edge has moved away from it.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onHide();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      dropHover();
      onResize(width + (e.key === 'ArrowLeft' ? -NUDGE_PX : NUDGE_PX));
      onResizeEnd?.();
    }
  };

  return (
    <div
      ref={ref}
      className={className ? `lines-panel-edge ${className}` : 'lines-panel-edge'}
      style={style}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-testid={testId}
      data-divider={divider || undefined}
      data-hover={hovered || undefined}
      data-shown={shown || undefined}
      data-pressed={pressed || undefined}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endPress(e, true)}
      onPointerCancel={(e) => endPress(e, false)}
      onLostPointerCapture={(e) => endPress(e, false)}
      onKeyDown={onKeyDown}
    >
      {/* Placed by placeMarker; with no style of its own here, a re-render never undoes that. */}
      <span ref={marker} className="lines-panel-edge-pill" aria-hidden>
        {pressed && !closing ? <IconArrowsHorizontal size={13} stroke={2.2} /> : <IconChevronLeft size={12} stroke={2.4} />}
      </span>
    </div>
  );
}
