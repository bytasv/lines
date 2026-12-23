import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { sessionAhead, useStore } from '../store';
import {
  dragPosition,
  layerAside,
  layerOffset,
  layerShade,
  levelOf,
  positionAt,
  settleSwipe,
  swipeIntent,
  swipeSpeed,
  swipeTravel,
  trackMove,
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
  /** The session's back arrow, which points forward once its layer is aside. */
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
    if (turn) turn.style.transform = aside ? `rotate(${aside * 180}deg)` : '';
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

/** Whether a press here may turn into a swipe at all. */
function mayStart(target: EventTarget | null): target is Element {
  if (!(target instanceof Element)) return false;
  // A field's drag moves its caret; one with text selected moves the selection.
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return false;
  if (getSelection()?.isCollapsed === false) return false;
  // Zoomed in, a drag moves the page about.
  return (window.visualViewport?.scale ?? 1) < 1.01;
}

/** How long after a swipe its own click may still come. */
const CLICK_MS = 300;

interface Press {
  id: number;
  target: Element;
  x: number;
  y: number;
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
 * Native listeners on the shell, for a finger or a pen. React's would also hear
 * the sheets and menus opened from it, whose events bubble through their portals;
 * and a mouse, in a narrow window, selects text.
 *
 * `anchor` is any element whose parent is the shell.
 */
export function useLayerSwipe(anchor: RefObject<HTMLElement | null>): void {
  const view = useStore((s) => s.phoneView);
  const ahead = useStore((s) => sessionAhead(s) !== null);
  const live = useRef<{ view: PhoneView | null; ahead: boolean }>({ view, ahead });
  live.current = { view, ahead };
  /** What was drawn last, to undo it once the shell is a desktop's. */
  const drawn = useRef<Layer[] | null>(null);

  const last = useRef<PhoneView | null>(null);
  useLayoutEffect(() => {
    const shell = anchor.current?.parentElement;
    if (!shell || !view) return;
    const first = drawn.current === null;
    const layers = (drawn.current = layersOf(shell));
    const session = layers.find((l) => l.level === 2)?.el;
    // Put there rather than sent there: all of them at first, and the session when
    // the open sessions, which hid it, slide off the list instead of giving way to it.
    const jump = first ? shell : last.current === 'open' && view !== 'session' ? session : undefined;
    last.current = view;
    jump?.setAttribute('data-still', '');
    session?.toggleAttribute('data-over', view === 'open');
    draw(layers, levelOf(view), ahead);
    if (jump) {
      // Read, or the browser would only ever see where they end up, with their transitions back on.
      jump.getBoundingClientRect();
      jump.removeAttribute('data-still');
    }
  }, [anchor, view, ahead]);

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
      // A second finger: a pinch.
      if (!e.isPrimary) return callOff();
      const { view: inFront } = live.current;
      press = null;
      if (e.pointerType === 'mouse' || !inFront || inFront === 'open' || !mayStart(e.target)) return;
      const { pointerId: id, target, clientX: x, clientY: y, timeStamp: t } = e;
      press = { id, target, x, y, from: levelOf(inFront), moves: [{ x, t }] };
    };

    const onMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.id) return;
      press.moves = trackMove(press.moves, { x: e.clientX, t: e.timeStamp });
      if (!press.drag) {
        const dx = e.clientX - press.x;
        const intent = swipeIntent(dx, e.clientY - press.y);
        if (!intent) return;
        if (intent === 'scroll' || scrollsSideways(press.target, shell, dx)) {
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

    // The click that ends a swipe is not a tap on what lies under it.
    const onClick = (e: MouseEvent) => {
      if (!swiped || e.timeStamp - swiped > CLICK_MS) return;
      swiped = 0;
      e.preventDefault();
      e.stopPropagation();
    };

    const options = { capture: true };
    shell.addEventListener('pointerdown', onDown, options);
    shell.addEventListener('pointermove', onMove, options);
    shell.addEventListener('pointerup', onUp, options);
    shell.addEventListener('pointercancel', onCancel, options);
    shell.addEventListener('click', onClick, options);
    return () => {
      shell.removeEventListener('pointerdown', onDown, options);
      shell.removeEventListener('pointermove', onMove, options);
      shell.removeEventListener('pointerup', onUp, options);
      shell.removeEventListener('pointercancel', onCancel, options);
      shell.removeEventListener('click', onClick, options);
      shell.removeAttribute('data-still');
    };
  }, [anchor]);
}
