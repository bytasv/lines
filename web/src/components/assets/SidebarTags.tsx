import { useMemo, useState } from 'react';
import { ActionIcon, Box, Menu, Popover, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconDotsVertical, IconTag, IconTags } from '@tabler/icons-react';
import { tagPlace, tagsOn } from '../../lib/assets';
import { library, useGenStore } from '../../lib/gen';
import { useTagDrop } from '../gen/AssetDrop';
import { folderRef, OpenItems, TagMenuItems, type LibraryRef, type OpenLibraryTab } from './shared';
import { TagName } from './TagName';
import { TagTicks } from './TagPicker';
import type { useRightClick } from './useRightClick';

/** The tags chosen for the asset browser, under its folders, and where they are chosen. Each opens as a folder does, and takes what is dropped on it. */
export function SidebarTags({ open, onOpen, right }: { open: LibraryRef | null; onOpen: OpenLibraryTab; right: ReturnType<typeof useRightClick> }) {
  const tags = useGenStore((s) => s.tags);
  const assets = useGenStore((s) => s.assets);
  const uses = useMemo(() => new Map(tagsOn(assets).map((t) => [t.tag, t.count])), [assets]);
  const [choosing, setChoosing] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const drop = useTagDrop();
  const shown = tags.filter((t) => t.shown);
  return (
    <>
      <div className="lines-gen-browser-label">
        <Text size="xs" fw={600} c="dimmed" tt="uppercase">
          Tags
        </Text>
        <Popover opened={choosing} onChange={setChoosing} position="right-start" offset={10} width={250} shadow="md" withinPortal>
          <Popover.Target>
            <Tooltip label="Choose tags" disabled={choosing}>
              <ActionIcon variant={choosing ? 'light' : 'subtle'} color="gray" size="sm" aria-label="Choose tags" onClick={() => setChoosing((c) => !c)}>
                <IconAdjustmentsHorizontal size={15} />
              </ActionIcon>
            </Tooltip>
          </Popover.Target>
          <Popover.Dropdown p={6}>
            <Text fz={11.5} fw={500} c="dimmed" px={8} pt={4} pb={8}>
              Show in the sidebar
            </Text>
            <TagTicks
              tick={(t) => (t.shown ? 'on' : 'off')}
              note={(t) => (uses.get(t.name) ?? 0).toLocaleString('en')}
              onTick={(t, on) => void library.showTag(t.id, on)}
              onCreate={(name) => void library.addTag(name, true)}
            />
            <UnstyledButton
              className="lines-ticks-foot"
              onClick={() => {
                setChoosing(false);
                useGenStore.setState({ managingTags: true });
              }}
            >
              <IconTags size={14} />
              Manage tags…
            </UnstyledButton>
          </Popover.Dropdown>
        </Popover>
      </div>
      {shown.map((t) => {
        const ref = folderRef(tagPlace(t));
        const items = <TagMenuItems tag={t} onOpen={onOpen} onRename={() => setNaming(t.id)} />;
        return (
          <div
            key={t.id}
            className="lines-row"
            data-ref={ref}
            data-selected={open === ref || undefined}
            data-menu-open={menu === t.id || right.on === t.id || undefined}
            role="button"
            tabIndex={0}
            aria-label={t.name}
            style={{ paddingLeft: 8 }}
            onClick={(e) => naming !== t.id && onOpen(ref, e.metaKey || e.ctrlKey ? 'background' : 'preview')}
            onDoubleClick={() => naming !== t.id && onOpen(ref, 'keep')}
            onAuxClick={(e) => e.button === 1 && onOpen(ref, 'background')}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
              e.preventDefault();
              onOpen(ref, e.key === 'Enter' ? 'keep' : 'preview');
            }}
            onContextMenu={(e) =>
              right.open(
                e,
                t.id,
                <>
                  <OpenItems onOpen={(how) => onOpen(ref, how)} />
                  {items}
                </>,
              )
            }
            {...drop(t.name)}
          >
            <IconTag size={14} />
            {naming === t.id ? (
              <TagName tag={t} onDone={() => setNaming(null)} />
            ) : (
              <Text fz={13} lh="18px" fw={open === ref ? 500 : 400} truncate style={{ flex: 1, minWidth: 0 }}>
                {t.name}
              </Text>
            )}
            <Text className="lines-row-time" fz={10} c="dimmed">
              {uses.get(t.name)?.toLocaleString('en') ?? ''}
            </Text>
            <Box className="lines-row-kebab" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <Menu withinPortal position="bottom-end" returnFocus={false} width={190} opened={menu === t.id} onChange={(o) => setMenu(o ? t.id : null)}>
                <Menu.Target>
                  <ActionIcon variant={menu === t.id ? 'light' : 'subtle'} color="gray" size="sm" aria-label={`Actions for ${t.name}`}>
                    <IconDotsVertical size={14} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>{items}</Menu.Dropdown>
              </Menu>
            </Box>
          </div>
        );
      })}
      {!shown.length && (
        <UnstyledButton className="lines-row lines-tags-none" onClick={() => setChoosing(true)}>
          {tags.length ? 'Choose tags to keep here' : 'Create a tag'}
        </UnstyledButton>
      )}
    </>
  );
}
