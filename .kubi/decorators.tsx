import type { ComponentType } from 'react';
import { useStore } from '../web/src/store';
import { useDevices } from '../web/src/lib/devices';
import {
  ALL_SESSIONS,
  ALL_TRANSCRIPTS,
  FIXTURE_DEVICES,
  FIXTURE_MODELS,
  OFFLINE_PROMPTS,
  SHELL_SESSIONS,
  SHELL_STATE,
  SHELL_TRANSCRIPTS,
} from './fixtures';

/**
 * The session surfaces read the session, its transcript and the model list from
 * the app's zustand store rather than from props. Seed it once, on import, with
 * a connected link and the fixture sessions — before anything subscribes, so no
 * component sees the half-empty boot state.
 *
 * The shell's state rides along: one machine linked and healthy (`machines`,
 * `primaryDeviceId`), the Lines project open, the idle session selected, plan
 * usage and who else is in the session. Page-wide facts a story wants different
 * (a dropped link, a storage outage) go in its `parameters.store`, which
 * kubi.config layers over this state for that instance only.
 */
const sessions = [...ALL_SESSIONS, ...SHELL_SESSIONS];
useStore.setState({
  connectionStatus: 'connected',
  bootstrapped: true,
  models: FIXTURE_MODELS,
  sessions: Object.fromEntries(sessions.map((s) => [s.id, s])),
  transcripts: { ...ALL_TRANSCRIPTS, ...SHELL_TRANSCRIPTS },
  // Every fixture session counts as loaded, so an empty one reads "send a
  // prompt" rather than "loading transcript" (SessionView asks the bridge otherwise).
  transcriptLoaded: Object.fromEntries(sessions.map((s) => [s.id, true])),
  queuedPrompts: OFFLINE_PROMPTS,
  ...(SHELL_STATE as Partial<ReturnType<typeof useStore.getState>>),
});

// Paired machines come from storage over HTTP, in a store of their own; there
// is no storage behind Kubi, so the list is fixed and a refresh does nothing.
useDevices.setState({ devices: FIXTURE_DEVICES, error: null, refresh: async () => {} });

/** Marks a definition as reading the seeded store; the seeding itself is the import. */
export const withSessionStore = (Story: ComponentType) => <Story />;

/**
 * The composer and the rows above it sit in a 920px column in the app. A
 * captured page can widen it with `--kubi-composer-column` (see kubi.config):
 * the stepper spans the main column there, and the composer centres itself.
 */
export const withComposerColumn = (Story: ComponentType) => (
  <div style={{ maxWidth: 'var(--kubi-composer-column, 920px)', margin: '0 auto' }}>
    <Story />
  </div>
);

/**
 * The composer on a captured page: its instance is the composer's own box (`.root`'s 920px), but
 * `.root` sizes itself as `min(920px, 100% - 32px)` of its column, which would take 16px off either
 * side again, so there it is the instance's width. Elsewhere (stories) it is `withComposerColumn`,
 * unless the story sets the `composerColumn: 'session'` arg: then it sits straight in the instance
 * as it sits in SessionView's main column, and lines up with a Transcript of the same width. An arg,
 * not a parameter: a canvas instance gets args only (see askState.tsx).
 */
export const withComposerRoot = (
  Story: ComponentType,
  context?: { kubi?: { scenario?: string | null }; args?: { composerColumn?: 'session' } },
) =>
  context?.kubi?.scenario ? (
    <div className="kubi-composer-instance">
      {/* Scoped to the island's shadow root, so it reaches only this composer. */}
      <style>{'.kubi-composer-instance [class*="Composer_root"] { width: 100%; }'}</style>
      <Story />
    </div>
  ) : context?.args?.composerColumn === 'session' ? (
    <Story />
  ) : (
    withComposerColumn(Story)
  );

/**
 * Transcript fills a flex column and scrolls inside it, so it needs a height:
 * 620px, or the story's `paneHeight` arg. `'auto'` lets it take its content's
 * height, for a transcript laid out above other parts. An arg, not a parameter:
 * a canvas instance gets args only (see askState.tsx).
 */
export const withTranscriptPane = (
  Story: ComponentType,
  context?: { args?: { paneHeight?: number | 'auto' } },
) => {
  const height = context?.args?.paneHeight ?? 620;
  return (
    <div style={{ height: height === 'auto' ? undefined : height, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Story />
    </div>
  );
};

/**
 * A browser window for the whole app. AppShell positions its header and navbar
 * `fixed`; the transform makes this box their containing block, so the shell
 * lays out inside it rather than against the editor's viewport.
 * `--lines-viewport` is what the main area sizes itself from (100dvh in the app).
 */
export const withAppWindow = (Story: ComponentType) => (
  <div
    style={
      {
        position: 'relative',
        width: 1280,
        height: 800,
        overflow: 'hidden',
        transform: 'translateZ(0)',
        margin: -16,
        '--lines-viewport': '800px',
      } as React.CSSProperties
    }
  >
    <Story />
  </div>
);

/*
 * The shell's columns size from `--kubi-window-width`, `--kubi-shell-height`
 * and `--kubi-main-width` where a captured page sets them (see kubi.config),
 * and from a 1280x800 window otherwise.
 */

/**
 * The 56px header bar. The status pills are `fixed` and centred on the
 * header's midline; contained here, they sit in a header-sized strip.
 */
export const withHeaderBar = (Story: ComponentType) => (
  <div
    style={{
      position: 'relative',
      width: 'var(--kubi-window-width, 1280px)',
      height: 56,
      transform: 'translateZ(0)',
      borderBottom: '1px solid var(--mantine-color-default-border)',
    }}
  >
    <Story />
  </div>
);

/** The navbar column: 280px by default, full height of the window under the header. */
export const withSidebarColumn = (Story: ComponentType) => (
  <div
    style={{
      width: 280,
      height: 'var(--kubi-shell-height, 744px)',
      display: 'flex',
      flexDirection: 'column',
      borderRight: '1px solid var(--mantine-color-default-border)',
    }}
  >
    <Story />
  </div>
);

/** The main area beside the sidebar, which SessionView fills. */
export const withMainArea = (Story: ComponentType) => (
  <div style={{ width: 'var(--kubi-main-width, 1000px)', height: 'var(--kubi-shell-height, 744px)' }}>
    <Story />
  </div>
);
