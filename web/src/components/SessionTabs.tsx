import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { ActionIcon, Box, CloseButton, Loader, Menu, Stack, Text, Tooltip } from '@mantine/core';
import { useShallow } from 'zustand/react/shallow';
import { IconFile, IconPlus, IconX } from '@tabler/icons-react';
import type { SessionMeta, SessionTabRef } from '@lines/shared';
import {
  canEditTabGroups,
  drawnTabs,
  groupsForTab,
  groupsLocally,
  movesTabOnly,
  sessionGroupKey,
  TAB_GROUPS_KEY,
  tabGroupOf,
  useStore,
  visibleTabId,
  type TabGroup,
} from '../store';
import {
  formatAgo,
  formatDuration,
  readsWorkflowFinished,
  sessionActivityAt,
  sessionRowMeta,
  sessionStatusDetail,
} from '../lib/format';
import { useCan } from '../lib/can';
import { sessionActions } from '../lib/sessionActions';
import { isAssetTab, isSessionTab, tabFile } from '../lib/sessionTabs';
import { groupTabsShown, tabUnits, type TabRights } from '../lib/tabGroups';
import { useAssetsEnabled, useGenStore } from '../lib/gen';
import { LibraryTabMenuItems, LibraryTabRename, libraryTabParts, runningJobs } from './assets/shared';
import { useTakeAsset } from './assets/LibraryPane';
import { newSessionHotkey } from '../lib/platform';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { keepFocus, useTabDrag } from '../lib/useTabDrag';
import { InlineSessionName } from './InlineSessionName';
import { GroupNamePopover } from './SessionGroupSection';
import { MoveToGroupItem, useSessionMenu, type TabGrouping } from './SessionMenu';
import { anchorAt, MenuAt, TabGroupMenu, TabGroupSheet, type MenuPoint } from './TabGroup';

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a status tooltip adds under the label: the tool waited on, the error, the step. */
function statusDetail(session: SessionMeta): string | null {
  return sessionStatusDetail(session, { finished: readsWorkflowFinished(session) });
}

/**
 * The tooltip's time: how long a running turn has run, how long a session has
 * waited on the user, or how long ago it last moved.
 */
function timing(session: SessionMeta, actionable: boolean, now = Date.now()): string {
  if (session.status === 'running' && session.turnStartedAt) return formatDuration(now - session.turnStartedAt);
  const ago = formatAgo(sessionActivityAt(session), now);
  // Past four weeks `formatAgo` gives a date, which takes "since", not "ago".
  const isDate = ago.includes(' ');
  if (actionable) return isDate ? `waiting since ${ago}` : ago === 'now' ? 'waiting' : `waiting ${ago}`;
  return isDate ? ago : ago === 'now' ? 'just now' : `${ago} ago`;
}

/** A tab's right-click menu, at the cursor. `children` are the session's own actions. */
function TabMenuAt({
  onCloseTab,
  children,
  ...menu
}: {
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
  onCloseTab: () => void;
  children?: ReactNode;
}) {
  return (
    <MenuAt {...menu}>
      <Menu.Item leftSection={<IconX size={15} />} onClick={onCloseTab}>
        Close tab
      </Menu.Item>
      {children}
    </MenuAt>
  );
}

/** Takes a tab to a group, or out of one (null): its session with it, or the tab alone (see `movesTabOnly`). */
function regroupTab(id: string, group: string | null, ids?: string[]): boolean {
  const state = useStore.getState();
  const tab = state.sessionTabs.find((t) => t.id === id);
  return tab && movesTabOnly(state, tab, group) ? state.placeTab(id, group, ids) : state.moveSessionToGroup(id, group, ids);
}

/** What a tab's "Move to group" offers. */
function useTabGrouping(tab: SessionTabRef): TabGrouping {
  const groups = useStore(useShallow((s) => groupsForTab(s, tab)));
  const current = useStore((s) => tabGroupOf(s, tab)?.id ?? null);
  const tabOnly = useStore((s) => groupsLocally(s, tab));
  const leavesAlone = useStore((s) => movesTabOnly(s, tab, null));
  // A group made for a session that moves is its project's; for a tab alone, the strip's.
  const groupKey = useStore((s) => {
    const session: SessionMeta | undefined = s.sessions[tab.id];
    return tabOnly || !session ? TAB_GROUPS_KEY : (sessionGroupKey(s, session) ?? TAB_GROUPS_KEY);
  });
  const mayCreate = useStore((s) => groupKey !== TAB_GROUPS_KEY || canEditTabGroups(s));
  return {
    groups,
    current,
    tabOnly,
    leaveLabel: leavesAlone ? 'No group' : 'Active',
    createDisabled: !mayCreate,
    onMove: (group) => regroupTab(tab.id, group),
    onCreate: (name) => {
      if (mayCreate) regroupTab(tab.id, useStore.getState().createGroup(groupKey, name));
    },
  };
}

/** The menu of a tab whose session is not known here, as its machine is off: only the tab itself can be moved. */
function UnknownSessionTabMenu({
  tab,
  ...menu
}: {
  tab: SessionTabRef;
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
  onCloseTab: () => void;
}) {
  const { tabOnly, onCreate, ...grouping } = useTabGrouping(tab);
  const [naming, setNaming] = useState(false);
  return (
    <>
      <TabMenuAt {...menu}>
        {tabOnly && (
          <MoveToGroupItem {...grouping} onNew={() => setNaming(true)} />
        )}
      </TabMenuAt>
      <GroupNamePopover
        opened={naming}
        onClose={() => setNaming(false)}
        onSubmit={onCreate}
        submitLabel="Create"
        position="bottom-start"
      >
        <div style={anchorAt(menu.at)} />
      </GroupNamePopover>
    </>
  );
}

/**
 * The menu of a tab whose session is known: the same actions as its sidebar row.
 * Stays mounted once the menu closes, for the delete confirmation and the group name.
 */
function SessionTabMenu({
  tab,
  session,
  unreachable,
  onRename,
  ...menu
}: {
  tab: SessionTabRef;
  session: SessionMeta;
  unreachable: boolean;
  onRename: () => void;
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
  onCloseTab: () => void;
}) {
  const requestSessionExit = useStore((s) => s.requestSessionExit);
  const groupKey = useStore((s) => sessionGroupKey(s, session));
  const tabGrouping = useTabGrouping(tab);
  const { items, confirmDialog, groupNaming } = useSessionMenu({
    session,
    groupKey,
    tabGrouping,
    unreachable,
    onRename,
    onLeave: (id) => requestSessionExit(id, 'leave'),
    onFinish: (id) => requestSessionExit(id, 'finish'),
  });
  return (
    <>
      <TabMenuAt {...menu}>{items}</TabMenuAt>
      <GroupNamePopover {...groupNaming} position="bottom-start">
        <div style={anchorAt(menu.at)} />
      </GroupNamePopover>
      {confirmDialog}
    </>
  );
}

/**
 * One tab per session the user chose to keep open, from any project on any
 * machine — the desktop shell's header. The active tab is the selected session
 * (the URL's `/session/:id`) and opens into the session card below it.
 *
 * Status is the dot alone. Resting on a tab opens a card pointing at that dot:
 * the full name (a tab's width cuts it short), where it runs, what the dot
 * means and what the session is waiting on. A tab whose machine is unreachable
 * stays, drawn from the labels it last had and marked offline.
 *
 * The open tabs of one sidebar group stand together in a sheet with its name
 * (TabGroup.tsx). New tabs (the "+", a sidebar pick, ⌘-click) open after the ones of
 * their group, else at the end. Dragging a tab, or a group by its name, reorders the
 * strip, and the order syncs like the tabs do; a tab dragged into a group or out of one
 * takes its session along (useTabDrag.ts). Alt+←/→ does the same for the focused one.
 * A session of a shared machine, or of one not on screen, stays as it is: only its tab
 * moves, to any of the user's groups (`movesTabOnly`), and that machine is not told.
 *
 * Right-clicking a session's tab opens that session's actions, without
 * activating the tab; a group's name has the group's.
 */

/** How long the pointer rests on a tab before its card opens. */
const TAB_CARD_DELAY_MS = 400;
export function SessionTabs() {
  const allTabs = useStore((s) => s.sessionTabs);
  // Folders and assets of the library are tabs too, for a user who has it.
  const assetsEnabled = useAssetsEnabled();
  const going = useGenStore((s) => runningJobs(s.jobs).length);
  const assets = useGenStore((s) => s.assets);
  const folders = useGenStore((s) => s.folders);
  const tags = useGenStore((s) => s.tags);
  const takeAsset = useTakeAsset();
  const tabs = useMemo(() => drawnTabs(allTabs, assetsEnabled), [allTabs, assetsEnabled]);
  const dirtyFiles = useStore((s) => s.dirtyFiles);
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const { projectLabelOf, machineNameOf, showMachine, offlineOf } = useSessionTabLabels();
  const activateSessionTab = useStore((s) => s.activateSessionTab);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  const arrangeSessionTabs = useStore((s) => s.arrangeSessionTabs);
  const foldedTabGroups = useStore((s) => s.foldedTabGroups);
  const toggleTabGroup = useStore((s) => s.toggleTabGroup);
  const mayManage = useCan('manageSessions');
  const pinSessionTab = useStore((s) => s.pinSessionTab);
  const requestNewSession = useStore((s) => s.requestNewSession);
  const canCreate = useStore((s) => s.activeProject !== null);

  // The tab whose card is open. Driven by hovering the whole tab, but the card
  // is anchored on the status dot, so its arrow points at the dot rather than
  // at the tab's left edge.
  const [cardFor, setCardFor] = useState<string | null>(null);
  const cardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openCardSoon = (id: string) => {
    if (cardTimer.current) clearTimeout(cardTimer.current);
    cardTimer.current = setTimeout(() => setCardFor(id), TAB_CARD_DELAY_MS);
  };
  const closeCard = () => {
    if (cardTimer.current) clearTimeout(cardTimer.current);
    cardTimer.current = null;
    setCardFor(null);
  };
  useEffect(
    () => () => {
      if (cardTimer.current) clearTimeout(cardTimer.current);
    },
    [],
  );

  // The tab last right-clicked. Kept once its menu closes (`menuOpen`), for what
  // the menu opened: the delete confirmation, the group name.
  const [menu, setMenu] = useState<({ id: string } & MenuPoint) | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTab = menu ? tabs.find((t) => t.id === menu.id) : undefined;
  const openMenu = (id: string) => (e: ReactMouseEvent) => {
    // Also what keeps the desktop app's native menu away.
    e.preventDefault();
    closeCard();
    setMenu({ id, x: e.clientX, y: e.clientY });
    setMenuOpen(true);
  };
  const [renaming, setRenaming] = useState<string | null>(null);

  const hotkey = newSessionHotkey();
  // The active tab: the file, folder or asset showing, else the selected session's.
  const activeTabId = useStore(visibleTabId);

  // Past the narrowest tab width the strip scrolls sideways. A plain mouse
  // wheel only scrolls vertically, so its turn is mapped onto the strip; a
  // trackpad's sideways swipe already scrolls it.
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // The group each tab is in, in the tabs' order. The same objects until one changes.
  const groupOfTab = useStore(useShallow((s) => tabs.map((tab) => tabGroupOf(s, tab))));
  const { own, groups } = useMemo(() => {
    const byTab = new Map(tabs.map((tab, i) => [tab.id, groupOfTab[i]]));
    return {
      own: tabUnits(tabs, (tab) => byTab.get(tab.id)?.id),
      groups: new Map(groupOfTab.flatMap((g): [string, TabGroup][] => (g ? [[g.id, g]] : []))),
    };
  }, [tabs, groupOfTab]);

  /** A session's tab goes between the groups there are for it (`groupsForTab`); no other tab crosses a group's edge. */
  const rightsOf = (id: string): TabRights | null => {
    if (groups.has(id)) return null;
    const state = useStore.getState();
    const tab = tabs.find((t) => t.id === id);
    if (!tab || !isSessionTab(tab)) return { mayLeave: false, mayEnter: () => false };
    const local = groupsLocally(state, tab);
    const session: SessionMeta | undefined = sessions[id];
    const free = session
      ? sessionActions(session, {
          mayManage,
          mayDelete: false,
          hasGroupKey: !!sessionGroupKey(state, session),
          unreachable: offlineOf(tab),
          groupsLocally: local,
        }).canGroup
      : local;
    const open = new Set(free ? groupsForTab(state, tab).map((g) => g.id) : []);
    return { mayLeave: free, mayEnter: (group) => open.has(group) };
  };

  const drag = useTabDrag({
    strip: scrollRef,
    units: own,
    folded: foldedTabGroups,
    rightsOf,
    onLift: closeCard,
    onDrop: (ids, id, group) => {
      if (group !== undefined) return regroupTab(id, group, ids);
      arrangeSessionTabs(ids, id);
      return true;
    },
  });
  const dragging = drag.held !== null;
  const menuGroup = menu ? groups.get(menu.id) : undefined;
  /** Alt+←/→ on a tab or a group's name moves it; Enter and Space are a click. */
  const onKeyDown = (id: string) => (e: ReactKeyboardEvent) => {
    // Not what is typed in a name inside it.
    if (e.target !== e.currentTarget) return;
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      drag.nudge(id, e.key === 'ArrowLeft' ? -1 : 1);
    } else if ((e.key === 'Enter' || e.key === ' ') && e.currentTarget.tagName !== 'BUTTON') {
      e.preventDefault();
      activateSessionTab(id);
    }
  };
  // Which ends have tabs scrolled out of sight: each one draws a shadow there.
  const [more, setMore] = useState({ left: false, right: false });
  const measureMore = () => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    // By where the last one stands, not `scrollWidth`: that counts a tab still sliding to its place.
    const last = el.lastElementChild as HTMLElement | null;
    const right = !!last && el.scrollLeft + el.clientWidth < last.offsetLeft + last.offsetWidth - 1;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', measureMore, { passive: true });
    // The window resizing, or the projects panel folding, changes what fits.
    const resize = new ResizeObserver(measureMore);
    resize.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', measureMore);
      resize.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Opening or closing a tab, or folding a group, changes the content width without
  // resizing the strip.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(measureMore, [drag.units, foldedTabGroups, activeTabId]);
  // The active tab is always in view: a newly opened tab lands at the end of
  // the strip, and one picked from the sidebar, or moved to another group, may be
  // scrolled out of sight.
  const activeGroup = groupOfTab[tabs.findIndex((t) => t.id === activeTabId)]?.id;
  useEffect(() => {
    const active = scrollRef.current?.querySelector<HTMLElement>('.lines-tab[data-active]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId, activeGroup, tabs.length]);

  /** One tab; `named` in a group's sheet, whose name says the project for it. */
  const drawTab = (id: string, first: boolean, named: boolean) => {
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return null;
    const file = tabFile(tab);
    const active = tab.id === activeTabId;
    const lib = isAssetTab(tab) ? libraryTabParts(tab.id, tab.name, assets, folders, tags, going) : null;
    const session = file || lib ? undefined : sessions[tab.id];
    const offline = offlineOf(tab);
    const deviceId = sessionMachine[tab.id] ?? tab.deviceId;
    const machineName = lib ? null : machineNameOf(deviceId);
    const name = lib ? lib.name : file ? (file.split('/').pop() ?? file) : (session?.name ?? tab.name ?? 'Session');
    const project = session ? projectLabelOf(session) : (tab.project ?? '');
    const dirty = !!file && !!dirtyFiles[file];
    const meta = lib ? lib.meta : [project, showMachine ? machineName : null, offline ? 'offline' : null]
      .filter(Boolean)
      .join(' · ');
    const status = session ? sessionRowMeta(session) : null;
    const onAux = (e: ReactMouseEvent) => {
      // Middle-click closes, as in a browser.
      if (e.button === 1) {
        e.preventDefault();
        closeSessionTab(tab.id);
      }
    };
    // Every tab the same width and height, active or not, with a gap between
    // them (no hairlines); hover shows the active tab's shape, lighter.
    // A fixed width cuts long names short, so resting anywhere on a tab
    // opens one card with the whole name, where it is and how it is doing,
    // pointing at the status dot.
    return (
      <Box
        key={tab.id}
        data-key={tab.id}
        className="lines-tab"
        role="tab"
        tabIndex={0}
        aria-selected={active}
        data-active={active || undefined}
        data-first={first || undefined}
        data-offline={offline || undefined}
        data-drag={drag.held === tab.id || undefined}
        data-preview={tab.preview || undefined}
        onPointerDown={drag.onPointerDown(tab.id)}
        onKeyDown={onKeyDown(tab.id)}
        onClick={() => drag.clicked() && activateSessionTab(tab.id)}
        onDoubleClick={() => pinSessionTab(tab.id)}
        onAuxClick={onAux}
        onContextMenu={(e) => {
          // The name input keeps the text field's own menu.
          if (file || renaming === tab.id) return;
          openMenu(tab.id)(e);
        }}
        onMouseEnter={() => {
          if (!dragging && !menuOpen && renaming !== tab.id) openCardSoon(tab.id);
        }}
        onMouseLeave={closeCard}
        onMouseDown={(e) => {
          // A press is a choice made: the card has nothing more to add.
          closeCard();
          keepFocus(e);
        }}
      >
        <Tooltip
          opened={cardFor === tab.id && !dragging && !menuOpen && renaming !== tab.id}
          withArrow
          arrowPosition="center"
          multiline
          maw={340}
          position="bottom-start"
          label={
            lib ? lib.card : <Stack gap={3}>
              <Text size="sm" fw={600} lh={1.3} style={{ overflowWrap: 'anywhere' }}>
                {name}
              </Text>
              {meta && (
                <Text size="xs" c="dimmed">
                  {meta}
                </Text>
              )}
              {file ? (
                <Text size="xs" ff="monospace" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  {file}
                </Text>
              ) : null}
              {(file ? offline || dirty : true) && (
                <Text size="xs" fw={600} c={file ? (offline ? undefined : 'yellow.4') : status ? `${status.color}.4` : undefined} mt={2}>
                  {offline
                    ? 'Unreachable — its machine is offline'
                    : file
                      ? 'Unsaved changes'
                      : status
                        ? capitalize(status.label)
                        : ''}
                </Text>
              )}
              {session && statusDetail(session) && (
                <Text size="xs" ff="monospace" c="dimmed" lineClamp={3}>
                  {statusDetail(session)}
                </Text>
              )}
              <Text size="xs" c="dimmed">
                {[machineName, session && !offline ? timing(session, !!status?.actionable) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </Stack>
          }
        >
          <Box
            style={{ width: 14, height: 14, flex: '0 0 14px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            {lib ? (
              <span className="lines-gen-tab-icon">{lib.icon}</span>
            ) : file ? (
              // A file: its icon, with the unsaved dot on it while dirty.
              <Box style={{ position: 'relative', display: 'flex', color: 'var(--mantine-color-dimmed)' }}>
                <IconFile size={14} stroke={1.8} />
                {dirty && <span className="lines-tab-dirty" />}
              </Box>
            ) : session?.status === 'running' && !offline ? (
              <Loader size={10} />
            ) : (
              <span
                className="status-dot"
                data-pulse={(!offline && status?.actionable) || undefined}
                style={
                  {
                    '--status-dot-color': offline
                      ? 'var(--mantine-color-gray-6)'
                      : `var(--mantine-color-${status?.color ?? 'gray'}-6)`,
                    '--status-pulse-color': `var(--mantine-color-${status?.color ?? 'gray'}-5)`,
                  } as CSSProperties
                }
              />
            )}
          </Box>
        </Tooltip>
        <Box className="lines-tab-text">
          {session && renaming === tab.id ? (
            <span className="lines-tab-name lines-tab-rename">
              <InlineSessionName
                sessionId={session.id}
                name={session.name}
                fw={500}
                size="xs"
                onDone={() => setRenaming(null)}
              />
            </span>
          ) : lib && renaming === tab.id ? (
            <LibraryTabRename tabId={tab.id} name={name} onDone={() => setRenaming(null)} />
          ) : (
            <span className="lines-tab-name">{name}</span>
          )}
          {meta && !named && <span className="lines-tab-meta">{meta}</span>}
        </Box>
        <CloseButton
          className="lines-tab-close"
          size={16}
          aria-label={`Close ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            closeSessionTab(tab.id);
          }}
        />
      </Box>
    );
  };

  return (
    <Box className="lines-tabstrip">
      {/* Drag a tab or a group's name sideways to move it; the others slide aside as it
          passes. A press that does not move is still a click. */}
      <Box
        className="lines-tabs-scroll"
        data-more-left={more.left || undefined}
        data-more-right={more.right || undefined}
      >
        <Box
          className="lines-tabs"
          role="tablist"
          aria-label="Open sessions"
          ref={scrollRef}
          data-dragging={dragging || undefined}
        >
          {drag.units.map((unit, i) => {
            const group = unit.kind === 'group' ? groups.get(unit.id) : undefined;
            if (unit.kind === 'tab') return drawTab(unit.id, i === 0, false);
            if (!group) return unit.tabs.map((id) => drawTab(id, false, false));
            const folded = foldedTabGroups.includes(group.id);
            const shown = groupTabsShown(unit.tabs, folded, activeTabId);
            const hidden = unit.tabs.filter((id) => !shown.includes(id));
            const projects = new Set(
              unit.tabs
                .map((id) => (sessions[id] ? projectLabelOf(sessions[id]) : tabs.find((t) => t.id === id)?.project))
                .filter(Boolean),
            );
            // Of several projects, each tab says its own.
            const oneProject = projects.size <= 1;
            return (
              <TabGroupSheet
                key={group.id}
                group={group}
                project={(oneProject && [...projects][0]) || ''}
                shown={shown.length}
                hidden={{
                  count: hidden.length,
                  sessions: hidden.flatMap((id) => {
                    const tab = tabs.find((t) => t.id === id);
                    return tab && sessions[id] && !offlineOf(tab) ? [sessions[id]] : [];
                  }),
                }}
                folded={folded}
                first={i === 0}
                open={activeTabId !== null && unit.tabs.includes(activeTabId)}
                held={drag.held === group.id}
                onPress={drag.onPointerDown(group.id)}
                onFold={() => {
                  if (!drag.clicked()) return;
                  drag.slide();
                  toggleTabGroup(group.id);
                }}
                onNudge={onKeyDown(group.id)}
                onMenu={openMenu(group.id)}
              >
                {shown.map((id) => drawTab(id, false, oneProject))}
              </TabGroupSheet>
            );
          })}
        </Box>
      </Box>
      <Tooltip label={`New session (${hotkey.label})`} openDelay={300}>
        <ActionIcon
          variant="subtle"
          color="gray"
          size="md"
          mb={6}
          className="lines-tabs-add"
          aria-label="New session"
          disabled={!canCreate}
          onClick={requestNewSession}
        >
          <IconPlus size={15} />
        </ActionIcon>
      </Tooltip>
      {menu && menuGroup && (
        <TabGroupMenu
          key={menuGroup.id}
          group={menuGroup}
          at={menu}
          opened={menuOpen}
          onDismiss={() => setMenuOpen(false)}
        />
      )}
      {menu &&
        menuTab &&
        (() => {
          const session = sessions[menuTab.id];
          const props = {
            at: menu,
            opened: menuOpen,
            onDismiss: () => setMenuOpen(false),
            onCloseTab: () => closeSessionTab(menuTab.id),
          };
          return session ? (
            <SessionTabMenu
              key={menuTab.id}
              tab={menuTab}
              session={session}
              unreachable={offlineOf(menuTab)}
              onRename={() => setRenaming(menuTab.id)}
              {...props}
            />
          ) : isSessionTab(menuTab) ? (
            <UnknownSessionTabMenu key={menuTab.id} tab={menuTab} {...props} />
          ) : (
            <TabMenuAt key={menuTab.id} {...props}>
              {isAssetTab(menuTab) && <LibraryTabMenuItems tabId={menuTab.id} onUse={takeAsset} onRename={() => setRenaming(menuTab.id)} />}
            </TabMenuAt>
          );
        })()}
      {/* Plan usage and cloud sync live in the machine rail (MachineRail). */}
    </Box>
  );
}
