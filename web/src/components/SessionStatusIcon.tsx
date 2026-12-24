import type { CSSProperties } from 'react';
import { Loader } from '@mantine/core';
import { IconArchive, IconCircleCheck, IconCircleCheckFilled } from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { isWorkflowFinished, sessionRowMeta } from '../lib/format';

/**
 * What a session is doing, or how it ended, as one small mark. Shared by the
 * sidebar row and the session pill in replies, so the two always agree. Every kind
 * is drawn the same size (about 10px): the spinner, the checks, whose 13px glyphs
 * draw a 10px circle, and the dot, which its container sizes.
 */
export function SessionStatusIcon({ session }: { session: SessionMeta }) {
  const status = sessionRowMeta(session);
  if (session.completed) return <IconCircleCheck size={13} color="var(--mantine-color-green-6)" />;
  // Archived without being completed reads apart from a completed one.
  if (session.archived) return <IconArchive size={13} color="var(--mantine-color-dimmed)" />;
  if (session.status === 'running') return <Loader size={10} />;
  // Filled check: same "done" green as the manual-completed outline check,
  // inverted fill so the two read apart.
  if (!status.actionable && isWorkflowFinished(session)) {
    return <IconCircleCheckFilled size={13} color="var(--mantine-color-green-6)" />;
  }
  // `running` renders a Loader above, so only non-running statuses reach
  // here — `actionable` is the whole pulse rule.
  return (
    <span
      className="status-dot"
      data-pulse={status.actionable ? true : undefined}
      style={
        {
          '--status-dot-color': `var(--mantine-color-${status.color}-6)`,
          '--status-pulse-color': `var(--mantine-color-${status.color}-5)`,
        } as CSSProperties
      }
    />
  );
}
