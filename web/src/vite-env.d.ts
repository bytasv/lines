/// <reference types="vite/client" />

/** Web bundle version, injected by vite.config.ts `define` — see WEB_VERSION there. */
declare const __LINES_VERSION__: string;

/** `changelog.json` at the repo root, injected by vite.config.ts `define` — see CHANGELOG there. */
declare const __LINES_CHANGELOG__: import('@lines/shared').Changelog;

interface Window {
  /** Set by App for the desktop shell's Cmd+W: true when a tab or the preview was closed. */
  __linesCloseVisibleTab?: () => boolean;
}
