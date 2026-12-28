import { useState, type MouseEvent, type ReactNode } from 'react';
import { Menu } from '@mantine/core';
import { DeletePicked } from './shared';

/**
 * A right click in the library: a menu where the pointer is. `open` says of what, by a key
 * of its own (`on`, for its row or tile to stay lit), and with which items. `remove` deletes
 * several, and asks first. `node` goes anywhere in the place.
 */
export function useRightClick() {
  const [at, setAt] = useState<{ x: number; y: number; key: string; items: ReactNode } | null>(null);
  const [removing, setRemoving] = useState<string[] | null>(null);
  return {
    on: at?.key ?? null,
    open: (e: MouseEvent, key: string, items: ReactNode) => {
      // A name being typed has the text field's own.
      if (/^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) return;
      e.preventDefault();
      e.stopPropagation();
      setAt({ x: e.clientX, y: e.clientY, key, items });
    },
    remove: setRemoving,
    node: (
      <>
        {at && (
          // Its clicks are not the row's it was opened on: React has them go up through here.
          <div onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
            <Menu key={`${at.x} ${at.y}`} opened onChange={(o) => !o && setAt(null)} position="bottom-start" offset={2} returnFocus={false} width={200}>
              <Menu.Target>
                <div style={{ position: 'fixed', left: at.x, top: at.y, width: 0, height: 0 }} />
              </Menu.Target>
              <Menu.Dropdown data-testid="asset-menu">{at.items}</Menu.Dropdown>
            </Menu>
          </div>
        )}
        <DeletePicked ids={removing} onClose={() => setRemoving(null)} />
      </>
    ),
  };
}
