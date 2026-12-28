import { useMemo, useState, type MouseEvent } from 'react';
import { ActionIcon, Group, Menu, Modal, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCheck, IconTag, IconX } from '@tabler/icons-react';
import { cleanTag, TAGS_MAX, type AssetInfo } from '@lines/shared';
import { tagsOn } from '../../lib/assets';
import { library, useGenStore } from '../../lib/gen';
import composer from '../Composer.module.css';
import './assets.css';

/** Suggested under the field, at most. */
const OFFERED_MAX = 8;

/** The field keeps the focus through a press on a tag, so typing goes on. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

/**
 * The tags of one asset, or of several: each to take off, and a field to add more. Of
 * several, one that only some have is dim, and a click puts it on all of them.
 */
export function TagEditor({ assets, autoFocus }: { assets: AssetInfo[]; autoFocus?: boolean }) {
  const all = useGenStore((s) => s.assets);
  const own = useGenStore((s) => s.tags);
  const known = useMemo(() => {
    const used = tagsOn(all);
    return [...used, ...own.filter((t) => !used.some((u) => u.tag === t.name)).map((t) => ({ tag: t.name, count: 0 }))];
  }, [all, own]);
  const [text, setText] = useState('');
  const [active, setActive] = useState(-1);
  const ids = assets.map((a) => a.id);
  const on = tagsOn(assets).sort((a, b) => a.tag.localeCompare(b.tag));
  const everywhere = new Set(on.filter((t) => t.count === assets.length).map((t) => t.tag));
  const query = cleanTag(text);
  const offered = known.filter((t) => !on.some((o) => o.tag === t.tag) && (!query || t.tag.includes(query)) && t.tag !== query).slice(0, OFFERED_MAX);
  const full = assets.every((a) => (a.tags?.length ?? 0) >= TAGS_MAX);
  const add = (raw: string) => {
    const tag = cleanTag(raw);
    setText('');
    setActive(-1);
    if (tag && !everywhere.has(tag)) void library.tag(ids, [tag]);
  };
  return (
    <div className="lines-tags" data-testid="tag-editor">
      {on.map(({ tag, count }) => (
        <span key={tag} className="lines-tag" data-some={count < assets.length || undefined}>
          {count < assets.length ? (
            <Tooltip label={`On ${count} of ${assets.length}. Click to put it on all`} openDelay={300}>
              <UnstyledButton onMouseDown={keepFocus} onClick={() => add(tag)}>
                {tag}
              </UnstyledButton>
            </Tooltip>
          ) : (
            tag
          )}
          <UnstyledButton className="lines-tag-off" aria-label={`Remove tag ${tag}`} onMouseDown={keepFocus} onClick={() => void library.tag(ids, [], [tag])}>
            <IconX size={10} stroke={2.4} />
          </UnstyledButton>
        </span>
      ))}
      {!full && (
        <input
          autoFocus={autoFocus}
          data-autofocus={autoFocus || undefined}
          value={text}
          placeholder={on.length ? 'Add…' : 'Add a tag…'}
          aria-label="Add a tag"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => {
            // A comma ends one, as Enter does.
            const parts = e.currentTarget.value.split(',');
            const rest = parts.pop()!;
            const done = parts.map(cleanTag).filter((t) => t && !everywhere.has(t));
            if (done.length) void library.tag(ids, done);
            setText(rest);
            setActive(-1);
          }}
          onBlur={() => add(text)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') add(active >= 0 && offered[active] ? offered[active].tag : text);
            else if (e.key === 'ArrowDown') setActive((i) => Math.min(offered.length - 1, i + 1));
            else if (e.key === 'ArrowUp') setActive((i) => Math.max(-1, i - 1));
            else if (e.key === 'Escape' && text) setText('');
            else if (e.key === 'Backspace' && !text && on.length) return void library.tag(ids, [], [on.at(-1)!.tag]);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
      )}
      {!full && offered.length > 0 && (
        <div className="lines-tags-offered" aria-label="Tags in use">
          {offered.map(({ tag }, i) => (
            // On the press: the field losing the focus would add what is half typed.
            <UnstyledButton key={tag} data-active={i === active || undefined} onMouseDown={(e) => (e.preventDefault(), add(tag))} onClick={(e) => e.detail === 0 && add(tag)}>
              {tag}
            </UnstyledButton>
          ))}
        </div>
      )}
    </div>
  );
}

/** The same over everything, for whatever a menu was about (`tagging`). Mounted once, and above a phone's open asset. */
export function TagDialog() {
  const ids = useGenStore((s) => s.tagging);
  const all = useGenStore((s) => s.assets);
  const assets = useMemo(() => all.filter((a) => ids?.includes(a.id)), [all, ids]);
  const close = () => useGenStore.setState({ tagging: null });
  return (
    <Modal opened={!!ids && assets.length > 0} onClose={close} title={assets.length > 1 ? `Tags on ${assets.length} assets` : `Tags on ${assets[0]?.name ?? ''}`} size="sm" centered zIndex={280}>
      <div className={composer.palette}>
        <TagEditor assets={assets} autoFocus />
      </div>
    </Modal>
  );
}

/** Which tags to show only: any number of them, and what is left has all. Nothing where there are none. `besides`: one everything here has. */
export function TagFilter({ assets, value, onChange, size = 26, besides }: { assets: readonly AssetInfo[]; value: string[]; onChange: (tags: string[]) => void; size?: number; besides?: string }) {
  // Of what the chosen ones leave: every other choice leads somewhere.
  const left = tagsOn(value.length ? assets.filter((a) => value.every((t) => a.tags?.includes(t))) : assets);
  const rows = [...value.map((tag) => ({ tag, count: left.find((t) => t.tag === tag)?.count ?? 0 })), ...left.filter((t) => !value.includes(t.tag) && t.tag !== besides)];
  if (!rows.length) return null;
  return (
    <Menu position="bottom-end" width={220} closeOnItemClick={false} returnFocus={false}>
      <Menu.Target>
        <Tooltip label={value.length ? `Tagged ${value.join(', ')}` : 'Filter by tag'} openDelay={400}>
          <ActionIcon variant={value.length ? 'light' : 'subtle'} color="gray" size={size} w={value.length ? 'auto' : undefined} px={value.length ? 7 : undefined} aria-label="Filter by tag" aria-pressed={value.length > 0}>
            <Group gap={4} wrap="nowrap">
              <IconTag size={14} />
              {value.length > 0 && (
                <Text span fz={11} maw={96} truncate>
                  {value.length > 1 ? value.length : value[0]}
                </Text>
              )}
            </Group>
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown mah={340}>
        <Menu.Label>Tags</Menu.Label>
        {value.length > 0 && (
          <Menu.Item leftSection={<IconX size={14} />} onClick={() => onChange([])}>
            Clear
          </Menu.Item>
        )}
        {rows.map(({ tag, count }) => (
          <Menu.CheckboxItem
            key={tag}
            checked={value.includes(tag)}
            checkIcon={<IconCheck size={14} />}
            rightSection={
              <Text span fz={10.5} c="dimmed">
                {count}
              </Text>
            }
            onChange={(on) => onChange(on ? [...value, tag] : value.filter((t) => t !== tag))}
          >
            {tag}
          </Menu.CheckboxItem>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
