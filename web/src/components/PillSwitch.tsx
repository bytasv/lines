import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { PressTooltip } from './PressTooltip';
import styles from './PillSwitch.module.css';

/** The grey a dot takes when active and no colour of its own is given. */
export const PILL_SWITCH_NEUTRAL_DOT = 'light-dark(rgb(120, 120, 120), rgb(214, 214, 214))';

export interface PillSwitchItem<V extends string> {
  value: V;
  label: ReactNode;
  disabled?: boolean;
  /** The item's accessible name, when the visible label is shortened. */
  'aria-label'?: string;
  tooltip?: ReactNode;
  /** The dot's colour while active. No dot when absent. */
  dot?: string;
}

export interface PillSwitchProps<V extends string> {
  items: PillSwitchItem<V>[];
  /** Null (or a value outside `items`) shows no pill. */
  value: V | null;
  onChange: (value: V) => void;
  'aria-label': string;
  /** Disables every item. */
  disabled?: boolean;
  tooltipsDisabled?: boolean;
  /** Stretch to the container, items sharing the width equally. */
  fullWidth?: boolean;
  /** `lg`: a 40px track, as tall as the rail's boxes. */
  size?: 'md' | 'lg';
}

/**
 * A segmented switch: a faint track with a pill measured off the active item,
 * so it slides between segments of different widths. The composer's
 * permission-mode switch and the sidebar's selectors.
 */
export function PillSwitch<V extends string>({
  items,
  value,
  onChange,
  'aria-label': ariaLabel,
  disabled,
  tooltipsDisabled,
  fullWidth,
  size = 'md',
}: PillSwitchProps<V>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) {
      setPill(null);
      return;
    }
    const measure = () => {
      const active = track.querySelector<HTMLElement>('[data-active]');
      setPill(active ? { left: active.offsetLeft, width: active.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, [value]);

  return (
    <div
      ref={trackRef}
      className={styles.track}
      role="radiogroup"
      aria-label={ariaLabel}
      data-full-width={fullWidth || undefined}
      data-size={size}
    >
      {pill && (
        <span
          className={styles.pill}
          style={{ width: pill.width, transform: `translateX(${pill.left}px)` }}
          aria-hidden
        />
      )}
      {items.map((item) => {
        const active = value === item.value;
        const button = (
          <UnstyledButton
            key={item.value}
            className={styles.item}
            role="radio"
            aria-checked={active}
            aria-label={item['aria-label']}
            data-active={active || undefined}
            disabled={disabled || item.disabled}
            onClick={() => !active && onChange(item.value)}
          >
            {item.dot && (
              <span
                className={styles.dot}
                style={{ '--dot': item.dot } as CSSProperties}
                aria-hidden
              />
            )}
            {item.label}
          </UnstyledButton>
        );
        if (item.tooltip == null) return button;
        return (
          <PressTooltip key={item.value} label={item.tooltip} withArrow disabled={tooltipsDisabled}>
            {button}
          </PressTooltip>
        );
      })}
    </div>
  );
}
