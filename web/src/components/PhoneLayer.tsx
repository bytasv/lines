import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { AppShell, useComputedColorScheme } from '@mantine/core';
import { KeyboardPrimer } from '../lib/keyboardPrimer';
import { levelOf, type Level } from '../lib/phoneLayers';
import { openSessions } from '../lib/sessionTabs';
import { useLayerSwipe } from '../lib/useLayerSwipe';
import { sessionAhead, useStore } from '../store';
import styles from './Phone.module.css';

/**
 * The phone shell stands in three layers inside AppShell: the machines, the
 * sessions of the one in front, and the session. Moved aside, a layer leaves an
 * edge in sight, and a tap on that edge brings it back.
 *
 * Every part here reads `phoneView` itself, so moving a layer renders neither the
 * list nor the transcript. Where a layer stands is not React's: see useLayerSwipe.
 */

/** `level` is null on a desktop, where the wrap must not count for anything. */
function LayerContent({ level, children }: { level: Level | null; children: ReactNode }) {
  // Only the layer in front can be read, tapped or typed in. The open sessions
  // cover all three.
  const covered = useStore(
    (s) => level !== null && s.phoneView !== null && (s.phoneView === 'open' || levelOf(s.phoneView) !== level),
  );
  return (
    <div className={level === null ? styles.through : styles.content} inert={covered}>
      {children}
    </div>
  );
}

const EDGE_LABEL: Record<Level, string> = { 0: 'Machines', 1: 'Back to the sessions', 2: 'Back to the session' };

/** Over a layer's content, and never inert with it: its shade under another one, and its edge once it is aside. */
function LayerCover({ level }: { level: Level }) {
  const behind = useStore((s) => s.phoneView !== null && levelOf(s.phoneView) < level);
  const showLayer = useStore((s) => s.showLayer);
  return (
    <>
      {level < 2 && <span className={styles.shade} data-layer-shade="" aria-hidden />}
      {level > 0 && (
        <button
          type="button"
          className={styles.edge}
          data-layer-edge=""
          data-behind={behind || undefined}
          aria-label={EDGE_LABEL[level]}
          onClick={() => showLayer(level)}
        />
      )}
    </>
  );
}

/** One of the lists under the session. */
export function PhoneLayer({ level, label, children }: { level: 0 | 1; label: string; children: ReactNode }) {
  return (
    <section className={styles.layer} data-layer={level} aria-label={label}>
      <LayerContent level={level}>{children}</LayerContent>
      <LayerCover level={level} />
    </section>
  );
}

/**
 * AppShell's main area, and on a phone the top layer. One element at both widths,
 * and everything in it at the same place: turning a phone must not remount the
 * session, with its half-typed prompt and its place in the transcript.
 */
export function SessionLayer({
  phone,
  className,
  children,
}: {
  phone: boolean;
  /** A desktop's. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <AppShell.Main className={phone ? styles.layer : className} data-layer={phone ? 2 : undefined}>
      <LayerContent level={phone ? 2 : null}>{children}</LayerContent>
      {phone && <LayerCover level={2} />}
    </AppShell.Main>
  );
}

/** The class AppShell itself takes on a phone. */
export const PHONE_SHELL = styles.shell;

/**
 * The browser's own bars, and what shows past the page's ends, take the colour of
 * the phone's surface.
 */
export function usePhoneChrome(on: boolean): void {
  const scheme = useComputedColorScheme('dark');
  useEffect(() => {
    if (!on) return;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const chrome = getComputedStyle(document.documentElement).getPropertyValue('--lines-chrome').trim();
    if (!meta || !chrome) return;
    const before = meta.content;
    meta.content = chrome;
    return () => {
      meta.content = before;
    };
  }, [on, scheme]);
}

/**
 * A phone's open sessions. It has no strip to show a preview in, nor a second click
 * to keep one, so what is opened stays open until it is closed. And while the machine
 * in front has one open, its list has a session to go forward to.
 */
function useOpenSessionRules(): void {
  const preview = useStore((s) => s.sessionTabs.find((t) => t.preview)?.id);
  const pinSessionTab = useStore((s) => s.pinSessionTab);
  useLayoutEffect(() => {
    if (preview) pinSessionTab(preview);
  }, [preview, pinSessionTab]);

  const forward = useStore((s) => {
    if (sessionAhead(s)) return undefined;
    return openSessions(s.sessionTabs).filter((t) => s.sessionMachine[t.id] === (s.primaryDeviceId ?? '')).at(-1)?.id;
  });
  useLayoutEffect(() => {
    if (forward) useStore.setState({ phoneLetGo: forward });
  }, [forward]);
}

/** What the phone shell needs besides its layers. A direct child of the shell, to find it by. */
export function PhoneShellParts() {
  const anchor = useRef<HTMLSpanElement>(null);
  useLayerSwipe(anchor);
  useOpenSessionRules();
  usePhoneChrome(true);
  return (
    <span ref={anchor}>
      <KeyboardPrimer />
    </span>
  );
}
