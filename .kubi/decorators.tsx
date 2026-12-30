import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { useStore } from '../web/src/store';
import { useDevices } from '../web/src/lib/devices';
import { Frame } from './askSurfaces';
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
 * the stepper spans the main column there, and the composer centres itself. The
 * `composerColumn: 'session'` arg leaves it out, as in withComposerRoot below.
 */
export const withComposerColumn = (Story: ComponentType, context?: { args?: { composerColumn?: 'session' } }) =>
  context?.args?.composerColumn === 'session' ? (
    <Story />
  ) : (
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

/** The case and what the phone itself draws on its screen. The island's own background goes: the case has round corners. */
const PHONE_CSS = `
.kubi-mantine-root:has(> .kubi-phone) { background: transparent !important; }
.kubi-phone { width: max-content; padding: 10px; border-radius: 58px; background: #050505; box-shadow: inset 0 0 0 1px #3a3a3a; }
.kubi-phone-status { position: absolute; inset: 0 0 auto 0; z-index: 400; height: 50px; box-sizing: border-box; padding: 17px 30px 0 44px; display: flex; justify-content: space-between; font-size: 16px; font-weight: 600; line-height: 20px; pointer-events: none; }
.kubi-phone-status > :last-child { display: flex; align-items: center; gap: 7px; }
.kubi-phone-camera { position: absolute; top: 11px; left: 50%; width: 120px; height: 34px; margin-left: -60px; border-radius: 17px; background: #000; }
.kubi-phone-signal { width: 18px; height: 11px; background: currentColor; clip-path: polygon(0 65%, 17% 65%, 17% 100%, 28% 100%, 28% 42%, 45% 42%, 45% 100%, 56% 100%, 56% 20%, 73% 20%, 73% 100%, 83% 100%, 83% 0, 100% 0, 100% 100%, 0 100%); }
.kubi-phone-battery { width: 25px; height: 12px; box-sizing: border-box; padding: 1.5px; border: 1px solid color-mix(in srgb, currentColor 45%, transparent); border-radius: 4px; background: linear-gradient(90deg, currentColor 74%, transparent 74%) content-box; }
.kubi-phone-home { position: absolute; bottom: 8px; left: 50%; z-index: 400; width: 138px; height: 5px; margin-left: -69px; border-radius: 3px; background: currentColor; opacity: 0.75; pointer-events: none; }
`;

/**
 * A phone, 410 by 864 with its case: a 390 by 844 screen that holds the app's sheets and menus, under
 * the status bar and over the home indicator, which the app's own bars and bottom cards keep clear of.
 */
function Phone({ children }: { children: ReactNode }) {
  return (
    <div className="kubi-phone">
      <style>{PHONE_CSS}</style>
      <Frame
        phone
        height={844}
        style={{ borderRadius: 48, '--lines-safe-top': '50px', '--lines-phone-bottom': '24px' } as CSSProperties}
      >
        {children}
        <div className="kubi-phone-status" aria-hidden>
          <span>9:41</span>
          <span className="kubi-phone-camera" />
          <span>
            <i className="kubi-phone-signal" />
            <i className="kubi-phone-battery" />
          </span>
        </div>
        <span className="kubi-phone-home" aria-hidden />
      </Frame>
    </div>
  );
}

/**
 * A browser window for the whole app. AppShell positions its header and navbar
 * `fixed`; the transform makes this box their containing block, so the shell
 * lays out inside it rather than against the editor's viewport.
 * `--lines-viewport` is what the main area sizes itself from (100dvh in the app).
 * A phone instead with the `phone` arg; with only the `inbox` one, a window that holds
 * what opens over it too. Args, not parameters: a canvas instance gets args only (see
 * askState.tsx).
 */
export const withAppWindow = (Story: ComponentType, context?: { args?: { phone?: unknown; inbox?: unknown } }) =>
  context?.args?.phone ? (
    <Phone>
      <Story />
    </Phone>
  ) : context?.args?.inbox ? (
    <Frame height={800} style={{ width: 1280 }}>
      <Story />
    </Frame>
  ) : (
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
        } as CSSProperties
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
