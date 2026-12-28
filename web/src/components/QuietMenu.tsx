import { Fragment, useState, type ReactNode } from 'react';
import { Menu, Tooltip, UnstyledButton } from '@mantine/core';
import styles from './Composer.module.css';

export interface QuietMenuOption {
  value: string;
  label: string;
  /** At the row's far end, quieter. */
  hint?: ReactNode;
  icon?: ReactNode;
  /** Chosen, where `value` does not say: in a menu of more than one choice. */
  on?: boolean;
}

/** The composer's quiet picker and frosted menu, as a dropdown for one choice. */
export function QuietMenu({
  title,
  options,
  more = [],
  value,
  onChange,
  display,
  width,
  inline,
  position = 'bottom-start',
  disabled,
  tooltip,
}: {
  title: string;
  options: QuietMenuOption[];
  /** A second choice, under a line. */
  more?: QuietMenuOption[];
  value?: string;
  onChange: (value: string) => void;
  /** The button's own words, instead of the selected label. */
  display?: ReactNode;
  width?: number;
  /** Rendered in place rather than in a portal: for a menu inside another popover, whose outside a portal would be. */
  inline?: boolean;
  position?: 'top-start' | 'bottom-start' | 'bottom-end' | 'top-end';
  disabled?: boolean;
  tooltip?: string;
}) {
  const [opened, setOpened] = useState(false);
  const selected = options.find((o) => o.value === value);
  const button = (
    <UnstyledButton className={`${styles.palette} ${styles.picker}`} aria-label={title} disabled={disabled}>
      {display ?? (
        <>
          {selected?.icon}
          {selected?.label ?? title}
        </>
      )}
    </UnstyledButton>
  );
  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      position={position}
      offset={6}
      width={width ?? 'max-content'}
      withinPortal={!inline}
      classNames={{ dropdown: `${styles.palette} ${styles.menu}`, label: styles.menuLabel, item: styles.menuItem }}
      // A long list (ratios, voices) scrolls rather than leaving the window.
      styles={{ dropdown: { maxHeight: 'min(430px, 60vh)', overflowY: 'auto', scrollbarWidth: 'thin' }, item: { flexShrink: 0 } }}
    >
      <Menu.Target>
        {/* In a span, so a disabled button still tells why. */}
        <span className={styles.anchor}>
          {tooltip ? (
            // Not over its own open menu.
            <Tooltip label={tooltip} openDelay={400} disabled={opened}>
              {button}
            </Tooltip>
          ) : (
            button
          )}
        </span>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{title}</Menu.Label>
        {[...options, ...more].map((o, i) => (
          <Fragment key={`${i} ${o.value}`}>
          {i === options.length && <Menu.Divider />}
          <Menu.Item data-selected={(o.on ?? o.value === value) || undefined} onClick={() => onChange(o.value)}>
            <div className={styles.menuRow}>
              <span className={styles.menuItemLabel}>
                {o.icon && <span style={{ display: 'flex', justifyContent: 'center', width: 16 }}>{o.icon}</span>}
                {o.label}
              </span>
              {o.hint && <span className={styles.menuItemHint}>{o.hint}</span>}
            </div>
          </Menu.Item>
          </Fragment>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
