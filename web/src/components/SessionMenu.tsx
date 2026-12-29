import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { Group, Menu, Text } from '@mantine/core';
import {
  IconArchive,
  IconArchiveOff,
  IconCircleCheck,
  IconFolderPlus,
  IconFolderSymlink,
  IconLock,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react';
import type { SessionGroup, SessionMeta } from '@lines/shared';
import { useCanOnSession } from '../lib/can';
import { useIsPhone } from '../lib/layout';
import { sessionActions, type SessionActions } from '../lib/sessionActions';
import { useStore } from '../store';
import { send } from '../ws';
import { ConfirmModal } from './ConfirmModal';

/** Keeps a click in a menu from reaching what it was opened from (a row is a link). */
function stop(e: SyntheticEvent) {
  e.preventDefault();
  e.stopPropagation();
}

/** Grouping a tab in the strip, where it need not be its session that moves. */
export interface TabGrouping {
  /** The groups on offer. */
  groups: SessionGroup[];
  /** The one the tab stands in. */
  current: string | null;
  /** Only the tab moves: it needs no rights on the session's machine, nor a way to reach it. */
  tabOnly: boolean;
  /** What the item that takes it out of its group is called. */
  leaveLabel: string;
  onMove: (groupId: string | null) => void;
  /** Make a group of this name and move the tab to it. */
  onCreate: (name: string) => void;
  /** A group cannot be made now. */
  createDisabled?: boolean;
}

/** "Move to group" with its submenu, or greyed with none to open. */
export function MoveToGroupItem({
  groups,
  current,
  leaveLabel,
  disabled,
  createDisabled,
  onMove,
  onNew,
}: {
  groups?: SessionGroup[];
  current: string | null | undefined;
  leaveLabel: string;
  disabled?: boolean;
  createDisabled?: boolean;
  onMove: (groupId: string | null) => void;
  onNew: () => void;
}) {
  if (disabled) {
    return (
      <Menu.Item disabled leftSection={<IconFolderSymlink size={15} />}>
        Move to group
      </Menu.Item>
    );
  }
  const inGroup = !!groups?.some((g) => g.id === current);
  return (
    <Menu.Sub>
      <Menu.Sub.Target>
        <Menu.Sub.Item leftSection={<IconFolderSymlink size={15} />}>Move to group</Menu.Sub.Item>
      </Menu.Sub.Target>
      <Menu.Sub.Dropdown onClick={stop} mah="60vh" style={{ overflowY: 'auto' }}>
        {inGroup && <Menu.Item onClick={() => onMove(null)}>{leaveLabel}</Menu.Item>}
        {groups
          ?.filter((g) => g.id !== current)
          .map((g) => (
            <Menu.Item key={g.id} onClick={() => onMove(g.id)}>
              {g.name}
            </Menu.Item>
          ))}
        {!!groups?.length && <Menu.Divider />}
        <Menu.Item disabled={createDisabled} leftSection={<IconFolderPlus size={14} />} onClick={onNew}>
          New group…
        </Menu.Item>
      </Menu.Sub.Dropdown>
    </Menu.Sub>
  );
}

/**
 * A session's actions, shared by the sidebar row's ⋮ and a tab's right-click menu.
 * Returns the menu items, and the two things that outlive the menu: the delete
 * confirmation, and the props of the `GroupNamePopover` "New group…" opens. The
 * caller renders those outside its dropdown.
 */
export function useSessionMenu({
  session,
  groups,
  groupKey,
  tabGrouping,
  unreachable,
  renameHint,
  onRename,
  onLeave,
  onFinish,
}: {
  session: SessionMeta;
  /** The project's sidebar groups, for "Move to group". */
  groups?: SessionGroup[];
  /** Where the project's groups are stored; absent hides "Move to group" (guests, shared rows). */
  groupKey?: string | null;
  /** The tab strip's own say in "Move to group", over `groups` and `groupKey`. */
  tabGrouping?: TabGrouping;
  /** The session's machine cannot be reached: the actions are listed but greyed out. */
  unreachable?: boolean;
  /** The gesture that also renames, shown beside "Rename". */
  renameHint?: string;
  onRename: () => void;
  /** Delete was sent. */
  onLeave?: (sessionId: string) => void;
  /** Complete or archive was sent. */
  onFinish?: (sessionId: string) => void;
}): {
  actions: SessionActions;
  items: ReactNode;
  confirmDialog: ReactNode;
  groupNaming: { opened: boolean; onClose: () => void; submitLabel: string; onSubmit: (name: string) => void };
} {
  const mayManage = useCanOnSession(session.id, 'manageSessions');
  const mayDelete = useCanOnSession(session.id, 'deleteSessions');
  const actions = sessionActions(session, { mayManage, mayDelete, hasGroupKey: !!groupKey, unreachable, groupsLocally: tabGrouping?.tabOnly });
  const { locked, disabled, showManage, showDelete, showGroup, canGroup, ending } = actions;
  const isPhone = useIsPhone();
  const setActionError = useStore((s) => s.setActionError);
  const createGroup = useStore((s) => s.createGroup);
  const moveSessionToGroup = useStore((s) => s.moveSessionToGroup);
  // A delete that has been sent but not echoed back. No optimistic removal: the
  // `sessionDeleted` echo stays the only thing that takes a row off the list, so a
  // delete that never lands leaves the row visible rather than silently "working".
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [namingGroup, setNamingGroup] = useState(false);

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
  const moveToGroup = (groupId: string | null) => {
    setActionError(null);
    if (tabGrouping) tabGrouping.onMove(groupId);
    else moveSessionToGroup(session.id, groupId);
  };

  const items = (
    <>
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
          disabled={disabled}
          leftSection={<IconPencil size={15} />}
          rightSection={
            renameHint ? (
              <Text size="xs" c="dimmed">
                {renameHint}
              </Text>
            ) : undefined
          }
          onClick={onRename}
        >
          Rename
        </Menu.Item>
      )}
      {showGroup && (
        <MoveToGroupItem
          groups={tabGrouping?.groups ?? groups}
          current={tabGrouping ? tabGrouping.current : session.groupId}
          leaveLabel={tabGrouping?.leaveLabel ?? 'Active'}
          disabled={!canGroup}
          createDisabled={tabGrouping?.createDisabled}
          onMove={moveToGroup}
          onNew={() => setNamingGroup(true)}
        />
      )}
      {(showManage || showDelete) && <Menu.Divider />}
      {ending === 'archived' ? (
        <>
          {showManage && (
            <Menu.Item
              disabled={disabled}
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
              disabled={disabled || deleting}
              leftSection={<IconTrash size={15} />}
              onClick={() => deleteSession({ confirmFirst: true })}
            >
              Delete…
            </Menu.Item>
          )}
        </>
      ) : ending === 'unstarted' ? (
        showDelete && (
          // No confirm: a session with no real prompt yet has nothing to lose.
          <Menu.Item
            color="red"
            disabled={disabled || deleting}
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
              disabled={disabled}
              leftSection={<IconCircleCheck size={15} />}
              onClick={() => {
                send({ type: 'completeSession', sessionId: session.id });
                onFinish?.(session.id);
              }}
            >
              Mark completed
            </Menu.Item>
            <Menu.Item
              disabled={disabled}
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
    </>
  );

  const confirmDialog = (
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
  );

  return {
    actions,
    items,
    confirmDialog,
    groupNaming: {
      opened: namingGroup,
      onClose: () => setNamingGroup(false),
      submitLabel: 'Create',
      onSubmit: (name) => {
        if (tabGrouping) tabGrouping.onCreate(name);
        else if (groupKey) moveToGroup(createGroup(groupKey, name));
      },
    },
  };
}
