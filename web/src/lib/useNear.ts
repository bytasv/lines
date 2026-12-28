import { useEffect, useState, type RefObject } from 'react';

/**
 * Whether an element is in sight or about to be: one screen above or below in the
 * transcript, or a little to the side in `within`, which scrolls sideways. `known` starts it
 * as near, for what is there to be shown at once.
 */
export function useNear(ref: RefObject<HTMLElement | null>, { within, known = false }: { within?: RefObject<HTMLElement | null>; known?: boolean } = {}): boolean {
  const [near, setNear] = useState(known);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The margin counts for the scroller it is given, not for one inside another.
    const root = within ? within.current : el.closest('.mantine-ScrollArea-viewport');
    const observer = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), { root, rootMargin: within ? '0px 200px' : '100% 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, within]);
  return near;
}
