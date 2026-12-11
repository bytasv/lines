import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react';
import { ActionIcon, Box, CloseButton, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { IconFile, IconPlus } from '@tabler/icons-react';
import type { SessionMeta, SessionTabRef } from '@lines/shared';
import { useStore } from '../store';
import { useDevices } from '../lib/devices';
import {
  formatAgo,
  formatDuration,
  isWorkflowFinished,
  sessionActivityAt,
  sessionRowMeta,
  sessionStatusDetail,
} from '../lib/format';
import { inProject } from '../lib/machines';
import { SHARING_ENABLED } from '../lib/shares';
import { fileTabId, tabFile } from '../lib/sessionTabs';
import { newSessionHotkey } from '../lib/platform';

function baseName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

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
  const machines = useStore((s) => s.machines);
  const projects = useStore((s) => s.projects);
  const projectKeys = useStore((s) => s.projectKeys);
  const activateSessionTab = useStore((s) => s.activateSessionTab);
  const closeSessionTab = useStore((s) => s.closeSessionTab);
  const moveSessionTab = useStore((s) => s.moveSessionTab);
  const pinSessionTab = useStore((s) => s.pinSessionTab);
  const [dragging, setDragging] = useState(false);
  const noteSessionTabLabels = useStore((s) => s.noteSessionTabLabels);
  const requestNewSession = useStore((s) => s.requestNewSession);
  const canCreate = useStore((s) => s.activeProject !== null);
  const devices = useDevices((s) => s.devices);
  const showMachine = SHARING_ENABLED && (devices?.length ?? 0) > 1;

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

  const projectLabelOf = (session: SessionMeta): string => {
    const owner = projects.find((p) => inProject(session, projectKeys, p));
    return baseName(owner?.path ?? session.cwd);
  };
  const machineNameOf = (deviceId: string | undefined): string | null =>
    deviceId ? (devices?.find((d) => d.id === deviceId)?.name ?? null) : null;

  // Keep each tab's cached labels current, so a tab whose machine later becomes
  // unreachable is still drawn with its last name and project.
  useEffect(() => {
    for (const tab of tabs) {
      const session = sessions[tab.id];
      if (!session) continue;
      const deviceId = sessionMachine[tab.id];
      noteSessionTabLabels(tab.id, {
        name: session.name,
        project: projectLabelOf(session),
        ...(deviceId !== undefined ? { deviceId } : {}),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, sessions, sessionMachine, projects, projectKeys]);

  const offlineOf = (tab: SessionTabRef): boolean => {
    // A file tab is reachable while its machine is; there is no session to miss.
    if (tabFile(tab)) {
      const slice = tab.deviceId ? machines[tab.deviceId] : undefined;
      return !!slice && (slice.connectionStatus !== 'connected' || slice.machineOffline);
    }
    if (!sessions[tab.id]) return true;
    const deviceId = sessionMachine[tab.id] ?? tab.deviceId;
    const slice = deviceId !== undefined ? machines[deviceId] : undefined;
    return !!slice && (slice.connectionStatus !== 'connected' || slice.machineOffline);
  };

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
                onMouseEnter={() => {
                  if (!dragging) openCardSoon(tab.id);
                }}
                onMouseLeave={closeCard}
                onMouseDown={(e) => {
                  // A press is a choice made: the card has nothing more to add.
                  closeCard();
                  if (e.button === 1) e.preventDefault();
                }}
              >
                <Tooltip
                  opened={cardFor === tab.id && !dragging}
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
                  <span className="lines-tab-name">{name}</span>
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
      {/* Plan usage and cloud sync live in the machine rail (MachineRail). */}
    </Box>
  );
}
