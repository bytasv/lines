import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { revealActions } from './pointer';

/** Below a tablet in portrait: Mantine's own `sm` (48em/768px), not a breakpoint of ours. */
const PHONE_QUERY = '(max-width: 48em)';

/**
 * Which shape the app is being driven in.
 *
 * Deliberately its own module rather than a field on `machines.ts`: a server-side
 * `node:test` imports that file, so it has to stay free of `matchMedia` and of
 * anything else that only exists in a browser. Keeping the two apart is what
 * stops a merge-rule test from failing on a missing DOM global.
 *
 * Read on the first render, not in an effect after it: a component that answers
 * "desktop" once on every mount builds its whole desktop tree first, on the
 * device least able to afford it.
 */
export function useIsPhone(): boolean {
  return useMediaQuery(PHONE_QUERY, undefined, { getInitialValueInEffect: false });
}

/**
 * Whether an element is narrower than `width`, whatever the window is: beside an
 * open Design pane a desktop's chat is as narrow as a phone. For a part whose
 * markup changes with its room; where only styles do, a container query will do.
 * The element's own width must not depend on the answer.
 */
export function useNarrow(ref: RefObject<HTMLElement | null>, width: number): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Zero is hidden, not narrow.
    const measure = () => el.offsetWidth > 0 && setNarrow(el.offsetWidth < width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, width]);
  return narrow;
}

/** The same question outside React, for store actions. */
export function isPhoneNow(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.(PHONE_QUERY).matches === true;
}

/** A phone whichever way up it is held: on its side it is as wide as a window, and lower than any. */
const PHONE_DEVICE_QUERY = `${PHONE_QUERY}, (pointer: coarse) and (max-height: 30em)`;

export function isPhoneDevice(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.(PHONE_DEVICE_QUERY).matches === true;
}

/** {@link isPhoneDevice} for a component, which follows the phone as it turns. */
export function useIsPhoneDevice(): boolean {
  return useMediaQuery(PHONE_DEVICE_QUERY, undefined, { getInitialValueInEffect: false });
}

/**
 * Where a status pill stands, the same place for all four: centred on a desktop's
 * header, whose middle is empty, and under a phone's bar, which has a title there.
 */
export function bannerPlace(headerHeight: number, phone: boolean): CSSProperties {
  return {
    position: 'fixed',
    top: `calc(var(--lines-safe-top) + ${phone ? headerHeight + 6 : headerHeight / 2}px)`,
    left: '50%',
    transform: phone ? 'translateX(-50%)' : 'translate(-50%, -50%)',
    zIndex: 200,
    // From the middle of the screen a box is offered only half of it to fill.
    ...(phone ? { width: 'max-content' } : {}),
  };
}

/**
 * Whether the primary pointer is a finger rather than a mouse.
 *
 * Distinct from {@link useIsPhone} on purpose: a touchscreen laptop is coarse
 * but not narrow, and an iPad is neither phone-width in landscape nor
 * mouse-driven. Layout keys off width; anything that depends on *hover existing*
 * keys off this.
 */
export function useIsCoarse(): boolean {
  return useMediaQuery('(pointer: coarse)', undefined, { getInitialValueInEffect: false });
}

/**
 * The hook in front of {@link revealActions}. Lives here rather than beside the
 * pure function so that function stays importable from a node test.
 */
export function useReveal(hovered: boolean): boolean {
  return revealActions(hovered, useIsCoarse());
}
