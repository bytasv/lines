import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ActionIcon, Box, CloseButton, Loader, Menu, Stack, Text, Tooltip } from '@mantine/core';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { IconFile, IconPlus, IconX } from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { groupKeyOf, sidebarLayout, useStore } from '../store';
import {
  formatAgo,
  formatDuration,
  isWorkflowFinished,
  sessionActivityAt,
  sessionRowMeta,
  sessionStatusDetail,
} from '../lib/format';
import { inProject } from '../lib/machines';
import { fileTabId, tabFile } from '../lib/sessionTabs';
import { newSessionHotkey } from '../lib/platform';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { InlineSessionName } from './InlineSessionName';
import { GroupNamePopover } from './SessionGroupSection';
import { useSessionMenu } from './SessionMenu';

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a status tooltip adds under the label: the tool waited on, the error, the step. */
function statusDetail(session: SessionMeta): string | null {
  return sessionStatusDetail(session, { finished: !session.completed && isWorkflowFinished(session) });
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

/** Where a tab was right-clicked. */
interface MenuPoint {
  x: number;
  y: number;
}

/** What the menu, and the group name field after it, are anchored to. */
function anchorAt({ x, y }: MenuPoint): CSSProperties {
  return { position: 'fixed', left: x, top: y, width: 0, height: 0, pointerEvents: 'none' };
}

/** A tab's right-click menu, at the cursor. `children` are the session's own actions. */
function TabMenuAt({
  at,
  opened,
  onDismiss,
  onCloseTab,
  children,
}: {
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
  onCloseTab: () => void;
  children?: ReactNode;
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
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconX size={15} />} onClick={onCloseTab}>
          Close tab
        </Menu.Item>
        {children}
      </Menu.Dropdown>
    </Menu>
  );
}

/**
 * The menu of a tab whose session is known: the same actions as its sidebar row.
 * Stays mounted once the menu closes, for the delete confirmation and the group name.
 */
function SessionTabMenu({
  session,
  unreachable,
  onRename,
  ...menu
}: {
  session: SessionMeta;
  unreachable: boolean;
  onRename: () => void;
  at: MenuPoint;
  opened: boolean;
  onDismiss: () => void;
  onCloseTab: () => void;
}) {
  const requestSessionExit = useStore((s) => s.requestSessionExit);
  // Groups belong to a project of the machine on screen (and its owner: a session
  // share has none), so another machine's session has nowhere to move here.
  const groupKey = useStore((s) => {
    if (s.access && s.access.scope !== 'machine') return null;
    if ((s.sessionMachine[session.id] ?? s.primaryDeviceId) !== s.primaryDeviceId) return null;
    const project = s.projects.find((p) => inProject(session, s.projectKeys, p));
    return project ? groupKeyOf(s.projectKeys, project.path) : null;
  });
  const groups = useStore((s) => (groupKey ? sidebarLayout(s).sessionGroups[groupKey] : undefined));
  const { items, confirmDialog, groupNaming } = useSessionMenu({
    session,
    groups,
    groupKey,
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
 * New tabs (the "+", a sidebar pick, ⌘-click) always open at the end; dragging
 * a tab sideways reorders the strip, and the order syncs like the tabs do.
 *
 * Right-clicking a session's tab opens that session's actions, without
 * activating the tab.
 */

/** How long the pointer rests on a tab before its card opens. */
const TAB_CARD_DELAY_MS = 400;
export function SessionTabs() {
  const tabs = useStore((s) => s.sessionTabs);
  const selectedSessionId = useStore((s) => s.selectedSessionId);
  const activeFileTab = useStore((s) => s.activeFileTab);
  const dirtyFiles = useStore((s) => s.dirtyFiles);
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const { projectLabelOf, machineNameOf, showMachine, offlineOf } = useSessionTabLabels();
  const activateSessionTab = useStore((s) => s.activateSessionTab);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  const moveSessionTab = useStore((s) => s.moveSessionTab);
  const pinSessionTab = useStore((s) => s.pinSessionTab);
  const [dragging, setDragging] = useState(false);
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
  const [renaming, setRenaming] = useState<string | null>(null);

  const hotkey = newSessionHotkey();
  // The active tab: the file tab showing, else the selected session's.
  const activeTabId = activeFileTab ? fileTabId(activeFileTab) : selectedSessionId;
  const firstActive = tabs.length > 0 && tabs[0].id === activeTabId;

  // Past the narrowest tab width the strip scrolls sideways. A plain mouse
  // wheel only scrolls vertically, so its turn is mapped onto the strip; a
  // trackpad's sideways swipe already scrolls it.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Which ends have tabs scrolled out of sight: each one draws a shadow there.
  const [more, setMore] = useState({ left: false, right: false });
  const measureMore = () => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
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
  // Opening or closing a tab changes the content width without resizing the strip.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(measureMore, [tabs.length]);
  // The active tab is always in view: a newly opened tab lands at the end of
  // the strip, and one picked from the sidebar may be scrolled out of sight.
  useEffect(() => {
    const active = scrollRef.current?.querySelector<HTMLElement>('.lines-tab[data-active]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId, tabs.length]);

  const onDragEnd = (result: DropResult) => {
    setDragging(false);
    if (!result.destination) return;
    moveSessionTab(result.source.index, result.destination.index);
  };

  return (
    <Box className="lines-tabstrip" data-first-tab-active={firstActive || undefined}>
      {/* Drag a tab sideways to reorder; the others slide aside as it passes.
          A press that does not move is still a click. */}
      <DragDropContext
        onBeforeCapture={() => {
          closeCard();
          setDragging(true);
        }}
        onDragEnd={onDragEnd}
      >
      <Droppable droppableId="session-tabs" direction="horizontal">
        {(drop) => (
      <Box
        className="lines-tabs-scroll"
        data-more-left={more.left || undefined}
        data-more-right={more.right || undefined}
      >
      <Box
        className="lines-tabs"
        role="tablist"
        aria-label="Open sessions"
        ref={(el: HTMLDivElement | null) => {
          drop.innerRef(el);
          scrollRef.current = el;
        }}
        {...drop.droppableProps}
        data-dragging={dragging || undefined}
      >
        {tabs.map((tab, i) => {
          const file = tabFile(tab);
          const active = tab.id === activeTabId;
          const session = file ? undefined : sessions[tab.id];
          const offline = offlineOf(tab);
          const deviceId = sessionMachine[tab.id] ?? tab.deviceId;
          const machineName = machineNameOf(deviceId);
          const name = file ? (file.split('/').pop() ?? file) : (session?.name ?? tab.name ?? 'Session');
          const project = session ? projectLabelOf(session) : (tab.project ?? '');
          const dirty = !!file && !!dirtyFiles[file];
          const meta = [project, showMachine ? machineName : null, offline ? 'offline' : null]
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
            <Draggable key={tab.id} draggableId={`tab:${tab.id}`} index={i}>
              {(drag, snapshot) => (
              <Box
                ref={drag.innerRef}
                {...drag.draggableProps}
                {...drag.dragHandleProps}
                className="lines-tab"
                role="tab"
                aria-selected={active}
                data-active={active || undefined}
                data-first={i === 0 || undefined}
                data-offline={offline || undefined}
                data-drag={snapshot.isDragging || undefined}
                data-preview={tab.preview || undefined}
                onClick={() => activateSessionTab(tab.id)}
                onDoubleClick={() => pinSessionTab(tab.id)}
                onAuxClick={onAux}
                onContextMenu={(e) => {
                  // The name input keeps the text field's own menu.
                  if (file || renaming === tab.id) return;
                  // Also what keeps the desktop app's native menu away.
                  e.preventDefault();
                  closeCard();
                  setMenu({ id: tab.id, x: e.clientX, y: e.clientY });
                  setMenuOpen(true);
                }}
                onMouseEnter={() => {
                  if (!dragging && !menuOpen && renaming !== tab.id) openCardSoon(tab.id);
                }}
                onMouseLeave={closeCard}
                onMouseDown={(e) => {
                  // A press is a choice made: the card has nothing more to add.
                  closeCard();
                  if (e.button === 1) e.preventDefault();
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
                    <Stack gap={3}>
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
                    {file ? (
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
                  ) : (
                    <span className="lines-tab-name">{name}</span>
                  )}
                  {meta && <span className="lines-tab-meta">{meta}</span>}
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
              )}
            </Draggable>
          );
        })}
        {drop.placeholder}
      </Box>
      </Box>
        )}
      </Droppable>
      </DragDropContext>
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
              session={session}
              unreachable={offlineOf(menuTab)}
              onRename={() => setRenaming(menuTab.id)}
              {...props}
            />
          ) : (
            <TabMenuAt key={menuTab.id} {...props} />
          );
        })()}
      {/* Plan usage and cloud sync live in the machine rail (MachineRail). */}
    </Box>
  );
}
