import type { SessionTabRef } from '@lines/shared';

/**
 * Open session tabs, in strip order. Local to this device by default; with
 * "Sync open tabs across devices" on, the same list also rides in the settings
 * blob (`UserUiSettings.sessionTabs`).
 *
 * The active tab is not stored here: it is the selected session, which the URL
 * (`/session/:id`) already carries. The tab list itself stays out of the URL.
 */
export const SESSION_TABS_KEY = 'lines.sessionTabs';

/** This device's "Sync open tabs across devices" switch. Per device on purpose. */
export const SESSION_TABS_SYNC_KEY = 'lines.sessionTabsSync';

/** A file tab's id: files share the strip (and its id space) with sessions. */
export const FILE_TAB_PREFIX = 'file:';

export function fileTabId(path: string): string {
  return FILE_TAB_PREFIX + path;
}

/** The file a tab shows, or null for a session tab. */
export function tabFile(tab: Pick<SessionTabRef, 'id' | 'file'>): string | null {
  if (tab.file) return tab.file;
  return tab.id.startsWith(FILE_TAB_PREFIX) ? tab.id.slice(FILE_TAB_PREFIX.length) : null;
}

/** Whatever arrived (storage, the settings blob) as a clean list: ids unique, fields typed. */
export function normalizeSessionTabs(raw: unknown): SessionTabRef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SessionTabRef[] = [];
  let previewKept = false;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    // One preview at most (the first), and never a file.
    const preview = r.preview === true && !previewKept && typeof r.file !== 'string';
    if (preview) previewKept = true;
    out.push({
      id: r.id,
      ...(typeof r.name === 'string' ? { name: r.name } : {}),
      ...(typeof r.project === 'string' ? { project: r.project } : {}),
      ...(typeof r.deviceId === 'string' ? { deviceId: r.deviceId } : {}),
      ...(typeof r.file === 'string' && r.file && r.id === fileTabId(r.file) ? { file: r.file } : {}),
      ...(preview ? { preview: true as const } : {}),
    });
  }
  return out;
}

export function loadSessionTabs(): SessionTabRef[] {
  try {
    return normalizeSessionTabs(JSON.parse(localStorage.getItem(SESSION_TABS_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function saveSessionTabs(tabs: SessionTabRef[]): void {
  localStorage.setItem(SESSION_TABS_KEY, JSON.stringify(tabs));
}

export function loadSessionTabsSync(): boolean {
  return localStorage.getItem(SESSION_TABS_SYNC_KEY) === 'true';
}

export function saveSessionTabsSync(on: boolean): void {
  localStorage.setItem(SESSION_TABS_SYNC_KEY, String(on));
}

/** Same tabs, same order, same cached labels, same preview state. */
export function sameSessionTabs(a: readonly SessionTabRef[], b: readonly SessionTabRef[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (t, i) =>
      t.id === b[i].id &&
      t.name === b[i].name &&
      t.project === b[i].project &&
      t.deviceId === b[i].deviceId &&
      t.file === b[i].file &&
      t.preview === b[i].preview,
  );
}

/**
 * `tabs` with `tab` opened right after `after` (or at the end when `after` is not
 * open). Already open: kept in place, so re-opening never reorders the strip; a
 * kept open of a preview tab pins it. A new preview replaces the strip's current
 * preview where it stands; a new kept tab leaves that preview alone.
 */
export function withSessionTab(
  tabs: readonly SessionTabRef[],
  tab: SessionTabRef,
  after?: string | null,
): SessionTabRef[] {
  const open = tabs.findIndex((t) => t.id === tab.id);
  if (open >= 0) return tab.preview ? [...tabs] : pinSessionTab(tabs, tab.id);
  if (tab.preview) {
    const prev = tabs.findIndex((t) => t.preview);
    if (prev >= 0) return [...tabs.slice(0, prev), tab, ...tabs.slice(prev + 1)];
  }
  const at = after ? tabs.findIndex((t) => t.id === after) : -1;
  if (at < 0) return [...tabs, tab];
  return [...tabs.slice(0, at + 1), tab, ...tabs.slice(at + 1)];
}

/** `tabs` with `id` kept rather than a preview. Not open, or already kept: unchanged. */
export function pinSessionTab(tabs: readonly SessionTabRef[], id: string): SessionTabRef[] {
  return tabs.map((t) => {
    if (t.id !== id || !t.preview) return t;
    const { preview: _preview, ...kept } = t;
    return kept;
  });
}

/** The tabs that go in the synced list: everything but the preview. */
export function keptSessionTabs(tabs: readonly SessionTabRef[]): SessionTabRef[] {
  return tabs.filter((t) => !t.preview);
}

/**
 * A synced list as this device shows it: `remote`, plus the local preview tab
 * at the end when the remote list does not already have it. Previews never sync,
 * so applying a remote list must not drop the one shown here.
 */
export function withLocalPreview(
  remote: readonly SessionTabRef[],
  local: readonly SessionTabRef[],
): SessionTabRef[] {
  const kept = keptSessionTabs(remote);
  const preview = local.find((t) => t.preview);
  if (!preview || kept.some((t) => t.id === preview.id)) return kept;
  return [...kept, preview];
}

/**
 * The fallback for `tabAfterClose` when no previously visible tab is still
 * open: `id`'s right-hand neighbour, else its left. Null when it was the only tab.
 */
export function neighbourTab(tabs: readonly SessionTabRef[], id: string): string | null {
  const at = tabs.findIndex((t) => t.id === id);
  if (at < 0) return null;
  return tabs[at + 1]?.id ?? tabs[at - 1]?.id ?? null;
}

/**
 * The tab one step from `currentId` (⌘⇧] is +1, ⌘⇧[ is -1), wrapping at both
 * ends. With no current tab in the strip, +1 lands on the first and -1 on the
 * last. Null when there is nowhere to go: no tabs, or only the current one.
 */
export function steppedTab(
  tabs: readonly SessionTabRef[],
  currentId: string | null,
  delta: 1 | -1,
): string | null {
  if (tabs.length === 0) return null;
  const at = currentId === null ? -1 : tabs.findIndex((t) => t.id === currentId);
  if (at < 0) return (delta > 0 ? tabs[0] : tabs[tabs.length - 1]).id;
  if (tabs.length === 1) return null;
  return tabs[(at + delta + tabs.length) % tabs.length].id;
}

/**
 * The tab ⌘`n` jumps to: 1–8 by position, 9 always the last tab (as browsers
 * do). Null when the strip has no tab there.
 */
export function nthTab(tabs: readonly SessionTabRef[], n: number): string | null {
  if (n === 9) return tabs[tabs.length - 1]?.id ?? null;
  if (!Number.isInteger(n) || n < 1 || n > 8) return null;
  return tabs[n - 1]?.id ?? null;
}

/**
 * The tab-visit history with `id` moved to the front, most recent first and
 * capped at `cap`. Returns `history` itself when `id` is already first.
 */
export function noteVisibleTab(history: readonly string[], id: string, cap = 50): string[] {
  if (history[0] === id) return history as string[];
  return [id, ...history.filter((h) => h !== id)].slice(0, cap);
}

/**
 * The tab to land on when `id` closes while active: the most recently visible
 * other tab that is still open, else `neighbourTab`. Stale history entries
 * (closed tabs, a replaced preview) are skipped here rather than pruned on write.
 */
export function tabAfterClose(
  tabs: readonly SessionTabRef[],
  history: readonly string[],
  id: string,
): string | null {
  const open = new Set(tabs.map((t) => t.id));
  return history.find((h) => h !== id && open.has(h)) ?? neighbourTab(tabs, id);
}

/** The open sessions, in strip order: the strip without its file tabs. */
export function openSessions(tabs: readonly SessionTabRef[]): SessionTabRef[] {
  return tabs.filter((t) => tabFile(t) === null);
}

/** "Close others": every session but `id` goes. File tabs are not sessions, so they stay. */
export function withoutOtherSessions(tabs: readonly SessionTabRef[], id: string | null): SessionTabRef[] {
  return tabs.filter((t) => t.id === id || tabFile(t) !== null);
}

/**
 * `id` closed with nothing opened in its place, as a phone closes a session: the
 * tabs left, and what is still selected.
 */
export function closeAlone(
  tabs: readonly SessionTabRef[],
  id: string,
  selected: string | null,
): { tabs: SessionTabRef[]; selected: string | null } {
  return { tabs: tabs.filter((t) => t.id !== id), selected: selected === id ? null : selected };
}

/**
 * Union in order: `ours` first, then whatever `theirs` adds. Used when sync is
 * switched on. A preview in `theirs` is dropped: previews stay on their device.
 */
export function mergeSessionTabs(
  ours: readonly SessionTabRef[],
  theirs: readonly SessionTabRef[],
): SessionTabRef[] {
  const have = new Set(ours.map((t) => t.id));
  return [...ours, ...theirs.filter((t) => !t.preview && !have.has(t.id))];
}
