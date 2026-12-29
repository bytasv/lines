import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react';
import { Menu } from '@mantine/core';
import { useShallow } from 'zustand/react/shallow';
import type { SessionMeta } from '@lines/shared';
import { useCan } from '../lib/can';
import { isUnstarted } from '../lib/recentWorkflows';
import { groupTextColor } from '../lib/sessionGroups';
import { labelKey } from '../lib/tabGroups';
import { keepFocus } from '../lib/useTabDrag';
import { canEditTabGroups, sidebarLayout, TAB_GROUPS_KEY, tabGroupOf, useStore, type TabGroup } from '../store';
import { useGroupMenu } from './GroupMenu';
import { GroupNamePopover, urgentMeta } from './SessionGroupSection';

/** Where something in the strip was right-clicked. */
export interface MenuPoint {
  x: number;
  y: number;
}

/** What the menu, and the group name field after it, are anchored to. */
export function anchorAt({ x, y }: MenuPoint): CSSProperties {
  return { position: 'fixed', left: x, top: y, width: 0, height: 0, pointerEvents: 'none' };
}

/** A right-click menu of the strip, at the cursor. */
export function MenuAt({
  at,
  opened,
  onDismiss,
  children,
}: {
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  return (
    // No focus return: it would blur (so commit) the name input "Rename" opens.
    <Menu
      opened={opened}
      onChange={(o) => {
        if (!o) onDismiss();
      }}
      position="bottom-start"
      offset={2}
      returnFocus={false}
      withinPortal
      width={230}
    >
      <Menu.Target>
        <div style={anchorAt(at)} />
      </Menu.Target>
      <Menu.Dropdown>{children}</Menu.Dropdown>
    </Menu>
  );
}

/**
 * A session group in the tab strip: one sheet with the group's name and its open tabs. At
 * rest it is a groove in a quiet tint of its colour; with the tab on screen in it, a wide
 * tab that opens into the session card. A click on the name folds it, a drag moves it all.
 */
export function TabGroupSheet({
  group,
  project,
  shown,
  hidden,
  folded,
  first,
  open,
  held,
  onPress,
  onFold,
  onNudge,
  onMenu,
  children,
}: {
  group: TabGroup;
  /** The project all its tabs are of, said once for them. Empty when they are of several. */
  project: string;
  /** How many of its tabs show. */
  shown: number;
  /** The sessions of those that do not, as far as they are known. */
  hidden: { count: number; sessions: SessionMeta[] };
  folded: boolean;
  first: boolean;
  /** The tab on screen is in it. */
  open: boolean;
  held: boolean;
  onPress: (e: PointerEvent<HTMLElement>) => void;
  onFold: () => void;
  onNudge: (e: KeyboardEvent) => void;
  onMenu: (e: MouseEvent) => void;
  /** Its tabs that show. */
  children: ReactNode;
}) {
  // As the sidebar's folded group does: one dot for the most urgent thing inside, none when muted.
  const urgent = group.muted ? null : urgentMeta(hidden.sessions);
  const text = groupTextColor(group.color);
  return (
    <div
      className="lines-tab-group"
      role="group"
      aria-label={group.name}
      data-key={group.id}
      data-group
      data-first={first || undefined}
      data-open={open || undefined}
      data-bare={shown === 0 || undefined}
      data-drag={held || undefined}
      data-hued={text ? true : undefined}
      style={
        {
          '--n': shown,
          ...(text ? { '--group-hue': `var(--mantine-color-${group.color}-6)`, '--group-text': text } : {}),
        } as CSSProperties
      }
    >
      <button
        type="button"
        className="lines-tab-group-label"
        data-key={labelKey(group.id)}
        aria-expanded={!folded}
        onPointerDown={onPress}
        onMouseDown={keepFocus}
        onClick={onFold}
        onKeyDown={onNudge}
        onContextMenu={onMenu}
      >
        <span className="lines-tab-group-title">
          <span className="lines-tab-group-name">{group.name}</span>
          {project && <span className="lines-tab-meta">{project}</span>}
        </span>
        {hidden.count > 0 && (
          <span className="lines-tab-group-count">{shown ? `+${hidden.count}` : hidden.count}</span>
        )}
        {urgent && (
          <span
            className="status-dot"
            data-pulse
            title={urgent.label}
            style={
              {
                '--status-dot-color': `var(--mantine-color-${urgent.color}-6)`,
                '--status-pulse-color': `var(--mantine-color-${urgent.color}-5)`,
              } as CSSProperties
            }
          />
        )}
      </button>
      {children}
    </div>
  );
}

/**
 * The menu of a group's name. Stays mounted once it closes, for the delete confirmation
 * and the name field. A group of another machine can only be closed here: its sidebar,
 * where it belongs, is not on screen. One of the strip only is the user's to change
 * whatever is.
 */
export function TabGroupMenu({
  group,
  ...menu
}: {
  group: TabGroup;
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
}) {
  const closeTabGroup = useStore((s) => s.closeTabGroup);
  const mayManage = useCan('manageSessions');
  const tabsOnly = group.groupKey === TAB_GROUPS_KEY;
  const [here, count] = useStore(
    useShallow((s) => tabsOnly ? [canEditTabGroups(s), s.sessionTabs.filter((t) => tabGroupOf(s, t)?.id === group.id).length] : [
      !!sidebarLayout(s).sessionGroups[group.groupKey]?.some((g) => g.id === group.id),
      Object.values(s.sessions).filter((x) => x.groupId === group.id && !x.archived && !isUnstarted(x)).length,
    ]),
  );
  const { items, confirmDialog, rename } = useGroupMenu({
    group,
    groupKey: group.groupKey,
    count,
    canEdit: here && (tabsOnly || mayManage),
    tabsOnly,
    onCloseTabs: () => closeTabGroup(group.id),
  });
  return (
    <>
      <MenuAt {...menu}>{items}</MenuAt>
      <GroupNamePopover {...rename} initial={group.name} submitLabel="Rename" position="bottom-start">
        <div style={anchorAt(menu.at)} />
      </GroupNamePopover>
      {confirmDialog}
    </>
  );
}
