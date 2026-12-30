import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { KubiRunnerStatus } from '@lines/shared';
import type { KubiDesign } from '../web/src/components/KubiPane';
import type { KubiMode } from '../web/src/lib/kubiEmbed';
import { applyKubiRunnerStatus } from '../web/src/lib/kubiRunner';

// The Design pane with no Kubi behind it: the state its header reads, and a
// picture of a document where the editor's frame would be.

const REPO = '/Users/dev/projects/lines';
const PAGES = [
  { id: 'page-1', name: 'Home' },
  { id: 'page-2', name: 'Explorations' },
];
const nothing = () => {};

const RUNNING: Partial<KubiRunnerStatus> = { state: 'running', log: [], components: 72 };

/**
 * A linked, saved document with live components on. Its page, mode and panels switch in Preview.
 * `over` is what a story changes in it, `runner` how the repo's live components are doing.
 */
export function useFixtureDesign(
  sessionId: string,
  over?: Partial<KubiDesign>,
  runner: Partial<KubiRunnerStatus> = RUNNING,
): KubiDesign {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [pageId, setPageId] = useState(PAGES[0].id);
  const [mode, setMode] = useState<KubiMode>('design');
  const [chromeVisible, setChromeVisible] = useState(false);
  useLayoutEffect(() => {
    // One runner per repo, so a story with its own state needs its own repo.
    const root = runner === RUNNING ? REPO : `${REPO}-${sessionId}`;
    applyKubiRunnerStatus({ root, state: 'off', log: [], ...runner }, sessionId, true);
  }, [sessionId, runner]);
  const design = useMemo<KubiDesign>(
    () => ({
      sessionId,
      origin: 'https://kubi.design',
      frameRef,
      src: null,
      frameKey: 0,
      projectId: 'fixture-onboarding',
      projectName: 'Onboarding',
      pages: PAGES,
      pageId,
      mode,
      saveState: 'saved',
      problem: null,
      guest: null,
      guard: { state: 'clean', files: [] },
      ready: true,
      features: [],
      creating: false,
      activity: null,
      picturing: false,
      createError: null,
      unlinked: false,
      editorRunner: { linked: true, online: true, serving: true, trusted: true, components: 72 },
      elsewhere: false,
      empty: false,
      liveComponents: { hash: 'fixture', count: 72, failed: 0 },
      connectError: null,
      retryConnect: nothing,
      post: (msg) => {
        if (msg.type === 'setMode') setMode(msg.mode);
        if (msg.type === 'selectPage') setPageId(msg.pageId);
      },
      flush: async () => true,
      recheck: nothing,
      link: nothing,
      unlink: nothing,
      createDocument: nothing,
      reload: nothing,
      onFrameLoad: nothing,
      frameLoaded: true,
      chromeVisible,
      toggleChrome: () => setChromeVisible((v) => !v),
    }),
    [sessionId, pageId, mode, chromeVisible],
  );
  return over ? { ...design, ...over } : design;
}

const line: CSSProperties = { margin: 0, fontFamily: 'inherit' };

function Artboard({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '0 0 auto' }}>
      <span style={{ fontSize: 11, color: '#8a8a8a' }}>{name}</span>
      <div
        style={{
          width: 232,
          height: 420,
          boxSizing: 'border-box',
          padding: 24,
          borderRadius: 16,
          background: '#ffffff',
          color: '#171717',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          gap: 12,
        }}
      >
        {children}
      </div>
    </div>
  );
}

const Title = ({ children }: { children: ReactNode }) => (
  <p style={{ ...line, fontSize: 22, lineHeight: '26px', fontWeight: 700 }}>{children}</p>
);
const Body = ({ children }: { children: ReactNode }) => (
  <p style={{ ...line, fontSize: 13, lineHeight: '18px', color: '#737373' }}>{children}</p>
);
const Action = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      height: 40,
      borderRadius: 10,
      background: '#171717',
      color: '#ffffff',
      fontSize: 13,
      fontWeight: 600,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    }}
  >
    {children}
  </div>
);

/** What the editor's frame shows: a small onboarding document on Kubi's canvas. */
export function DesignCanvas() {
  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 40,
        // Kubi paints its canvas in Lines' own background.
        background: 'var(--mantine-color-body)',
      }}
    >
      <Artboard name="1 · Welcome">
        <Title>Run your agents from anywhere</Title>
        <Body>They stay on your own machine.</Body>
        <Action>Get started</Action>
      </Artboard>
      <Artboard name="2 · Pair a machine">
        <Title>4F7-KQ2</Title>
        <Body>Enter this code on the Mac your agents run on.</Body>
        <Action>I entered it</Action>
      </Artboard>
      <Artboard name="3 · Ready">
        <Title>MacBook Pro is online</Title>
        <Body>Open a project to start your first session.</Body>
        <Action>Open a project</Action>
      </Artboard>
    </div>
  );
}
