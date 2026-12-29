import { Menu, ThemeIcon, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import type { DescribedItem } from '../lib/modelSelect';
import { MENU_TRANSITION, SPRING_EASE } from './EffortMenu';
import { PressTooltip as Tooltip } from './PressTooltip';
import styles from './Composer.module.css';

/** The model picker of the composer and of a run's steps. The caller says what is offered and what picking does. */
export function ModelMenu({
  options,
  value,
  text,
  onChange,
  onFix,
  disabled,
  position = 'top-start',
  inline,
  touch,
  label = 'Model',
}: {
  options: DescribedItem[];
  /** The one in use, to mark it in the list. */
  value?: string;
  /** What the button says. */
  text: string;
  onChange: (value: string) => void;
  /** Opens the pane that fixes a `warningActionable` row, which is otherwise inert. */
  onFix?: () => void;
  disabled?: boolean;
  position?: 'top-start' | 'top-end' | 'bottom-start';
  /** Rendered in place: in a popover, whose outside a portal would be. */
  inline?: boolean;
  /** Rows for a finger, the description under the name. */
  touch?: boolean;
  label?: string;
}) {
  return (
    <Menu
      position={position}
      offset={8}
      width="max-content"
      withinPortal={!inline}
      transitionProps={{ transition: MENU_TRANSITION, duration: 240, timingFunction: SPRING_EASE }}
      classNames={{
        dropdown: `${styles.palette} ${styles.menu} ${styles.modelMenu} ${touch ? styles.touchMenu : ''}`,
        label: styles.menuLabel,
        item: styles.menuItem,
      }}
    >
      <Menu.Target>
        <UnstyledButton className={styles.picker} disabled={disabled} aria-label={label}>
          <span className={styles.pickerLabel}>{text}</span>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Model</Menu.Label>
        {options.map((item) => {
          const fixable = !!onFix && !!item.warningActionable;
          return (
            <Menu.Item
              key={item.value}
              data-unavailable={item.disabled || undefined}
              data-selected={item.value === value || undefined}
              aria-disabled={item.disabled || undefined}
              closeMenuOnClick={!item.disabled || fixable}
              onClick={() => {
                // Unavailable rows stay clickable only so their warning can lead
                // to the pane that fixes it.
                if (!item.disabled) onChange(item.value);
                else if (fixable) onFix!();
              }}
            >
              <div className={styles.menuRow}>
                <span className={styles.menuItemLabel}>
                  {item.label}
                  {item.warning && (
                    <Tooltip
                      label={fixable ? `${item.warning} — open Updates` : item.warning}
                      withArrow
                      multiline
                      w={240}
                      position="right"
                    >
                      <ThemeIcon size={14} radius="xl" color="orange" variant="filled">
                        <IconAlertTriangle size={10} />
                      </ThemeIcon>
                    </Tooltip>
                  )}
                </span>
                {item.description && <span className={styles.menuItemHint}>{item.description}</span>}
              </div>
            </Menu.Item>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}
