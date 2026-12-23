import type { ReactNode } from 'react';
import { UserButton } from '@clerk/clerk-react';
import { CLERK_ENABLED } from '../lib/clerk';

export interface UserMenuAction {
  label: string;
  icon: ReactNode;
  onClick: () => void;
}

const RAIL_APPEARANCE = {
  elements: {
    userButtonTrigger: {
      width: 40,
      height: 40,
      borderRadius: 12,
      '&:hover': { background: 'var(--lines-selected)' },
    },
    userButtonAvatarBox: { width: 24, height: 24 },
  },
};

/**
 * Clerk account button in the header; renders nothing in local no-auth mode.
 *
 * `actions` are app items appended to Clerk's own menu, so the header does not
 * need a second overflow menu beside the avatar.
 *
 * `rail`: the machine rail's size, a 24px avatar in a box like a machine's.
 */
export function UserMenu({ actions = [], rail = false }: { actions?: UserMenuAction[]; rail?: boolean }) {
  if (!CLERK_ENABLED) return null;
  const appearance = rail ? RAIL_APPEARANCE : undefined;
  // No children at all when empty: Clerk inspects UserButton's children, and a
  // `false` placeholder is not something it promises to skip.
  if (actions.length === 0) return <UserButton afterSignOutUrl="/" appearance={appearance} />;
  return (
    <UserButton afterSignOutUrl="/" appearance={appearance}>
      <UserButton.MenuItems>
        {actions.map((action) => (
          <UserButton.Action
            key={action.label}
            label={action.label}
            labelIcon={action.icon}
            onClick={action.onClick}
          />
        ))}
      </UserButton.MenuItems>
    </UserButton>
  );
}
