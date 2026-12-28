import { useMemo, useState, type ReactNode } from 'react';
import { Checkbox, Popover, UnstyledButton } from '@mantine/core';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { cleanTag, type TagInfo } from '@lines/shared';
import { library, useGenStore } from '../../lib/gen';
import composer from '../Composer.module.css';
import './assets.css';

type Tick = 'on' | 'some' | 'off';
const TICKS: Tick[] = ['on', 'some', 'off'];

/**
 * All tags to tick, under a field that finds one or makes a new one. `note`: at a row's far
 * end. With the arrows and Enter too.
 */
export function TagTicks({ tick, note, onTick, onCreate }: { tick: (tag: TagInfo) => Tick; note: (tag: TagInfo) => ReactNode; onTick: (tag: TagInfo, on: boolean) => void; onCreate: (name: string) => void }) {
  const tags = useGenStore((s) => s.tags);
  const [text, setText] = useState('');
  const [active, setActive] = useState(-1);
  // The ticked ones first, as they were when it was opened: no row moves from under the pointer.
  const [order] = useState(() => new Map([...tags].sort((a, b) => TICKS.indexOf(tick(a)) - TICKS.indexOf(tick(b))).map((t, i) => [t.id, i])));
  const name = cleanTag(text);
  const rows = tags.filter((t) => t.name.includes(name)).sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1));
  const isNew = !!name && !tags.some((t) => t.name === name);
  const make = () => {
    onCreate(name);
    setText('');
    setActive(-1);
  };
  return (
    <div className={`${composer.palette} lines-ticks`}>
      <label className="lines-search-field">
        <IconSearch size={13} style={{ flex: '0 0 auto' }} />
        <input
          autoFocus
          value={text}
          placeholder="Find or create a tag"
          aria-label="Find or create a tag"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setActive(-1);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const chosen = rows[active] ?? (rows.length === 1 ? rows[0] : undefined);
            if (e.key === 'ArrowDown') setActive((i) => Math.min(rows.length - 1, i + 1));
            else if (e.key === 'ArrowUp') setActive((i) => Math.max(-1, i - 1));
            else if (e.key === 'Enter' && isNew && active < 0) make();
            else if (e.key === 'Enter' && chosen) onTick(chosen, tick(chosen) !== 'on');
            else return;
            e.preventDefault();
          }}
        />
      </label>
      <div className="lines-ticks-list">
        {isNew && (
          <UnstyledButton className="lines-tick" onClick={make}>
            <IconPlus size={14} />
            <span className="lines-gen-oneline">Create “{name}”</span>
          </UnstyledButton>
        )}
        {rows.map((t, i) => {
          const now = tick(t);
          return (
            <label key={t.id} className="lines-tick" data-active={i === active || undefined} ref={i === active ? (el) => void el?.scrollIntoView({ block: 'nearest' }) : undefined}>
              <Checkbox size="xs" tabIndex={-1} {...(now === 'some' ? { variant: 'outline', iconColor: 'var(--mantine-color-text)' } : {})} checked={now === 'on'} indeterminate={now === 'some'} aria-label={t.name} onChange={() => onTick(t, now !== 'on')} />
              <span className="lines-gen-oneline">{t.name}</span>
              <span className="lines-tick-note">{note(t)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/** The tags of these assets, however many: a tick puts one on all of them, or takes it off all. */
function TagsOf({ ids }: { ids: string[] }) {
  const assets = useGenStore((s) => s.assets);
  const on = useMemo(() => {
    const those = new Set(ids);
    const uses = new Map<string, number>();
    for (const a of assets) if (those.has(a.id)) for (const t of a.tags ?? []) uses.set(t, (uses.get(t) ?? 0) + 1);
    return uses;
  }, [assets, ids]);
  const some = (t: TagInfo) => on.get(t.name) ?? 0;
  return (
    <TagTicks
      tick={(t) => (some(t) === 0 ? 'off' : some(t) === ids.length ? 'on' : 'some')}
      note={(t) => (some(t) && some(t) < ids.length ? `on ${some(t).toLocaleString('en')}` : '')}
      onTick={(t, put) => void library.tagAll(ids, t.name, put)}
      onCreate={(name) => void library.tagAll(ids, name, true)}
    />
  );
}

/** Opens that from a button of the place's own. */
export function TagPicker({ ids, position = 'bottom-end', children }: { ids: string[]; position?: 'bottom-end' | 'right-start'; children: (open: boolean, toggle: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover opened={open} onChange={setOpen} position={position} width={250} shadow="md" withinPortal>
      <Popover.Target>{children(open, () => setOpen((o) => !o)) as never}</Popover.Target>
      <Popover.Dropdown p={6}>
        <TagsOf ids={ids} />
      </Popover.Dropdown>
    </Popover>
  );
}
