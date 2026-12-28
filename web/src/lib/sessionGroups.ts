import { isProjectColor, type ProjectColor, type SessionGroup } from '@lines/shared';

/**
 * The colours of the user's session groups, in the tab strip and the sidebar.
 *
 * DOM-free on purpose, like sessionTabs.ts: the server workspace runs its spec.
 */

/** A group with its colour settled. */
export type ColoredGroup = SessionGroup & { color: ProjectColor };

/** What a group gets by itself, in this order. Grey is only ever chosen. */
const GIVEN: ProjectColor[] = ['violet', 'teal', 'orange', 'pink', 'blue', 'green', 'yellow', 'red'];

const done = new WeakMap<readonly SessionGroup[], ColoredGroup[]>();

/**
 * One project's groups, each with a colour: its own, else the one the fewest of the
 * others have. Given out in the order of their ids, whatever order they stand in, so
 * every device comes to the same ones. The same list gives the same objects.
 */
export function coloredGroups(groups: readonly SessionGroup[]): ColoredGroup[] {
  const known = done.get(groups);
  if (known) return known;
  const used = new Map<ProjectColor, number>();
  const use = (color: ProjectColor) => used.set(color, (used.get(color) ?? 0) + 1);
  for (const { color } of groups) if (isProjectColor(color)) use(color);
  const given = new Map<string, ProjectColor>();
  const bare = groups.filter((g) => !isProjectColor(g.color)).map((g) => g.id);
  for (const id of bare.sort()) {
    const least = Math.min(...GIVEN.map((c) => used.get(c) ?? 0));
    const color = GIVEN.find((c) => (used.get(c) ?? 0) === least)!;
    use(color);
    given.set(id, color);
  }
  const out = groups.map((g) => ({ ...g, color: isProjectColor(g.color) ? g.color : given.get(g.id)! }));
  done.set(groups, out);
  return out;
}

/** A group's name in its colour, readable on both themes. Grey keeps the colour names have without one. */
export function groupTextColor(color: ProjectColor): string | undefined {
  return color === 'gray' ? undefined : `light-dark(var(--mantine-color-${color}-8), var(--mantine-color-${color}-4))`;
}
