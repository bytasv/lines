import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ComposerShape } from './composerOutline';

/** The composer's tabs: which one is open, and the card below their own block, if it shows. */
export interface ComposerTabsAt {
  open: string;
  under: RefObject<HTMLElement | null>;
}

/**
 * Measures the open tab together with the card under it, for whatever is drawn along
 * their outline: `draw` runs on mount and again whenever either changes size. `root`
 * stands in the tabs' own block. Without `tabs` nothing is measured. `key`: draw again
 * when it changes.
 */
export function useComposerShape(
  root: RefObject<HTMLElement | null>,
  tabs: ComposerTabsAt | undefined,
  draw: (shape: ComposerShape) => void,
  key?: unknown,
) {
  const latest = useRef(draw);
  latest.current = draw;
  const open = tabs?.open;
  const under = tabs?.under;
  useLayoutEffect(() => {
    const block = root.current?.parentElement;
    const list = block?.querySelector<HTMLElement>('[role=tablist]');
    const tab = list?.querySelector<HTMLElement>('[aria-selected=true]');
    if (!open || !block || !list || !tab) return;
    const measure = () => {
      const up = list.offsetHeight;
      const height = block.offsetHeight - up + (under?.current?.offsetHeight ?? 0);
      const corner = parseFloat(getComputedStyle(tab).borderTopLeftRadius) || 0;
      latest.current({ left: tab.offsetLeft, tab: tab.offsetWidth, up, width: block.offsetWidth, height, corner });
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const el of [block, tab, under?.current]) if (el) sizes.observe(el);
    return () => sizes.disconnect();
  }, [root, open, under, key]);
}
