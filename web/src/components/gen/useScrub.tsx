import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AssetInfo } from '@lines/shared';
import { genApi } from '../../lib/genApi';
import './gen.css';

/** The pointer is on a clip this long before its small copy is read: not on every one it goes over. */
const NEAR_MS = 80;
/** Still for this long, and what stands on the thumbnail is back. */
const STILL_MS = 500;
/** Short of a clip's end, where some browsers have no picture. */
const END_S = 0.05;

/** Clips whose small copy was asked for from here: one that cannot be made is not asked for again. */
const asked = new Set<string>();

/**
 * Goes through a clip on its thumbnail as the pointer goes across it: its left edge is the
 * start, its right edge the end. 3D turns once round. What shows is the clip's small copy, read once the pointer
 * is there, or the clip itself where there can be none. `places`: the elements it goes
 * across. `off`: the clip plays there, and is not gone through before the pointer comes
 * back. `here`: the thumbnail is there only while the pointer is.
 *
 * `scrubbing`, for the thumbnail: `moving` while the pointer does, `still` when it rests.
 */
export function useScrub(asset: AssetInfo, places: () => (HTMLElement | null | undefined)[], { off = false, here = false } = {}) {
  const src = (asset.kind === 'video' || asset.kind === '3d') && !off ? asset.scrub : undefined;
  const [near, setNear] = useState(here);
  /** 0 to 1; null while the pointer has not said. */
  const [at, setAt] = useState<number | null>(null);
  const [moving, setMoving] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [large, setLarge] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const live = useRef(places);
  live.current = places;

  useEffect(() => {
    if (!src) return;
    const els = live.current().filter((el) => !!el);
    let inside = here;
    let rest: ReturnType<typeof setTimeout>;
    let still: ReturnType<typeof setTimeout>;
    const onMove = (e: PointerEvent) => {
      // With a button down, something is being dragged or picked.
      if (!inside || e.buttons) return;
      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)));
      setMoving(true);
      clearTimeout(still);
      still = setTimeout(() => setMoving(false), STILL_MS);
    };
    const onEnter = (e: PointerEvent) => {
      // A finger does not hover.
      if (e.pointerType === 'touch') return;
      inside = true;
      rest = setTimeout(() => setNear(true), NEAR_MS);
      onMove(e);
    };
    const leave = () => {
      inside = here;
      clearTimeout(rest);
      clearTimeout(still);
      setNear(here);
      setAt(null);
      setMoving(false);
      setDrawn((was) => was && here);
    };
    for (const el of els) {
      el.addEventListener('pointerenter', onEnter);
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerleave', leave);
    }
    return () => {
      leave();
      for (const el of els) {
        el.removeEventListener('pointerenter', onEnter);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerleave', leave);
      }
    };
  }, [src, here]);

  /** One moment at a time: asked for the next before it has found this one, a clip shows neither. */
  const show = () => {
    const el = video.current;
    if (!el || at === null || !el.duration || el.seeking) return;
    const to = at * Math.max(0, el.duration - END_S);
    if (Math.abs(el.currentTime - to) > 0.01) el.currentTime = to;
  };
  useEffect(show);

  const on = drawn && at !== null;
  const layer: ReactNode = near && src && (
    <>
      <video
        ref={video}
        className="lines-gen-face lines-gen-scrub"
        data-on={on || undefined}
        src={large ? asset.url : src}
        muted
        playsInline
        preload="auto"
        aria-hidden
        onLoadedMetadata={show}
        onLoadedData={() => setDrawn(true)}
        onSeeked={show}
        onError={() => {
          // Of 3D there is nothing else to play.
          if (asset.kind === '3d') return;
          if (asked.has(asset.id)) return setLarge(true);
          asked.add(asset.id);
          // From before there were any. Not ours to have made, in a session shared with us.
          void genApi
            .makeScrub(asset.id)
            .then(() => video.current?.load())
            .catch(() => setLarge(true));
        }}
      />
      {on && asset.kind === 'video' && (
        <span className="lines-gen-bar" data-scrub>
          <span style={{ width: `${at * 100}%` }} />
        </span>
      )}
    </>
  );
  return { scrubbing: on ? (moving ? 'moving' : 'still') : undefined, layer };
}
