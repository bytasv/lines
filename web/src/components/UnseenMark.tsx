import type { CSSProperties, ReactNode } from 'react';

/**
 * An icon with the violet dot on its corner while there are designs the user has not
 * had on screen (`SessionMeta.unseenDesigns`), or a plan that waits for them. The icon is cut away around the dot, as
 * the rail's tab does it, so whatever is behind the icon shows there.
 */
export function UnseenMark({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span className="lines-unseen-mark">
      {children}
      {on && (
        <span
          className="status-dot"
          data-testid="unseen-designs"
          style={{ '--status-dot-color': 'var(--mantine-color-violet-6)' } as CSSProperties}
        />
      )}
    </span>
  );
}

/** What a button with the mark is called: "Design, 2 not seen yet". */
export function withUnseen(label: string, unseen: number): string {
  return unseen > 0 ? `${label}, ${unseen} not seen yet` : label;
}
