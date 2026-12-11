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
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      ...(typeof r.name === 'string' ? { name: r.name } : {}),
      ...(typeof r.project === 'string' ? { project: r.project } : {}),
      ...(typeof r.deviceId === 'string' ? { deviceId: r.deviceId } : {}),
      ...(typeof r.file === 'string' && r.file && r.id === fileTabId(r.file) ? { file: r.file } : {}),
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

/** Same tabs, same order, same cached labels. */
export function sameSessionTabs(a: readonly SessionTabRef[], b: readonly SessionTabRef[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (t, i) =>
      t.id === b[i].id &&
      t.name === b[i].name &&
      t.project === b[i].project &&
      t.deviceId === b[i].deviceId &&
      t.file === b[i].file,
  );
}

/**
 * `tabs` with `id` opened right after `after` (or at the end when `after` is not
 * open). Already open: unchanged, so re-opening never reorders the strip.
 */
export function withSessionTab(
  tabs: readonly SessionTabRef[],
  tab: SessionTabRef,
  after?: string | null,
): SessionTabRef[] {
  if (tabs.some((t) => t.id === tab.id)) return [...tabs];
  const at = after ? tabs.findIndex((t) => t.id === after) : -1;
  if (at < 0) return [...tabs, tab];
  return [...tabs.slice(0, at + 1), tab, ...tabs.slice(at + 1)];
}

/**
 * The tab to land on when `id` closes while active: its right-hand neighbour,
 * else its left. Null when it was the only tab.
 */
export function neighbourTab(tabs: readonly SessionTabRef[], id: string): string | null {
  const at = tabs.findIndex((t) => t.id === id);
  if (at < 0) return null;
  return tabs[at + 1]?.id ?? tabs[at - 1]?.id ?? null;
}

/** Union in order: `ours` first, then whatever `theirs` adds. Used when sync is switched on. */
export function mergeSessionTabs(
  ours: readonly SessionTabRef[],
  theirs: readonly SessionTabRef[],
): SessionTabRef[] {
  const have = new Set(ours.map((t) => t.id));
  return [...ours, ...theirs.filter((t) => !have.has(t.id))];
}
