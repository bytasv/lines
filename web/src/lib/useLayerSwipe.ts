import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { sessionAhead, useStore } from '../store';
import {
  dragPosition,
  isSwipe,
  layerAside,
  layerOffset,
  layerShade,
  levelOf,
  positionAt,
  settleSwipe,
  swipeSpeed,
  swipeTravel,
  trackMove,
  turnShift,
  type Level,
  type Move,
  type PhoneView,
} from './phoneLayers';

/** A layer, and the parts of it that follow where it stands. */
interface Layer {
  level: Level;
  el: HTMLElement;
  shade?: HTMLElement;
  edge?: HTMLElement;
  /** The back arrow in its bar, which points forward once its layer is aside. */
  turn: HTMLElement | null;
}

function layersOf(shell: HTMLElement): Layer[] {
  const layers: Layer[] = [];
  for (const el of shell.children) {
    if (!(el instanceof HTMLElement) || el.dataset.layer === undefined) continue;
    const parts = [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    layers.push({
      level: Number(el.dataset.layer) as Level,
      el,
      shade: parts.find((c) => c.dataset.layerShade !== undefined),
      edge: parts.find((c) => c.dataset.layerEdge !== undefined),
      turn: el.querySelector<HTMLElement>('[data-layer-turn]'),
    });
  }
  return layers;
}

/**
 * Put the layers where `position` has them. Written straight on each one: this
 * runs for every move of a finger, and a variable set on the shell instead would
 * restyle the whole transcript every time.
 */
function draw(layers: Layer[], position: number, ahead: boolean): void {
  for (const { level, el, shade, edge, turn } of layers) {
    const gone = level === 2 && !ahead;
    const { percent, px } = layerOffset(level, position);
    const aside = gone ? 1 : layerAside(level, position);
    // Nothing at all in front: a transform, even one that moves nothing, would hold
    // the fixed parts inside it.
    el.style.transform = gone
      ? 'translate3d(100%, 0, 0)'
      : percent || px
        ? `translate3d(calc(${percent}% + ${px}px), 0, 0)`
        : '';
    el.style.borderRadius = aside ? `${aside * 40}px` : '';
    el.toggleAttribute('data-gone', gone);
    el.toggleAttribute('data-ahead', ahead);
    if (shade) shade.style.opacity = String(layerShade(level, position));
    if (edge) edge.style.opacity = String(aside);
    // Into the middle of the edge that stays in sight, where the logo's corner is empty.
    if (turn) turn.style.transform = aside ? `translateX(${turnShift(aside)}px) rotate(${aside * 180}deg)` : '';
  }
}

/** Undo `draw` on layers that stay when the phone shell goes: the session's, on a desktop. */
function release(layers: Layer[]): void {
  for (const { el } of layers) {
    el.style.transform = '';
    el.style.borderRadius = '';
    el.removeAttribute('data-gone');
    el.removeAttribute('data-ahead');
    el.removeAttribute('data-over');
  }
}

/** Where the layers are at this moment, for a finger that catches them on their way. */
function positionNow(layers: Layer[], width: number, settled: number): number {
  const xOf = (level: Level): number | null => {
    const el = layers.find((l) => l.level === level && !l.el.hasAttribute('data-gone'))?.el;
    if (!el) return null;
    const { transform } = getComputedStyle(el);
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
  };
  const list = xOf(1);
  if (list !== null && list > 0.5) return positionAt(1, list, width);
  const session = xOf(2);
  return session === null ? settled : positionAt(2, session, width);
}

/** Whether something under the finger can still scroll sideways that way itself. */
function scrollsSideways(from: Element, shell: Element, dx: number): boolean {
  for (let el: Element | null = from; el && el !== shell; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const { overflowX } = getComputedStyle(el);
    if (overflowX !== 'auto' && overflowX !== 'scroll') continue;
    if (dx < 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 1) return true;
  }
  return false;
}

/** How near an end of the selected text a press is meant for its handle. */
const HANDLE_PX = 32;

/** Whether a press is on a handle of the selected text: a drag there moves the selection. */
function onHandle(x: number, y: number): boolean {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  const lines = selection.getRangeAt(0).getClientRects();
  const [first, last] = [lines[0], lines[lines.length - 1]];
  if (!first || !last) return false;
  const near = (end: number, line: DOMRect) =>
    Math.abs(x - end) < HANDLE_PX && y > line.top - HANDLE_PX && y < line.bottom + HANDLE_PX;
  return near(first.left, first) || near(last.right, last);
}

/** Whether a press here may turn into a swipe at all. */
function mayStart({ target, clientX, clientY }: PointerEvent): boolean {
  if (!(target instanceof Element)) return false;
  // In the field being typed in, a drag moves the caret. Any other is as good a
  // place to start as the rest: the prompt is right where the thumb is.
  const field = target.closest('input, textarea, select, [contenteditable="true"]');
  if (field && field.contains(document.activeElement)) return false;
  if (onHandle(clientX, clientY)) return false;
  // Zoomed in, a drag moves the page about. A touch of zoom is an accident, and
  // must not end every swipe until somebody notices it.
  return (window.visualViewport?.scale ?? 1) < 1.1;
}

/** Two fingers down within this of each other are a pinch. A palm that has rested longer is not. */
const PINCH_MS = 250;

/** How long after a swipe its own click may still come. */
const CLICK_MS = 300;

interface Press {
  id: number;
  target: Element;
  x: number;
  y: number;
  /** When it went down. */
  t: number;
  from: Level;
  moves: Move[];
  /** Once it is a swipe. `x` is where the finger would be with the layers at `from`. */
  drag?: { layers: Layer[]; travel: number; max: number; ahead: boolean; x: number };
}

/**
 * The phone's layers: where they stand for the view in front, and the swipe that
 * takes them there. This alone writes their transforms. Rendered by React, a
 * swipe that was called off would leave a layer where the finger let go of it.
 *
 * Native listeners, for a finger or a pen that goes down on the shell. React's
 * would also hear the sheets and menus opened from it, whose events bubble through
 * their portals; and a mouse, in a narrow window, selects text.
 *
 * Once a finger swipes, its touch is kept from the browser. `touch-action: pan-y`
 * alone does not do that on an iPhone: a list under the finger starts scrolling, and
 * takes the pointer away, as soon as a swipe strays some 10px up or down, which a
 * thumb's arc always does.
 *
 * `anchor` is any element whose parent is the shell.
 */
export function useLayerSwipe(anchor: RefObject<HTMLElement | null>): void {
  const view = useStore((s) => s.phoneView);
  const ahead = useStore((s) => sessionAhead(s) !== null);
  const inbox = useStore((s) => s.inboxOpen);
  const live = useRef<{ view: PhoneView | null; ahead: boolean; inbox: boolean }>({ view, ahead, inbox });
  live.current = { view, ahead, inbox };
  /** What was drawn last, to undo it once the shell is a desktop's. */
  const drawn = useRef<Layer[] | null>(null);

  const covered = useRef(false);
  useLayoutEffect(() => {
    const shell = anchor.current?.parentElement;
    if (!shell || !view) return;
    const first = drawn.current === null;
    const layers = (drawn.current = layersOf(shell));
    // Put there rather than sent there: all of them at first, and under the inbox, which
    // goes as the one that was picked in it comes, with nothing seen to slide.
    const jump = first || covered.current;
    covered.current = inbox;
    if (jump) shell.setAttribute('data-still', '');
    layers.find((l) => l.level === 2)?.el.toggleAttribute('data-over', inbox);
    draw(layers, levelOf(view), ahead);
    if (jump) {
      // Read, or the browser would only ever see where they end up, with their transitions back on.
      shell.getBoundingClientRect();
      shell.removeAttribute('data-still');
    }
  }, [anchor, view, ahead, inbox]);

  useLayoutEffect(
    () => () => {
      release(drawn.current ?? []);
      drawn.current = null;
    },
    [],
  );

  useEffect(() => {
    const shell = anchor.current?.parentElement;
    if (!shell) return;
    let press: Press | null = null;
    let swiped = 0;

    /** Let go of the layers: they go to the view in front, wherever that is by now. */
    const settle = () => {
      const state = useStore.getState();
      shell.removeAttribute('data-still');
      if (state.phoneView) draw(layersOf(shell), levelOf(state.phoneView), sessionAhead(state) !== null);
    };
    const callOff = () => {
      const dragged = press?.drag;
      press = null;
      if (dragged) settle();
    };

    const onDown = (e: PointerEvent) => {
      swiped = 0;
      // Another finger, while one swipes: the swipe goes on.
      if (press?.drag && !e.isPrimary) return;
      const pinch = !e.isPrimary && press !== null && e.timeStamp - press.t < PINCH_MS;
      const { view: inFront, inbox: covered } = live.current;
      // The first finger down has no others: one that swiped is gone without a word.
      callOff();
      if (pinch || e.pointerType === 'mouse' || !inFront || covered || !mayStart(e)) return;
      const { pointerId: id, clientX: x, clientY: y, timeStamp: t } = e;
      press = { id, target: e.target as Element, x, y, t, from: levelOf(inFront), moves: [{ x, t }] };
    };

    const onMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      press.moves = trackMove(press.moves, { x: e.clientX, t: e.timeStamp });
      if (!press.drag) {
        const dx = e.clientX - press.x;
        if (!isSwipe(dx, e.clientY - press.y)) return;
        if (scrollsSideways(press.target, shell, dx)) {
          press = null;
          return;
        }
        const layers = layersOf(shell);
        const travel = swipeTravel(shell.clientWidth);
        const { ahead: forward } = live.current;
        // From where they are now, which is not where they are going if a swipe
        // follows close on another.
        const caught = positionNow(layers, shell.clientWidth, press.from);
        press.drag = {
          layers,
          travel,
          max: forward ? 2 : 1,
          ahead: forward,
          x: e.clientX - (press.from - caught) * travel,
        };
        shell.setAttribute('data-still', '');
        // The row it started on may go while the finger is down.
        shell.setPointerCapture(e.pointerId);
      }
      const { drag, from } = press;
      const { travel, max } = drag;
      draw(drag.layers, dragPosition({ from, dx: e.clientX - drag.x, travel, max }), drag.ahead);
    };

    const onUp = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      const { drag, from, moves } = press;
      press = null;
      if (!drag) return;
      swiped = e.timeStamp;
      const { travel, max } = drag;
      const speed = swipeSpeed(moves, e.timeStamp);
      const next = settleSwipe({ from, dx: e.clientX - drag.x, speed, travel, max });
      if (next !== from) useStore.getState().showLayer(next as Level);
      settle();
    };

    const onCancel = (e: PointerEvent) => {
      if (press && e.pointerId === press.id) callOff();
    };

    // Off the page, WebKit may drop a cancelled pointer without telling anybody.
    const onTouchOver = (e: TouchEvent) => {
      if (press?.drag && !e.touches.length) callOff();
    };

    // Comes right after the pointer's own event, so a swipe is known as one by now.
    const onTouchMove = (e: TouchEvent) => {
      if (press?.drag && e.cancelable) e.preventDefault();
    };

    // Held still, a finger selects a word, and drags the selection from there.
    const onSelect = () => {
      if (press && !press.drag && getSelection()?.isCollapsed === false) press = null;
    };

    // The click that ends a swipe is not a tap on what lies under it.
    const onClick = (e: MouseEvent) => {
      if (!swiped || e.timeStamp - swiped > CLICK_MS) return;
      swiped = 0;
      e.preventDefault();
      e.stopPropagation();
    };

    const options = { capture: true };
    const active = { capture: true, passive: false };
    shell.addEventListener('pointerdown', onDown, options);
    shell.addEventListener('touchmove', onTouchMove, active);
    shell.addEventListener('click', onClick, options);
    // The rest on the window. A finger may leave the page before it lifts, over
    // Safari's own bars, and its last event then goes past the shell, captured or not.
    window.addEventListener('pointermove', onMove, options);
    window.addEventListener('pointerup', onUp, options);
    window.addEventListener('pointercancel', onCancel, options);
    window.addEventListener('touchend', onTouchOver, options);
    window.addEventListener('touchcancel', onTouchOver, options);
    document.addEventListener('selectionchange', onSelect);
    return () => {
      shell.removeEventListener('pointerdown', onDown, options);
      shell.removeEventListener('touchmove', onTouchMove, active);
      shell.removeEventListener('click', onClick, options);
      window.removeEventListener('pointermove', onMove, options);
      window.removeEventListener('pointerup', onUp, options);
      window.removeEventListener('pointercancel', onCancel, options);
      window.removeEventListener('touchend', onTouchOver, options);
      window.removeEventListener('touchcancel', onTouchOver, options);
      document.removeEventListener('selectionchange', onSelect);
      shell.removeAttribute('data-still');
    };
  }, [anchor]);
}
