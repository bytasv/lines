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

const DIALOGS = '.mantine-Modal-content, .mantine-Drawer-content';
const POPUPS = '.mantine-Menu-dropdown, .mantine-Popover-dropdown, .mantine-Combobox-dropdown';

const rendered = (selector: string, except?: Element | null) =>
  [...document.querySelectorAll(selector)].some((el) => el !== except && el.getClientRects().length > 0);

/**
 * Is a Mantine overlay that owns Esc on screen right now? Matched by Mantine's
 * own classes, and only when actually rendered: a bare `[role="dialog"]` query
 * also matched elements that are always mounted but hidden (and third-party
 * widgets), so the global Esc never fired at all.
 */
export function overlayOpen(): boolean {
  return rendered(`${DIALOGS}, ${POPUPS}, .mantine-HoverCard-dropdown`);
}

/** Is a dialog up, over the whole window? */
export function dialogOpen(): boolean {
  return rendered(DIALOGS);
}

/**
 * Is anything open over `popover`, for a press or Esc to deal with first? Not a hover
 * card: the pointer brings one up wherever it rests, and takes it along.
 */
export function coveredByOverlay(popover: Element | null): boolean {
  return rendered(`${DIALOGS}, ${POPUPS}`, popover);
}
