import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Popover, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCheck, IconPhoto, IconSearch, IconStar, IconStarFilled, IconVolume, IconX } from '@tabler/icons-react';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import styles from '../../../web/src/components/Composer.module.css';
import { KIND_LABEL, KINDS, MODELS, listPrice, modelById, type Kind, type ModelDef } from './catalog';
import { KindGlyph } from './ui';

/*
 * Gen AI proposal (design only): the model picker. One list per type, your
 * starred and recent models first, then the featured ones, then the rest.
 * Typing searches every type at once: matches in the open type come first, the
 * others below under their own type. Arrow keys move, Enter picks, and left or
 * right changes the type while the search is empty.
 */

export interface PickerMemory {
  recent: string[];
  starred: string[];
  toggleStar: (id: string) => void;
}

type Section = { title: string; models: ModelDef[] };

const matches = (m: ModelDef, query: string) => {
  const text = `${m.name} ${m.maker} ${m.blurb} ${KIND_LABEL[m.kind]} ${m.sound ? 'sound audio' : ''}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

function sectionsFor(kind: Kind, query: string, recent: string[], starred: string[]): Section[] {
  const q = query.trim();
  if (q) {
    const found = MODELS.filter((m) => matches(m, q));
    return [kind, ...KINDS.filter((k) => k !== kind)]
      .map((k) => ({ title: KIND_LABEL[k], models: found.filter((m) => m.kind === k) }))
      .filter((s) => s.models.length);
  }
  const all = MODELS.filter((m) => m.kind === kind);
  const seen = new Set<string>();
  const take = (ids: (string | ModelDef)[]) =>
    ids
      .map((x) => (typeof x === 'string' ? modelById(x) : x))
      .filter((m) => m.kind === kind && !seen.has(m.id) && (seen.add(m.id), true));
  return [
    { title: 'Starred', models: take(starred) },
    { title: 'Recent', models: take(recent).slice(0, 3) },
    { title: 'Featured', models: take(all.filter((m) => m.featured)) },
    { title: `More ${KIND_LABEL[kind].toLowerCase()} models`, models: take(all) },
  ].filter((s) => s.models.length);
}

const PICKER_CSS = `
.gx-picker { width: 372px; display: flex; flex-direction: column; gap: 6px; padding: 5px; }
.gx-picker-search { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 9px; border-radius: 6px; background: light-dark(rgba(0,0,0,0.04), rgba(255,255,255,0.05)); color: var(--composer-menu-hint); }
.gx-picker-search input { flex: 1; min-width: 0; border: 0; outline: 0; padding: 0; background: transparent; color: var(--composer-menu-text); font: inherit; font-size: 12.5px; }
.gx-picker-search input::placeholder { color: var(--composer-menu-hint); }
.gx-picker-list { height: 322px; overflow-y: auto; overscroll-behavior: contain; margin: 0 -5px; padding: 0 5px; scrollbar-width: thin; scrollbar-color: light-dark(rgba(0,0,0,0.2), rgba(255,255,255,0.14)) transparent; }
.gx-picker-title { padding: 9px 9px 5px; font-size: 9.5px; font-weight: 600; line-height: 11px; letter-spacing: 0.5px; text-transform: uppercase; color: var(--composer-menu-hint); }
.gx-picker-list > .gx-picker-title:first-child { padding-top: 4px; }
.gx-row { position: relative; display: grid; grid-template-columns: 1fr auto; column-gap: 12px; align-items: center; min-height: 42px; padding: 5px 9px; border-radius: 6px; cursor: pointer; }
.gx-row[data-active] { background: var(--composer-quiet-hover); }
.gx-row-name { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12.5px; font-weight: 500; line-height: 16px; color: var(--composer-menu-text); white-space: nowrap; }
.gx-row-sub { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; line-height: 15px; color: light-dark(var(--mantine-color-gray-6), #858585); white-space: nowrap; }
.gx-row-sub > span { overflow: hidden; text-overflow: ellipsis; }
.gx-row-price { font-size: 11.5px; line-height: 16px; text-align: right; color: var(--composer-menu-text); font-variant-numeric: tabular-nums; white-space: nowrap; }
.gx-row-time { font-size: 11px; line-height: 15px; text-align: right; color: light-dark(var(--mantine-color-gray-6), #858585); font-variant-numeric: tabular-nums; }
.gx-row .gx-star { display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 4px; color: var(--composer-menu-hint); opacity: 0; transition: opacity 100ms ease, color 100ms ease; }
.gx-row[data-active] .gx-star, .gx-row .gx-star[data-on], .gx-row .gx-star:focus-visible { opacity: 1; }
.gx-row .gx-star:hover, .gx-row .gx-star[data-on] { color: var(--composer-menu-text); }
.gx-picker-foot { display: flex; justify-content: space-between; padding: 7px 9px 4px; border-top: 1px solid var(--composer-glass-border); font-size: 10.5px; line-height: 13px; color: var(--composer-menu-hint); }
.gx-picker-empty { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: var(--composer-menu-hint); font-size: 12px; text-align: center; }
`;

export function PickerPanel({
  value,
  onChoose,
  memory,
  autoFocus,
  onEscape,
}: {
  value: string;
  onChoose: (id: string) => void;
  memory: PickerMemory;
  autoFocus?: boolean;
  onEscape?: () => void;
}) {
  const [kind, setKind] = useState<Kind>(modelById(value).kind);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setKind(modelById(value).kind), [value]);
  useEffect(() => {
    if (autoFocus) input.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Starring or picking never reorders the open list under the pointer: the
  // order is settled per type and search.
  const order = useRef(memory);
  const [sections, ids] = useMemo(() => {
    order.current = memory;
    const s = sectionsFor(kind, query, memory.recent, memory.starred);
    return [s, s.flatMap((x) => x.models.map((m) => m.id))] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, query]);

  // A new list starts on the chosen model when it is there, else on the first row.
  useEffect(() => {
    setActive(!query && ids.includes(value) ? value : (ids[0] ?? ''));
    if (query) list.current?.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const move = (by: number) => {
    if (!ids.length) return;
    const next = ids[(Math.max(0, ids.indexOf(active)) + by + ids.length) % ids.length];
    setActive(next);
    list.current?.querySelector(`[data-model="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter' && active) onChoose(active);
    else if (e.key === 'Escape' && query) setQuery('');
    else if (e.key === 'Escape') onEscape?.();
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !query) {
      const at = KINDS.indexOf(kind) + (e.key === 'ArrowRight' ? 1 : -1);
      setKind(KINDS[(at + KINDS.length) % KINDS.length]);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="gx-picker" onKeyDown={onKeyDown}>
      <style>{PICKER_CSS}</style>
      <div className="gx-picker-search">
        <IconSearch size={14} style={{ flexShrink: 0 }} />
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder={`Search ${MODELS.length} models`}
          aria-label="Search models"
          spellCheck={false}
        />
        {query && (
          <UnstyledButton aria-label="Clear search" onClick={() => (setQuery(''), input.current?.focus())} style={{ display: 'flex', color: 'inherit' }}>
            <IconX size={13} />
          </UnstyledButton>
        )}
      </div>
      <PillSwitch
        aria-label="Model type"
        fullWidth
        value={query.trim() ? null : kind}
        onChange={(k) => {
          setQuery('');
          setKind(k as Kind);
          input.current?.focus();
        }}
        items={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
      />
      <div className="gx-picker-list" ref={list} role="listbox" aria-label="Models">
        {sections.length === 0 && (
          <div className="gx-picker-empty">
            <span>No model matches “{query.trim()}”.</span>
          </div>
        )}
        {sections.map((s) => [
          <div key={s.title} className="gx-picker-title">
            {s.title}
          </div>,
          ...s.models.map((m) => {
            const starred = memory.starred.includes(m.id);
            return (
              <div
                key={m.id}
                className="gx-row"
                role="option"
                aria-selected={m.id === value}
                data-model={m.id}
                data-active={m.id === active || undefined}
                onMouseMove={() => active !== m.id && setActive(m.id)}
                onClick={() => onChoose(m.id)}
              >
                <div style={{ minWidth: 0 }}>
                  <div className="gx-row-name">
                    {m.name}
                    {m.id === value && <IconCheck size={13} aria-label="Selected" />}
                    <UnstyledButton
                      className="gx-star"
                      data-on={starred || undefined}
                      aria-label={starred ? `Unstar ${m.name}` : `Star ${m.name}`}
                      aria-pressed={starred}
                      onClick={(e) => {
                        e.stopPropagation();
                        memory.toggleStar(m.id);
                      }}
                    >
                      {starred ? <IconStarFilled size={11} /> : <IconStar size={12} />}
                    </UnstyledButton>
                  </div>
                  <div className="gx-row-sub">
                    <span>{m.blurb}</span>
                    {m.refs.mode !== 'none' && m.kind !== 'edit' && (
                      <Tooltip label={m.refs.mode === 'required' ? `Needs a ${m.refs.label.toLowerCase()}` : `Takes a ${m.refs.label.toLowerCase()}`} openDelay={300}>
                        <IconPhoto size={12} style={{ flexShrink: 0, opacity: 0.8 }} />
                      </Tooltip>
                    )}
                    {m.sound && (
                      <Tooltip label="Makes its own sound" openDelay={300}>
                        <IconVolume size={12} style={{ flexShrink: 0, opacity: 0.8 }} />
                      </Tooltip>
                    )}
                  </div>
                </div>
                <div>
                  <div className="gx-row-price">{listPrice(m)}</div>
                  <div className="gx-row-time">~{m.time}</div>
                </div>
              </div>
            );
          }),
        ])}
      </div>
      <div className="gx-picker-foot">
        <span>↑↓ choose · ←→ type · ↵ use</span>
        <span>Prices from wiro</span>
      </div>
    </div>
  );
}

/** The composer's model button, opening the picker above it. */
export function ModelPicker({
  value,
  onChange,
  memory,
  position = 'top-start',
}: {
  value: string;
  onChange: (id: string) => void;
  memory: PickerMemory;
  position?: 'top-start' | 'bottom-start';
}) {
  const [opened, setOpened] = useState(false);
  const model = modelById(value);
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position={position}
      offset={8}
      classNames={{ dropdown: `${styles.palette} ${styles.menu}` }}
      styles={{ dropdown: { padding: 0 } }}
    >
      <Popover.Target>
        <UnstyledButton
          className={styles.picker}
          aria-label={`Model: ${model.name}`}
          aria-expanded={opened}
          data-open={opened || undefined}
          onClick={() => setOpened((o) => !o)}
          style={opened ? { color: 'var(--composer-picker-hover)', background: 'var(--composer-quiet-hover)' } : undefined}
        >
          <KindGlyph kind={model.kind} size={13} />
          {model.name}
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <PickerPanel
          value={value}
          memory={memory}
          autoFocus
          onEscape={() => setOpened(false)}
          onChoose={(id) => {
            onChange(id);
            setOpened(false);
          }}
        />
      </Popover.Dropdown>
    </Popover>
  );
}
