import { normalizeClosedTabs, type ClosedTabs, type SessionTabRef } from '@lines/shared';

/**
 * Open session tabs, in strip order. The same on every device of the user's: the
 * list rides in the settings of the machine on screen (`UserUiSettings.sessionTabs`),
 * and `mergeTabs` joins what each device did to it. A device can opt out, and
 * keeps its own list then.
 *
 * The active tab is not stored here: it is the selected session, which the URL
 * (`/session/:id`) already carries. The tab list itself stays out of the URL.
 */
export const SESSION_TABS_KEY = 'lines.sessionTabs';

/** When each closed tab was closed, by id: what keeps it from coming back off another device. */
export const CLOSED_TABS_KEY = 'lines.closedTabs';

/** This device's "Sync open tabs across devices" switch. Per device on purpose. */
export const SESSION_TABS_SYNC_KEY = 'lines.sessionTabsSync';

/** Set once this device has taken part in the shared list (see `joinedTabs`). */
export const SESSION_TABS_JOINED_KEY = 'lines.sessionTabsJoined';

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

/** Folders and assets of the library share it too. */
export const FOLDER_TAB_PREFIX = 'folder:';
export const ASSET_TAB_PREFIX = 'asset:';
/** `preview`: a plain click. `keep`: a double click. `background`: ⌘-click. */
export type AssetTabHow = 'preview' | 'keep' | 'background';

export function assetTabRef(tab: { folder: string } | { asset: string }, name?: string): SessionTabRef {
  const id = 'folder' in tab ? FOLDER_TAB_PREFIX + tab.folder : ASSET_TAB_PREFIX + tab.asset;
  return { id, ...tab, ...(name ? { name } : {}) };
}

/** Whether a tab shows a folder or an asset. */
export function isAssetTab(tab: Pick<SessionTabRef, 'id'>): boolean {
  return tab.id.startsWith(FOLDER_TAB_PREFIX) || tab.id.startsWith(ASSET_TAB_PREFIX);
}

/** A folder's or an asset's own id, from its tab's. */
export const assetTabTarget = (tabId: string): string => tabId.slice(tabId.indexOf(':') + 1);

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
      ...(typeof r.groupId === 'string' && r.groupId ? { groupId: r.groupId } : {}),
      // '' says something here: in no group, whatever the session's own is.
      ...(typeof r.tabGroup === 'string' ? { tabGroup: r.tabGroup } : {}),
      ...(typeof r.file === 'string' && r.file && r.id === fileTabId(r.file) ? { file: r.file } : {}),
      ...(typeof r.folder === 'string' && r.folder && r.id === FOLDER_TAB_PREFIX + r.folder ? { folder: r.folder } : {}),
      ...(typeof r.asset === 'string' && r.asset && r.id === ASSET_TAB_PREFIX + r.asset ? { asset: r.asset } : {}),
      ...(preview ? { preview: true as const } : {}),
      ...(typeof r.at === 'number' && r.at > 0 ? { at: r.at } : {}),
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

export function loadClosedTabs(): ClosedTabs {
  try {
    return normalizeClosedTabs(JSON.parse(localStorage.getItem(CLOSED_TABS_KEY) ?? '{}'), Date.now());
  } catch {
    return {};
  }
}

export function saveClosedTabs(closed: ClosedTabs): void {
  localStorage.setItem(CLOSED_TABS_KEY, JSON.stringify(closed));
}

/** On unless this device's user turned it off. */
export function loadSessionTabsSync(): boolean {
  return localStorage.getItem(SESSION_TABS_SYNC_KEY) !== 'false';
}

export function saveSessionTabsSync(on: boolean): void {
  localStorage.setItem(SESSION_TABS_SYNC_KEY, String(on));
}

export function loadTabsJoined(): boolean {
  return localStorage.getItem(SESSION_TABS_JOINED_KEY) === 'true';
}

export function saveTabsJoined(): void {
  localStorage.setItem(SESSION_TABS_JOINED_KEY, 'true');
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
      t.groupId === b[i].groupId &&
      t.tabGroup === b[i].tabGroup &&
      t.file === b[i].file &&
      t.preview === b[i].preview,
  );
}

/**
 * `tabs` with `tab` opened right after `after` (or at the end when `after` is not
 * open). Already open: kept in place, so re-opening never reorders the strip; a
 * kept open of a preview tab pins it. A new preview replaces the strip's current
 * preview: where that one stands, or right after `after` when that is open. A new
 * kept tab leaves the preview alone.
 */
export function withSessionTab(
  tabs: readonly SessionTabRef[],
  tab: SessionTabRef,
  after?: string | null,
): SessionTabRef[] {
  const open = tabs.findIndex((t) => t.id === tab.id);
  if (open >= 0) return tab.preview ? [...tabs] : pinSessionTab(tabs, tab.id);
  const prev = tab.preview ? tabs.findIndex((t) => t.preview) : -1;
  const at = after ? tabs.findIndex((t) => t.id === after) : -1;
  if (at < 0) return prev < 0 ? [...tabs, tab] : [...tabs.slice(0, prev), tab, ...tabs.slice(prev + 1)];
  const next = [...tabs.slice(0, at + 1), tab, ...tabs.slice(at + 1)];
  return prev < 0 ? next : next.filter((t) => t !== tabs[prev]);
}

/** `tabs` with `id` kept rather than a preview. Not open, or already kept: unchanged. */
export function pinSessionTab(tabs: readonly SessionTabRef[], id: string): SessionTabRef[] {
  return tabs.map((t) => {
    if (t.id !== id || !t.preview) return t;
    const { preview: _preview, ...kept } = t;
    return kept;
  });
}

/** `tab` put in a group of the user's strip, in none (''), or (undefined) back in its session's own. */
export function withPlacement(tab: SessionTabRef, tabGroup: string | undefined): SessionTabRef {
  const { tabGroup: _was, ...rest } = tab;
  return tabGroup === undefined ? rest : { ...rest, tabGroup };
}

/** The tabs that go in the synced list: everything but the preview. */
export function keptSessionTabs(tabs: readonly SessionTabRef[]): SessionTabRef[] {
  return tabs.filter((t) => !t.preview);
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

/** Whether a tab is a session's, rather than a file's, a folder's or an asset's. */
export const isSessionTab = (tab: SessionTabRef): boolean => tabFile(tab) === null && !isAssetTab(tab);

/** The open sessions, in strip order: the strip without its other tabs. */
export function openSessions(tabs: readonly SessionTabRef[]): SessionTabRef[] {
  return tabs.filter(isSessionTab);
}

/** "Close others": every session but `id` goes. The other tabs are not sessions, so they stay. */
export function withoutOtherSessions(tabs: readonly SessionTabRef[], id: string | null): SessionTabRef[] {
  return tabs.filter((t) => t.id === id || !isSessionTab(t));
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

// --- one list on every device -------------------------------------------------

/** A device's side of the list: its tabs, and what it knows to be closed. */
export interface TabsState {
  tabs: readonly SessionTabRef[];
  closed: ClosedTabs;
}

const byId = (tabs: readonly SessionTabRef[]) => new Map(tabs.map((t) => [t.id, t]));

/**
 * `next` as what this device's user made of `before`: every tab opened or closed in
 * between gets the time of it, and so does one that was `moved`. Always later than
 * anything noted for that tab, or done to the list, whatever this device's clock says:
 * the one that wrote it may be ahead.
 */
export function stampTabs(
  before: TabsState,
  next: readonly SessionTabRef[],
  now: number,
  moved?: string,
): { tabs: SessionTabRef[]; closed: ClosedTabs } {
  const were = byId(keptSessionTabs(before.tabs));
  const after = byId(keptSessionTabs(next));
  const closed = { ...before.closed };
  const last = touchedAt(before.tabs);
  const later = (id: string) => Math.max(now, 1 + Math.max(last, before.closed[id] ?? 0));
  for (const id of were.keys()) if (!after.has(id)) closed[id] = later(id);
  const tabs = next.map((tab) => {
    if (!after.has(tab.id) || (were.has(tab.id) && tab.id !== moved)) return tab;
    delete closed[tab.id];
    return { ...tab, at: later(tab.id) };
  });
  return { tabs, closed: normalizeClosedTabs(closed, now) };
}

/** When the user last opened or moved a tab of a list: closing one leaves the others where they are. */
const touchedAt = (tabs: Iterable<SessionTabRef>) => Math.max(0, ...[...tabs].map((t) => (t.preview ? 0 : (t.at ?? 0))));

const sameIds = (a: string[], b: string[]) => {
  const have = new Set(b);
  return a.length === have.size && a.every((id) => have.has(id));
};

/**
 * Where a tab two devices have open is placed (`tabGroup`): by the later act. Of the same
 * moment, one that says something goes before one that does not, as a build that knows
 * nothing of placements drops them; then the greater, so both sides pick the same.
 */
function placementOf(a: SessionTabRef, b: SessionTabRef): string | undefined {
  const [x, y] = [a.at ?? 0, b.at ?? 0];
  if (x !== y) return (x > y ? a : b).tabGroup;
  if (a.tabGroup === undefined || b.tabGroup === undefined) return a.tabGroup ?? b.tabGroup;
  return a.tabGroup > b.tabGroup ? a.tabGroup : b.tabGroup;
}

/**
 * Whether `ours` has something to tell `theirs`: a tab open or closed that it has not,
 * a later place for one, or another group for it. Names never count. Each device words those for itself, and
 * two of them would go on correcting each other. Nor does a close that is only theirs:
 * it is too old for this clock, and on another it may not be yet.
 */
export function tabsHaveNews(ours: TabsState, theirs: TabsState): boolean {
  const open = ({ tabs }: TabsState) => keptSessionTabs(tabs).map((t) => t.id);
  const other = byId(keptSessionTabs(theirs.tabs));
  return (
    !sameIds(open(ours), open(theirs)) ||
    Object.keys(ours.closed).some((id) => theirs.closed[id] === undefined) ||
    touchedAt(ours.tabs) > touchedAt(theirs.tabs) ||
    keptSessionTabs(ours.tabs).some((t) => {
      const known = other.get(t.id);
      return !!known && placementOf(t, known) !== known.tabGroup;
    })
  );
}

/**
 * What a device shows once it has heard of another's list. Tab by tab the last thing
 * done to it counts, and a close goes before an open of the same moment. A tab with no
 * time on it, from a build before there were any, counts as opened at 0: any close
 * beats it, and nothing else does. The order is that of the list something was last
 * opened or moved in.
 *
 * Merging the same lists again, or in another order, ends the same, so devices that
 * answer each other come to rest.
 */
export function mergeTabs(
  ours: TabsState,
  theirs: TabsState,
  {
    now,
    onScreen,
    archivedAt,
  }: {
    now: number;
    /** The tab this device has on screen: closed elsewhere, it stays here as the preview. */
    onScreen?: string | null;
    /** When a session was completed or archived, if it is. */
    archivedAt?: (id: string) => number | undefined;
  },
): {
  tabs: SessionTabRef[];
  closed: ClosedTabs;
  /** The other side has not heard all of this (see `tabsHaveNews`). */
  push: boolean;
} {
  const mine = byId(keptSessionTabs(ours.tabs));
  const other = byId(keptSessionTabs(theirs.tabs));
  const closes: ClosedTabs = { ...theirs.closed };
  for (const [id, at] of Object.entries(ours.closed)) closes[id] = Math.max(at, closes[id] ?? 0);
  for (const id of new Set([...mine.keys(), ...other.keys()])) {
    const openedAt = Math.max(mine.get(id)?.at ?? 0, other.get(id)?.at ?? 0);
    if (closes[id] === undefined || closes[id] < openedAt) {
      delete closes[id];
      continue;
    }
    mine.delete(id);
    other.delete(id);
  }

  const [first, second] = touchedAt(other.values()) >= touchedAt(mine.values()) ? [other, mine] : [mine, other];
  const open = [...new Set([...first.keys(), ...second.keys()])].map((id): SessionTabRef => {
    const [a, b] = [mine.get(id), other.get(id)];
    const at = Math.max(a?.at ?? 0, b?.at ?? 0);
    // Its names are a cache each device fills for itself: only the time is anybody else's.
    // That it is in no group is one too, or a tab that left one would be put back.
    const { groupId: _theirs, ...rest } = b ?? { id };
    const tab = { ...(a ? rest : b), ...a, id, ...(at ? { at } : {}) };
    // Where the user put it is no cache: that goes by the later act, as its place does.
    return a && b ? withPlacement(tab, placementOf(a, b)) : tab;
  });
  const closed = normalizeClosedTabs(closes, now);
  // Asked before anything is dropped below: a device that does not know of the
  // completion would open the tab again, and the two would go on for ever.
  const push = tabsHaveNews({ tabs: open, closed }, theirs);

  const tabs = open.filter((t) => (archivedAt?.(t.id) ?? 0) <= (t.at ?? 0));
  const gone = tabs.some((t) => t.id === onScreen) ? undefined : keptSessionTabs(ours.tabs).find((t) => t.id === onScreen);
  const preview = gone ?? ours.tabs.find((t) => t.preview);
  if (preview && !tabs.some((t) => t.id === preview.id)) {
    // Closed is out of the group it was put in, too.
    const { at: _at, tabGroup: _put, ...glance } = preview;
    tabs.push({ ...glance, preview: true });
  }
  return { tabs, closed, push };
}

/**
 * A phone's tabs as it first joins the shared list. Before there was one it kept every
 * session it was ever shown, none with a time: those stay behind, all but the one on
 * screen, and it takes the list as the user's other devices have it.
 */
export function joinedTabs(tabs: readonly SessionTabRef[], onScreen: string | null): SessionTabRef[] {
  return tabs.flatMap((t): SessionTabRef[] => {
    if (t.preview || t.at !== undefined) return [t];
    return t.id === onScreen ? [{ ...t, preview: true }] : [];
  });
}
