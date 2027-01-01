import type { ReactNode } from 'react';
import { Drawer, Popover } from '@mantine/core';
import styles from '../Composer.module.css';
import './gen.css';

/** What a control of the Gen AI card opens, as the composer's own Options: a frosted popover on a desktop, a sheet from the bottom on a phone. */
export function Opener({
  phone,
  chat,
  title,
  opened,
  onChange,
  width,
  padding = 5,
  target,
  children,
}: {
  phone?: boolean;
  chat?: { inline: boolean; end: boolean };
  /** The sheet's. */
  title: string;
  opened: boolean;
  onChange: (opened: boolean) => void;
  width?: number;
  padding?: number;
  target: ReactNode;
  children: ReactNode;
}) {
  if (phone)
    return (
      <>
        {target}
        <Drawer
          opened={opened}
          onClose={() => onChange(false)}
          position="bottom"
          size="auto"
          padding="sm"
          title={title}
          classNames={{ content: 'lines-mobile-sheet', inner: 'lines-mobile-sheet-inner' }}
        >
          <div className={`${styles.palette} lines-gen-sheet lines-safe-bottom`} data-phone>
            {children}
          </div>
        </Drawer>
      </>
    );
  return (
    <Popover
      opened={opened}
      onChange={onChange}
      position={chat?.end ? 'top-end' : 'top-start'}
      withinPortal={!chat?.inline}
      closeOnEscape={!chat}
      offset={8}
      width={width}
      classNames={{ dropdown: `${styles.palette} ${styles.menu}` }}
      styles={{ dropdown: { padding } }}
    >
      <Popover.Target>{target}</Popover.Target>
      <Popover.Dropdown>{children}</Popover.Dropdown>
    </Popover>
  );
}
