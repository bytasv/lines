/**
 * The tab strip as it is drawn: loose tabs, and groups with their tabs inside. The open
 * tabs themselves stay one flat list (sessionTabs.ts); what stands in a group is worked
 * out from where the user put each tab, else from the sessions' own groups.
 *
 * DOM-free on purpose, like sessionTabs.ts: the server workspace runs its spec.
 */

/** A tab on its own, or a group's open tabs, by their ids. */
export type TabUnit = { kind: 'tab'; id: string } | { kind: 'group'; id: string; tabs: string[] };
type GroupUnit = Extract<TabUnit, { kind: 'group' }>;

/** `tabs` as drawn: the tabs of one group together, where its first one stands. */
export function tabUnits<T extends { id: string }>(
  tabs: readonly T[],
  groupOf: (tab: T) => string | null | undefined,
): TabUnit[] {
  const units: TabUnit[] = [];
  const groups = new Map<string, GroupUnit>();
  for (const tab of tabs) {
    const id = groupOf(tab);
    const group = id ? groups.get(id) : undefined;
    if (group) group.tabs.push(tab.id);
    else if (id) {
      const made: GroupUnit = { kind: 'group', id, tabs: [tab.id] };
      groups.set(id, made);
      units.push(made);
    } else units.push({ kind: 'tab', id: tab.id });
  }
  return units;
}

/**
 * The group a tab stands in, given where the user put it (`SessionTabRef.tabGroup`): that
 * group, or none for ''. The session's own when they did not, or when it is there no more.
 */
export function placedGroup<G>(
  tabGroup: string | undefined,
  ownGroup: (id: string) => G | undefined,
  sessionGroup: G | null,
): G | null {
  if (tabGroup === undefined) return sessionGroup;
  if (tabGroup === '') return null;
  return ownGroup(tabGroup) ?? sessionGroup;
}

/** Every tab in `units`, left to right, hidden in a folded group or not. */
export const unitTabs = (units: readonly TabUnit[]): string[] =>
  units.flatMap((u) => (u.kind === 'tab' ? [u.id] : u.tabs));

/** A group's tabs that show. Folding never hides the one on screen. */
export const groupTabsShown = (tabs: readonly string[], folded: boolean, active: string | null): string[] =>
  folded ? tabs.filter((id) => id === active) : [...tabs];

/** The tabs there are to see, left to right. */
export function shownTabs(units: readonly TabUnit[], folded: readonly string[], active: string | null): string[] {
  return units.flatMap((u) => (u.kind === 'tab' ? [u.id] : groupTabsShown(u.tabs, folded.includes(u.id), active)));
}

/**
 * `tabs` with those in `ids` in that order. Only sorts: a tab `ids` does not name (one
 * not drawn, or opened meanwhile) keeps its place, and an id with no tab is passed over.
 */
export function sortTabs<T extends { id: string }>(tabs: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const sorted = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  const named = new Set(sorted.map((t) => t.id));
  let next = 0;
  return tabs.map((t) => (named.has(t.id) ? sorted[next++] : t));
}

// --- moving one ----------------------------------------------------------------

/** Where a tab or a group can stand: among the units, or in an open group. */
export interface Spot {
  group: string | null;
  index: number;
}

/** What a drag may do with the tab it holds. */
export interface TabRights {
  mayEnter: (group: string) => boolean;
  /** Out of the group it is in. */
  mayLeave: boolean;
}

/** The key of a group's name, among the keys of what stands in the strip. */
export const labelKey = (group: string) => `label:${group}`;

/**
 * Every spot for what is held, left to right, and what stands between each two: the key
 * of a tab, a name or a whole group, or null for a group's bare edge. `rest` is the strip
 * without it (`lift`), `here` where it stands now. A group is passed whole when it is
 * folded or the tab may not enter; a folded one's own tab that still shows can leave it.
 */
export function spotsOf(
  rest: readonly TabUnit[],
  here: Spot,
  folded: readonly string[],
  /** Null for a group, which only stands among the units. */
  rights: TabRights | null,
): { spots: Spot[]; walls: (string | null)[] } {
  const inside = (unit: GroupUnit) => ({
    spots: Array.from({ length: unit.tabs.length + 1 }, (_, index): Spot => ({ group: unit.id, index })),
    walls: unit.tabs as (string | null)[],
  });
  const home = rest.find((u): u is GroupUnit => u.kind === 'group' && u.id === here.group);
  if (rights && home && !rights.mayLeave) return folded.includes(home.id) ? { spots: [here], walls: [] } : inside(home);

  const spots: Spot[] = [{ group: null, index: 0 }];
  const walls: (string | null)[] = [];
  rest.forEach((unit, i) => {
    if (rights && unit.kind === 'group' && folded.includes(unit.id) && unit === home) {
      walls.push(labelKey(unit.id), null);
      spots.push(here);
    } else if (
      rights &&
      unit.kind === 'group' &&
      !folded.includes(unit.id) &&
      (unit === home || rights.mayEnter(unit.id))
    ) {
      const own = inside(unit);
      walls.push(labelKey(unit.id), ...own.walls, null);
      spots.push(...own.spots);
    } else walls.push(unit.id);
    spots.push({ group: null, index: i + 1 });
  });
  return { spots, walls };
}

/** Where `id`, a tab or a group, stands. Null when it is not there. */
export function spotOf(units: readonly TabUnit[], id: string): Spot | null {
  const index = units.findIndex((u) => u.id === id);
  if (index >= 0) return { group: null, index };
  const group = units.find((u): u is GroupUnit => u.kind === 'group' && u.tabs.includes(id));
  return group ? { group: group.id, index: group.tabs.indexOf(id) } : null;
}

/** `units` without `id`, and `id` as a unit. A group it was the last tab of stays, empty, to go back into. */
export function lift(units: readonly TabUnit[], id: string): { rest: TabUnit[]; item: TabUnit } {
  const own = units.find((u) => u.id === id);
  if (own) return { rest: units.filter((u) => u !== own), item: own };
  return {
    rest: units.map((u) => (u.kind === 'group' ? { ...u, tabs: u.tabs.filter((t) => t !== id) } : u)),
    item: { kind: 'tab', id },
  };
}

const insert = <T>(list: readonly T[], at: number, item: T): T[] => [...list.slice(0, at), item, ...list.slice(at)];

/** `rest` with `item` at `spot`. */
export function put(rest: readonly TabUnit[], spot: Spot, item: TabUnit): TabUnit[] {
  if (spot.group === null) return insert(rest, spot.index, item);
  return rest.map((u) =>
    u.kind === 'group' && u.id === spot.group ? { ...u, tabs: insert(u.tabs, spot.index, item.id) } : u,
  );
}

/** `units` without the groups nothing is left in. */
export const withoutEmpty = (units: readonly TabUnit[]): TabUnit[] =>
  units.filter((u) => u.kind === 'tab' || u.tabs.length > 0);

/**
 * `units` with `id` one spot on, left or right: what a key press does, by the rules of a
 * drag. Null when there is nowhere to go.
 */
export function nudged(
  units: readonly TabUnit[],
  id: string,
  way: 1 | -1,
  folded: readonly string[],
  rights: TabRights | null,
): TabUnit[] | null {
  const here = spotOf(units, id);
  if (!here) return null;
  const { rest, item } = lift(units, id);
  const { spots } = spotsOf(rest, here, folded, rights);
  const at = spots.findIndex((s) => s.group === here.group && s.index === here.index);
  const to = at < 0 ? undefined : spots[at + way];
  return to ? withoutEmpty(put(rest, to, item)) : null;
}
