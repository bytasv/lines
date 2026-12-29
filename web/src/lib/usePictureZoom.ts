import { useLayoutEffect, type RefObject } from 'react';
import { swipeSpeed, trackMove, type Move } from './phoneLayers';
import {
  GLIDE_EASE,
  glide,
  isZoomed,
  keptIn,
  maxZoom,
  movesPicture,
  pinched,
  restPlace,
  restSize,
  settledAt,
  toggled,
  type Pinch,
  type Place,
  type Point,
  type Size,
} from './pictureZoom';

/** Movement before a press is a drag, and no tap any more. */
const DRAG_PX = 8;
/** A finger down for longer has rested, not tapped. */
const TAP_MS = 300;
/** Two taps this close in time and place are a double tap. */
const DOUBLE_MS = 350;
const DOUBLE_PX = 40;

/** Into place: after a double tap, or a pinch past an end. */
const SETTLE_MS = 280;
const SETTLE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

/** One finger down, or what is left of a pinch. */
interface Press {
  id: number;
  at: Point;
  /** When it went down. */
  t: number;
  from: Place;
  /** It moves the picture. */
  drags: boolean;
  /** It has not moved: it may be a tap. */
  still: boolean;
  xs: Move[];
  ys: Move[];
}

/**
 * A picture full screen under the fingers: pinched, moved about, zoomed by a double
 * tap. This alone writes its size and where it stands in `stage`. The browser is left
 * one thing, the strip of pictures the stage is in, which it moves sideways while this
 * one is not zoomed (`data-zoomed`, for the stage's `touch-action`).
 *
 * Native listeners, as in useLayerSwipe and for the same reason: on an iPhone only
 * `preventDefault` on a `touchmove` that is not passive keeps a finger from the strip
 * once it strays sideways.
 *
 * `picture` is its real size, and `sizeAtRest` how large it is made before it is zoomed.
 * `shown` is false for the strip's other pictures, which are at rest.
 */
export function usePictureZoom(
  stage: RefObject<HTMLElement | null>,
  drawn: RefObject<HTMLElement | null>,
  picture: Size,
  shown: boolean,
  sizeAtRest: (picture: Size, room: Size) => Size = restSize,
): void {
  const { width, height } = picture;
  useLayoutEffect(() => {
    const el = stage.current;
    const image = drawn.current;
    if (!el || !image) return;
    const real = { width, height };
    let room: Size = { width: 0, height: 0 };
    let rest = real;
    let max = 1;
    let place: Place = { zoom: 1, x: 0, y: 0 };
    let moving = false;

    const draw = (to: Place, ms = 0, ease = SETTLE_EASE) => {
      place = to;
      moving = ms > 0;
      image.style.transition = moving ? `transform ${Math.round(ms)}ms ${ease}` : 'none';
      image.style.transform = `translate3d(${to.x}px, ${to.y}px, 0) scale(${to.zoom})`;
      el.toggleAttribute('data-zoomed', isZoomed(to));
    };

    // At rest in the room there is, from the start and whenever that changes: the phone was turned.
    const layOut = () => {
      const { clientWidth, clientHeight } = el;
      if (!clientWidth || !clientHeight || (clientWidth === room.width && clientHeight === room.height)) return;
      room = { width: clientWidth, height: clientHeight };
      rest = sizeAtRest(real, room);
      max = maxZoom(real, rest);
      image.style.width = `${rest.width}px`;
      image.style.height = `${rest.height}px`;
      draw(restPlace(rest, room));
    };
    layOut();
    const observer = new ResizeObserver(layOut);
    observer.observe(el);
    if (!shown) return () => observer.disconnect();

    const fingers = new Map<number, Point>();
    let press: Press | null = null;
    let pinch: Pinch | null = null;
    let tapped: { at: Point; t: number } | null = null;

    const pointOf = (e: PointerEvent): Point => {
      const box = el.getBoundingClientRect();
      return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
    };
    /** Stop it where it is at this moment, for a finger that catches it on its way. */
    const caught = (): Place => {
      if (!moving) return place;
      const { a, m41, m42 } = new DOMMatrixReadOnly(getComputedStyle(image).transform);
      draw({ zoom: a, x: m41, y: m42 });
      return place;
    };
    const pressAt = (id: number, at: Point, t: number, drags: boolean): Press => ({
      id,
      at,
      t,
      from: place,
      drags,
      still: !drags,
      xs: [{ x: at.x, t }],
      ys: [{ x: at.y, t }],
    });
    /** Nobody holds it: back within bounds, if it was taken past them. */
    const settle = (at: Point = { x: 0, y: 0 }) => {
      const to = settledAt(place, max, rest, room, at);
      if (to.zoom !== place.zoom || to.x !== place.x || to.y !== place.y) draw(to, SETTLE_MS);
    };

    const onDown = (e: PointerEvent) => {
      if (!room.width || (e.pointerType === 'mouse' && e.button !== 0)) return;
      // The first finger down has no others: one the browser took is gone without a word.
      if (e.isPrimary) {
        fingers.clear();
        pinch = null;
      }
      const at = pointOf(e);
      fingers.set(e.pointerId, at);
      const from = caught();
      if (fingers.size === 1) press = pressAt(e.pointerId, at, e.timeStamp, false);
      if (fingers.size !== 2) return;
      const [a, b] = fingers.values();
      press = null;
      pinch = { from, a, b };
    };

    const onMove = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return;
      const at = pointOf(e);
      fingers.set(e.pointerId, at);
      if (pinch) {
        const [a, b] = fingers.values();
        draw(pinched(pinch, a, b, max));
        return;
      }
      if (!press || press.id !== e.pointerId) return;
      press.xs = trackMove(press.xs, { x: at.x, t: e.timeStamp });
      press.ys = trackMove(press.ys, { x: at.y, t: e.timeStamp });
      const [dx, dy] = [at.x - press.at.x, at.y - press.at.y];
      if (!press.drags) {
        if (Math.hypot(dx, dy) < DRAG_PX) return;
        press.still = false;
        if (!movesPicture(press.from, rest, room, dx, dy)) {
          press = null;
          return;
        }
        press.drags = true;
        // From here, or it would jump by what it took to tell.
        press.at = at;
        el.setPointerCapture(e.pointerId);
        return;
      }
      draw(keptIn({ ...press.from, x: press.from.x + dx, y: press.from.y + dy }, rest, room));
    };

    const onTap = (at: Point, t: number) => {
      const again = tapped && t - tapped.t < DOUBLE_MS && Math.hypot(at.x - tapped.at.x, at.y - tapped.at.y) < DOUBLE_PX;
      tapped = again ? null : { at, t };
      if (again) draw(toggled(place, real, rest, room, at), SETTLE_MS);
    };

    const onUp = (e: PointerEvent) => {
      const at = fingers.get(e.pointerId);
      if (!at) return;
      fingers.delete(e.pointerId);
      const lifted = e.type === 'pointerup';
      if (pinch) {
        const [left] = fingers;
        // The one that stays moves it on.
        pinch = null;
        if (left && fingers.size === 1) press = pressAt(left[0], left[1], e.timeStamp, true);
        else settle(at);
        return;
      }
      if (!press || press.id !== e.pointerId) return;
      const { drags, still, t, xs, ys } = press;
      press = null;
      if (lifted && still && e.timeStamp - t < TAP_MS) onTap(at, e.timeStamp);
      settle(at);
      if (!lifted || !drags || moving) return;
      const speed = { x: swipeSpeed(xs, e.timeStamp), y: swipeSpeed(ys, e.timeStamp) };
      const on = glide(place, speed, rest, room);
      if (on.ms) draw(on.place, on.ms, GLIDE_EASE);
    };

    // Comes right after the pointer's own event, so what the finger does is known by now.
    const onTouchMove = (e: TouchEvent) => {
      if ((press?.drags || fingers.size > 1) && e.cancelable) e.preventDefault();
    };

    // Off the page, WebKit may drop a pointer without telling anybody.
    const onTouchOver = (e: TouchEvent) => {
      if (e.touches.length || !fingers.size) return;
      fingers.clear();
      press = pinch = null;
      settle();
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    // The rest on the window: a finger may leave the page before it lifts.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('touchend', onTouchOver);
    window.addEventListener('touchcancel', onTouchOver);
    return () => {
      observer.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('touchend', onTouchOver);
      window.removeEventListener('touchcancel', onTouchOver);
    };
  }, [stage, drawn, width, height, shown, sizeAtRest]);
}
