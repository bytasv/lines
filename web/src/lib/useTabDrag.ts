import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  labelKey,
  lift,
  nudged,
  put,
  spotOf,
  spotsOf,
  unitTabs,
  withoutEmpty,
  type TabRights,
  type TabUnit,
} from './tabGroups';

/*
 * Dragging in the tab strip: a tab along it, into a group and out of one, or a whole group
 * by its name. What is held stays under the pointer, and the rest slides aside.
 *
 * Its own code because the drag library of the sidebar cannot tell a horizontal list from
 * one nested in it. Elements are found by `data-key`: a tab's or a group's id, or
 * `labelKey` for a group's name. A group's own element also has `data-group`.
 */

/** How far a press moves before it is a drag. */
const SLOP = 4;
/** How long a finger rests before it holds what is under it. Moving earlier scrolls the strip. */
const TOUCH_HOLD_MS = 120;
/** How long a tab waits, where it was dropped, for its session to come to its new group. */
const SETTLE_MS = 4000;
/** How near an end of the strip the pointer scrolls it, and by how much a frame at most. */
const EDGE = 40;
const EDGE_STEP = 14;
const SLIDE = { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' };

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const keyed = (strip: HTMLElement) => [...strip.querySelectorAll<HTMLElement>('[data-key]')];
const byKey = (strip: HTMLElement, key: string) => keyed(strip).find((el) => el.dataset.key === key);

/** Where an element stands in the strip, whatever it is moved by. */
function leftIn(el: HTMLElement, strip: HTMLElement): number {
  let x = 0;
  for (let at: HTMLElement | null = el; at && at !== strip; at = at.offsetParent as HTMLElement | null) x += at.offsetLeft;
  return x;
}

/** Where the strip's content ends. */
const endOf = (strip: HTMLElement) =>
  Math.max(0, ...[...strip.children].map((c) => leftIn(c as HTMLElement, strip) + (c as HTMLElement).offsetWidth));

/** What a press must not be taken for a drag on: the ×, a name being edited. */
const OWN_PRESS = 'input, textarea, .lines-tab-close';

/** A mouse press in the strip leaves the focus where it is: the composer keeps its caret. */
export function keepFocus(e: ReactMouseEvent): void {
  if (e.button <= 1 && !(e.target as Element).closest(OWN_PRESS)) e.preventDefault();
}

interface Press {
  id: string;
  from: number;
  now: number;
  /** Where it stood when it was lifted, how far the strip was scrolled, and the strip's own scale. */
  left: number;
  scroll: number;
  scale: number;
}

/** What is drawn in place of the open tabs as they are. */
interface Moved {
  units: TabUnit[];
  /** Dropped: `id` stays there until its session is in the group `to`. */
  settling?: { id: string; to: string | null };
}

export function useTabDrag({
  strip: root,
  units: own,
  folded,
  rightsOf,
  onLift,
  onDrop,
}: {
  strip: RefObject<HTMLElement | null>;
  /** The open tabs as they are. Kept between renders. */
  units: TabUnit[];
  folded: string[];
  /** What may be done with a tab. Null for a group. */
  rightsOf: (id: string) => TabRights | null;
  onLift: () => void;
  /**
   * `id` was put somewhere else: the tabs' new order, and the group it is to be in (null for
   * none) when that changed. Answers whether that was sent.
   */
  onDrop: (ids: string[], id: string, group?: string | null) => boolean;
}) {
  const [held, setHeld] = useState<string | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  const units = moved?.units ?? own;
  const settling = moved?.settling;

  const press = useRef<Press | null>(null);
  /** Lets go of the pointer, its listeners and its timer. */
  const letGo = useRef<(() => void) | null>(null);
  /** The press has moved something: the click it ends with is not one. */
  const dragged = useRef(false);
  /** Where everything was drawn just before the order changed. */
  const before = useRef<Map<string, number> | null>(null);
  const refocus = useRef<string | null>(null);
  /** Which way it last went, and where the pointer was: it does not go back and forth under one that rests. */
  const turn = useRef<{ at: number; way: 1 | -1 } | null>(null);
  const live = useRef({ own, units, held, folded, rightsOf, onLift, onDrop });
  live.current = { own, units, held, folded, rightsOf, onLift, onDrop };

  /** The open tabs, in no order: a drag does not outlive a change of them. */
  const open = unitTabs(own).sort().join('\n');
  const openThen = useRef(open);

  const notePlaces = () => {
    const strip = root.current;
    if (!strip || reducedMotion()) return;
    const box = strip.getBoundingClientRect();
    const scale = box.width / strip.offsetWidth || 1;
    before.current = new Map(
      keyed(strip).map((el) => [
        el.dataset.key!,
        (el.getBoundingClientRect().left - box.left) / scale + strip.scrollLeft,
      ]),
    );
  };

  /** Puts what is held under the pointer, and past whatever it has crossed. */
  const follow = () => {
    const strip = root.current;
    const at = press.current;
    const el = strip && at && live.current.held === at.id ? byKey(strip, at.id) : undefined;
    if (!strip || !at || !el) return;
    const rights = live.current.rightsOf(at.id);
    const slot = leftIn(el, strip);
    const width = el.offsetWidth;
    // It stays in the strip. A tab may go half its width past an end, to leave a group that stands there.
    const spare = rights ? width / 2 : 0;
    const to = at.left + (at.now - at.from) / at.scale + strip.scrollLeft - at.scroll;
    const want = Math.max(-spare, Math.min(to, endOf(strip) - width + spare));
    el.style.transform = `translateX(${want - slot}px)`;

    const here = spotOf(live.current.units, at.id);
    if (!here) return;
    const { rest, item } = lift(live.current.units, at.id);
    const { spots, walls } = spotsOf(rest, here, live.current.folded, rights);
    const i = spots.findIndex((s) => s.group === here.group && s.index === here.index);
    const passed = (wall: string | null | undefined, way: 1 | -1) => {
      if (wall === undefined || i < 0) return false;
      if (turn.current && turn.current.at === want && turn.current.way !== way) return false;
      const edge = way > 0 ? want + width : want;
      const other = wall === null ? undefined : byKey(strip, wall);
      const line = other
        ? leftIn(other, strip) + other.offsetWidth / 2
        : (way > 0 ? slot + width : slot) + way * width * 0.4;
      return way > 0 ? edge > line : edge < line;
    };
    const way = passed(walls[i], 1) ? 1 : passed(walls[i - 1], -1) ? -1 : 0;
    if (!way) return;
    turn.current = { at: want, way };
    notePlaces();
    setMoved({ units: put(rest, spots[i + way], item) });
  };

  useLayoutEffect(() => {
    const strip = root.current;
    const from = before.current;
    before.current = null;
    if (strip && from) {
      const shifted = new Map<Element, number>();
      for (const el of keyed(strip)) {
        const key = el.dataset.key!;
        const was = from.get(key);
        const group = el.parentElement?.closest('[data-group]');
        // A group stays put under the tab dragged in it: its other tabs move by themselves.
        const holds = held !== null && el.hasAttribute('data-group') && !!byKey(el, held);
        if (was === undefined || key === held || holds) continue;
        const by = was - leftIn(el, strip) - ((group && shifted.get(group)) ?? 0);
        if (Math.abs(by) < 0.5) continue;
        if (el.hasAttribute('data-group')) shifted.set(el, by);
        el.animate([{ transform: `translateX(${by}px)` }, { transform: 'none' }], SLIDE);
      }
    }
    if (strip && refocus.current) byKey(strip, refocus.current)?.focus();
    refocus.current = null;
    follow();
  });

  /** Lets go of what is held, for it to slide to its place in `next`. */
  const land = (next: Moved | null) => {
    const strip = root.current;
    const at = press.current;
    notePlaces();
    if (strip && at) byKey(strip, at.id)?.style.removeProperty('transform');
    press.current = null;
    letGo.current?.();
    setHeld(null);
    setMoved(next);
  };

  /** `id` is where the user wants it: tell, and hold it there while its session changes group. */
  const settle = (next: TabUnit[], id: string) => {
    const was = live.current.own;
    const to = spotOf(next, id)?.group ?? null;
    const crossed = to !== (spotOf(was, id)?.group ?? null);
    const ids = unitTabs(next);
    if (!crossed && ids.join('\n') === unitTabs(was).join('\n')) return land(null);
    // Drawn before the store hears of it, so the two never differ on screen.
    flushSync(() => land({ units: next }));
    const sent = live.current.onDrop(ids, id, crossed ? to : undefined);
    setMoved(crossed && sent ? { units: next, settling: { id, to } } : null);
  };

  useLayoutEffect(() => {
    if (openThen.current === open) return;
    openThen.current = open;
    if (live.current.held) land(null);
    else setMoved(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useLayoutEffect(() => {
    if (settling && (spotOf(own, settling.id)?.group ?? null) === settling.to) setMoved(null);
  }, [own, settling]);

  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => {
      notePlaces();
      setMoved(null);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settling]);

  useEffect(() => () => letGo.current?.(), []);

  const onPointerDown = (id: string) => (e: ReactPointerEvent<HTMLElement>) => {
    const strip = root.current;
    if (!strip || live.current.held || e.button !== 0 || !e.isPrimary) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || (e.target as Element).closest(OWN_PRESS)) return;
    // A press whose release never came.
    letGo.current?.();
    const { pointerId, clientX: x, clientY: y, target } = e;
    const touch = e.pointerType === 'touch';
    let lifted = false;
    let frame = 0;
    let last = x;
    dragged.current = false;

    const hold = () => {
      const el = byKey(strip, id);
      if (!el) return letGo.current?.();
      lifted = true;
      const scale = strip.getBoundingClientRect().width / strip.offsetWidth || 1;
      press.current = { id, from: x, now: last, left: leftIn(el, strip), scroll: strip.scrollLeft, scale };
      turn.current = null;
      // On the strip: the tab itself is drawn anew as it goes in and out of a group. Held, a
      // design's frame under the pointer cannot take the release.
      strip.setPointerCapture(pointerId);
      live.current.onLift();
      setHeld(id);
      setMoved((m) => m && { units: m.units });
      frame = requestAnimationFrame(tick);
    };
    /** Scrolls the strip while the pointer rests near an end, and keeps up with any other scrolling. */
    let scrolled = strip.scrollLeft;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const box = strip.getBoundingClientRect();
      const into = Math.max(0, last - (box.right - EDGE)) - Math.max(0, box.left + EDGE - last);
      if (into) {
        const max = Math.max(strip.scrollLeft, endOf(strip) + 10 - strip.clientWidth);
        const step = Math.max(-1, Math.min(1, into / EDGE)) * EDGE_STEP;
        strip.scrollLeft = Math.max(0, Math.min(max, strip.scrollLeft + step));
      }
      if (strip.scrollLeft !== scrolled) follow();
      scrolled = strip.scrollLeft;
    };

    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      last = move.clientX;
      const far = Math.abs(last - x) > SLOP;
      if (lifted) {
        if (far) dragged.current = true;
        if (press.current) press.current.now = last;
        follow();
      } else if (touch) {
        // A swipe: the browser scrolls the strip.
        if (far || Math.abs(move.clientY - y) > SLOP) letGo.current?.();
      } else if (far) {
        dragged.current = true;
        hold();
      }
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      if (lifted && live.current.held === id) settle(withoutEmpty(live.current.units), id);
      else if (lifted) land(null);
      else letGo.current?.();
    };
    const onLost = (lost: PointerEvent) => {
      if (lost.pointerId !== pointerId || (lost.type === 'lostpointercapture' && lost.composedPath()[0] !== strip)) return;
      if (lifted) land(null);
      else letGo.current?.();
    };
    // Before anything else hears it: Escape here must not discard a dictation as well.
    const onKey = (key: KeyboardEvent) => {
      if (!lifted || key.key !== 'Escape') return;
      key.preventDefault();
      key.stopImmediatePropagation();
      land(null);
    };
    // Once held, a finger moves the tab and not the strip, and rests on it without a menu.
    const onTouch = (move: Event) => {
      if (lifted && move.cancelable) move.preventDefault();
    };
    const onMenu = (menu: Event) => {
      if (!touch || !lifted) return;
      menu.preventDefault();
      menu.stopImmediatePropagation();
    };
    const timer = touch ? setTimeout(hold, TOUCH_HOLD_MS) : undefined;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onLost);
    window.addEventListener('lostpointercapture', onLost);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('contextmenu', onMenu, true);
    // On what was touched: that hears of the finger even once it is no longer in the page.
    target.addEventListener('touchmove', onTouch, { passive: false });
    letGo.current = () => {
      letGo.current = null;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onLost);
      window.removeEventListener('lostpointercapture', onLost);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('contextmenu', onMenu, true);
      target.removeEventListener('touchmove', onTouch);
      if (strip.hasPointerCapture(pointerId)) strip.releasePointerCapture(pointerId);
      // Its click comes right after the release.
      setTimeout(() => (dragged.current = false), 0);
    };
  };

  return {
    /** The tabs to draw: as they are, or as the drag has them. */
    units,
    /** The tab or the group being dragged. */
    held,
    onPointerDown,
    /** Whether a click is one, and not the end of a drag. */
    clicked: () => !dragged.current,
    /** Move a tab or a group one spot along, as a drag would. */
    nudge: (id: string, way: 1 | -1) => {
      const { units: now, folded: shut, rightsOf: may, held: busy } = live.current;
      const rights = may(id);
      const next = busy ? null : nudged(now, id, way, shut, rights);
      if (!next) return;
      refocus.current = rights ? id : labelKey(id);
      settle(next, id);
    },
    /** Call before a change of what is shown, for the strip to slide to it. */
    slide: notePlaces,
  };
}
