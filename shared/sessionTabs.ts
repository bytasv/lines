/**
 * What is known of closed session tabs, for both sides of the wire: the browser
 * joins tab lists with it (`web/src/lib/sessionTabs.ts`), and the bridge holds on to
 * it across saves and pulls. Imports only types from `./types.ts`.
 */
import type { SessionTabRef, UserUiSettings } from './types.ts';

/** Ids of closed tabs, with when each was closed. */
export type ClosedTabs = Record<string, number>;

const CLOSED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const CLOSED_MAX = 300;

/** Whatever arrived as a clean record of closes: the newest of them, and none from long ago. */
export function normalizeClosedTabs(raw: unknown, now: number): ClosedTabs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const closes = Object.entries(raw).filter(
    (e): e is [string, number] => typeof e[1] === 'number' && e[1] > now - CLOSED_KEEP_MS,
  );
  // By id where two were closed at once, so every device drops the same ones.
  closes.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(closes.slice(0, CLOSED_MAX));
}

/**
 * `incoming`, about to replace `known`, without the tabs known to be closed. A tab
 * opened later than its close stays, and that close goes. A tab with no time on it,
 * from a build before there were any, never beats a close.
 *
 * Only closes are carried over, never open tabs: an old build closes a tab by leaving
 * it out, and carrying it over would undo that.
 */
export function keepClosedTabs(
  known: UserUiSettings | null | undefined,
  incoming: UserUiSettings,
  now: number,
): {
  settings: UserUiSettings;
  /** A tab was removed, or a close added that `incoming` lacked. */
  changed: boolean;
} {
  const theirs = normalizeClosedTabs(incoming.closedTabs, now);
  const joined = new Map(Object.entries(theirs));
  for (const [id, at] of Object.entries(normalizeClosedTabs(known?.closedTabs, now))) {
    joined.set(id, Math.max(at, joined.get(id) ?? 0));
  }
  const closes = new Map(Object.entries(normalizeClosedTabs(Object.fromEntries(joined), now)));

  const settings = { ...incoming };
  let removed = false;
  // Off the wire or off disk: typed, but not checked.
  const tabs: unknown = incoming.sessionTabs;
  if (Array.isArray(tabs)) {
    const reopened = new Set<string>();
    const open = (tabs as (Partial<SessionTabRef> | null)[]).filter((tab) => {
      const id = tab?.id;
      const closedAt = typeof id === 'string' ? closes.get(id) : undefined;
      if (typeof id !== 'string' || closedAt === undefined) return true;
      if (typeof tab?.at !== 'number' || tab.at <= closedAt) return false;
      reopened.add(id);
      return true;
    });
    for (const id of reopened) closes.delete(id);
    removed = open.length < tabs.length;
    settings.sessionTabs = open as SessionTabRef[];
  }
  if (closes.size > 0 || incoming.closedTabs !== undefined) settings.closedTabs = Object.fromEntries(closes);

  return { settings, changed: removed || [...closes.keys()].some((id) => !Object.hasOwn(theirs, id)) };
}
