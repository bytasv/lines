/**
 * The desktop's two side panels, the projects panel and the chat beside an open
 * pane (its plan or its design): which are hidden, and what ⌘\ does to them.
 *
 * DOM-free on purpose, like sessionTabs.ts: the server workspace runs its spec.
 */

/** What is open. `chat` is null without an open pane: the chat is then the card itself and cannot hide. */
export interface OpenPanels {
  projects: boolean;
  chat: boolean | null;
}

/** What ⌘\ hid last, for the next press to bring back. */
export interface HidPanels {
  projects: boolean;
  chat: boolean;
}

/**
 * One press of ⌘\. Anything open is hidden and remembered. With nothing open,
 * what it hid comes back, or everything there is when it hid nothing (each was
 * closed by hand, or what it hid was a chat that is no longer there).
 */
export function flipSidePanels(open: OpenPanels, hid: HidPanels | null): { open: OpenPanels; hid: HidPanels | null } {
  const chatThere = open.chat !== null;
  if (open.projects || open.chat) {
    return {
      open: { projects: false, chat: chatThere ? false : null },
      hid: { projects: open.projects, chat: open.chat === true },
    };
  }
  const known = hid && (hid.projects || (hid.chat && chatThere)) ? hid : { projects: true, chat: true };
  return { open: { projects: known.projects, chat: chatThere ? known.chat : null }, hid: null };
}

/** The session whose chat is hidden right now: its pane is open on screen and the chat beside it is not. */
export function hiddenChat(state: { designSession: string | null; chatHidden: Record<string, true> }): string | null {
  const id = state.designSession;
  return id && state.chatHidden[id] ? id : null;
}
