import type { ReactNode } from 'react';
import { Drawer, Popover, type PopoverProps } from '@mantine/core';
import { MENU_FIT } from '../../theme';
import styles from '../Composer.module.css';
import './gen.css';

/** On what has the focus in a menu over a dialog: Mantine's dialogs shut on Escape before the menu hears of it. */
export const KEEPS_ESCAPE = { 'data-mantine-stop-propagation': 'true' };

/** What a control of the Gen AI card opens, as the composer's own Options: a frosted popover on a desktop, a sheet from the bottom on a phone. */
export function Opener({
  phone,
  chat,
  title,
  opened,
  onChange,
  width,
  padding = 5,
  position,
  roles = true,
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
  /** Where the popover goes: above, unless told otherwise. */
  position?: PopoverProps['position'];
  /** Off for a target with an id of its own, which the popover would put its own in place of. */
  roles?: boolean;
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
          // Escape here shuts this sheet, not also the one it was opened from.
          closeButtonProps={{
            ...KEEPS_ESCAPE,
            onKeyDown: (event) => event.key === 'Escape' && onChange(false),
          }}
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
      position={position ?? (chat?.end ? 'top-end' : 'top-start')}
      middlewares={MENU_FIT}
      withRoles={roles}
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
