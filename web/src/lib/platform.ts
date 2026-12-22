import { diagSource } from './diag';

/** Modifier label for the shortcut hints: ⌘ on Apple platforms, Ctrl elsewhere. */
export const MOD =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl';

/**
 * Running in the desktop shell's own window rather than a browser tab. A function,
 * not a constant: main.tsx records the window kind after every import has run.
 */
export const isDesktop = (): boolean => diagSource() === 'desktop-window';

/**
 * The new-session shortcut, as its `useHotkeys` keys and one hint label. Browsers
 * reserve Cmd/Ctrl+N (new window) and Cmd/Ctrl+T (new tab), so those two are
 * desktop only and a tab falls back to Shift+O.
 */
export function newSessionHotkey(): { keys: string[]; label: string } {
  return isDesktop()
    ? { keys: ['mod+N', 'mod+T'], label: `${MOD}N` }
    : { keys: ['mod+shift+O'], label: `${MOD}⇧O` };
}

/**
 * Is a Mantine overlay that owns Esc on screen right now? Matched by Mantine's
 * own classes, and only when actually rendered: a bare `[role="dialog"]` query
 * also matched elements that are always mounted but hidden (and third-party
 * widgets), so the global Esc never fired at all.
 */
export function overlayOpen(): boolean {
  const open = document.querySelectorAll(
    '.mantine-Modal-content, .mantine-Drawer-content, .mantine-Menu-dropdown, ' +
      '.mantine-Popover-dropdown, .mantine-Combobox-dropdown, .mantine-HoverCard-dropdown',
  );
  return [...open].some((el) => el.getClientRects().length > 0);
}
