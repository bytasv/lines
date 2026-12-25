/**
 * Full-screen Preview: a Design pane whose document is in Kubi's Preview mode
 * covers the whole display, and everything of Lines' own is hidden under it.
 *
 * DOM-free on purpose, like sidePanels.ts: the server workspace runs its spec.
 */
import type { KubiMode } from './kubiEmbed.ts';
import { hiddenChat } from './sidePanels.ts';

/** Whether a pane belongs in full screen: an open document in Preview, with nothing the user must see in the pane. */
export function isPreviewing(design: {
  ready: boolean;
  mode: KubiMode;
  problem: string | null;
  picturing: boolean;
}): boolean {
  return design.ready && design.mode === 'preview' && !design.problem && !design.picturing;
}

/** Whether the selected session's chat is off the screen: under a full-screen Preview, or hidden beside its Design pane. */
export function chatCovered(state: {
  previewSession: string | null;
  designSession: string | null;
  chatHidden: Record<string, true>;
}): boolean {
  return state.previewSession !== null || hiddenChat(state) !== null;
}
