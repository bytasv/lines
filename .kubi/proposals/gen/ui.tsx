import { useEffect, useState, type ReactNode } from 'react';
import { Menu, Slider, Tooltip, UnstyledButton } from '@mantine/core';
import { IconMovie, IconPhoto, IconVolume, IconWand } from '@tabler/icons-react';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import styles from '../../../web/src/components/Composer.module.css';
import { formatDuration, usd, type Kind, type Option, type ParamDef } from './catalog';

/* Gen AI proposal (design only): the controls its surfaces share. */

const GLYPHS = { image: IconPhoto, edit: IconWand, video: IconMovie, audio: IconVolume };
export function KindGlyph({ kind, size = 14 }: { kind: Kind; size?: number }) {
  const Glyph = GLYPHS[kind];
  return <Glyph size={size} style={{ flexShrink: 0 }} aria-hidden />;
}

export type MenuOption = { value: string; label: string; hint?: string };

/** The composer's quiet picker and frosted menu (its model and effort menus), as a standalone dropdown. */
export function QuietSelect({
  title,
  options,
  value,
  onChange,
  display,
  width,
  inline,
  position = 'bottom-start',
}: {
  title: string;
  options: MenuOption[];
  value?: string;
  onChange?: (value: string) => void;
  /** Fixed button content (an action menu such as "Move to"), instead of the selected label. */
  display?: ReactNode;
  width?: number;
  /** Rendered in place rather than in a portal: for a menu inside another popover. */
  inline?: boolean;
  position?: 'top-start' | 'bottom-start' | 'bottom-end' | 'top-end';
}) {
  const selected = options.find((o) => o.value === value);
  return (
    <Menu
      position={position}
      offset={6}
      width={width ?? 'max-content'}
      withinPortal={!inline}
      classNames={{
        dropdown: `${styles.palette} ${styles.menu}`,
        label: styles.menuLabel,
        item: styles.menuItem,
      }}
    >
      <Menu.Target>
        <UnstyledButton className={`${styles.palette} ${styles.picker}`} aria-label={title}>
          {display ?? selected?.label ?? title}
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{title}</Menu.Label>
        {options.map((o) => (
          <Menu.Item
            key={o.value}
            data-selected={(!display && o.value === value) || undefined}
            onClick={() => onChange?.(o.value)}
          >
            <div className={styles.menuRow}>
              <span className={styles.menuItemLabel}>{o.label}</span>
              {o.hint && <span className={styles.menuItemHint}>{o.hint}</span>}
            </div>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export interface GenDropdownProps {
  title: string;
  options: MenuOption[];
  value?: string;
  display?: string;
  width?: number;
}

/** QuietSelect holding its own selection, for a dropdown placed on its own. */
export function GenDropdown({ value, ...rest }: GenDropdownProps) {
  const [current, setCurrent] = useState(value);
  useEffect(() => setCurrent(value), [value]);
  return <QuietSelect {...rest} value={current} onChange={setCurrent} />;
}

const priceHint = (o: Option) =>
  o.hint ?? (o.unit !== undefined ? usd(o.unit) : o.factor !== undefined && o.factor !== 1 ? `×${o.factor} price` : undefined);

/** Duration: a short slider on the pills' track, with the value beside it. */
function DurationControl({ param, value, onChange }: { param: ParamDef; value: string; onChange: (value: string) => void }) {
  const range = param.range!;
  const seconds = Number(value);
  return (
    <Tooltip label={param.label} openDelay={400}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          height: 30,
          padding: '0 11px 0 12px',
          borderRadius: 8,
          background: 'light-dark(rgba(0, 0, 0, 0.03), rgba(255, 255, 255, 0.03))',
        }}
      >
        <Slider
          aria-label={param.label}
          w={104}
          size={3}
          thumbSize={11}
          color="var(--composer-strong)"
          min={range.min}
          max={range.max}
          step={range.step}
          marks={range.marks?.map((m) => ({ value: m }))}
          restrictToMarks={!!range.marks}
          label={null}
          value={seconds}
          onChange={(v) => onChange(String(v))}
          styles={{
            thumb: { background: 'var(--composer-text)', border: 0 },
            // Stops: small notches in the track, not beads on it.
            mark: { width: 3, height: 3, border: 0, borderRadius: 2, background: 'var(--composer-faint)' },
          }}
        />
        <span
          style={{
            minWidth: 26,
            textAlign: 'right',
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: '14px',
            color: 'light-dark(var(--mantine-color-black), #f2f2f2)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {formatDuration(seconds)}
        </span>
      </div>
    </Tooltip>
  );
}

/** One control per kind of setting, so a setting looks the same on every model. */
export function ParamControl({
  param,
  value,
  onChange,
  inline,
  position,
}: {
  param: ParamDef;
  value: string;
  onChange: (value: string) => void;
  inline?: boolean;
  position: 'top-start' | 'bottom-start' | 'bottom-end';
}) {
  if (param.range) return <DurationControl param={param} value={value} onChange={onChange} />;
  const options = param.options ?? [];
  const pills =
    param.concept === 'aspect' ||
    param.concept === 'count' ||
    (!param.concept && options.length <= 3 && options.every((o) => o.label.length <= 8));
  if (pills) {
    return (
      <PillSwitch
        aria-label={param.label}
        value={value}
        onChange={onChange}
        items={options.map((o) => ({
          value: o.value,
          label: o.label,
          tooltip: priceHint(o) ? `${param.label} · ${priceHint(o)}` : param.label,
        }))}
      />
    );
  }
  return (
    <QuietSelect
      title={param.label}
      value={value}
      onChange={onChange}
      options={options.map((o) => ({ value: o.value, label: o.label, hint: priceHint(o) }))}
      inline={inline}
      position={position}
    />
  );
}

export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 20,
        minHeight: 34,
        padding: '0 3px 0 7px',
      }}
    >
      <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--composer-menu-text)', whiteSpace: 'nowrap' }}>{label}</span>
      {children}
    </div>
  );
}
