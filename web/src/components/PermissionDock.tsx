import { useMemo } from 'react';
import type { TranscriptEvent } from '@lines/shared';
import { useCanOnSession } from '../lib/can';
import { pendingPermissions } from '../lib/pendingPermissions';
import { PermissionPrompt } from './PermissionPrompt';

/**
 * A phone's pending permission, between the queue and the composer: the newest
 * one nobody has answered, which is also the one a spoken "yes" answers. Its row
 * in the transcript is empty meanwhile, except for a guest who may not approve
 * (see PermissionPrompt).
 */
export function PermissionDock({ sessionId, events }: { sessionId: string; events: TranscriptEvent[] | undefined }) {
  const canApprove = useCanOnSession(sessionId, 'approvePermissions');
  const [newest, ...rest] = useMemo(() => pendingPermissions(events ?? []), [events]);
  if (!canApprove || !newest) return null;
  return (
    <div className="lines-transcript-column" style={{ flexShrink: 0, marginBottom: 8 }}>
      <PermissionPrompt key={newest.requestId} sessionId={sessionId} data={newest} docked={{ more: rest.length }} />
    </div>
  );
}
