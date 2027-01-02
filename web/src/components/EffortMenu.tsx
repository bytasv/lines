import { Menu, UnstyledButton, type MantineTransition } from '@mantine/core';
import { PressTooltip as Tooltip } from './PressTooltip';
import styles from './Composer.module.css';

/** Menus rise into place from 6px below. */
export const MENU_TRANSITION: MantineTransition = {
  in: { opacity: 1, transform: 'translateY(0)' },
  out: { opacity: 0, transform: 'translateY(6px)' },
  transitionProperty: 'opacity, transform',
};
/** A spring's settle (stiffness ~500, damping ~33) as a CSS curve. */
export const SPRING_EASE = 'cubic-bezier(0.22, 1.15, 0.36, 1)';

/** How many of the effort menu's five meter bars each level lights. Auto lights those of the level it comes to. */
const EFFORT_LEVEL: Record<string, number | undefined> = {
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 5,
};

/** Five rising bars, `level` of them lit: the effort picker's icon and each menu row's. */
function EffortMeter({ level }: { level: number }) {
  return (
    <span className={styles.meter} aria-hidden>
      {[1, 2, 3, 4, 5].map((bar) => (
        <i
          key={bar}
          className={styles.meterBar}
          style={{ height: 1.5 + bar * 1.5 }}
          data-on={bar <= level || undefined}
        />
      ))}
    </span>
  );
}

/** How hard a model works: chat's, and the Gen AI models' that have one. One without keeps it in place, disabled. */
export function EffortMenu({
  options,
  value,
  onChange,
  tooltip,
  disabled,
  position = 'top-start',
  inline,
  touch,
  label = 'Effort',
}: {
  options: { value: string; label: string; disabled?: boolean; level?: string; levelName?: string }[];
  value: string;
  onChange: (value: string) => void;
  tooltip: string;
  disabled?: boolean;
  position?: 'top-start' | 'top-end' | 'bottom-start';
  /** Rendered in place: in a popover, whose outside a portal would be. */
  inline?: boolean;
  /** Rows for a finger. */
  touch?: boolean;
  label?: string;
}) {
  const selected = options.find((o) => o.value === value);
  return (
    <Menu
      position={position}
      offset={8}
      width={touch ? 200 : 128}
      withinPortal={!inline}
      transitionProps={{ transition: MENU_TRANSITION, duration: 240, timingFunction: SPRING_EASE }}
      classNames={{
        dropdown: `${styles.palette} ${styles.menu} ${touch ? styles.touchMenu : ''}`,
        label: styles.menuLabel,
        item: styles.menuItem,
      }}
    >
      <Menu.Target>
        {/* Disabled rather than hidden where there is no effort control, in a span so
            the tooltip still fires over it. */}
        <span className={styles.anchor}>
          <Tooltip label={tooltip} withArrow openDelay={400}>
            <UnstyledButton className={styles.picker} disabled={disabled} aria-label={label}>
              <EffortMeter level={EFFORT_LEVEL[selected?.level ?? value] ?? 0} />
              {/* Auto's level is in the meter here, and in words in the menu. */}
              {selected?.level ? 'Auto' : selected?.label ?? value}
            </UnstyledButton>
          </Tooltip>
        </span>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>Effort</Menu.Label>
        {options.map((item) => (
          <Menu.Item
            key={item.value}
            disabled={item.disabled}
            data-unavailable={item.disabled || undefined}
            data-selected={item.value === value || undefined}
            onClick={() => item.value !== value && onChange(item.value)}
          >
            <div className={styles.menuRow}>
              <span className={styles.menuItemLabel}>
                {item.levelName ? 'Auto' : item.label}
                {item.levelName && <span className={styles.menuItemHint}>{item.levelName}</span>}
              </span>
              {EFFORT_LEVEL[item.level ?? item.value] !== undefined && <EffortMeter level={EFFORT_LEVEL[item.level ?? item.value]!} />}
            </div>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
