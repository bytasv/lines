import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { IconAlertTriangle, IconCheck, IconSearch } from '@tabler/icons-react';
import { Combobox, InputBase, TextInput, UnstyledButton, type PopoverProps } from '@mantine/core';
import { providerForModel, type ModelOption, type ModelProvider } from '@lines/shared';
import { useIsPhoneDevice } from '../lib/layout';
import type { DescribedItem } from '../lib/modelSelect';
import { ProviderMark } from './ProviderMark';
import { KEEPS_ESCAPE, Opener } from './gen/Opener';
import styles from './Composer.module.css';

const harness = { anthropic: 'Claude Code', openai: 'Codex', antigravity: 'Antigravity' };

const onMac = typeof navigator === 'undefined' || !/Win|Linux/.test(navigator.platform);

interface Family extends DescribedItem {
  provider: ModelProvider;
  versions: { id: string; label: string }[];
}

/** Every picker of one chat model: the composer's, a run's, a step's, a recipe's and the settings'. The caller says what is offered and what picking does. */
export function ChatModelMenu({
  options,
  models,
  value,
  selected = value,
  text = options.find((item) => item.value === value)?.label ?? value,
  disabled = false,
  onChange,
  onFix,
  compact = false,
  position,
  label = 'Model',
  field,
}: {
  options: DescribedItem[];
  /** Offers the older versions these carry. Absent where a choice has no place to keep one: everywhere but a chat. */
  models?: ModelOption[];
  value: string;
  selected?: string;
  /** What the closed control says. */
  text?: string;
  disabled?: boolean;
  onChange: (model: string, version?: string) => void;
  /** Opens the pane that fixes a `warningActionable` row, which is otherwise inert. */
  onFix?: () => void;
  /** Rendered in place, in a popover whose outside a portal would be. */
  compact?: boolean;
  position?: PopoverProps['position'];
  /** The control's accessible name. */
  label?: string;
  /** Closed, it is a form's field, like the Selects beside it, not bare text. */
  field?: { id?: string; label?: string; w?: number; readOnly?: boolean };
}) {
  const phone = useIsPhoneDevice();
  const versioned = !!models;
  const families: Family[] = Object.keys(harness).flatMap((provider) =>
    options
      .filter((item) => providerForModel(item.value) === provider)
      .map((item) => ({
        ...item,
        provider: providerForModel(item.value),
        versions: [
          { id: item.value, label: item.label },
          ...(models?.find((m) => m.id === item.value)?.versions ?? []),
        ],
      })),
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);
  const [history, setHistory] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [offset, setOffset] = useState(0);
  const [left, setLeft] = useState(0);
  const [touch, setTouch] = useState(false);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const matches = families.filter((family) =>
    [harness[family.provider], family.label, family.description]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const current = matches.find((m) => m.value === active) ?? matches[0];
  const versionsOpen = history && current && !current.disabled && current.versions.length > 1;

  function cancelHold() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  function dismissVersions() {
    setHistory(false);
    setHighlight(-1);
    cancelHold();
  }

  function close() {
    dismissVersions();
    setOpen(false);
    setQuery('');
  }

  const fixable = (family: Family) => !!onFix && !!family.warningActionable;

  function choose(family: Family, version?: string) {
    if (family.disabled && !fixable(family)) return;
    close();
    trigger.current?.focus({ preventScroll: true });
    if (family.disabled) onFix?.();
    else onChange(family.value, version === family.value ? undefined : version);
  }

  function showHistory() {
    setHistory(true);
    setHighlight(-1);
  }

  function startHold(event: PointerEvent, family: Family) {
    cancelHold();
    longPressed.current = false;
    if (event.pointerType === 'mouse') return;
    setTouch(true);
    setActive(family.value);
    if (family.disabled || family.versions.length < 2) return;
    timer.current = setTimeout(() => {
      longPressed.current = true;
      showHistory();
    }, 420);
  }

  function align() {
    if (!current || !menu) return;
    const row = rows.current.get(current.value);
    if (!row) return;
    const rect = menu.getBoundingClientRect();
    setLeft(
      rect.right + 178 <= window.innerWidth
        ? menu.offsetWidth
        : rect.left >= 178
        ? -170
        : Math.max(0, menu.offsetWidth - 176),
    );
    const scale = rect.height / menu.offsetHeight || 1;
    const top = (row.getBoundingClientRect().top - rect.top) / scale;
    const height = card.current?.offsetHeight ?? 0;
    setOffset(Math.max(0, Math.min(top, menu.offsetHeight - height)));
  }

  useLayoutEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (!touch) search.current?.focus({ preventScroll: true });
      if (current) rows.current.get(current.value)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, query, menu]);

  useLayoutEffect(() => {
    if (!versionsOpen) {
      setHighlight(-1);
      return;
    }
    align();
    const observer = new ResizeObserver(align);
    if (menu) observer.observe(menu);
    window.addEventListener('resize', align);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', align);
    };
  }, [versionsOpen, current?.value, query, menu]);

  useEffect(() => {
    if (!open || !versioned) return;
    const win = window;
    const modifier = onMac ? 'Meta' : 'Control';
    const keyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === modifier && !event.repeat) showHistory();
    };
    const keyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === modifier) dismissVersions();
    };
    win.addEventListener('keydown', keyDown, true);
    win.addEventListener('keyup', keyUp, true);
    win.addEventListener('blur', dismissVersions);
    return () => {
      cancelHold();
      win.removeEventListener('keydown', keyDown, true);
      win.removeEventListener('keyup', keyUp, true);
      win.removeEventListener('blur', dismissVersions);
    };
  }, [open, versioned]);

  function navigate(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (versionsOpen) dismissVersions();
      else {
        close();
        trigger.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' || event.key.startsWith('Arrow')) event.stopPropagation();
    if (!current) return;
    const key = event.key;
    if (key === 'Enter') {
      event.preventDefault();
      choose(current, versionsOpen && highlight >= 0 ? current.versions[highlight]?.id : undefined);
    } else if (versionsOpen && key === 'ArrowRight') {
      event.preventDefault();
      setHighlight(0);
    } else if (versionsOpen && key === 'ArrowLeft') {
      event.preventDefault();
      setHighlight(-1);
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault();
      const direction = key === 'ArrowUp' ? -1 : 1;
      if (versionsOpen && highlight >= 0) {
        const count = current.versions.length;
        setHighlight((highlight + direction + count) % count);
      } else {
        const next = matches[(matches.indexOf(current) + direction + matches.length) % matches.length];
        setActive(next.value);
        rows.current.get(next.value)?.scrollIntoView({ block: 'nearest' });
        search.current?.focus({ preventScroll: true });
      }
    }
  }

  function toggle(event: MouseEvent) {
    if (open) return close();
    setTouch(phone || window.matchMedia('(pointer: coarse)').matches);
    setActive(value);
    setHistory(versioned && (onMac ? event.metaKey : event.ctrlKey));
    setOpen(true);
  }

  if (field?.readOnly) return <TextInput id={field.id} label={field.label} w={field.w} value={text} readOnly />;

  const control = {
    ref: trigger,
    type: 'button',
    disabled,
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    onClick: toggle,
    ...(open ? { ...KEEPS_ESCAPE, onKeyDown: navigate } : {}),
  } as const;

  return (
    <Opener
      phone={phone}
      title={label}
      opened={open}
      padding={0}
      chat={{ inline: compact, end: compact }}
      position={position}
      roles={!field?.id}
      onChange={(next) => {
        if (!next) close();
      }}
      target={
        field ? (
          <InputBase
            {...control}
            component="button"
            pointer
            size="xs"
            id={field.id}
            label={field.label}
            w={field.w}
            aria-label={`${label}: ${text}`}
            rightSection={<Combobox.Chevron size="xs" />}
            rightSectionPointerEvents="none"
          >
            <span className={styles.fieldText}>{text}</span>
          </InputBase>
        ) : (
          <UnstyledButton {...control} className={styles.picker} aria-label={label}>
            <span className={styles.pickerLabel}>{text}</span>
          </UnstyledButton>
        )
      }
    >
      <div
        className={styles.chatModels}
        ref={setMenu}
        onKeyDown={navigate}
        // The focus stays on the search, where the keys go from.
        onMouseDown={(event) => {
          const at = event.target as HTMLElement;
          if (at !== search.current && !at.matches('.lines-gen-picker-list')) event.preventDefault();
        }}
      >
        <div className="lines-gen-picker">
          <label className="lines-gen-picker-search">
            <IconSearch size={14} />
            <input
              {...KEEPS_ESCAPE}
              autoFocus={!touch}
              ref={search}
              type="text"
              aria-label="Search models"
              placeholder={'Search ' + families.length + ' models'}
              value={query}
              onChange={(event) => {
                setActive(value);
                setQuery(event.target.value);
                setHighlight(-1);
                if (touch) dismissVersions();
              }}
            />
          </label>
          <div
            className="lines-gen-picker-list"
            // Of a few models, no taller than they are. Of all of them, so it keeps its height during a search.
            style={{ maxHeight: families.length * (phone ? 52 : 42) + new Set(families.map((f) => f.provider)).size * 28 }}
            onScroll={() => {
              cancelHold();
              if (versionsOpen) align();
            }}
          >
            {!matches.length && <div className="lines-gen-picker-empty">No matching models</div>}
            {matches.map((family, index) => {
              const chosen = family.value === value;
              return (
                <div key={family.value}>
                  {matches[index - 1]?.provider !== family.provider && (
                    <div className="lines-gen-picker-title" style={index === 0 ? { paddingTop: 4 } : undefined}>
                      {harness[family.provider]}
                    </div>
                  )}
                  <button
                    {...KEEPS_ESCAPE}
                    // A sheet gives its first button the focus otherwise, and a search that had it would bring the keyboard up.
                    data-autofocus={(phone && family === current) || undefined}
                    type="button"
                    className="lines-gen-row"
                    aria-pressed={chosen}
                    data-cannot={family.disabled || undefined}
                    aria-disabled={(family.disabled && !fixable(family)) || undefined}
                    title={fixable(family) ? family.warning + ' — open Updates' : family.warning}
                    ref={(button) => {
                      if (button) rows.current.set(family.value, button);
                      else rows.current.delete(family.value);
                    }}
                    data-active={family === current || undefined}
                    onPointerMove={(event) => {
                      if (event.pointerType !== 'mouse') {
                        if (Math.abs(event.movementX) + Math.abs(event.movementY) > 5) cancelHold();
                        return;
                      }
                      setTouch(false);
                      setActive(family.value);
                      setHighlight(-1);
                    }}
                    onFocus={() => {
                      setActive(family.value);
                      setHighlight(-1);
                    }}
                    onPointerDown={(event) => startHold(event, family)}
                    onPointerUp={cancelHold}
                    onPointerCancel={cancelHold}
                    onContextMenu={(event) => event.preventDefault()}
                    onClick={() => {
                      if (longPressed.current) {
                        longPressed.current = false;
                        return;
                      }
                      choose(family);
                    }}
                  >
                    <span className="lines-gen-row-mark">
                      <ProviderMark provider={family.provider} size={15} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="lines-gen-row-name">
                        {family.label}
                        {family.warning && <IconAlertTriangle size={13} />}
                        {chosen && <IconCheck size={13} />}
                      </div>
                      <div className="lines-gen-row-sub">
                        <span>{family.warning ?? family.description}</span>
                      </div>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
          {versioned && (
            <div className="lines-gen-picker-foot">
              {touch ? (
                'Hold a model for older versions'
              ) : (
                <>
                  Hold <kbd>{onMac ? '⌘' : 'Ctrl'}</kbd> for older versions
                </>
              )}
            </div>
          )}
        </div>
        {versionsOpen && (
          <div ref={card} style={{ position: 'absolute', top: offset, left, paddingInline: 2.5, width: 170, zIndex: 2 }}>
            <div
              className={styles.menu}
              style={{ padding: 5, gap: 0, maxHeight: menu?.offsetHeight, overflowY: 'auto' }}
            >
              <div className="lines-gen-row-name" style={{ height: 29, padding: '0 9px', fontSize: 11 }}>
                <ProviderMark provider={current.provider} size={15} />
                {current.label.replace(/(GPT-)?[0-9.]+/g, '').trim()}
              </div>
              {current.versions.map((version, index) => {
                const chosen = version.id === selected;
                return (
                  <button
                    {...KEEPS_ESCAPE}
                    key={version.id}
                    aria-pressed={chosen}
                    type="button"
                    className="lines-gen-row version"
                    data-active={(highlight < 0 ? chosen : highlight === index) || undefined}
                    onFocus={() => setHighlight(index)}
                    onPointerEnter={() => setHighlight(index)}
                    onClick={() => choose(current, version.id)}
                  >
                    {version.label.match(/[0-9.]+/)?.[0] ?? version.label}
                    {chosen && <IconCheck size={13} />}
                    {index === 0 && <small>Default</small>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Opener>
  );
}
