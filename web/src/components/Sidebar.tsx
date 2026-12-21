import {
  ActionIcon,
  Avatar,
  Badge,
  Box,
  Button,
  Center,
  Divider,
  Group,
  HoverCard,
  Loader,
  Menu,
  Popover,
  ScrollArea,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAppWindow,
  IconArchive,
  IconArchiveOff,
  IconArrowsSort,
  IconBook,
  IconChevronDown,
  IconCircleCheck,
  IconCircleCheckFilled,
  IconDots,
  IconDotsVertical,
  IconEye,
  IconEyeOff,
  IconArrowDown,
  IconArrowUp,
  IconBell,
  IconBellOff,
  IconEdit,
  IconPalette,
  IconFolderPlus,
  IconFolderSymlink,
  IconPencil,
  IconGitBranch,
  IconLink,
  IconLock,
  IconPlus,
  IconRoute,
  IconSearch,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { useHotkeys, useLocalStorage } from '@mantine/hooks';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DragDropContext,
  Draggable,
  Droppable,
  type DraggableProvidedDragHandleProps,
  type DropResult,
} from '@hello-pangea/dnd';
import type {
  Project,
  ProjectSessionPrefs,
  SessionGroup,
  SessionMeta,
} from '@lines/shared';
import { findWorktree, hasEstimatedSpend, projectPaths, projectRoots, rootsForCwd } from '@lines/shared';
import type { SessionSort } from '../lib/format';
import {
  compareSessions,
  formatAgo,
  formatDuration,
  formatSpendUsd,
  isWorkflowFinished,
  projectStatusMeta,
  sessionActivityAt,
  sessionRowMeta,
  sessionStatusDetail,
  withLiveSpend,
} from '../lib/format';
import { useCan, useCanOnSession, useIsGuest, useSessionMachine } from '../lib/can';
import { ProjectAppearancePopover, ProjectChip } from './ProjectAppearance';
import { searchSessions } from '../lib/files';
import { sessionsOnMachine, uncoveredSharedSessions } from '../lib/machines';
import { useIsPhone } from '../lib/layout';
import { MOD, newSessionHotkey, overlayOpen } from '../lib/platform';
import { ConfirmModal } from './ConfirmModal';
import { SingleRunModal } from './workflow/SingleRunModal';
import { useLaunchableWorkflows } from '../lib/useLaunchableWorkflows';
import { useCreateSession, useNewSessionChoice, useSetPendingWorkflow, type CreateSessionOptions } from '../lib/useCreateSession';
import { isUnstarted } from '../lib/recentWorkflows';
import { useIdentityResolver } from '../lib/identity';
import {
  activeGroupKey,
  groupKeyOf,
  knownSessionGroups,
  prefsFor,
  projectAt,
  selectSidebarMode,
  sessionsInProject,
  sidebarLayout,
  useStore,
} from '../store';
import { send } from '../ws';
import { useDevices } from '../lib/devices';
import { InlineSessionName } from './InlineSessionName';
import { OpenProjectButton, ProjectActionsMenu } from './ProjectTabs';
import { FileSearchResults, FlagToggle } from './FileSearchPanel';
import { FileTree } from './FileTree';
import { PillSwitch } from './PillSwitch';
import { SearchPlaceholder, SessionSearchResults } from './SessionSearchResults';
import { GroupNamePopover, MUTE_TOOLTIP, SessionGroupSection } from './SessionGroupSection';

/**
 * Archived rows rendered before the "show more" step. Uncapped, a project with a
 * few hundred finished sessions paid for every one of them on the first paint and
 * on every re-render — and Archived starts expanded.
 */
const ARCHIVED_PAGE = 20;

/**
 * Collapsed sidebar sections, per browser: project group key -> collapsed group
 * ids. The reserved `ARCHIVED_SECTION` id stands for the Archived section, so
 * every project keeps its own Archived state too.
 */
const COLLAPSED_GROUPS_KEY = 'lines.collapsedGroups';
/** Project paths folded shut in the projects panel, per browser. */
const COLLAPSED_PROJECTS_KEY = 'lines.collapsedProjects';
const ARCHIVED_SECTION = 'archived';
/** The global Archived toggle `lines.collapsedGroups` replaced; migrated once. */
const LEGACY_SHOW_ARCHIVED_KEY = 'lines.showArchived';
const NO_GROUPS: SessionGroup[] = [];
/** Session drop targets: Active, `group:<id>` per user group, and `ARCHIVED_SECTION`. */
const ACTIVE_DROP = 'active';
const GROUP_DROP_PREFIX = 'group:';

/**
 * A section rows can be dragged into. `label` gives an empty (or collapsed)
 * section something to drop on, below whatever it already shows; otherwise the
 * section's own content is the target.
 */
function SessionDrop({ id, label, children }: { id: string; label?: string; children: ReactNode }) {
  return (
    <Droppable droppableId={id} type="SESSION">
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.droppableProps}
          style={{
            borderRadius: 8,
            minHeight: label ? 28 : 4,
            background: snapshot.isDraggingOver ? 'var(--mantine-color-default-hover)' : undefined,
          }}
        >
          {children}
          {label && (
            <Text size="xs" c="dimmed" ta="center" py={6}>
              {label}
            </Text>
          )}
          {provided.placeholder}
        </div>
      )}
    </Droppable>
  );
}

/** Sidebar sort menu, in menu order. `status` is the default — see `compareSessions`. */
const SORT_OPTIONS: { value: SessionSort; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'activity', label: 'Last active' },
  { value: 'created', label: 'Created' },
  { value: 'manual', label: 'Manual' },
];

/** Find-in-sessions re-queries this long after the last keystroke. */
const SESSION_SEARCH_DEBOUNCE_MS = 250;

/** A session's start in its hover card, "12 Oct 2026, 14:02": one formatter for the whole list. */
const cardDateTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** "18.4k", "1.2M": tokens as a hover card has room for them. */
function compactTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 100_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

function stop(e: { preventDefault: () => void; stopPropagation: () => void }) {
  e.preventDefault(); // don't follow the row link
  e.stopPropagation();
}

// Tooltip only useful when the name is actually clipped; measure on hover.
function useOverflow() {
  const [overflowing, setOverflowing] = useState(false);
  const check = useCallback((el: HTMLElement | null) => {
    if (el) setOverflowing(el.scrollWidth > el.clientWidth);
  }, []);
  return { overflowing, check };
}

/**
 * One sidebar row. Memoized because this list is long — a project with a few
 * hundred sessions renders a few hundred of these, each carrying ~4 Mantine
 * Tooltips — and it re-rendered in full on every selection change and on every
 * `sessions` map update, i.e. continuously through a live turn. `session` objects
 * keep their identity unless that session actually changed, so the memo holds.
 */
const SessionRow = memo(function SessionRow({
  session,
  selected,
  onSelect,
  groups,
  groupKey,
  onLeave,
  onFinish,
}: {
  session: SessionMeta;
  selected: boolean;
  /** Delete was sent for this row: if it is the open session, move to the
   *  new-session view rather than stay on it. */
  onLeave?: (sessionId: string) => void;
  /** Complete or archive was sent for this row: close its tab, landing on the
   *  previously visible tab (or the new-session view when none is left). */
  onFinish?: (sessionId: string) => void;
  /** Phone only: the sidebar is a drawer there, and it covers what was picked. */
  onSelect?: () => void;
  /** The project's sidebar groups, for "Move to group". */
  groups?: SessionGroup[];
  /** Where the project's groups are stored; absent hides "Move to group" (guests, shared rows). */
  groupKey?: string | null;
}) {
  const status = sessionRowMeta(session);
  // Settled total plus the in-flight turn's live estimate, while one runs.
  const liveSpend = useStore((s) => s.turnSpend[session.id]);
  const cost = withLiveSpend(session.totalCostUsd, liveSpend, hasEstimatedSpend(session.costByModel));
  // Archive/complete and delete need Full access on a shared machine: a guest
  // without them never gets the controls, rather than ones that answer with an error.
  // A dev bridge's read-only session (the installed app runs it) takes no actions either.
  const mayManage = useCanOnSession(session.id, 'manageSessions');
  const mayDelete = useCanOnSession(session.id, 'deleteSessions');
  const canManage = mayManage && !session.readOnly;
  const canDelete = mayDelete && !session.readOnly;
  // A read-only row's menu still lists the actions, greyed out under a line
  // saying why: hiding them made the session look like it had none, not like it
  // was locked. A guest's missing permissions still hide them, as above.
  const locked = !!session.readOnly;
  const showManage = canManage || (locked && mayManage);
  const showDelete = canDelete || (locked && mayDelete);
  const identify = useIdentityResolver();
  // Whose machine this session runs on. A left accent in a colour reserved for
  // "somebody else's machine", plus their avatar — so a shared session is never
  // mistaken for a local one sitting next to it in the same project tab.
  const remote = useSessionMachine(session.id);
  const host = remote.isRemote ? identify(remote.ownerProfile?.userId, remote.ownerProfile) : null;
  // Whose turn is running, when it is not yours. One field on the synced meta, so
  // this survives a reload and a bridge restart.
  const turnActor = session.turnActor
    ? identify(session.turnActor.userId, session.turnActor)
    : null;
  const { overflowing, check } = useOverflow();
  // The selected row scrolls into view when it becomes selected (a tab switch,
  // ⌘1–⌘9, closing onto a neighbour) or mounts selected (sidebar mode switched
  // back, group expanded). `nearest` leaves an already visible row alone, so a
  // click in the sidebar never jumps; a hidden row (closed drawer) is skipped.
  const rowRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!selected) return;
    const el = rowRef.current;
    if (!el || el.offsetParent === null) return;
    el.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  // A delete that has been sent but not echoed back. No optimistic removal: the
  // `sessionDeleted` echo stays the only thing that takes a row off the list, so a
  // delete that never lands leaves the row visible rather than silently "working".
  const [deleting, setDeleting] = useState(false);
  const setActionError = useStore((s) => s.setActionError);
  // A worktree session runs in a checkout of its own on its own branch, which the
  // row otherwise gives no sign of — the cwd isn't shown here.
  const projects = useStore((s) => s.projects);
  const worktree = findWorktree(projects, session.cwd)?.worktree;
  const deleteSession = (opts: { confirmFirst: boolean }) => {
    if (opts.confirmFirst) {
      // The app's own modal, not the native `confirm()`: a blocking dialog is
      // hostile on a phone, and this one already exists for every other
      // destructive action.
      setConfirmingDelete(true);
      return;
    }
    setActionError(null);
    if (send({ type: 'deleteSession', sessionId: session.id })) {
      setDeleting(true);
      onLeave?.(session.id);
    }
  };
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // A session with no real prompt yet is safe to delete outright; others archive first.
  const isNew = session.nameAuto === true;
  const isPhone = useIsPhone();
  // Ran its workflow to the end but not manually completed — and never allowed to
  // mask a session that still needs the user.
  const finished = !session.completed && !status.actionable && isWorkflowFinished(session);
  // Same gating as archive: an archived row shows only under Archived, so it has
  // no group to move between until it is unarchived.
  const canGroup = canManage && !session.archived && !!groupKey;
  const showGroup = showManage && !session.archived && !!groupKey;
  const createGroup = useStore((s) => s.createGroup);
  const [namingGroup, setNamingGroup] = useState(false);
  // Title swapped in place for an input (double-click on desktop, "Rename" in the
  // phone menu). Same gate as archive: Full access, not a read-only row.
  const [renaming, setRenaming] = useState(false);
  const moveToGroup = (groupId: string | null) => {
    setActionError(null);
    send({ type: 'setSessionGroup', sessionId: session.id, groupId });
  };
  const inGroup = !!groups?.some((g) => g.id === session.groupId);
  const groupItems = (
    <>
      {inGroup && (
        <Menu.Item onClick={() => moveToGroup(null)}>Active</Menu.Item>
      )}
      {groups
        ?.filter((g) => g.id !== session.groupId)
        .map((g) => (
          <Menu.Item key={g.id} onClick={() => moveToGroup(g.id)}>
            {g.name}
          </Menu.Item>
        ))}
      {(inGroup || !!groups?.length) && <Menu.Divider />}
      <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={() => setNamingGroup(true)}>
        New group…
      </Menu.Item>
    </>
  );

  const openSessionTab = useStore((s) => s.openSessionTab);
  const [menuOpen, setMenuOpen] = useState(false);
  const archivedOnly = session.archived && !session.completed;
  // Left of the name, in the status margin: what the session is doing, or how it
  // ended. Every kind drawn the same size (about 10px): the dot (index.css,
  // `.lines-row .status-dot`), the spinner, and the checks, whose 13px glyphs
  // draw a 10px circle.
  const statusIcon =
    session.completed ? (
      <IconCircleCheck size={13} color="var(--mantine-color-green-6)" />
    ) : archivedOnly ? (
      // Archived without being completed reads apart from a completed one.
      <IconArchive size={13} color="var(--mantine-color-dimmed)" />
    ) : session.status === 'running' ? (
      <Loader size={10} />
    ) : finished ? (
      // Filled check: same "done" green as the manual-completed outline check,
      // inverted fill so the two read apart.
      <IconCircleCheckFilled size={13} color="var(--mantine-color-green-6)" />
    ) : (
      // `running` renders a Loader above, so only non-running statuses reach
      // here — `actionable` is the whole pulse rule.
      <span
        className="status-dot"
        data-pulse={status.actionable ? true : undefined}
        style={
          {
            '--status-dot-color': `var(--mantine-color-${status.color}-6)`,
            '--status-pulse-color': `var(--mantine-color-${status.color}-5)`,
          } as CSSProperties
        }
      />
    );
  // The second line: the status in words, plus what it is waiting on.
  const statusWords = session.archived
    ? session.completed
      ? 'Completed'
      : 'Archived'
    : finished
      ? 'Workflow finished'
      : status.label.charAt(0).toUpperCase() + status.label.slice(1);
  const statusColor =
    session.archived || status.color === 'gray' ? 'dimmed' : finished ? 'green.6' : `${status.color}.6`;
  const statusDetail = sessionStatusDetail(session, {
    finished,
    actorName: turnActor && !turnActor.self ? turnActor.name : null,
  });
  const canMenu = !renaming && (showManage || showDelete || !isPhone);
  // The model's own label, as the composer's picker shows it.
  const modelName = useStore((s) => s.models.find((m) => m.id === session.model)?.label) ?? session.model;

  const row = (
    <UnstyledButton
      ref={rowRef}
      component={Link}
      to={`/session/${session.id}`}
      onClick={(e: ReactMouseEvent) => {
        // ⌘-click opens a background tab, as a browser does with a link —
        // instead of the browser's own new window. Not on a phone.
        if (!isPhone && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          openSessionTab(session.id);
          return;
        }
        onSelect?.();
      }}
      className="lines-row"
      data-selected={selected || undefined}
      data-menu-open={menuOpen || undefined}
      style={
        host
          ? // Somebody else's machine: a left accent in the colour reserved for it.
            { boxShadow: 'inset 2px 0 0 var(--mantine-color-grape-5)' }
          : undefined
      }
    >
      <Center w={16} h={18} style={{ flex: '0 0 16px' }}>
        {statusIcon}
      </Center>
      {/* On a phone the ⋯ is always there, so the text keeps clear of it. */}
      <Box style={{ flex: 1, minWidth: 0, paddingRight: isPhone && canMenu ? 32 : 0 }}>
          <Group gap={5} wrap="nowrap" h={18}>
            {/* Whose machine this runs on, when it is not yours. */}
            {host && (
              <Tooltip label={`Runs on ${host.name}’s machine`} openDelay={300} withArrow>
                <Avatar
                  src={host.imageUrl ?? undefined}
                  size={14}
                  radius="xl"
                  color={host.color}
                  variant="filled"
                  style={{ flexShrink: 0 }}
                >
                  <Text size="8px" fw={700}>
                    {host.initials}
                  </Text>
                </Avatar>
              </Tooltip>
            )}
            {turnActor && !turnActor.self && (
              <Tooltip label={`${turnActor.name} is running this turn`} openDelay={300} withArrow>
                <Avatar
                  src={turnActor.imageUrl ?? undefined}
                  size={14}
                  radius="xl"
                  color={turnActor.color}
                  variant="filled"
                  style={{ flexShrink: 0 }}
                >
                  <Text size="8px" fw={700}>
                    {turnActor.initials}
                  </Text>
                </Avatar>
              </Tooltip>
            )}
            {session.readOnly && (
              <Tooltip label="Read-only: runs in the installed Lines app" openDelay={300} withArrow>
                <Center w={13} h={13} c="orange.6" style={{ flex: '0 0 13px' }}>
                  <IconLock size={12} />
                </Center>
              </Tooltip>
            )}
            {worktree && (
              // Left of the name, in its own fixed slot so the names of worktree and
              // non-worktree rows still line up. Center handles both axes.
              <Tooltip label={`Worktree — ${worktree.branch ?? 'detached'}`} openDelay={400} withArrow>
                <Center w={13} h={13} c="dimmed" style={{ flex: '0 0 13px' }}>
                  <IconGitBranch size={12} />
                </Center>
              </Tooltip>
            )}
            {renaming ? (
              <InlineSessionName
                sessionId={session.id}
                name={session.name}
                fw={500}
                onDone={() => setRenaming(false)}
              />
            ) : (
              <Tooltip
                label={session.name}
                // A desktop row has its hover card, which leads with the full name.
                disabled={!overflowing || !isPhone}
                openDelay={400}
                withArrow
                multiline
                maw={280}
              >
                <Text
                  fz={13}
                  lh="18px"
                  fw={selected ? 500 : 400}
                  truncate
                  style={{ flex: 1, minWidth: 0 }}
                  ref={check}
                  onMouseEnter={(e) => check(e.currentTarget)}
                  onDoubleClick={
                    canManage && !isPhone
                      ? (e) => {
                          stop(e);
                          setRenaming(true);
                        }
                      : undefined
                  }
                >
                  {session.name}
                </Text>
              </Tooltip>
            )}
            {/* Under the ⋮ when hovered, which floats over it rather than pushing
                the name. A phone shows the ⋯ there instead. */}
            {!isPhone && !renaming && (
              <Text className="lines-row-time" fz={10} c="dimmed" style={{ flex: '0 0 auto' }}>
                {formatAgo(sessionActivityAt(session))}
              </Text>
            )}
          </Group>
          {/* One line on a desktop: the status and the details are in the
              hover card. A phone has no hover, so it keeps the status here. */}
          {isPhone && (
            <Group className="lines-row-status" gap={4} wrap="nowrap" h={13} mt={1}>
              <Text fz={10.5} lh="13px" c={statusColor} style={{ flex: '0 0 auto', whiteSpace: 'nowrap' }}>
                {statusWords}
              </Text>
              {statusDetail && (
                <Text fz={10.5} lh="13px" c="dimmed" truncate style={{ minWidth: 0 }}>
                  · {statusDetail}
                </Text>
              )}
            </Group>
          )}
      </Box>
        <GroupNamePopover
          opened={namingGroup}
          onClose={() => setNamingGroup(false)}
          submitLabel="Create"
          onSubmit={(name) => groupKey && moveToGroup(createGroup(groupKey, name))}
        >
          <Box className="lines-row-kebab" onClick={stop}>
            {/* Hidden while renaming, so a stray click beside the input cannot archive. */}
            {canMenu && (
              // No focus return: it would land on the ⋮ button after "Rename" and
              // blur (so commit) the input that just took focus.
              <Menu withinPortal position="bottom-end" returnFocus={false} onChange={setMenuOpen} width={230}>
                <Menu.Target>
                  <ActionIcon
                    variant={menuOpen ? 'light' : 'subtle'}
                    color="gray"
                    size={isPhone ? 'md' : 'sm'}
                    aria-label={`Actions for ${session.name}`}
                    onClick={stop}
                  >
                    {isPhone ? <IconDots size={18} /> : <IconDotsVertical size={14} />}
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown onClick={stop}>
                  {!isPhone && (
                    <Menu.Item
                      leftSection={<IconAppWindow size={15} />}
                      rightSection={
                        <Text size="xs" c="dimmed">
                          {MOD}-click
                        </Text>
                      }
                      onClick={() => openSessionTab(session.id)}
                    >
                      Open in new tab
                    </Menu.Item>
                  )}
                  {locked && (showManage || showDelete) && (
                    <>
                      {!isPhone && <Menu.Divider />}
                      <Menu.Label>
                        <Group gap={6} wrap="nowrap">
                          <IconLock size={12} style={{ flex: '0 0 auto' }} />
                          Read-only: runs in the installed Lines app
                        </Group>
                      </Menu.Label>
                    </>
                  )}
                  {showManage && (
                    <Menu.Item
                      disabled={locked}
                      leftSection={<IconPencil size={15} />}
                      rightSection={
                        isPhone ? undefined : (
                          <Text size="xs" c="dimmed">
                            Double-click
                          </Text>
                        )
                      }
                      onClick={() => setRenaming(true)}
                    >
                      Rename
                    </Menu.Item>
                  )}
                  {canGroup ? (
                    <Menu.Sub>
                      <Menu.Sub.Target>
                        <Menu.Sub.Item leftSection={<IconFolderSymlink size={15} />}>Move to group</Menu.Sub.Item>
                      </Menu.Sub.Target>
                      <Menu.Sub.Dropdown onClick={stop}>{groupItems}</Menu.Sub.Dropdown>
                    </Menu.Sub>
                  ) : (
                    // Locked: the same row, greyed, with no submenu to open.
                    showGroup && (
                      <Menu.Item disabled leftSection={<IconFolderSymlink size={15} />}>
                        Move to group
                      </Menu.Item>
                    )
                  )}
                  {(showManage || showDelete) && <Menu.Divider />}
                  {session.archived ? (
                    <>
                      {showManage && (
                        <Menu.Item
                          disabled={locked}
                          leftSection={<IconArchiveOff size={15} />}
                          onClick={() =>
                            send({
                              type: 'unarchiveSession',
                              sessionId: session.id,
                            })
                          }
                        >
                          Unarchive
                        </Menu.Item>
                      )}
                      {showDelete && (
                        <Menu.Item
                          color="red"
                          disabled={locked || deleting}
                          leftSection={<IconTrash size={15} />}
                          onClick={() => deleteSession({ confirmFirst: true })}
                        >
                          Delete…
                        </Menu.Item>
                      )}
                    </>
                  ) : isNew ? (
                    showDelete && (
                      // No confirm: a session with no real prompt yet has nothing to lose.
                      <Menu.Item
                        color="red"
                        disabled={locked || deleting}
                        leftSection={<IconTrash size={15} />}
                        onClick={() => deleteSession({ confirmFirst: false })}
                      >
                        Delete
                      </Menu.Item>
                    )
                  ) : (
                    showManage && (
                      <>
                        <Menu.Item
                          disabled={locked}
                          leftSection={<IconCircleCheck size={15} />}
                          onClick={() => {
                            send({ type: 'completeSession', sessionId: session.id });
                            onFinish?.(session.id);
                          }}
                        >
                          Mark completed
                        </Menu.Item>
                        <Menu.Item
                          disabled={locked}
                          leftSection={<IconArchive size={15} />}
                          onClick={() => {
                            send({ type: 'archiveSession', sessionId: session.id });
                            onFinish?.(session.id);
                          }}
                        >
                          Archive
                        </Menu.Item>
                      </>
                    )
                  )}
                </Menu.Dropdown>
              </Menu>
            )}
          </Box>
        </GroupNamePopover>
      <ConfirmModal
        opened={confirmingDelete}
        title="Delete session"
        message={`Delete session “${session.name}”? Its transcript goes with it.`}
        confirmLabel="Delete"
        confirmColor="red"
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => {
          setConfirmingDelete(false);
          deleteSession({ confirmFirst: false });
        }}
      />
    </UnstyledButton>
  );

  if (isPhone) return row;

  // The row's details, beside it: out past the panel's edge, its arrow on the
  // row's middle and its title on the row's own line. Not while renaming or
  // with the row's menu open, where it would sit over what is being done.
  return (
    <HoverCard
      position="right-start"
      offset={{ mainAxis: 14, crossAxis: -6 }}
      openDelay={300}
      closeDelay={60}
      withArrow
      arrowPosition="side"
      arrowOffset={15}
      arrowSize={10}
      width={280}
      shadow="md"
      disabled={renaming || menuOpen}
      withinPortal
    >
      <HoverCard.Target>{row}</HoverCard.Target>
      <HoverCard.Dropdown p="9px 12px 10px" onClick={stop}>
        <Stack gap={7}>
          <Text fz={13} fw={600} lh="18px" c="var(--mantine-color-text)" style={{ overflowWrap: 'anywhere' }}>
            {session.name}
          </Text>
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <Text fz={11.5} lh="15px" c={statusColor} style={{ flex: '0 0 auto', whiteSpace: 'nowrap' }}>
              {statusWords}
            </Text>
            {statusDetail && (
              <Text fz={11.5} lh="15px" c="dimmed" truncate style={{ minWidth: 0 }}>
                · {statusDetail}
              </Text>
            )}
          </Group>
          <Box
            pt={7}
            style={{
              display: 'grid',
              gridTemplateColumns: '64px 1fr',
              gap: '4px 10px',
              borderTop: '1px solid var(--lines-hairline)',
              fontSize: 11.5,
              lineHeight: '15px',
            }}
          >
            <Text span fz={11.5} c="dimmed">
              Started
            </Text>
            <Text span fz={11.5}>
              {cardDateTime.format(session.createdAt)}
            </Text>
            {(cost.usd != null || session.totalTokens != null) && (
              <>
                <Text span fz={11.5} c="dimmed">
                  Cost
                </Text>
                <Text span fz={11.5}>
                  {/* Derived from the session's own rows rather than its current
                      model: a provider-crossing workflow keeps one session, so
                      the model it is on now need not be the one it spent on. */}
                  {[
                    cost.usd != null ? formatSpendUsd(cost.usd, cost.estimated) : null,
                    session.totalTokens != null ? `${compactTokens(session.totalTokens)} tokens` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </>
            )}
            {session.totalDurationMs != null && (
              <>
                <Text span fz={11.5} c="dimmed">
                  Duration
                </Text>
                <Text span fz={11.5}>
                  {formatDuration(session.totalDurationMs)}
                </Text>
              </>
            )}
            {modelName && (
              <>
                <Text span fz={11.5} c="dimmed">
                  Model
                </Text>
                <Text span fz={11.5} truncate>
                  {modelName}
                </Text>
              </>
            )}
          </Box>
          <Text fz={10.5} c="dimmed" opacity={0.75}>
            {MOD}-click opens it in a new tab
          </Text>
        </Stack>
      </HoverCard.Dropdown>
    </HoverCard>
  );
});

/**
 * Directories that hold sessions but have no project key — checkouts that live
 * only on another machine, so this bridge could never resolve them. Offering an
 * explicit bind is the one case automatic identification can't cover.
 */
function UnlinkedCheckouts({ activeKey }: { activeKey: string }) {
  const sessions = useStore((s) => s.sessions);
  const projectKeys = useStore((s) => s.projectKeys);
  const activeProject = useStore((s) => s.activeProject);
  const projects = useStore((s) => s.projects);

  const dismissedCheckouts = useStore((s) => s.dismissedCheckouts);
  const setCheckoutDismissed = useStore((s) => s.setCheckoutDismissed);

  const { unlinked, dismissed } = useMemo(() => {
    const known = new Set(projects.flatMap(projectPaths));
    const counts = new Map<string, number>();
    for (const s of Object.values(sessions)) {
      if (!s.cwd || s.cwd === activeProject || projectKeys[s.cwd]) continue;
      // A directory this machine already attributes to a project is not a foreign
      // checkout, keyed or not — a work tree of a remote-less repo has no key to
      // resolve and used to be nagged about here.
      if (known.has(s.cwd)) continue;
      counts.set(s.cwd, (counts.get(s.cwd) ?? 0) + 1);
    }
    const byCount = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const hidden = new Set(dismissedCheckouts);
    return {
      unlinked: byCount.filter(([cwd]) => !hidden.has(cwd)),
      dismissed: byCount.filter(([cwd]) => hidden.has(cwd)),
    };
  }, [sessions, projectKeys, activeProject, projects, dismissedCheckouts]);

  const total = unlinked.reduce((n, [, count]) => n + count, 0);
  // Dismissing every candidate removes the hint entirely — the point of marking
  // them is that there's nothing left to decide.
  if (unlinked.length === 0) return null;

  // Collapsed to a single dimmed line: this is an occasional one-time fixup,
  // not something worth standing between the user and their session list.
  return (
    <Popover width="min(320px, calc(100vw - 2rem))" position="top" withArrow shadow="md">
      <Popover.Target>
        <UnstyledButton px="sm" py={6} mt={4} style={{ opacity: 0.55 }}>
          <Group gap={5} wrap="nowrap">
            <IconLink size={12} />
            <Text size="xs" c="dimmed">
              {total} session{total === 1 ? '' : 's'} in another checkout
            </Text>
          </Group>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap={8}>
          <Text size="xs" c="dimmed">
            These ran in a directory this machine doesn't have — most likely the same repo on
            another computer. Link one to fold its sessions into this project.
          </Text>
          {unlinked.map(([cwd, count]) => (
            <Group key={cwd} gap={6} wrap="nowrap">
              <Text size="xs" ff="monospace" truncate style={{ flex: 1 }} title={cwd}>
                {cwd}
              </Text>
              <Badge size="xs" variant="default">
                {count}
              </Badge>
              <Tooltip label="Link to this project">
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color="gray"
                  onClick={() => send({ type: 'linkProjectPath', path: cwd, key: activeKey })}
                >
                  <IconLink size={13} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Not one of my projects — hide it">
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color="gray"
                  onClick={() => setCheckoutDismissed(cwd, true)}
                >
                  <IconEyeOff size={13} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ))}
          {dismissed.length > 0 && (
            <>
              <Divider />
              <Text size="xs" c="dimmed">
                Hidden
              </Text>
              {dismissed.map(([cwd, count]) => (
                <Group key={cwd} gap={6} wrap="nowrap" opacity={0.6}>
                  <Text size="xs" ff="monospace" truncate style={{ flex: 1 }} title={cwd}>
                    {cwd}
                  </Text>
                  <Badge size="xs" variant="default">
                    {count}
                  </Badge>
                  <Tooltip label="Show again">
                    <ActionIcon
                      size="sm"
                      variant="subtle"
                      color="gray"
                      onClick={() => setCheckoutDismissed(cwd, false)}
                    >
                      <IconEye size={13} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
              ))}
            </>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

/**
 * A user-made group in the sidebar: the shared section plus its ⋯ menu (rename,
 * reorder, mute, delete). Move up/down duplicate the header drag for touch.
 */
function UserGroupSection({
  group,
  index,
  total,
  groupKey,
  sessions,
  collapsed,
  onToggle,
  canEdit,
  dragHandleProps,
  children,
}: {
  group: SessionGroup;
  index: number;
  total: number;
  groupKey: string;
  sessions: SessionMeta[];
  collapsed: boolean;
  onToggle: () => void;
  canEdit: boolean;
  dragHandleProps?: DraggableProvidedDragHandleProps | null;
  children: ReactNode;
}) {
  const renameGroup = useStore((s) => s.renameGroup);
  const deleteGroup = useStore((s) => s.deleteGroup);
  const moveGroup = useStore((s) => s.moveGroup);
  const toggleGroupMuted = useStore((s) => s.toggleGroupMuted);
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const count = sessions.length;
  return (
    <>
      <SessionGroupSection
        title={group.name}
        sessions={sessions}
        collapsed={collapsed}
        onToggle={onToggle}
        muted={group.muted}
        dragHandleProps={dragHandleProps}
        rename={{
          opened: renaming,
          onClose: () => setRenaming(false),
          onSubmit: (name) => renameGroup(groupKey, group.id, name),
        }}
        menu={
          canEdit && (
            <>
              <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setRenaming(true)}>
                Rename
              </Menu.Item>
              <Menu.Item
                leftSection={<IconArrowUp size={14} />}
                disabled={index === 0}
                onClick={() => moveGroup(groupKey, index, index - 1)}
              >
                Move up
              </Menu.Item>
              <Menu.Item
                leftSection={<IconArrowDown size={14} />}
                disabled={index === total - 1}
                onClick={() => moveGroup(groupKey, index, index + 1)}
              >
                Move down
              </Menu.Item>
              <Tooltip label={MUTE_TOOLTIP} multiline maw={260} withArrow position="left">
                <Menu.Item
                  leftSection={group.muted ? <IconBell size={14} /> : <IconBellOff size={14} />}
                  onClick={() => toggleGroupMuted(groupKey, group.id)}
                >
                  {group.muted ? 'Unmute' : 'Mute'}
                </Menu.Item>
              </Tooltip>
              <Menu.Divider />
              <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => setConfirmingDelete(true)}>
                Delete group
              </Menu.Item>
            </>
          )
        }
      >
        {children}
      </SessionGroupSection>
      <ConfirmModal
        opened={confirmingDelete}
        title="Delete group"
        message={
          count
            ? `Delete group “${group.name}”? Its ${count === 1 ? 'session returns' : `${count} sessions return`} to Active.`
            : `Delete group “${group.name}”?`
        }
        confirmLabel="Delete group"
        confirmColor="red"
        onConfirm={() => {
          setConfirmingDelete(false);
          deleteGroup(groupKey, group.id);
        }}
        onCancel={() => setConfirmingDelete(false)}
      />
    </>
  );
}

function projectLabel(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

/**
 * One project in the projects panel: a header that folds it shut (its name,
 * "+" for a new session there, ⋮ for its folders and groups), then its sessions,
 * its groups and its Archived — the list the sidebar used to show for the one
 * active project, now once per project. Each section is its own drag-and-drop
 * context: a session moves between groups of its own project, not across.
 */
function ProjectSection({
  project,
  machineSessions,
  selectedSessionId,
  isActive,
  collapsed,
  onToggleCollapsed,
  collapsedGroups,
  setCollapsedGroups,
  onNavigate,
  onLeave,
  onFinish,
  onNewSession,
  canCreate,
}: {
  project: Project;
  machineSessions: Record<string, SessionMeta>;
  selectedSessionId: string | null;
  isActive: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  collapsedGroups: Record<string, string[]>;
  setCollapsedGroups: (update: (all: Record<string, string[]>) => Record<string, string[]>) => void;
  onNavigate?: () => void;
  onLeave: (sessionId: string) => void;
  onFinish: (sessionId: string) => void;
  onNewSession: (project: Project, e: ReactMouseEvent) => void;
  canCreate: boolean;
}) {
  const access = useStore((s) => s.access);
  const projectKeys = useStore((s) => s.projectKeys);
  const sessions = useStore((s) => s.sessions);
  const seen = useStore((s) => s.seenSessionStatus);
  const sessionGroups = useStore((s) => s.sessionGroups);
  const guestLayouts = useStore((s) => s.guestLayouts);
  const canManageGroups = useCan('manageSessions');
  const projectKey = groupKeyOf(projectKeys, project.path);
  // Groups are the machine owner's. A machine guest shares them (and edits them
  // with Full access); a session share has no project of its own, so stays flat.
  const groupKey = !access || access.scope === 'machine' ? projectKey : null;
  const groups = useStore((s) => (groupKey ? sidebarLayout(s).sessionGroups[groupKey] : undefined)) ?? NO_GROUPS;
  const manualOrder = useStore((s) => (groupKey ? sidebarLayout(s).sessionOrder[groupKey] : undefined));
  const sessionSort = useStore((s) => prefsFor(s, projectKey).sort);
  const setSessionPrefs = useStore((s) => s.setSessionPrefs);
  const createGroup = useStore((s) => s.createGroup);
  const moveGroup = useStore((s) => s.moveGroup);
  const setSessionOrder = useStore((s) => s.setSessionOrder);
  const activeProjectKey = useStore((s) => (s.activeProject ? (s.projectKeys[s.activeProject] ?? null) : null));
  const compare = useMemo(() => compareSessions(sessionSort, manualOrder), [sessionSort, manualOrder]);
  const [archivedShown, setArchivedShown] = useState(ARCHIVED_PAGE);
  const [draggingSession, setDraggingSession] = useState(false);
  // A same-section drop under an automatic sort asks first: the sort would put
  // the row straight back, so the drop only means something in manual order.
  const [pendingReorder, setPendingReorder] = useState<DropResult | null>(null);
  const [namingGroup, setNamingGroup] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const guest = useIsGuest();
  const label = projectLabel(project.path);

  // Collapse state is this browser's own, keyed like the owner's groups.
  const collapsedSet = new Set(collapsedGroups[projectKey] ?? []);
  const toggleGroup = (id: string) => {
    setCollapsedGroups((all) => {
      const cur = all[projectKey] ?? [];
      const next = cur.includes(id) ? cur.filter((g) => g !== id) : [...cur, id];
      const out = { ...all };
      if (next.length) out[projectKey] = next;
      else delete out[projectKey];
      return out;
    });
  };

  const projectSessions = sessionsInProject(machineSessions, projectKeys, project);
  // A session shows up once it is started: an empty one stays out of the list
  // until its first prompt.
  const live = projectSessions.filter((s) => !s.archived && !isUnstarted(s)).sort(compare);
  // A `groupId` naming no group of this project (deleted, or never synced here)
  // reads as ungrouped, so the session falls back into the project's list.
  const groupIds = new Set(groups.map((g) => g.id));
  const list = live.filter((s) => !s.groupId || !groupIds.has(s.groupId));
  const grouped = groups.map((group) => ({ group, sessions: live.filter((s) => s.groupId === group.id) }));
  // Archived is never hand-placed: under `manual` it keeps "recently touched first".
  const archived = projectSessions
    .filter((s) => s.archived)
    .sort(sessionSort === 'manual' ? compareSessions('activity') : compare);
  // Folded shut, the header still says whether anything in it wants attention.
  const summary = collapsed
    ? projectStatusMeta(projectSessions, seen, Date.now(), knownSessionGroups({ sessionGroups, guestLayouts }))
    : null;

  const canDragSessions = !!groupKey && canManageGroups;
  const sessionRows = (rows: SessionMeta[]) =>
    rows.map((s, i) => (
      <Draggable key={s.id} draggableId={s.id} index={i} isDragDisabled={!canDragSessions || !!s.readOnly}>
        {(dragProvided) => (
          <div ref={dragProvided.innerRef} {...dragProvided.draggableProps} {...dragProvided.dragHandleProps}>
            <SessionRow
              session={s}
              selected={s.id === selectedSessionId}
              onSelect={onNavigate}
              groups={groups}
              groupKey={groupKey}
              onLeave={onLeave}
              onFinish={onFinish}
            />
          </div>
        )}
      </Draggable>
    ));
  /** The rows a session drop target shows, in display order. */
  const sectionRows = (droppableId: string): SessionMeta[] =>
    droppableId === ACTIVE_DROP
      ? list
      : droppableId === ARCHIVED_SECTION
        ? archived
        : (grouped.find((g) => `${GROUP_DROP_PREFIX}${g.group.id}` === droppableId)?.sessions ?? []);
  /**
   * Write the manual order with the dragged session placed where it was dropped.
   * The base is what the section shows right now, so switching from an automatic
   * sort keeps that order as the starting point. Placed ids this machine's list
   * does not show are kept while the store still holds them (another machine's
   * sessions in this project); the rest are dropped so the list does not grow.
   */
  const placeSession = (sessionId: string, droppableId: string, index: number) => {
    if (!groupKey || droppableId === ARCHIVED_SECTION) return;
    const shown = [...list, ...grouped.flatMap((g) => g.sessions)].map((s) => s.id);
    const shownSet = new Set(shown);
    const kept = (manualOrder ?? []).filter((id) => !shownSet.has(id) && sessions[id] && !sessions[id].archived);
    const ids = shown.filter((id) => id !== sessionId);
    const target = sectionRows(droppableId).filter((s) => s.id !== sessionId);
    const before = target[index];
    const after = target[target.length - 1];
    const at = before ? ids.indexOf(before.id) : after ? ids.indexOf(after.id) + 1 : ids.length;
    ids.splice(at, 0, sessionId);
    setSessionOrder(groupKey, [...ids, ...kept]);
  };
  const onDragEnd = (result: DropResult) => {
    setDraggingSession(false);
    const to = result.destination;
    if (!to || !groupKey) return;
    if (result.type === 'GROUP') {
      moveGroup(groupKey, result.source.index, to.index);
      return;
    }
    if (to.droppableId === result.source.droppableId) {
      if (to.index === result.source.index || to.droppableId === ARCHIVED_SECTION) return;
      if (sessionSort === 'manual') placeSession(result.draggableId, to.droppableId, to.index);
      else setPendingReorder(result);
      return;
    }
    const session = sessions[result.draggableId];
    if (!session) return;
    if (sessionSort === 'manual') placeSession(session.id, to.droppableId, to.index);
    if (to.droppableId === ARCHIVED_SECTION) {
      // Archiving keeps the group, so unarchiving later returns it there.
      send({ type: 'archiveSession', sessionId: session.id });
      onFinish(session.id);
      return;
    }
    const groupId = to.droppableId.startsWith(GROUP_DROP_PREFIX) ? to.droppableId.slice(GROUP_DROP_PREFIX.length) : null;
    if (session.archived) send({ type: 'unarchiveSession', sessionId: session.id });
    // A grouped session dragged out of Archived leaves its group too; one whose
    // stored group is already the target needs no second write.
    if ((session.groupId ?? null) !== groupId) {
      send({ type: 'setSessionGroup', sessionId: session.id, groupId });
    }
  };

  return (
    <Box className="lines-project">
        <div
          className="lines-project-header"
          role="button"
          tabIndex={0}
          aria-expanded={!collapsed}
          title={projectPaths(project).join('\n')}
          onClick={onToggleCollapsed}
          onKeyDown={(e) => {
            // Only the header's own keys: typing in the group-name popover or a
            // menu inside it bubbles here through the React tree.
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleCollapsed();
            }
          }}
        >
          {/* The project's chip: its icon and colour, saved on the machine with
              the project (the folder until one is chosen). The owner picks them
              from "Icon & colour…" in the ⋮, or by clicking the chip. */}
          <ProjectAppearancePopover
            project={project}
            opened={appearanceOpen}
            onClose={() => setAppearanceOpen(false)}
          >
            <span
              onClick={(e) => {
                if (guest) return;
                e.stopPropagation();
                setAppearanceOpen((o) => !o);
              }}
              style={{ display: 'flex', cursor: guest ? undefined : 'pointer' }}
              title={guest ? undefined : 'Icon & colour'}
            >
              <ProjectChip project={project} />
            </span>
          </ProjectAppearancePopover>
          <Text fz={13} fw={600} truncate style={{ flex: 1, minWidth: 0 }}>
            {label}
          </Text>
          {collapsed && (
            <Group className="lines-project-summary" gap={6} wrap="nowrap">
              {summary && (
                <span
                  className="status-dot"
                  data-pulse={summary.pulse || undefined}
                  style={
                    {
                      '--status-dot-color': `var(--mantine-color-${summary.color}-6)`,
                      '--status-pulse-color': `var(--mantine-color-${summary.color}-5)`,
                    } as CSSProperties
                  }
                />
              )}
              <Text fz={10} c="dimmed">
                {live.length}
              </Text>
            </Group>
          )}
          {/* The ⋮, over the chevron while the header is hovered or its menu is
              open; a click anywhere else on the header folds the project. New
              session lives in its menu, beside New group. */}
          <Group
            className="lines-project-actions"
            data-open={menuOpen || undefined}
            gap={2}
            wrap="nowrap"
            onClick={stop}
          >
            <ProjectActionsMenu
              project={project}
              onOpenChange={setMenuOpen}
              extraItems={
                canCreate || (groupKey && canManageGroups) || !guest ? (
                  <>
                    {!guest && (
                      <Menu.Item leftSection={<IconPalette size={14} />} onClick={() => setAppearanceOpen(true)}>
                        Icon & colour…
                      </Menu.Item>
                    )}
                    {canCreate && (
                      <Menu.Item leftSection={<IconPlus size={14} />} onClick={(e) => onNewSession(project, e)}>
                        New session
                      </Menu.Item>
                    )}
                    {groupKey && canManageGroups && (
                      <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={() => setNamingGroup(true)}>
                        New group…
                      </Menu.Item>
                    )}
                  </>
                ) : undefined
              }
              target={
                <ActionIcon size="sm" variant="default" aria-label={`${label} actions`}>
                  <IconDotsVertical size={14} />
                </ActionIcon>
              }
            />
          </Group>
          {/* The group-name popover hangs off the chevron, the header's one
              always-visible part on the right: on the header itself its target
              props would overwrite the header's own aria-expanded. */}
          <GroupNamePopover
            opened={namingGroup}
            onClose={() => setNamingGroup(false)}
            submitLabel="Create"
            onSubmit={(name) => {
              if (groupKey) createGroup(groupKey, name);
            }}
          >
            <Center className="lines-project-chevron" w={20} c="dimmed" style={{ flex: '0 0 20px' }}>
              <IconChevronDown
                size={12}
                stroke={2.4}
                style={{ transform: collapsed ? 'rotate(-90deg)' : undefined, transition: 'transform 120ms' }}
              />
            </Center>
          </GroupNamePopover>
        </div>
      {!collapsed && (
        <DragDropContext
          // Before capture, not on start: the empty drop zones it reveals must
          // exist before the library measures the droppables.
          onBeforeCapture={(before) => setDraggingSession(!before.draggableId.startsWith('group:'))}
          onDragEnd={onDragEnd}
        >
          <SessionDrop id={ACTIVE_DROP} label={draggingSession && list.length === 0 ? 'Drop here' : undefined}>
            {sessionRows(list)}
          </SessionDrop>
          {groupKey && grouped.length > 0 && (
            <Droppable droppableId="groups" type="GROUP">
              {(dropProvided) => (
                <div ref={dropProvided.innerRef} {...dropProvided.droppableProps}>
                  {grouped.map(({ group, sessions: members }, i) => (
                    <Draggable
                      key={group.id}
                      draggableId={`group:${group.id}`}
                      index={i}
                      isDragDisabled={!canManageGroups}
                      // The header is a button (it toggles the section); without
                      // this the library refuses to start a drag from it.
                      disableInteractiveElementBlocking
                    >
                      {(dragProvided) => (
                        <div ref={dragProvided.innerRef} {...dragProvided.draggableProps}>
                          {/* The whole section is the drop target, header included,
                              so a collapsed group still takes a dropped session. */}
                          <SessionDrop
                            id={`${GROUP_DROP_PREFIX}${group.id}`}
                            label={
                              draggingSession && (members.length === 0 || collapsedSet.has(group.id))
                                ? 'Drop here'
                                : undefined
                            }
                          >
                            <UserGroupSection
                              group={group}
                              index={i}
                              total={grouped.length}
                              groupKey={groupKey}
                              sessions={members}
                              collapsed={collapsedSet.has(group.id)}
                              onToggle={() => toggleGroup(group.id)}
                              canEdit={canManageGroups}
                              dragHandleProps={dragProvided.dragHandleProps}
                            >
                              {sessionRows(members)}
                            </UserGroupSection>
                          </SessionDrop>
                        </div>
                      )}
                    </Draggable>
                  ))}
                  {dropProvided.placeholder}
                </div>
              )}
            </Droppable>
          )}
          {live.length === 0 && archived.length === 0 && !draggingSession && (
            <Text fz={11} c="dimmed" px={30} py={4}>
              No sessions yet
            </Text>
          )}
          {/* Shown empty while a session is dragged, so archiving by drop works
              in a project with nothing archived yet. */}
          {(archived.length > 0 || draggingSession) && (
            <SessionDrop id={ARCHIVED_SECTION}>
              <SessionGroupSection
                title="Archived"
                sessions={archived}
                collapsed={collapsedSet.has(ARCHIVED_SECTION)}
                onToggle={() => toggleGroup(ARCHIVED_SECTION)}
              >
                {sessionRows(archived.slice(0, archivedShown))}
                {archived.length > archivedShown && (
                  <Button
                    variant="subtle"
                    size="compact-xs"
                    color="gray"
                    ml={24}
                    onClick={() => setArchivedShown((n) => n + ARCHIVED_PAGE)}
                  >
                    {archived.length - archivedShown > ARCHIVED_PAGE
                      ? `Show ${ARCHIVED_PAGE} more of ${archived.length - archivedShown}`
                      : `Show ${archived.length - archivedShown} more`}
                  </Button>
                )}
              </SessionGroupSection>
            </SessionDrop>
          )}
        </DragDropContext>
      )}
      {!collapsed && isActive && activeProjectKey && <UnlinkedCheckouts activeKey={activeProjectKey} />}
      <ConfirmModal
        opened={pendingReorder !== null}
        title="Switch to manual order?"
        message={`Sessions are sorted by ${(
          SORT_OPTIONS.find((o) => o.value === sessionSort)?.label ?? sessionSort
        ).toLowerCase()}, which would put this one straight back. Switch to manual order and keep the drop? The current order becomes the starting point; you can switch back from the sort menu.`}
        confirmLabel="Switch to manual"
        onConfirm={() => {
          const drop = pendingReorder;
          setPendingReorder(null);
          if (!drop?.destination) return;
          // Placed against the rows as sorted now, before the sort flips.
          placeSession(drop.draggableId, drop.destination.droppableId, drop.destination.index);
          setSessionPrefs(projectKey, { sort: 'manual' });
        }}
        onCancel={() => setPendingReorder(null)}
      />
    </Box>
  );
}

export function Sidebar({
  onEditWorkflows,
  onBrowseRecipes,
  onNavigate,
}: {
  onEditWorkflows: () => void;
  onBrowseRecipes: () => void;
  /** Called when the user picks something. Supplied only on a phone, where this
   *  list is a drawer sitting on top of the thing they just picked. */
  onNavigate?: () => void;
}) {
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  // The panel's title on a desktop: the machine whose projects it lists.
  const machineName = useDevices((s) => s.devices?.find((d) => d.id === primaryDeviceId)?.name);
  const { workflows, ownWorkflows, foreignWorkflows, resolveWorkflow, all } =
    useLaunchableWorkflows();
  const selectedSessionId = useStore((s) => s.selectedSessionId);
  const selectSession = useStore((s) => s.selectSession);
  const requestComposerFocus = useStore((s) => s.requestComposerFocus);
  const canCreate = useCan('createSessions');
  const canManageGroups = useCan('manageSessions');
  const activeProject = useStore((s) => s.activeProject);
  const isGuest = useIsGuest();
  const access = useStore((s) => s.access);
  const [collapsedGroups, setCollapsedGroups] = useLocalStorage<Record<string, string[]>>({
    key: COLLAPSED_GROUPS_KEY,
    defaultValue: {},
  });
  /**
   * Sort, new-session choice and worktree toggle follow the selected project.
   * Keyed by `activeGroupKey`, not `groupKey` below: that one is null for a
   * guest, whose prefs still apply — they just stay in this browser.
   */
  const prefsKey = useStore(activeGroupKey);
  const sessionPrefs = useStore((s) => s.sessionPrefs);
  const legacySidebarMode = useStore((s) => s.sidebarMode);
  const setSessionPrefs = useStore((s) => s.setSessionPrefs);
  const prefs = useMemo(
    () => prefsFor({ sessionPrefs, sidebarMode: legacySidebarMode }, prefsKey),
    [sessionPrefs, legacySidebarMode, prefsKey],
  );
  const setPrefs = (patch: ProjectSessionPrefs) => {
    if (prefsKey) setSessionPrefs(prefsKey, patch);
  };
  // Persisted per project: running every new session in its own checkout is a
  // working habit, not a per-click decision.
  const worktreeMode = prefs.worktree;
  // Defaults to urgency order: the session that needs the user must not sit
  // below newer idle ones in a busy project.
  const sessionSort = prefs.sort;

  const projectKeys = useStore((s) => s.projectKeys);
  const projects = useStore((s) => s.projects);
  const project = projectAt(projects, activeProject);
  const roots = project ? projectRoots(project) : [];
  // Groups are the machine owner's. A machine guest shares them (and edits them
  // with Full access); a session share has no project of its own, so stays flat.
  const groupKey =
    activeProject && (!access || access.scope === 'machine') ? groupKeyOf(projectKeys, activeProject) : null;
  const groups = useStore((s) => (groupKey ? sidebarLayout(s).sessionGroups[groupKey] : undefined)) ?? NO_GROUPS;
  const createGroup = useStore((s) => s.createGroup);
  const manualOrder = useStore((s) => (groupKey ? sidebarLayout(s).sessionOrder[groupKey] : undefined));
  const compare = useMemo(() => compareSessions(sessionSort, manualOrder), [sessionSort, manualOrder]);
  const [namingGroup, setNamingGroup] = useState(false);
  // Collapse state is this browser's own, so a guest keeps one too (Archived at
  // least), keyed the same way as the owner's groups. Read and written per
  // project by `ProjectSection`; only the legacy migration below runs here.
  const collapseKey = activeProject ? groupKeyOf(projectKeys, activeProject) : null;
  // The old global toggle: a hidden Archived carries over to the project open
  // when this first runs, then the key goes.
  useEffect(() => {
    if (!collapseKey) return;
    const legacy = localStorage.getItem(LEGACY_SHOW_ARCHIVED_KEY);
    if (legacy === null) return;
    localStorage.removeItem(LEGACY_SHOW_ARCHIVED_KEY);
    if (legacy !== 'false') return;
    setCollapsedGroups((all) => {
      const cur = all[collapseKey] ?? [];
      return cur.includes(ARCHIVED_SECTION) ? all : { ...all, [collapseKey]: [...cur, ARCHIVED_SECTION] };
    });
  }, [collapseKey, setCollapsedGroups]);
  /**
   * One machine's sessions, not every linked machine's.
   *
   * The store deliberately holds them all — that is how a message reaches the
   * machine that hosts its session, and how a shared machine still raises a
   * notification — but a list that mixes two computers together cannot say which
   * one a row runs on, and the projects around it describe only this one. The
   * switcher in the header is how the other machine's list is reached.
   */
  const machineSessions = useMemo(
    () => sessionsOnMachine(sessions, sessionMachine, primaryDeviceId ?? ''),
    [sessions, sessionMachine, primaryDeviceId],
  );
  const projectSessions = sessionsInProject(machineSessions, projectKeys, project);
  // "Shared with me": session-scope guests only — see `uncoveredSharedSessions`.
  const shared = useMemo(
    () => uncoveredSharedSessions(machineSessions, projects, projectKeys, access?.scope).sort(compare),
    [access?.scope, projects, machineSessions, projectKeys, compare],
  );
  // A session shows up once it is started: an empty one the New session button
  // (or leaving a session) opened stays out of the list until its first prompt.
  const live = projectSessions.filter((s) => !s.archived && !isUnstarted(s)).sort(compare);
  const unstarted = projectSessions.filter((s) => !s.archived && isUnstarted(s));
  // A `groupId` naming no group of this project (deleted, or never synced here)
  // reads as ungrouped, so the session falls back into Active.
  const groupIds = new Set(groups.map((g) => g.id));
  const list = live.filter((s) => !s.groupId || !groupIds.has(s.groupId));
  const grouped = groups.map((group) => ({
    group,
    sessions: live.filter((s) => s.groupId === group.id),
  }));
  // Same comparator as the live list rather than an `archivedAt` key of its own:
  // archiving is an upsert, so `status` and `activity` still put the most recently
  // archived first, and `created` means creation order — which is what it says.
  // Archived is never hand-placed: under `manual` it keeps "recently touched first".
  const archived = projectSessions
    .filter((s) => s.archived)
    .sort(sessionSort === 'manual' ? compareSessions('activity') : compare);

  // Model/mode come from the settings modal (header gear); compression still
  // inherits from the project's latest session.
  const newSessionDefaults = useStore((s) => s.newSessionDefaults);
  const actionError = useStore((s) => s.actionError);
  const setSidebarActionError = useStore((s) => s.setActionError);
  const worktreePending = useStore((s) => s.worktreePending);
  const pendingCreate = useStore((s) => s.pendingCreate);
  const focusComposerFor = useStore((s) => s.focusComposerFor);
  const isPhone = useIsPhone();
  // iOS raises the keyboard only for a focus() made inside the tap itself, and the
  // new session's composer mounts a round-trip later. Focusing this offscreen field
  // in the tap brings the keyboard up; the composer then takes focus from it and
  // the keyboard stays.
  const keyboardPrimer = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const primer = keyboardPrimer.current;
    if (!primer || document.activeElement !== primer) return;
    // Still waiting: the create is in flight, or it landed and its composer is
    // about to take focus.
    if (!actionError && (pendingCreate || worktreePending || focusComposerFor)) return;
    // The create failed or its intent expired — nothing will take the focus over.
    primer.blur();
  }, [pendingCreate, worktreePending, focusComposerFor, actionError]);
  /**
   * Launch a new session (see `useCreateSession`), plus what only the sidebar
   * does around it: the phone keyboard primer and closing the drawer.
   */
  const createSessionNow = useCreateSession();
  const createSession = (workflowId?: string, opts?: CreateSessionOptions) => {
    if (isPhone) {
      // A stale error would blur the primer on the spot.
      setSidebarActionError(null);
      keyboardPrimer.current?.focus();
    }
    if (!createSessionNow(workflowId, opts)) return;
    // On a phone the drawer sits over the composer the user is about to type in.
    onNavigate?.();
  };

  /** The Single run window's starting workflow: '' = bare, null = closed. */
  const [singleRunFor, setSingleRunFor] = useState<string | null>(null);
  /**
   * A new-session click. Cmd/Ctrl+click opens the Single run window instead of
   * launching, bare or not; a plain click launches as before.
   */
  const createFromClick = (e: ReactMouseEvent, workflowId?: string) => {
    if (e.metaKey || e.ctrlKey) {
      setSingleRunFor(workflowId ?? '');
      return;
    }
    if (workflowId) createSession(workflowId);
    else openNewSession();
  };
  /**
   * An unstarted session of this project to land on instead of creating one:
   * hidden from the list, so without this every click would add another
   * invisible blank. Never one whose loaded transcript turns out not empty.
   * `worktree` (when given) must match whether the session runs in one.
   */
  const reusableSession = (except?: string, worktree?: boolean): SessionMeta | undefined => {
    const state = useStore.getState();
    const candidates = unstarted.filter(
      (s) =>
        s.id !== except &&
        !s.readOnly &&
        !(state.transcriptLoaded[s.id] && (state.transcripts[s.id]?.length ?? 0) > 0) &&
        !(state.sendingPrompts[s.id]?.length ?? 0) &&
        !state.queuedPrompts.some((q) => q.sessionId === s.id) &&
        (worktree === undefined || !!findWorktree(projects, s.cwd) === worktree),
    );
    return candidates.find((s) => s.id === state.selectedSessionId) ?? candidates[0];
  };
  const reopen = (session: SessionMeta) => {
    selectSession(session.id);
    requestComposerFocus(session.id);
    onNavigate?.();
  };
  // The workflow a new session opens with: the last one picked on the
  // new-session view ('' = bare), as long as it still exists.
  const [lastChoice] = useNewSessionChoice();
  const lastWorkflow = lastChoice ? all.find((w) => w.id === lastChoice) : undefined;
  const setPending = useSetPendingWorkflow();
  /** The New session button and hotkey: the new-session view, reused or created. */
  const openNewSession = (opts?: { except?: string; worktree?: boolean }) => {
    const reuse = reusableSession(opts?.except, opts?.worktree ?? worktreeMode);
    if (!reuse) {
      createSession(lastWorkflow?.id, opts?.worktree === undefined ? undefined : { worktree: opts.worktree });
      return;
    }
    // A reused blank carries whatever was picked on it last; bring it in line
    // with the choice a new session opens with.
    const want = lastWorkflow?.id ?? null;
    if ((reuse.workflow?.workflowId ?? null) !== want) setPending(reuse.id, want);
    reopen(reuse);
  };
  /**
   * The new-session view, after the open session went away: an unstarted
   * session of this project's is reopened when there is one, else a bare one is
   * created.
   */
  const landOnNewSession = (sessionId: string) => {
    if (canCreate && activeProject && !worktreePending) openNewSession({ except: sessionId, worktree: false });
    else {
      const reuse = reusableSession(sessionId);
      if (reuse) reopen(reuse);
      else selectSession(null);
    }
  };
  /**
   * Deleting the open session lands on the new-session view instead of
   * whatever row happens to be next. Through a ref so the memoized rows get one
   * stable callback.
   */
  const leaveRef = useRef<(sessionId: string) => void>(() => {});
  leaveRef.current = (sessionId) => {
    if (useStore.getState().selectedSessionId !== sessionId) return;
    landOnNewSession(sessionId);
  };
  const leaveSession = useCallback((sessionId: string) => leaveRef.current(sessionId), []);
  /**
   * Completing or archiving a session closes its tab, the same as a manual
   * close: the view lands on the previously visible tab. Only when nothing is
   * left (or the session had no tab) does it fall back to the new-session view.
   * The tab closes first: the fallback may create a session asynchronously, and
   * closing afterwards would race it.
   */
  const finishRef = useRef<(sessionId: string) => void>(() => {});
  finishRef.current = (sessionId) => {
    const before = useStore.getState();
    const wasSelected = before.selectedSessionId === sessionId;
    if (before.sessionTabs.some((t) => t.id === sessionId)) before.closeSessionTab(sessionId);
    if (!wasSelected) return;
    const after = useStore.getState();
    if (after.activeFileTab) return;
    if (after.selectedSessionId == null || after.selectedSessionId === sessionId) landOnNewSession(sessionId);
  };
  const finishSession = useCallback((sessionId: string) => finishRef.current(sessionId), []);

  // Projects folded shut, per browser — the panel lists every project, so each
  // folds on its own. The active one opens again when a session of it is picked.
  const [collapsedProjects, setCollapsedProjects] = useLocalStorage<string[]>({
    key: COLLAPSED_PROJECTS_KEY,
    defaultValue: [],
  });
  const toggleProject = (path: string) =>
    setCollapsedProjects((cur) => (cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path]));
  useEffect(() => {
    if (activeProject && collapsedProjects.includes(activeProject)) {
      setCollapsedProjects((cur) => cur.filter((p) => p !== activeProject));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId]);

  /**
   * A project header's "+". The active project's is the New session button's
   * own click. Another project's starts the session there directly, with that
   * project's own new-session choice — making it the active project first would
   * select one of its sessions, and open a tab for it, on the way.
   */
  const setActiveProject = useStore((s) => s.setActiveProject);
  const newSessionIn = (target: Project, e: ReactMouseEvent) => {
    if (target.path === activeProject) {
      createFromClick(e);
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      // The single-run window runs in the active project, so this one becomes it.
      setActiveProject(target.path);
      setSingleRunFor('');
      return;
    }
    const state = useStore.getState();
    const there = prefsFor(state, groupKeyOf(state.projectKeys, target.path));
    const workflow = there.newSessionChoice ? all.find((w) => w.id === there.newSessionChoice) : undefined;
    createSession(workflow?.id, { project: target.path, worktree: there.worktree });
  };

  // The tab strip's "+" (it has no project of its own): a new session in the
  // active project, exactly as the hotkey makes one.
  const newSessionRequest = useStore((s) => s.newSessionRequest);
  const lastNewSessionRequest = useRef(newSessionRequest);
  useEffect(() => {
    if (newSessionRequest === lastNewSessionRequest.current) return;
    lastNewSessionRequest.current = newSessionRequest;
    if (canCreate && activeProject && !worktreePending) openNewSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newSessionRequest]);
  // Mirrors the primary button: a bare new session. Not on a
  // phone (no keyboard to speak of), and not while a modal or menu owns the keys.
  const hotkey = newSessionHotkey();
  const canHotkeyCreate = !isPhone && canCreate && !!activeProject && !worktreePending;
  useHotkeys(
    [
      [
        hotkey.key,
        () => {
          if (!canHotkeyCreate || overlayOpen()) return;
          openNewSession();
        },
        { preventDefault: canHotkeyCreate },
      ],
    ],
    [], // like Cmd+F below: it has to work from the composer textarea too
    true,
  );
  const modHint = `${MOD}-click for a single run`;

  const sidebarMode = useStore(selectSidebarMode);
  const setSidebarMode = useStore((s) => s.setSidebarMode);
  const openFileTab = useStore((s) => s.openFileTab);
  // The same flag the Cmd+P palette reads, so one toggle governs both views.
  const hideIgnored = useStore((s) => s.hideIgnored);
  const setHideIgnored = useStore((s) => s.setHideIgnored);
  // Desktop: the file of the active tab in the strip; a phone keeps its list.
  const activeFile = useStore((s) =>
    s.activeFileTab ?? (activeProject ? (s.openFiles[activeProject]?.active ?? null) : null),
  );

  // The sidebar search, open over the session list. Its input takes the New
  // session row's place, and the scope toggle under it picks what is searched.
  const sidebarSearch = useStore((s) => s.sidebarSearch);
  const setSidebarSearch = useStore((s) => s.setSidebarSearch);
  const openSidebarSearch = useStore((s) => s.openSidebarSearch);
  const searchFocus = useStore((s) => s.searchFocus);
  const fileSearch = useStore((s) => s.fileSearch);
  const setFileSearch = useStore((s) => s.setFileSearch);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchQuery = sidebarSearch?.query ?? '';
  const searchScope = sidebarSearch?.scope ?? 'all';
  const searching = sidebarMode === 'sessions' && !!sidebarSearch;

  useEffect(() => {
    if (!searchFocus) return;
    // After the commit that mounts the input, when the search was just opened.
    requestAnimationFrame(() => {
      searchInput.current?.focus();
      searchInput.current?.select();
    });
  }, [searchFocus]);

  // Cmd/Ctrl+F opens the search on a session scope — the one it last had, All
  // sessions for a fresh search or when coming from Files; Cmd/Ctrl+Shift+F
  // opens it on Files. Cmd+F deliberately takes
  // over the browser's find-in-page — the transcript is windowed, so that only
  // ever searched the rows that happened to be mounted. Same rule as Cmd+P: with
  // no project (a guest, the folder picker) both keys are left to the browser,
  // and on a phone the search icon is the way in. A Monaco editor keeps its own
  // Cmd+F: it handles and stops the key before it reaches the document.
  const canSearch = !isPhone && roots.length > 0;
  useHotkeys(
    [
      [
        'mod+F',
        // From the Files scope, Cmd+F means "sessions" — the pair reads as
        // Cmd+F sessions / Cmd+Shift+F files, as the placeholder says.
        () =>
          canSearch &&
          openSidebarSearch(useStore.getState().sidebarSearch?.scope === 'files' ? 'all' : undefined),
        { preventDefault: canSearch },
      ],
      ['mod+shift+F', () => canSearch && openSidebarSearch('files'), { preventDefault: canSearch }],
    ],
    [], // no tag is ignored — the shortcut has to work from the composer textarea too
    true,
  );

  // Session scopes search the ids this sidebar lists for the project (or just
  // the selected one), so a hit is always a session the user can see here. The
  // Files scope runs its own request in FileSearchResults.
  const searchRootsKey = activeProject ? rootsForCwd(projects, activeProject).join('\n') : '';
  const searchIdsKey = !searching || searchScope === 'files'
    ? ''
    : searchScope === 'session'
      ? (selectedSessionId ?? '')
      : [...shared, ...list, ...grouped.flatMap((g) => g.sessions), ...archived].map((s) => s.id).join('\n');
  // Results are shown only for the request they answered. Until a new reply
  // lands they are hidden, not left up: after a keystroke, a scope flip or a
  // reopen they describe a different search.
  const sessionSearchKey = `${searchQuery}\0${searchIdsKey}`;
  const searchSeq = useRef(0);
  useEffect(() => {
    const seq = ++searchSeq.current;
    if (!searchQuery || !searchIdsKey) {
      if (sidebarSearch?.results || sidebarSearch?.loading) {
        setSidebarSearch({ results: null, resultsFor: '', loading: false, error: null });
      }
      return;
    }
    const timer = setTimeout(async () => {
      setSidebarSearch({ loading: true });
      try {
        const results = await searchSessions(
          searchRootsKey ? searchRootsKey.split('\n') : [],
          searchQuery,
          {},
          searchIdsKey.split('\n'),
        );
        if (seq !== searchSeq.current) return;
        setSidebarSearch({ results, resultsFor: sessionSearchKey, loading: false, error: null });
      } catch (err) {
        if (seq !== searchSeq.current) return;
        setSidebarSearch({
          results: null,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }, SESSION_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // The session list churns through every live turn; only the ids matter, and
    // re-querying on each status change is deliberately not done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchIdsKey, searchRootsKey]);
  // A project switch starts the search over: its hits describe the old tab.
  useEffect(() => {
    setSidebarSearch(null);
  }, [activeProject, setSidebarSearch]);
  // Esc anywhere closes the search, not only from its input. Bubble phase on
  // window, so every nearer Esc owner has had its turn first, and it steps
  // aside for them: a handled key (a mention menu, an inline edit), an open
  // overlay (a modal, menu or popover closes on Esc itself), or a Monaco editor
  // (Esc closes its find widget).
  useEffect(() => {
    if (!searching) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.monaco-editor')) return;
      if (overlayOpen()) return;
      setSidebarSearch(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searching, setSidebarSearch]);
  // The session list itself — one section per project, each with its own drag
  // and drop, groups and Archived — is `ProjectSection` below.
  const toggleSearch = () => (sidebarSearch ? setSidebarSearch(null) : openSidebarSearch());
  const searchLoading = searchScope === 'files' ? fileSearch.loading : !!sidebarSearch?.loading;
  // The active project's sort. A phone keeps it beside the list's label; a
  // desktop puts it beside the search field.
  const sortMenu = (
    <Menu position="bottom-start" width={180}>
      <Menu.Target>
        <Tooltip label="Sort sessions">
          <ActionIcon variant="subtle" color="gray" size={isPhone ? 'sm' : 28} aria-label="Sort sessions">
            <IconArrowsSort size={15} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        {SORT_OPTIONS.map((opt) => (
          <Menu.Item
            key={opt.value}
            onClick={() => setPrefs({ sort: opt.value })}
            rightSection={sessionSort === opt.value ? <IconCircleCheck size={14} /> : undefined}
          >
            {opt.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );

  return (
    <Stack gap={0} h="100%">
      {/* Desktop: which machine this panel lists, and its new-session pencil.
          Health and anything waiting live on the rail's badges, not here. */}
      {!isPhone && (
        // As tall as the tab strip (App's TAB_BAR), so its bottom sits on the
        // line the tabs and the rail's divider draw across the window.
        <Group h={54} pl={14} pr={8} gap={2} wrap="nowrap" style={{ flex: '0 0 auto' }}>
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text fz={15} fw={700} lh="18px" truncate>
              {machineName ?? 'Projects'}
            </Text>
            <Text fz={11.5} lh="14px" c="dimmed">
              {projects.length} project{projects.length === 1 ? '' : 's'}
            </Text>
          </Box>
          {/* Recipes and Workflows sit with the new-session button: all three
              start work, where the row below only governs the list. */}
          {sidebarMode === 'sessions' && (
            <>
              <Tooltip label="Recipes" withArrow fz="xs" openDelay={400}>
                <ActionIcon variant="subtle" color="gray" size="md" aria-label="Recipes" onClick={onBrowseRecipes}>
                  <IconBook size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Workflows" withArrow fz="xs" openDelay={400}>
                <ActionIcon variant="subtle" color="gray" size="md" aria-label="Workflows" onClick={onEditWorkflows}>
                  <IconRoute size={16} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
          {canCreate && (
            <Tooltip
              label={`New session${lastWorkflow ? ` · ${lastWorkflow.name}` : ''}${worktreeMode ? ' in worktree' : ''} (${hotkey.label}) · ${modHint}`}
              withArrow
              fz="xs"
              openDelay={400}
            >
              <ActionIcon
                variant="light"
                color="gray"
                size="md"
                ml={4}
                aria-label="New session"
                disabled={!activeProject || worktreePending}
                onClick={(e) => createFromClick(e)}
              >
                {worktreePending ? <Loader size={12} color="currentColor" /> : <IconEdit size={16} />}
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      )}
      {/* Desktop, sessions: the search drawn as a field, the sort beside it.
          A click on it (or ⌘F) swaps in the real input and its scopes. */}
      {!isPhone && sidebarMode === 'sessions' && !searching && (
        // Right padding puts every trailing control on one column: icon centres
        // 22px in from the panel's edge (header buttons, sort, open project, chevrons).
        <Group gap={4} pl="sm" pr={8} pt={10} pb={6} wrap="nowrap">
          <UnstyledButton className="lines-search-field" aria-label="Search sessions" onClick={() => openSidebarSearch()}>
            <IconSearch size={13} style={{ flex: '0 0 auto' }} />
            <span className="lines-search-field-label">Search sessions</span>
            <span className="lines-search-field-hint">{MOD}F</span>
          </UnstyledButton>
          {sortMenu}
        </Group>
      )}
      {/* While a desktop search is open its input takes this row's place, so the
          field does not jump down a line when clicked. */}
      {!(searching && !isPhone) && (
      <Group pl="sm" pr={isPhone ? 'sm' : 11} py="xs" justify="space-between">
        <Group gap={4}>
          <Text size="xs" fw={600} c="dimmed" tt="uppercase">
            {sidebarMode === 'files' ? 'Files' : isPhone ? 'Sessions' : 'Projects'}
          </Text>
          {/* Next to the label rather than with the Recipes/Workflows icons on the
              right: this one governs the list below it, the others open dialogs. */}
          {isPhone && sidebarMode === 'sessions' && sortMenu}
          {isPhone && sidebarMode === 'sessions' && (
            <Tooltip label={sidebarSearch ? 'Close search' : 'Search sessions and files'}>
              <ActionIcon
                variant={sidebarSearch ? 'light' : 'subtle'}
                color="gray"
                size="sm"
                aria-pressed={!!sidebarSearch}
                onClick={toggleSearch}
              >
                <IconSearch size={15} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
        {sidebarMode === 'files' && (
          <Switch
            size="xs"
            checked={hideIgnored}
            onChange={(e) => setHideIgnored(e.currentTarget.checked)}
            label={
              <Text size="xs" c="dimmed">
                Hide ignored
              </Text>
            }
          />
        )}
        {sidebarMode === 'sessions' && (
          <Group gap={2}>
            {/* A desktop names a group from the project's own ⋮ instead. */}
            {isPhone && groupKey && canManageGroups && (
              <GroupNamePopover
                opened={namingGroup}
                onClose={() => setNamingGroup(false)}
                submitLabel="Create"
                onSubmit={(name) => createGroup(groupKey, name)}
              >
                <Tooltip label="New group">
                  <ActionIcon variant="subtle" color="gray" size="sm" onClick={() => setNamingGroup(true)}>
                    <IconFolderPlus size={15} />
                  </ActionIcon>
                </Tooltip>
              </GroupNamePopover>
            )}
            {/* On a desktop these two sit in the header beside the new-session button. */}
            {isPhone && (
              <>
                <Tooltip label="Recipes">
                  <ActionIcon variant="subtle" color="gray" size="sm" onClick={onBrowseRecipes}>
                    <IconBook size={15} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label="Workflows">
                  <ActionIcon variant="subtle" color="gray" size="sm" onClick={onEditWorkflows}>
                    <IconRoute size={15} />
                  </ActionIcon>
                </Tooltip>
              </>
            )}
            {/* Projects open here on a desktop; the phone's header has its own picker. */}
            {!isPhone && <OpenProjectButton />}
          </Group>
        )}
      </Group>
      )}
      {searching && sidebarSearch && (
        <Stack gap={4} px="sm" pb="xs">
          <TextInput
            ref={searchInput}
            size="xs"
            value={searchQuery}
            placeholder={searchScope === 'files' ? 'Search in files' : 'Search sessions'}
            leftSection={searchLoading ? <Loader size={10} /> : <IconSearch size={13} />}
            rightSectionWidth={searchScope === 'files' ? 126 : undefined}
            rightSection={
              <Group gap={2} wrap="nowrap">
                {searchScope === 'files' && (
                  <>
                    <FlagToggle
                      label="Aa"
                      tip="Match case"
                      on={fileSearch.caseSensitive}
                      onToggle={() => setFileSearch({ caseSensitive: !fileSearch.caseSensitive })}
                    />
                    <FlagToggle
                      label="ab"
                      tip="Match whole word"
                      on={fileSearch.wholeWord}
                      onToggle={() => setFileSearch({ wholeWord: !fileSearch.wholeWord })}
                    />
                    <FlagToggle
                      label=".*"
                      tip="Use regular expression"
                      on={fileSearch.regex}
                      onToggle={() => setFileSearch({ regex: !fileSearch.regex })}
                    />
                    {/* The same flag the file tree and Cmd+P read, as a toggle in
                        the row rather than a switch under it: a row of its own made
                        the results area — and its placeholder — jump on a scope flip. */}
                    <Tooltip label={hideIgnored ? 'Show ignored files' : 'Hide ignored files'} openDelay={300}>
                      <ActionIcon
                        size="sm"
                        variant={hideIgnored ? 'filled' : 'subtle'}
                        color="gray"
                        aria-pressed={hideIgnored}
                        aria-label="Hide ignored files"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setHideIgnored(!hideIgnored)}
                      >
                        <IconEyeOff size={13} />
                      </ActionIcon>
                    </Tooltip>
                  </>
                )}
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Close search"
                  onClick={() => setSidebarSearch(null)}
                >
                  <IconX size={12} />
                </ActionIcon>
              </Group>
            }
            onChange={(e) => setSidebarSearch({ query: e.currentTarget.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setSidebarSearch(null);
              }
            }}
          />
          {/* A little air between the field and the scope switch. */}
          <Box mt={4}>
            <Tooltip.Group openDelay={600} closeDelay={100}>
              <PillSwitch
                fullWidth
                aria-label="Search scope"
                value={searchScope}
                onChange={(scope) => {
                  setSidebarSearch({ scope });
                  searchInput.current?.focus();
                }}
                items={[
                  { value: 'all', label: 'All', tooltip: 'All sessions', 'aria-label': 'All sessions' },
                  {
                    value: 'session',
                    label: 'Current',
                    tooltip: 'This session',
                    'aria-label': 'This session',
                    disabled: !selectedSessionId,
                  },
                  {
                    value: 'files',
                    label: 'Files',
                    tooltip: 'Files in this project',
                    'aria-label': 'Files in this project',
                    disabled: roots.length === 0,
                  },
                ]}
              />
            </Tooltip.Group>
          </Box>
          {searchScope !== 'files' && sidebarSearch.error && (
            <Text size="xs" c="red">
              {sidebarSearch.error}
            </Text>
          )}
        </Stack>
      )}
      {/* A guest creates sessions only with an explicit machine-scope grant: a
          session share has no folder to create in, and the bridge refuses it. */}
      {/* On a desktop, New session is the pencil in the header above, each
          project's "+" and the tab strip's "+"; the big button is the phone's. */}
      {sidebarMode === 'sessions' && !searching && canCreate && isPhone && (
        <Box px="sm" pb="xs">
          {/* The keyboard primer. 16px so iOS does not zoom in on focus; pinned
              in view so focusing it does not scroll anything. */}
          {isPhone && (
            <input
              ref={keyboardPrimer}
              aria-hidden
              tabIndex={-1}
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                width: 1,
                height: 1,
                padding: 0,
                border: 0,
                opacity: 0,
                fontSize: 16,
                pointerEvents: 'none',
              }}
            />
          )}
          <Tooltip
            label={`New session (${hotkey.label}) · ${modHint}`}
            withArrow
            fz="xs"
            openDelay={500}
            disabled={isPhone}
          >
            <Button
              fullWidth
              // currentColor: the button is disabled while this shows, so the
              // loader follows the disabled text colour in either scheme.
              leftSection={worktreePending ? <Loader size={12} color="currentColor" /> : <IconPlus size={14} />}
              onClick={(e) => createFromClick(e)}
              disabled={!activeProject || worktreePending}
            >
              {lastWorkflow ? lastWorkflow.name : 'New session'}
              {worktreeMode ? ' in worktree' : ''}
            </Button>
          </Tooltip>
        </Box>
      )}
      {/* Outside the button's block: on a desktop the ⌘-click that opens it comes
          from the header pencil or a project's "+". */}
      {singleRunFor !== null && (
        <SingleRunModal
          workflows={workflows}
          ownWorkflows={ownWorkflows}
          foreignWorkflows={foreignWorkflows}
          resolveWorkflow={resolveWorkflow}
          initialWorkflowId={singleRunFor}
          defaults={newSessionDefaults}
          worktree={worktreeMode}
          onConfirm={(choice) => createSession(choice.workflowId, choice)}
          onClose={() => setSingleRunFor(null)}
        />
      )}
      {actionError && (
        // The one place a dropped control message becomes visible. Click to dismiss;
        // it is a notice about a send that did not happen, not a persistent state.
        <Box px="sm" pb="xs">
          <Text size="xs" c="red" onClick={() => setSidebarActionError(null)} style={{ cursor: 'pointer' }}>
            {actionError}
          </Text>
        </Box>
      )}
      {searching && !searchQuery ? (
        // Outside the ScrollArea: its content box is only as tall as what it
        // holds, so a placeholder inside could never centre in the free space.
        <Box style={{ flex: 1, minHeight: 0 }}>
          <SearchPlaceholder scope={searchScope} />
        </Box>
      ) : (
      <ScrollArea style={{ flex: 1 }} px={6}>
        {searching ? (
          searchScope === 'files' ? (
            <FileSearchResults query={searchQuery} onNavigate={onNavigate} />
          ) : sidebarSearch?.results && sidebarSearch.resultsFor === sessionSearchKey ? (
            <SessionSearchResults
              results={sidebarSearch.results}
              query={searchQuery}
              onNavigate={onNavigate}
            />
          ) : null
        ) : sidebarMode === 'files' ? (
          roots.length > 0 ? (
            <Box pb="sm">
              {roots.map((root) => (
                <Box key={root}>
                  <FileTree
                    root={root}
                    onFileClick={openFileTab}
                    selectedPath={activeFile}
                    canEdit={!isGuest}
                    header={
                      // Only a multi-root project needs headers — a single tree is
                      // already unambiguously the project's.
                      roots.length > 1 && (
                        <Text size="10px" c="dimmed" fw={600} tt="uppercase" truncate>
                          {root.split('/').filter(Boolean).pop() ?? root}
                        </Text>
                      )
                    }
                  />
                </Box>
              ))}
            </Box>
          ) : (
            <Text size="xs" c="dimmed" ta="center" pt="lg">
              No active project
            </Text>
          )
        ) : (
          <Stack gap={2} pb="sm">
            {shared.length > 0 && (
              <>
                <Text size="xs" fw={600} c="dimmed" tt="uppercase" px="sm" pt={4} pb={2}>
                  Shared with me
                </Text>
                {shared.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    selected={s.id === selectedSessionId}
                    onSelect={onNavigate}
                    onLeave={leaveSession}
                    onFinish={finishSession}
                  />
                ))}
              </>
            )}
            {/* Every project on this machine, each its own collapsible section:
                its sessions, its groups, its Archived. */}
            {projects.map((p) => (
              <ProjectSection
                key={p.path}
                project={p}
                machineSessions={machineSessions}
                selectedSessionId={selectedSessionId}
                isActive={p.path === activeProject}
                collapsed={collapsedProjects.includes(p.path)}
                onToggleCollapsed={() => toggleProject(p.path)}
                collapsedGroups={collapsedGroups}
                setCollapsedGroups={setCollapsedGroups}
                onNavigate={onNavigate}
                onLeave={leaveSession}
                onFinish={finishSession}
                onNewSession={newSessionIn}
                canCreate={canCreate}
              />
            ))}
            {projects.length === 0 && shared.length === 0 && (
              <Text size="xs" c="dimmed" ta="center" pt="lg">
                {access?.scope === 'session' ? 'Nothing has been shared with you yet' : 'No projects open yet'}
              </Text>
            )}
          </Stack>
        )}
      </ScrollArea>
      )}
      <Box px="sm" py={6} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
        <PillSwitch
          fullWidth
          aria-label="Sidebar view"
          value={sidebarMode}
          onChange={setSidebarMode}
          items={[
            { value: 'sessions', label: 'Sessions' },
            { value: 'files', label: 'Files' },
          ]}
        />
      </Box>
    </Stack>
  );
}
