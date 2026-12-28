import { useLayoutEffect, useRef, useState } from 'react';
import { Slider, UnstyledButton } from '@mantine/core';
import { IconMinus, IconPlus } from '@tabler/icons-react';
import type { AssetInfo } from '@lines/shared';
import {
  fitSize,
  isZoomed,
  keptIn,
  settledAt,
  sliderAt,
  sliderZoom,
  toggled,
  turnOf,
  turnZoom,
  zoomedAt,
  type Place,
  type Point,
  type Size,
  type Turn,
} from '../../lib/pictureZoom';
import { AssetFace } from '../gen/media';
import './assets.css';

/** Clear around a picture at rest, in line with the words around the stage. Zoomed in, it has all of the stage. */
export const CLEAR = { x: 16, y: 12 };
const MIDDLE: Point = { x: 0, y: 0 };
/** What − and + do. */
const STEP = 1.5;
/** Movement before a press is a drag, and no click any more. */
const DRAG_PX = 3;

/** A pinch as Safari tells of it; elsewhere it is a wheel event with Ctrl down. */
type Pinch = Event & { scale: number; clientX: number; clientY: number };

/**
 * A picture as large as there is room for, to look into: a mouse's wheel, a pinch, the
 * slider and a double click zoom it, two fingers on a trackpad and a drag move it. Keyed
 * by its asset, so that the next one starts whole. `natural`: at rest never larger than it
 * is, as an icon is looked at.
 */
export function PictureStage({ asset, natural }: { asset: AssetInfo; natural?: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<{ place: Place; smooth: boolean }>({ place: { zoom: 1, ...MIDDLE }, smooth: false });

  // Without its real size, a square, as everywhere.
  const real = asset.width && asset.height ? { width: asset.width, height: asset.height } : { width: 1, height: 1 };
  const fit = fitSize(real, { width: room.width - 2 * CLEAR.x, height: room.height - 2 * CLEAR.y });
  const rest = natural && fit.width > real.width ? real : fit;
  // A small one goes on until it fills the stage.
  const max = Math.max(4, (2 * real.width) / rest.width, fit.width / rest.width);
  // An icon would lose its corners to it.
  const radius = Math.min(10, Math.min(rest.width, rest.height) / 40);
  // Bounds are the stage's of now: it may have changed since.
  const within = (place: Place, at = MIDDLE) => settledAt(place, max, rest, room, at);
  const place = within(view.place);
  const zoomed = isZoomed(place);

  const go = (next: (from: Place) => Place, smooth = false) => setView((v) => ({ place: next(within(v.place)), smooth }));
  const move = (dx: number, dy: number) => go((from) => keptIn({ ...from, x: from.x + dx, y: from.y + dy }, rest, room));
  const zoom = (next: (zoom: number) => number, at = MIDDLE, smooth = false) => go((from) => within(zoomedAt(from, next(from.zoom), at), at), smooth);
  const pointOf = (e: { clientX: number; clientY: number }): Point => {
    const box = stage.current!.getBoundingClientRect();
    return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
  };

  const turn = useRef<Turn | null>(null);
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const now = (turn.current = turnOf(turn.current, e, place, rest, room));
    if (now.zooms) zoom((from) => from * turnZoom(now, e), pointOf(e), now.by === 'wheel');
    else move(-e.deltaX, -e.deltaY);
  };
  const began = useRef(1);
  const onPinch = (e: Pinch) => {
    e.preventDefault();
    if (e.type === 'gesturestart') began.current = place.zoom;
    else zoom(() => began.current * e.scale, pointOf(e));
  };

  const hear = useRef({ onWheel, onPinch });
  hear.current = { onWheel, onPinch };
  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    // Native, since React's are passive: the page would scroll, zoom or go back under it.
    const wheel = (e: WheelEvent) => hear.current.onWheel(e);
    const pinch = (e: Event) => hear.current.onPinch(e as Pinch);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', pinch, { passive: false });
    el.addEventListener('gesturechange', pinch, { passive: false });
    return () => {
      size.disconnect();
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', pinch);
      el.removeEventListener('gesturechange', pinch);
    };
  }, []);

  /** The last press on the stage, or the drag it became; `nth` counts them. */
  const press = useRef({ nth: 0, id: -1, x: 0, y: 0, dragged: false });
  return (
    <div
      ref={stage}
      className="lines-gen-zoom"
      data-zoomed={zoomed || undefined}
      onPointerDown={(e) => {
        // The slider has its own drag, which may end anywhere on the stage.
        const own = !!bar.current?.contains(e.target as Node);
        press.current = { nth: press.current.nth + 1, id: own || e.button !== 0 ? -1 : e.pointerId, x: e.clientX, y: e.clientY, dragged: own };
      }}
      onPointerMove={(e) => {
        const { id, x, y, dragged } = press.current;
        if (id !== e.pointerId || !(e.buttons & 1)) return;
        const [dx, dy] = [e.clientX - x, e.clientY - y];
        if (!dragged) {
          if (Math.hypot(dx, dy) < DRAG_PX) return;
          // Not from the press on: a click on the picture would become one on the stage.
          e.currentTarget.setPointerCapture(id);
        }
        press.current = { ...press.current, x: e.clientX, y: e.clientY, dragged: true };
        move(dx, dy);
      }}
      onClick={(e) => {
        // Beside the picture, a click is the lightbox's, to close it. On it, and at the end of a drag, it is not.
        if (e.target !== e.currentTarget || press.current.dragged) e.stopPropagation();
      }}
    >
      {room.width > 0 && (
        <div
          className="lines-gen-zoom-picture"
          data-smooth={view.smooth || undefined}
          style={{ ...rest, borderRadius: radius / place.zoom, transform: `translate(${place.x}px, ${place.y}px) scale(${place.zoom})` }}
          onDoubleClick={(e) => {
            // The first of the two clicks was on its tile, and opened it here.
            if (press.current.nth < 2) return;
            const at = pointOf(e);
            go((from) => toggled(from, real, rest, room, at), true);
          }}
        >
          <AssetFace asset={asset} full />
        </div>
      )}
      <div ref={bar} className="lines-gen-zoom-bar">
        {/* Not `disabled` at an end: the button would lose the focus, and the lightbox its keys. */}
        <UnstyledButton aria-label="Zoom out" aria-disabled={!zoomed} onClick={() => zoom((from) => from / STEP, MIDDLE, true)}>
          <IconMinus size={13} />
        </UnstyledButton>
        <Slider
          w={112}
          size={3}
          thumbSize={11}
          color="var(--composer-strong)"
          label={null}
          thumbLabel="Zoom"
          thumbValueText={`${Math.round(place.zoom * 100)}%`}
          value={sliderAt(place.zoom, max)}
          onChange={(at) => zoom(() => sliderZoom(at, max), MIDDLE, true)}
          styles={{ thumb: { background: 'var(--composer-text)', border: 0 } }}
        />
        <UnstyledButton aria-label="Zoom in" aria-disabled={place.zoom > max * 0.999} onClick={() => zoom((from) => from * STEP, MIDDLE, true)}>
          <IconPlus size={13} />
        </UnstyledButton>
      </div>
    </div>
  );
}
