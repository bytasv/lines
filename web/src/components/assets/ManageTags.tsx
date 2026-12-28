import { useMemo, useState, type ReactNode } from 'react';
import { ActionIcon, Group, Modal, Switch, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconPencil, IconPhotoPlus, IconPlus, IconSearch, IconTag, IconTrash, IconX } from '@tabler/icons-react';
import { cleanTag, type TagInfo } from '@lines/shared';
import { tagPlace, tagsOn } from '../../lib/assets';
import { library, useGenStore } from '../../lib/gen';
import composer from '../Composer.module.css';
import { PillSwitch } from '../PillSwitch';
import { addToTag, folderRef, type OpenLibraryTab } from './shared';
import { TagName } from './TagName';
import './assets.css';

type Order = 'use' | 'name';
const ORDERS: { value: Order; label: string }[] = [
  { value: 'use', label: 'Most used' },
  { value: 'name', label: 'A–Z' },
];

/** All tags: to create, rename and delete, to choose for the sidebar, and to put on more. Mounted once, open while `managingTags`. */
export function ManageTags({ onOpen }: { onOpen: OpenLibraryTab }) {
  const opened = useGenStore((s) => s.managingTags);
  const count = useGenStore((s) => s.tags.length);
  const close = () => useGenStore.setState({ managingTags: false });
  return (
    <Modal
      opened={opened}
      onClose={close}
      centered
      // As TagDialog: above the library shown while the machine is off.
      zIndex={280}
      size={560}
      title={
        <Group gap={8}>
          Tags
          <Text span fz={12} c="dimmed">
            {count.toLocaleString('en')}
          </Text>
        </Group>
      }
    >
      <TagList onOpen={onOpen} onClose={close} />
    </Modal>
  );
}

function TagList({ onOpen, onClose }: { onOpen: OpenLibraryTab; onClose: () => void }) {
  const tags = useGenStore((s) => s.tags);
  const assets = useGenStore((s) => s.assets);
  const uses = useMemo(() => new Map(tagsOn(assets).map((t) => [t.tag, t.count])), [assets]);
  const [text, setText] = useState('');
  const [order, setOrder] = useState<Order>('use');
  const [naming, setNaming] = useState<string | null>(null);
  /** Made just now, by id: on top, where they are seen. */
  const [fresh, setFresh] = useState<string[]>([]);
  const name = cleanTag(text);
  const isNew = !!name && !tags.some((t) => t.name === name);
  const used = (t: TagInfo) => uses.get(t.name) ?? 0;
  const rows = tags
    .filter((t) => t.name.includes(name))
    .sort((a, b) => Number(fresh.includes(b.id)) - Number(fresh.includes(a.id)) || (order === 'use' ? used(b) - used(a) : 0) || a.name.localeCompare(b.name));
  const make = async () => {
    const tag = await library.addTag(name, true);
    if (!tag) return;
    setFresh((f) => [...f, tag.id]);
    setText('');
  };
  const act = (label: string, t: TagInfo, icon: ReactNode, onClick: () => void, color = 'gray') => (
    <Tooltip label={label} openDelay={300}>
      <ActionIcon variant="subtle" color={color} size="sm" aria-label={`${label}: ${t.name}`} onClick={onClick}>
        {icon}
      </ActionIcon>
    </Tooltip>
  );
  return (
    <div className={`${composer.palette} lines-tag-list`}>
      <Group gap={8} wrap="nowrap">
        <label className="lines-search-field">
          <IconSearch size={13} style={{ flex: '0 0 auto' }} />
          <input
            data-autofocus
            value={text}
            placeholder="Find or create a tag"
            aria-label="Find or create a tag"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && isNew) void make();
              if (e.key !== 'Escape' || !text) return;
              e.stopPropagation();
              setText('');
            }}
          />
          {text && (
            <UnstyledButton aria-label="Clear" onClick={() => setText('')} style={{ display: 'flex' }}>
              <IconX size={12} />
            </UnstyledButton>
          )}
        </label>
        <PillSwitch aria-label="Order" value={order} onChange={setOrder} items={ORDERS} />
      </Group>
      <div>
        <div className="lines-tag-line" data-head>
          <span className="lines-tag-line-name">Tag</span>
          <span className="lines-tag-line-count">Assets</span>
          <span className="lines-tag-line-side">In sidebar</span>
        </div>
        <div className="lines-tag-lines">
          {isNew && (
            <UnstyledButton className="lines-tag-line" onClick={() => void make()}>
              <span className="lines-tag-line-name">
                <IconPlus size={14} />
                <span className="lines-gen-oneline">Create “{name}”</span>
              </span>
            </UnstyledButton>
          )}
          {rows.map((t) => (
            <div key={t.id} className="lines-tag-line" data-tag={t.name}>
              {naming === t.id ? (
                <TagName tag={t} onDone={() => setNaming(null)} />
              ) : (
                <UnstyledButton
                  className="lines-tag-line-name"
                  aria-label={`Open ${t.name}`}
                  onClick={() => {
                    onClose();
                    onOpen(folderRef(tagPlace(t)));
                  }}
                >
                  <IconTag size={14} />
                  <span className="lines-gen-oneline">{t.name}</span>
                </UnstyledButton>
              )}
              <Group gap={2} wrap="nowrap" className="lines-tag-line-acts">
                {act('Add assets', t, <IconPhotoPlus size={14} />, () => {
                  onClose();
                  addToTag(t, onOpen);
                })}
                {act('Rename', t, <IconPencil size={14} />, () => setNaming(t.id))}
                {act('Delete', t, <IconTrash size={14} />, () => void library.removeTag(t), 'red')}
              </Group>
              <span className="lines-tag-line-count">{used(t).toLocaleString('en')}</span>
              <span className="lines-tag-line-side">
                <Switch size="xs" checked={t.shown} aria-label={`${t.name} in the sidebar`} onChange={(e) => void library.showTag(t.id, e.currentTarget.checked)} />
              </span>
            </div>
          ))}
          {!rows.length && !isNew && (
            <Text size="xs" c="dimmed" ta="center" py="lg">
              No tags yet. Type a name to create one.
            </Text>
          )}
        </div>
      </div>
    </div>
  );
}
