import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ComposerShape } from './composerOutline';

/**
 * Measures the composer for whatever is drawn along its outline: `draw` runs on mount and
 * again whenever its size changes. `root` is laid over all of it by the page, tabs
 * included (`.around` and `.paste` in Composer.module.css), so its own size is the
 * composer's at any time. `open`: which tab is open, or nothing without tabs. `key`: draw
 * again when it changes.
 */
export function useComposerShape(root: RefObject<HTMLElement | null>, open: string | undefined, draw: (shape: ComposerShape) => void, key?: unknown) {
  const latest = useRef(draw);
  latest.current = draw;
  useLayoutEffect(() => {
    const box = root.current;
    if (!box) return;
    const list = open ? box.parentElement?.querySelector<HTMLElement>('[role=tablist]') : null;
    const tab = list?.querySelector<HTMLElement>('[aria-selected=true]');
    const measure = () => {
      // Computed: with its fractions, and the same on a canvas that is scaled.
      const { width, height, borderTopLeftRadius } = getComputedStyle(box);
      const up = list?.offsetHeight ?? 0;
      latest.current({
        left: tab?.offsetLeft ?? 0,
        tab: tab?.offsetWidth ?? 0,
        up,
        width: parseFloat(width) || 0,
        height: (parseFloat(height) || 0) - up,
        corner: parseFloat(borderTopLeftRadius) || 0,
      });
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const el of [box, tab]) if (el) sizes.observe(el);
    return () => sizes.disconnect();
  }, [root, open, key]);
}
