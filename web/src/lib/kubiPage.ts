/**
 * Which page of a Kubi document the Design pane was on. A new frame (a reload, a
 * pane left off screen for a while) opens the document at its first page, which
 * may well be an empty one: the pane reads this and goes back to the page the
 * user had. Remembered per browser and per document. DOM-free, for its test.
 */
import { isKubiPageId } from '@lines/shared';

const pageKey = (projectId: string) => `lines.kubiPage.${projectId}`;

/** The page of the document this browser last had open, or null. */
export function readKubiPage(projectId: string): string | null {
  try {
    const v = globalThis.localStorage?.getItem(pageKey(projectId));
    return isKubiPageId(v) ? v : null;
  } catch {
    return null;
  }
}

export function writeKubiPage(projectId: string, pageId: string): void {
  if (!isKubiPageId(pageId)) return;
  try {
    globalThis.localStorage?.setItem(pageKey(projectId), pageId);
  } catch {
    /* not remembered: the next frame opens the first page */
  }
}

/** The page to switch to once Kubi has `opened` one: the `remembered` one, while the document still has it. */
export function pageToReopen(state: {
  opened: string;
  pages: readonly { id: string }[];
  remembered: string | null;
}): string | null {
  const { opened, pages, remembered } = state;
  return remembered !== null && remembered !== opened && pages.some((p) => p.id === remembered) ? remembered : null;
}
