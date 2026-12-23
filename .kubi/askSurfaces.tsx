import { useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from 'react';
import { createTheme, MantineThemeProvider, mergeThemeOverrides } from '@mantine/core';
import { theme } from '../web/src/theme';
import { PhoneLayout } from './mocks/layout';

/**
 * How an ask (question, permission, plan, …) is shown on the canvas, by args: a canvas instance gets
 * a story's args and never its parameters (see askState.tsx).
 *
 * - `phone`: a 390px phone. The components take their phone branch, and the app's sheets and
 *   full-screen views stay inside it.
 * - `frameHeight`: a fixed-height frame that does the same holding on a desktop (the plan full screen).
 * - `press`: buttons clicked once it is up, by a piece of their text, to reach a state only a click
 *   opens (an opened record, the full-screen plan).
 * - `scheme: 'light'`: the light theme (read by kubi.config).
 */
export interface AskSurfaceArgs {
  phone?: boolean;
  frameHeight?: number;
  press?: string[];
  scheme?: 'light';
}

/**
 * index.css's phone rules (`max-width: 48em`) and Mantine's own breakpoints, which ask the window
 * and so never match an island.
 */
const PHONE_CSS = `
.ask-frame[data-phone] .lines-safe-bottom { padding-bottom: 0.25rem; }
.ask-frame[data-phone] :is(.mantine-ActionIcon-root, .mantine-CloseButton-root, .lines-touch-target) { min-height: 32px; min-width: 32px; }
.ask-frame[data-phone] .lines-mobile-sheet-inner { padding-top: calc(var(--lines-safe-top) + var(--mantine-spacing-xs)); }
.ask-frame[data-phone] .mantine-Input-input { font-size: 16px; }
.ask-frame[data-phone] .mantine-Textarea-input { font-size: 15px; }
.ask-frame[data-phone] :is(.mantine-visible-from-xs, .mantine-visible-from-sm) { display: none !important; }
`;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function usePresses(root: React.RefObject<HTMLDivElement | null>, press: string[] | undefined) {
  const key = press?.join('\n') ?? '';
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    void (async () => {
      for (const label of key.split('\n')) {
        for (let i = 0; i < 40 && !stopped; i++) {
          const buttons = [...(root.current?.querySelectorAll<HTMLElement>('button, [role="button"]') ?? [])];
          const hit = buttons.find((b) => b.textContent?.includes(label));
          if (hit) {
            // A second run (StrictMode, a re-render) must not fold what the first one opened.
            if (hit.getAttribute('aria-expanded') !== 'true') hit.click();
            break;
          }
          await wait(50);
        }
        await wait(260);
      }
    })();
    return () => {
      stopped = true;
    };
  }, [key, root]);
}

/** A box the app's fixed layers (sheets, full screen) open inside of, instead of over the canvas. */
export function Frame({
  phone,
  height,
  style,
  children,
}: {
  phone?: boolean;
  height?: number;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const contained = useMemo(() => {
    // An open sheet must not lock the canvas's scroll, take its focus, or close on its Escape.
    const quiet = { lockScroll: false, trapFocus: false, returnFocus: false, closeOnEscape: false };
    return mergeThemeOverrides(
      theme,
      createTheme({
        components: {
          Portal: { defaultProps: { target: box ?? undefined } },
          Modal: { defaultProps: { ...quiet, portalProps: { target: box ?? undefined } } },
          Drawer: { defaultProps: { ...quiet, portalProps: { target: box ?? undefined } } },
        },
      }),
    );
  }, [box]);
  return (
    <div
      ref={setBox}
      className="ask-frame"
      data-phone={phone || undefined}
      style={
        {
          position: 'relative',
          width: phone ? 390 : '100%',
          height,
          overflow: height ? 'hidden' : undefined,
          // Makes this box the containing block of `position: fixed`.
          transform: 'translateZ(0)',
          background: 'var(--mantine-color-body)',
          ...(height ? { '--lines-viewport': `${height}px`, '--kubi-shell-height': `${height}px` } : {}),
          ...(phone ? { '--kubi-main-width': '390px' } : {}),
          ...style,
        } as CSSProperties
      }
    >
      {phone && <style>{PHONE_CSS}</style>}
      {box && (
        // Not inherited: Mantine would deep-merge the outer theme's portal target (an element) into this one.
        <MantineThemeProvider theme={contained} inherit={false}>
          {phone ? <PhoneLayout>{children}</PhoneLayout> : children}
        </MantineThemeProvider>
      )}
    </div>
  );
}

function Surface({ args, pad, children }: { args: AskSurfaceArgs; pad: number; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  usePresses(root, args.press);
  const framed = args.phone || args.frameHeight !== undefined;
  return (
    <div ref={root}>
      {framed ? (
        <Frame phone={args.phone} height={args.frameHeight}>
          {/* The transcript's own side padding, for a card shown without one. */}
          <div style={{ padding: args.phone ? pad : 0 }}>{children}</div>
        </Frame>
      ) : (
        children
      )}
    </div>
  );
}

/** Put last in a definition's decorators, so it is the outermost of them. `pad`: a lone card's phone margin. */
export const withAskSurface =
  (pad = 0) =>
  (Story: ComponentType, context?: { args?: AskSurfaceArgs }) => (
    <Surface args={context?.args ?? {}} pad={pad}>
      <Story />
    </Surface>
  );

export const ASK_SURFACE_ARG_TYPES = {
  phone: { type: 'boolean' },
  frameHeight: { type: 'number' },
  press: { type: 'array' },
  scheme: { control: 'select', options: [undefined, 'light'] },
};
