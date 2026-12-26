import {
  ActionIcon,
  Box,
  Center,
  CloseButton,
  Group,
  Indicator,
  Loader,
  Menu,
  ScrollArea,
  Text,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconBooks,
  IconDots,
  IconFolder,
  IconFolderMinus,
  IconFolderOpen,
  IconFolderPlus,
  IconFolders,
  IconGitBranch,
  IconMoon,
  IconPlus,
  IconSettings,
  IconSun,
} from '@tabler/icons-react';
import { useEffect, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Project, WorktreeInfo } from '@lines/shared';
import { projectRoots } from '@lines/shared';
import { ConfirmModal } from './ConfirmModal';
import { WorktreeModal } from './WorktreeModal';
import { projectStatusMeta } from '../lib/format';
import { knownSessionGroups, sessionsInProject, useStore } from '../store';
import { useCanBrowseFolders, useIsGuest } from '../lib/can';
import { sessionsOnMachine } from '../lib/machines';
import { send } from '../ws';
import { InboxButton } from './InboxButton';
import { MachineSwitcher } from './MachineSwitcher';
import { SettingsModal } from './SettingsModal';
import { SyncIndicator } from './SyncIndicator';
import { UsageIndicator } from './UsageIndicator';
import { UserMenu, type UserMenuAction } from './UserMenu';
import { CLERK_ENABLED, getOwnerName } from '../lib/clerk';
import { dropEnrollParamFromUrl, pinnedKey } from '../lib/e2ee';
import { rememberedDeviceId } from '../lib/storage';
import phone from './Phone.module.css';

function baseName(path: string) {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function ProjectTab({
  project,
  active,
  onRemoveRoot,
  onWorktree,
}: {
  project: Project;
  active: boolean;
  onRemoveRoot: (project: Project, root: string) => void;
  onWorktree: (project: Project, target: string | null) => void;
}) {
  const path = project.path;
  const extraRoots = project.extraRoots ?? [];
  const setActiveProject = useStore((s) => s.setActiveProject);
  const setFolderPickPending = useStore((s) => s.setFolderPickPending);
  const setFolderPickTarget = useStore((s) => s.setFolderPickTarget);
  const sessions = useStore((s) => s.sessions);
  const sessionMachine = useStore((s) => s.sessionMachine);
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  const projectKeys = useStore((s) => s.projectKeys);
  const seen = useStore((s) => s.seenSessionStatus);
  const sessionGroups = useStore((s) => s.sessionGroups);
  const guestLayouts = useStore((s) => s.guestLayouts);
  // "Add folder…" shells out to Finder on the host, so it exists only for a
  // browser on the host or the desktop shell's own window there. A remote
  // device widens a project from the typed path.
  const canBrowse = useCanBrowseFolders();
  // A guest's tabs are derived from the sessions shared with them (see
  // `guestProjects`), not opened by them: closing one, widening it or making a
  // work tree in it are all owner-only on the host, so the controls are hidden.
  const guest = useIsGuest();
  // The active project's sessions are already spelled out in the sidebar, so a
  // dot here would only be noise. Leaving keeps it quiet: opening the project
  // marked those states seen, and only a state the user hasn't seen re-lights it.
  // Scoped to the machine in front of the user, exactly as the sidebar's list is:
  // a tab that pulses for a session that list does not show has nothing to open.
  const status = active
    ? null
    : projectStatusMeta(
        sessionsInProject(
          sessionsOnMachine(sessions, sessionMachine, primaryDeviceId ?? ''),
          projectKeys,
          project,
        ),
        seen,
        // No timer: a finish ageing out of the recent window clears on the next
        // store-driven render, and session traffic makes those frequent.
        Date.now(),
        knownSessionGroups({ sessionGroups, guestLayouts }),
      );
  const worktrees = project.worktrees ?? [];
  // The label stays the primary's basename; the tooltip is where every root fits.
  // Work trees get their own block: they are attributed to this tab but are not
  // folders its sessions may write in, so listing them together would misread.
  const rootList = [
    ...projectRoots(project),
    ...(worktrees.length
      ? [
          '',
          'Worktrees:',
          ...worktrees.map((w) => {
            const named = w.sessionId ? sessions[w.sessionId] : undefined;
            return `${named ? `${named.name} — ` : ''}${w.branch ?? 'detached'}`;
          }),
        ]
      : []),
  ].join('\n');

  const addFolder = () => {
    setFolderPickTarget(path);
    setFolderPickPending(true);
    send({ type: 'pickFolder' });
  };

  /** A record whose session is gone still holds files, so it is labelled, not hidden. */
  const orphaned = (w: WorktreeInfo) => w.sessionId != null && !sessions[w.sessionId];

  /**
   * What to call a work tree. Its own name — `lines/wt-msrdj5nv` — says nothing,
   * because it was minted before there was a prompt to name it after. Its session's
   * name does, and the auto-titler rewrites that a few seconds in; reading it live
   * off the session means the row improves on its own without touching git, which
   * renaming a checked-out branch (or worse, its directory, which is the session's
   * identity) would.
   */
  const worktreeLabel = (w: WorktreeInfo) => {
    const branch = w.branch ?? 'detached';
    const session = w.sessionId ? sessions[w.sessionId] : undefined;
    if (orphaned(w)) return { title: branch, hint: 'orphaned' };
    return session ? { title: session.name, hint: branch } : { title: branch, hint: null };
  };

  return (
    <>
      <Tooltip
        label={status ? `${rootList} — ${status.label}` : rootList}
        openDelay={500}
        multiline
        // `multiline` alone collapses the newlines between roots.
        styles={{ tooltip: { whiteSpace: 'pre-line' } }}
      >
        <Box
          onClick={() => setActiveProject(path)}
          px={8}
          py={3}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            borderRadius: 6,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            background: active ? 'var(--mantine-color-default-hover)' : undefined,
          }}
        >
          {/* Fixed-width slot so the tab doesn't jitter as 13px icon ↔ 8px dot swap. */}
          <Center w={13} style={{ flex: '0 0 13px' }}>
            {status ? (
              // Only an actionable state pulses; live and recently finished work is steady.
              <span
                className="status-dot"
                data-pulse={status.pulse || undefined}
                style={
                  {
                    '--status-dot-color': `var(--mantine-color-${status.color}-6)`,
                    '--status-pulse-color': `var(--mantine-color-${status.color}-5)`,
                  } as CSSProperties
                }
              />
            ) : extraRoots.length ? (
              // Stacked folders: this tab is a workspace spanning several roots, so
              // its sessions can write outside the folder the label names.
              <IconFolders size={13} opacity={0.6} />
            ) : (
              <IconFolder size={13} opacity={0.6} />
            )}
          </Center>
          <Text size="xs" fw={active ? 600 : 400}>
            {baseName(path)}
          </Text>
          {/* Roots menu. Clicks are stopped on both the trigger and the dropdown —
              a portalled dropdown still bubbles through the React tree, so without
              it managing folders would double as "switch to this tab". */}
          {!guest && (
          <Menu position="bottom-start" width="min(320px, calc(100vw - 2rem))" withinPortal>
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="gray"
                size={14}
                aria-label="Project folders"
                onClick={(e) => e.stopPropagation()}
              >
                <IconDots size={12} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
              {canBrowse && (
                <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={addFolder}>
                  Add folder…
                </Menu.Item>
              )}
              {/* Only the extra roots are listed: the primary is the project's
                  identity and can't be removed, only closed. */}
              {extraRoots.length > 0 && <Menu.Label>Extra folders</Menu.Label>}
              {extraRoots.map((root) => (
                // Each row is a named action, not a bare path that happens to be
                // destructive. A CloseButton in rightSection would nest a <button>
                // inside Menu.Item's own <button> — invalid markup, and the click
                // lands on one or the other depending on the exact pixel.
                <Menu.Item
                  key={root}
                  color="red"
                  leftSection={<IconFolderMinus size={14} />}
                  onClick={() => onRemoveRoot(project, root)}
                >
                  <Text size="xs">
                    Remove {/* truncate="start" keeps the tail: the distinctive part of a path. */}
                    <Text span ff="monospace" truncate="start">
                      {root}
                    </Text>
                  </Text>
                </Menu.Item>
              ))}
              <Menu.Divider />
              {/* Worktrees are a separate section from the folders above on purpose:
                  they are attributed to this tab without widening what its sessions
                  may write to. */}
              <Menu.Item
                leftSection={<IconGitBranch size={14} />}
                onClick={() => onWorktree(project, null)}
              >
                New worktree…
              </Menu.Item>
              {worktrees.length > 0 && <Menu.Label>Worktrees</Menu.Label>}
              {worktrees.map((w) => (
                <Menu.Item
                  key={w.path}
                  leftSection={<IconGitBranch size={14} />}
                  onClick={() => onWorktree(project, w.path)}
                >
                  <Text size="xs" truncate>
                    {worktreeLabel(w).title}
                    {worktreeLabel(w).hint && (
                      <Text span c="dimmed">
                        {' '}
                        · {worktreeLabel(w).hint}
                      </Text>
                    )}
                  </Text>
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
          )}
          {!guest && (
            <CloseButton
              aria-label={`Close ${baseName(path)}`}
              size={14}
              onClick={(e) => {
                e.stopPropagation();
                send({ type: 'closeProject', path });
              }}
            />
          )}
        </Box>
      </Tooltip>
    </>
  );
}

/** The desktop's documentation header: the machine and its projects as tabs, then the app's own controls. */
export function ProjectTabs() {
  const projects = useStore((s) => s.projects);
  const activeProject = useStore((s) => s.activeProject);
  const folderPickPending = useStore((s) => s.folderPickPending);
  const guest = useIsGuest();
  const [pendingRemove, setPendingRemove] = useState<{ project: Project; root: string } | null>(
    null,
  );
  const [worktreeModal, setWorktreeModal] = useState<{
    project: Project;
    target: string | null;
  } | null>(null);
  const projectActions = {
    onRemoveRoot: (project: Project, root: string) => setPendingRemove({ project, root }),
    onWorktree: (project: Project, target: string | null) => setWorktreeModal({ project, target }),
  };

  return (
    <Group h="100%" px="sm" gap="sm" wrap="nowrap">
      {/* Connection and cloud sync state live in SyncIndicator, on the right
          beside usage (plus ConnectionBanner in the desktop's local window). */}
      <Box ml={4} mr={4} display="flex" style={{ '--logo-ground': 'var(--mantine-color-body)' }}>
        <InboxButton placement="header" />
      </Box>
      {/* Where the brand/tabs separator used to sit. A machine is the one thing
          the header never said, and switching was buried two clicks deep in
          Settings — so the punctuation earns its place instead. Icon-only: a name
          here would eat the tab strip. */}
      <MachineSwitcher />
      <ScrollArea type="never" style={{ flex: 1 }}>
        <Group gap={4} wrap="nowrap">
          {projects.map((p) => (
            <ProjectTab
              {...projectActions}
              key={p.path}
              project={p}
              active={p.path === activeProject}
            />
          ))}
          {/* Opening a project is owner-only on the host; a guest's tabs come
              from what was shared with them. */}
          {!guest && (
          <Menu position="bottom-start" width="min(320px, calc(100vw - 2rem))">
            <Menu.Target>
              <Tooltip label="Open project">
                <ActionIcon variant="subtle" color="gray" size="sm" disabled={folderPickPending}>
                  {folderPickPending ? <Loader size={12} /> : <IconPlus size={14} />}
                </ActionIcon>
              </Tooltip>
            </Menu.Target>
            <Menu.Dropdown>
              <OpenProjectItems />
            </Menu.Dropdown>
          </Menu>
          )}
        </Group>
      </ScrollArea>
      <SyncIndicator />
      <UsageIndicator placement="header" />
      <HeaderActions />
      <ConfirmModal
        opened={pendingRemove !== null}
        title="Remove folder"
        message={`Remove ${pendingRemove?.root ?? ''} from this project? Sessions in this tab lose access to it — nothing on disk is deleted.`}
        confirmLabel="Remove"
        confirmColor="red"
        onCancel={() => setPendingRemove(null)}
        onConfirm={() => {
          if (pendingRemove)
            send({
              type: 'removeProjectRoot',
              project: pendingRemove.project.path,
              path: pendingRemove.root,
            });
          setPendingRemove(null);
        }}
      />
      {worktreeModal && (
        <WorktreeModal
          project={worktreeModal.project}
          target={worktreeModal.target}
          onClose={() => setWorktreeModal(null)}
        />
      )}
    </Group>
  );
}

/**
 * The app's own controls: documentation, theme, settings, account.
 *
 * Three homes: the documentation's header, the desktop shell's machine rail
 * (stacked, with bigger targets and tooltips to the right) and the card under a
 * phone's machines, which leads with whose account it is and has cloud sync too.
 */
export function HeaderActions({ placement = 'header' }: { placement?: 'header' | 'rail' | 'foot' } = {}) {
  const foot = placement === 'foot';
  const tooltipPosition = placement === 'rail' ? ('right' as const) : undefined;
  const rail = placement === 'rail';
  const iconSize = { header: 14, rail: 20, foot: 18 }[placement];
  // In the rail a box like a machine's (index.css, `.lines-rail-action`).
  const button = rail
    ? { size: 40, radius: 12, className: 'lines-rail-action' }
    : { size: placement === 'header' ? 'sm' : 'lg' };
  const navigate = useNavigate();
  const activeProject = useStore((s) => s.activeProject);
  const onDocs = useLocation().pathname.startsWith('/docs');
  const { colorScheme, toggleColorScheme } = useMantineColorScheme();
  const dark = colorScheme === 'dark';
  const [settingsOpen, setSettingsOpen] = useState(false);
  // A dismissed allowlist review still needs a way back in; the gear is it.
  const guardReview = useStore((s) => s.guardReview);
  const guest = useIsGuest();
  // A phone that scanned the machine's QR arrives carrying a code. Opening the
  // pane for them is the whole point of the QR — a code they have to go hunting
  // for a settings pane to use is a code they will type by hand instead.
  //
  // Both forms: the code moved into the fragment (a query string is sent to the
  // server, which is the one party it must not reach), but a QR printed by an
  // older desktop build still uses the query.
  //
  // Only while the machine is still unpinned: the desktop's own window always
  // carries a code, and a browser that is already enrolled has no use for it —
  // that stale code is dropped from the URL instead of popping Settings.
  const hasEnrollParam =
    new URLSearchParams(window.location.search).has('enroll') ||
    new URLSearchParams(window.location.hash.replace(/^#/, '')).has('enroll');
  const enrolling = hasEnrollParam && !pinnedKey(rememberedDeviceId() ?? '');
  useEffect(() => {
    if (enrolling) setSettingsOpen(true);
    else if (hasEnrollParam) dropEnrollParamFromUrl();
  }, [enrolling, hasEnrollParam]);

  const openDocs = () => navigate('/docs');
  const themeLabel = dark ? 'Light mode' : 'Dark mode';
  const settingsLabel = guardReview ? 'Settings — allowlist needs review' : 'Settings';

  // With Clerk the avatar menu carries Documentation instead of a control of its
  // own, except in the foot card, which has the room. Clerk actions cannot be
  // disabled, so it is left out rather than greyed out when there is no project
  // to read.
  const inAccountMenu = CLERK_ENABLED && !foot;
  const accountActions: UserMenuAction[] =
    inAccountMenu && activeProject
      ? [{ label: 'Documentation', icon: <IconBooks size={14} />, onClick: openDocs }]
      : [];

  return (
    <>
      {foot && (
        <>
          <UserMenu />
          <span className={phone.footName}>{getOwnerName()}</span>
          <SyncIndicator placement="foot" />
        </>
      )}
      {!inAccountMenu && (
        <Tooltip
          label={activeProject ? 'Documentation' : 'Open a project to read its docs'}
          position={tooltipPosition}
        >
          <ActionIcon
            variant={onDocs ? 'light' : 'subtle'}
            color="gray"
            {...button}
            aria-label="Documentation"
            disabled={!activeProject}
            onClick={openDocs}
          >
            <IconBooks size={iconSize} />
          </ActionIcon>
        </Tooltip>
      )}
      <Tooltip label={themeLabel} position={tooltipPosition}>
        <ActionIcon variant="subtle" color="gray" {...button} aria-label={themeLabel} onClick={toggleColorScheme}>
          {dark ? <IconSun size={iconSize} /> : <IconMoon size={iconSize} />}
        </ActionIcon>
      </Tooltip>
      <Tooltip label={settingsLabel} position={tooltipPosition}>
        <Indicator
          size={6}
          color="yellow"
          disabled={!guardReview}
          // On the gear itself, lower right like every other mark on an icon.
          position="bottom-end"
          offset={{ header: 6, rail: 12, foot: 11 }[placement]}
          // As tall as the gear, with no line of text around it.
          style={rail ? { display: 'flex' } : undefined}
        >
          <ActionIcon
            variant="subtle"
            color="gray"
            {...button}
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <IconSettings size={iconSize} />
          </ActionIcon>
        </Indicator>
      </Tooltip>
      {!foot && <UserMenu actions={accountActions} rail={rail} />}
      <SettingsModal
        opened={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        // A guest lands on Machines, the one pane that is theirs rather than the
        // host's — and their only way back to their own machine. Hiding the gear
        // outright would strand them on somebody else's computer. Otherwise no
        // section: a phone then opens on the section list, a desktop on Account.
        initialSection={
          enrolling ? 'encryption' : guest ? 'devices' : guardReview ? 'allowlist' : undefined
        }
      />
    </>
  );
}

/**
 * The ways to open a project, as menu items: Finder on the host, or one of the
 * recent folders. Owner-only on the host, as closing one is.
 */
export function OpenProjectItems() {
  const projects = useStore((s) => s.projects);
  const recentDirs = useStore((s) => s.recentDirs);
  const folderPickPending = useStore((s) => s.folderPickPending);
  const setFolderPickPending = useStore((s) => s.setFolderPickPending);
  const setFolderPickTarget = useStore((s) => s.setFolderPickTarget);
  // Finder opens on the host, so Browse… is hidden off-machine (the desktop
  // shell's own window counts as on it). The recents stay: they are exactly the
  // projects a remote device can reach.
  const canBrowse = useCanBrowseFolders();
  const browse = () => {
    setFolderPickTarget(null); // a plain browse opens a project rather than widening one
    setFolderPickPending(true);
    send({ type: 'pickFolder' });
  };
  const openRecent = (dir: string) => {
    send({ type: 'openProject', path: dir });
    useStore.getState().setActiveProject(dir);
  };
  const recents = recentDirs.filter((d) => !projects.some((p) => p.path === d)).slice(0, 8);
  return (
    <>
      {canBrowse && (
        <Menu.Item leftSection={<IconFolderOpen size={14} />} disabled={folderPickPending} onClick={browse}>
          Browse…
        </Menu.Item>
      )}
      {recents.length > 0 && <Menu.Label>Recent</Menu.Label>}
      {recents.map((d) => (
        <Menu.Item key={d} onClick={() => openRecent(d)} title={d} styles={{ itemLabel: { minWidth: 0 } }}>
          <Text size="xs" truncate="start" ff="monospace">
            {d}
          </Text>
        </Menu.Item>
      ))}
      {!canBrowse && recents.length === 0 && (
        <Menu.Item disabled>
          <Text size="xs">No recent folders on this machine</Text>
        </Menu.Item>
      )}
    </>
  );
}

/** The "+" that opens a project, in the desktop shell's projects panel. */
export function OpenProjectButton() {
  const folderPickPending = useStore((s) => s.folderPickPending);
  const guest = useIsGuest();
  if (guest) return null;
  return (
    <Menu position="bottom-end" width="min(320px, calc(100vw - 2rem))">
      <Menu.Target>
        <Tooltip label="Open project">
          <ActionIcon variant="subtle" color="gray" size="sm" disabled={folderPickPending} aria-label="Open project">
            {folderPickPending ? <Loader size={12} /> : <IconFolderPlus size={15} />}
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <OpenProjectItems />
      </Menu.Dropdown>
    </Menu>
  );
}

/**
 * One project's own menu — its folders, its work trees, closing it — for the
 * projects panel's project headers. The same actions the project tab's ⋯ menu
 * offers, with the confirm and work-tree dialogs it needs kept alongside.
 */
export function ProjectActionsMenu({
  project,
  target,
  onOpenChange,
  extraItems,
}: {
  project: Project;
  /** The menu button; must accept a ref (an ActionIcon does). */
  target: ReactElement;
  onOpenChange?: (open: boolean) => void;
  /** `Menu.Item`s the caller adds above the folder actions (New group…). */
  extraItems?: ReactNode;
}) {
  const path = project.path;
  const extraRoots = project.extraRoots ?? [];
  const worktrees = project.worktrees ?? [];
  const sessions = useStore((s) => s.sessions);
  const setFolderPickPending = useStore((s) => s.setFolderPickPending);
  const setFolderPickTarget = useStore((s) => s.setFolderPickTarget);
  const canBrowse = useCanBrowseFolders();
  const guest = useIsGuest();
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [worktreeModal, setWorktreeModal] = useState<{ target: string | null } | null>(null);
  if (guest) return null;
  const addFolder = () => {
    setFolderPickTarget(path);
    setFolderPickPending(true);
    send({ type: 'pickFolder' });
  };
  const worktreeLabel = (w: WorktreeInfo) => {
    const branch = w.branch ?? 'detached';
    const session = w.sessionId ? sessions[w.sessionId] : undefined;
    if (w.sessionId != null && !session) return { title: branch, hint: 'orphaned' };
    return session ? { title: session.name, hint: branch } : { title: branch, hint: null };
  };
  return (
    <>
      <Menu
        position="bottom-end"
        width="min(320px, calc(100vw - 2rem))"
        withinPortal
        onChange={onOpenChange}
      >
        <Menu.Target>{target}</Menu.Target>
        {/* Stopped: the header under it toggles the project open and shut. */}
        <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
          {extraItems}
          {extraItems && <Menu.Divider />}
          {canBrowse && (
            <Menu.Item leftSection={<IconFolderPlus size={14} />} onClick={addFolder}>
              Add folder…
            </Menu.Item>
          )}
          {extraRoots.length > 0 && <Menu.Label>Extra folders</Menu.Label>}
          {extraRoots.map((root) => (
            <Menu.Item
              key={root}
              color="red"
              leftSection={<IconFolderMinus size={14} />}
              onClick={() => setPendingRemove(root)}
            >
              <Text size="xs">
                Remove{' '}
                <Text span ff="monospace" truncate="start">
                  {root}
                </Text>
              </Text>
            </Menu.Item>
          ))}
          <Menu.Divider />
          <Menu.Item leftSection={<IconGitBranch size={14} />} onClick={() => setWorktreeModal({ target: null })}>
            New worktree…
          </Menu.Item>
          {worktrees.length > 0 && <Menu.Label>Worktrees</Menu.Label>}
          {worktrees.map((w) => {
            const label = worktreeLabel(w);
            return (
              <Menu.Item
                key={w.path}
                leftSection={<IconGitBranch size={14} />}
                onClick={() => setWorktreeModal({ target: w.path })}
              >
                <Text size="xs" truncate>
                  {label.title}
                  {label.hint && (
                    <Text span c="dimmed">
                      {' '}
                      · {label.hint}
                    </Text>
                  )}
                </Text>
              </Menu.Item>
            );
          })}
          <Menu.Divider />
          <Menu.Item onClick={() => send({ type: 'closeProject', path })}>Close project</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <ConfirmModal
        opened={pendingRemove !== null}
        title="Remove folder"
        message={`Remove ${pendingRemove ?? ''} from this project? Sessions in it lose access to it — nothing on disk is deleted.`}
        confirmLabel="Remove"
        confirmColor="red"
        onCancel={() => setPendingRemove(null)}
        onConfirm={() => {
          if (pendingRemove) send({ type: 'removeProjectRoot', project: path, path: pendingRemove });
          setPendingRemove(null);
        }}
      />
      {worktreeModal && (
        <WorktreeModal project={project} target={worktreeModal.target} onClose={() => setWorktreeModal(null)} />
      )}
    </>
  );
}
