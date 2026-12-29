import { useState, type ReactNode } from 'react';
import { Box, Menu, Tooltip } from '@mantine/core';
import {
  IconArrowDown,
  IconArrowUp,
  IconBell,
  IconBellOff,
  IconPalette,
  IconPencil,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { ColoredGroup } from '../lib/sessionGroups';
import { useStore } from '../store';
import { ConfirmModal } from './ConfirmModal';
import { ColorSwatches } from './ProjectAppearance';
import { MUTE_TOOLTIP } from './SessionGroupSection';

/**
 * A session group's actions, shared by its header in the sidebar and its name in the tab
 * strip. Returns the menu items, and the two things that outlive the menu: the delete
 * confirmation, and what the field "Rename" opens needs. The caller renders those outside
 * its dropdown.
 */
export function useGroupMenu({
  group,
  groupKey,
  count,
  canEdit,
  tabsOnly,
  place,
  onCloseTabs,
}: {
  group: ColoredGroup;
  /** Where the project's groups are stored. */
  groupKey: string;
  /** How many sessions deleting it lets go of. */
  count: number;
  /** The group is the user's to change. */
  canEdit: boolean;
  /** A group of the tab strip only: `count` is of tabs, and it has nothing to mute. */
  tabsOnly?: boolean;
  /** Where it stands among its project's groups, for Move up/down. */
  place?: { index: number; total: number };
  onCloseTabs?: () => void;
}): {
  items: ReactNode;
  confirmDialog: ReactNode;
  rename: { opened: boolean; onClose: () => void; onSubmit: (name: string) => void };
} {
  const renameGroup = useStore((s) => s.renameGroup);
  const deleteGroup = useStore((s) => s.deleteGroup);
  const moveGroup = useStore((s) => s.moveGroup);
  const toggleGroupMuted = useStore((s) => s.toggleGroupMuted);
  const setGroupColor = useStore((s) => s.setGroupColor);
  const [renaming, setRenaming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const items = (
    <>
      {canEdit && (
        <>
          <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setRenaming(true)}>
            Rename
          </Menu.Item>
          <Menu.Sub>
            <Menu.Sub.Target>
              <Menu.Sub.Item leftSection={<IconPalette size={14} />}>Colour</Menu.Sub.Item>
            </Menu.Sub.Target>
            <Menu.Sub.Dropdown onClick={(e) => e.stopPropagation()}>
              <Box p={6}>
                <ColorSwatches value={group.color} onChange={(color) => setGroupColor(groupKey, group.id, color)} />
              </Box>
            </Menu.Sub.Dropdown>
          </Menu.Sub>
          {place && (
            <>
              <Menu.Item
                leftSection={<IconArrowUp size={14} />}
                disabled={place.index === 0}
                onClick={() => moveGroup(groupKey, place.index, place.index - 1)}
              >
                Move up
              </Menu.Item>
              <Menu.Item
                leftSection={<IconArrowDown size={14} />}
                disabled={place.index === place.total - 1}
                onClick={() => moveGroup(groupKey, place.index, place.index + 1)}
              >
                Move down
              </Menu.Item>
            </>
          )}
          {!tabsOnly && (
            <Tooltip label={MUTE_TOOLTIP} multiline maw={260} withArrow position="left">
              <Menu.Item
                leftSection={group.muted ? <IconBell size={14} /> : <IconBellOff size={14} />}
                onClick={() => toggleGroupMuted(groupKey, group.id)}
              >
                {group.muted ? 'Unmute' : 'Mute'}
              </Menu.Item>
            </Tooltip>
          )}
        </>
      )}
      {onCloseTabs && (
        <Menu.Item leftSection={<IconX size={14} />} onClick={onCloseTabs}>
          Close tabs
        </Menu.Item>
      )}
      {canEdit && (
        <>
          <Menu.Divider />
          <Menu.Item color="red" leftSection={<IconTrash size={14} />} onClick={() => setConfirmingDelete(true)}>
            Delete group
          </Menu.Item>
        </>
      )}
    </>
  );

  const members = tabsOnly
    ? `Its ${count === 1 ? 'tab stays' : `${count} tabs stay`} open.`
    : `Its ${count === 1 ? 'session returns' : `${count} sessions return`} to Active.`;
  const confirmDialog = (
    <ConfirmModal
      opened={confirmingDelete}
      title="Delete group"
      message={`Delete group “${group.name}”?${count ? ` ${members}` : ''}`}
      confirmLabel="Delete group"
      confirmColor="red"
      onConfirm={() => {
        setConfirmingDelete(false);
        deleteGroup(groupKey, group.id);
      }}
      onCancel={() => setConfirmingDelete(false)}
    />
  );

  return {
    items,
    confirmDialog,
    rename: {
      opened: renaming,
      onClose: () => setRenaming(false),
      onSubmit: (name) => renameGroup(groupKey, group.id, name),
    },
  };
}
