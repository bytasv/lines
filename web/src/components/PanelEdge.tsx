import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { IconArrowsHorizontal, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';

/** How long the pointer rests on an open edge before its pill shows (the line shows at once). */
const HOVER_DELAY_MS = 400;
/** Pointer travel that turns a press into a drag rather than a click. */
const DRAG_THRESHOLD_PX = 3;
/** One arrow-key press of keyboard resizing. */
const NUDGE_PX = 16;

/**
 * The vertical edge of a panel that folds away to its left: the projects panel
 * (SidebarEdge, in the gap before the session card) and the conversation beside
 * the Design pane (KubiSplit). One control for both things an edge does:
 *
 * - a click folds the panel away, or brings it back once folded;
 * - a press and drag resizes it, and dragging far enough left folds it.
 *
 * Both states' handles are dressed alike, in the rail's own colour with its
 * faint edge line and soft shadow, and sit at the pointer while it is on the
 * edge. They differ in shape and in when they show:
 *
 * - Open: the pointer on the edge lights a 1px line at once (a `divider` edge
 *   keeps its line up all the time); resting there brings up a round ‹ pill on
 *   the line. A press turns it into ↔, the drag.
 * - Folded: no line, and a › tab grown from the edge's left side, always there,
 *   mid-height when the pointer is elsewhere. It stays › while pressed; a drag
 *   that unfolds the panel hands over to the open edge's ↔.
 *
 * Pointer events with capture, so a drag keeps going over an iframe (the Kubi
 * canvas) instead of stalling where the frame swallows the moves.
 *
 * Keyboard: Enter or Space folds and unfolds, the arrows resize.
 *
 * Where the edge sits is the caller's (`className`): it must be positioned and
 * `var(--lines-card-gap)` wide; the line and the handles (index.css,
 * `.lines-panel-edge`) are laid out inside it.
 */
export function PanelEdge({
  collapsed,
  width,
  min = 0,
  max,
  labels,
  divider,
  className,
  style,
  onToggle,
  onDrag,
  onDragEnd,
  onNudge,
  testId,
}: {
  collapsed: boolean;
  /** The panel's width, for assistive tech. */
  width: number;
  min?: number;
  max: number;
  /** What assistive tech hears, open and folded (the shortcut included, if any). */
  labels: { open: string; collapsed: string };
  /** The line separates two surfaces of one colour: shown while open, not only on hover. */
  divider?: boolean;
  /** Its placement. */
  className?: string;
  style?: CSSProperties;
  onToggle: () => void;
  /**
   * Where the edge's left side should be (viewport x) while a drag is under
   * way: the pointer less where on the edge it was pressed, so the edge does
   * not jump by that much when the drag starts.
   */
  onDrag: (left: number) => void;
  onDragEnd?: () => void;
  onNudge: (delta: number) => void;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** The pointer is on the edge: the hairline. */
  const [hovered, setHovered] = useState(false);
  /** It has rested there a moment: the pill. */
  const [shown, setShown] = useState(false);
  const [pressed, setPressed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The press under way: its pointer, where it started, and whether it became a drag. */
  const press = useRef<{
    pointerId: number;
    startX: number;
    grab: number;
    dragging: boolean;
    restore: { cursor: string; userSelect: string };
  } | null>(null);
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
   * The pill (or, folded, the tab) follows the pointer up and down the edge,
   * kept clear of its ends. At most one style write per frame, straight to the
   * element: re-rendering on every move, and easing each step, is what made the
   * folded tab trail the pointer.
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
  /**
   * The edge moved out from under a pointer that did not move (a fold by
   * shortcut or key, a keyboard resize): no leave event comes for that, so the
   * line and the pill would stay up. Drop them as a click does.
   */
  const dropHover = () => {
    clearTimer();
    setHovered(false);
    setShown(false);
    releaseMarker();
  };
  useEffect(() => {
    if (!press.current) dropHover();
    // Only a fold or unfold moves the edge by itself; a drag's own folds are the press's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed]);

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
    if (collapsed) releaseMarker();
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
      grab: e.clientX - el.getBoundingClientRect().left,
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
    onDrag(e.clientX - p.grab);
  };
  /** The press ends: released (a click or the end of a drag), or cancelled. */
  const endPress = (e: ReactPointerEvent, released: boolean) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    press.current = null;
    document.body.style.cursor = p.restore.cursor;
    document.body.style.userSelect = p.restore.userSelect;
    setPressed(false);
    // Either way the edge may have moved (a drag resizes, a click folds), so
    // the next hover measures it afresh.
    box.current = null;
    if (p.dragging) onDragEnd?.();
    if (p.dragging || !released) {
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
      return;
    }
    // A click: the edge moves with the panel, away from the pointer.
    dropHover();
    onToggle();
  };

  // Focus shows the line and the pill (:focus-visible); a hover left over from
  // the pointer would outlive the focus once the edge has moved away from it.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      dropHover();
      onToggle();
    } else if (!collapsed && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      dropHover();
      onNudge(e.key === 'ArrowLeft' ? -NUDGE_PX : NUDGE_PX);
    }
  };

  const drag = <IconArrowsHorizontal size={13} stroke={2.2} />;

  return (
    <div
      ref={ref}
      className={className ? `lines-panel-edge ${className}` : 'lines-panel-edge'}
      style={style}
      role="separator"
      aria-orientation="vertical"
      aria-label={collapsed ? labels.collapsed : labels.open}
      aria-valuenow={collapsed ? min : width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-testid={testId}
      data-divider={divider || undefined}
      data-hover={hovered || undefined}
      data-shown={shown || undefined}
      data-pressed={pressed || undefined}
      data-collapsed={collapsed || undefined}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endPress(e, true)}
      onPointerCancel={(e) => endPress(e, false)}
      onLostPointerCapture={(e) => endPress(e, false)}
      onKeyDown={onKeyDown}
    >
      {/* Placed by placeMarker; with no style of their own here, a re-render
          never undoes that. Keyed so a fold swaps the element and its position
          starts afresh. */}
      {collapsed ? (
        // At the pointer while it is on the edge, else mid-height.
        <span key="folded" ref={marker} className="lines-panel-edge-tab" aria-hidden>
          <IconChevronRight size={12} stroke={2.4} />
        </span>
      ) : (
        <span key="open" ref={marker} className="lines-panel-edge-pill" aria-hidden>
          {pressed ? drag : <IconChevronLeft size={12} stroke={2.4} />}
        </span>
      )}
    </div>
  );
}
