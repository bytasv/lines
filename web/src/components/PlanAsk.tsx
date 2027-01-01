import { useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { KEEP_PLANNING_MESSAGE, storedQuick, type PermissionRequestData } from '@lines/shared';
import { useIsPhone } from '../lib/layout';
import { permissionModeLabel } from '../lib/permissionModes';
import { readPlanComments, useStore } from '../store';
import { send } from '../ws';
import { AskCard, AskFooter, AskHeader, askStyles } from './AskCard';
import cs from './Composer.module.css';
import styles from './Inbox.module.css';
import { Markdown } from './Markdown';
import { QuickAnswer } from './QuickAnswer';

/** A plan's heading, and the rest of it. One that starts without a heading is all text. */
export function planParts(plan: string): { title: string | null; body: string } {
  const text = plan.trim();
  const [first, ...rest] = text.split('\n');
  const heading = /^#{1,6}\s+(.+)$/.exec(first);
  return heading ? { title: heading[1].trim(), body: rest.join('\n').trim() } : { title: null, body: text };
}

/**
 * A plan to read and approve where it is listed. The session's own card opens over the
 * whole window, for commenting on it and asking about it; this is the plan and its two
 * answers. Comments already written there go along with either.
 */
export function PlanAsk({ sessionId, data }: { sessionId: string; data: PermissionRequestData }) {
  const phone = useIsPhone();
  // A mode picked while the plan was up waits for its answer, so say where approving lands.
  const mode = useStore((s) => s.sessions[sessionId]?.permissionMode);
  const text = String(data.input.plan ?? '');
  const { title, body } = planParts(text);
  const comments = readPlanComments(sessionId, data.requestId);
  const quickReplies = useStore((s) => s.quickReplies);
  const short = quickReplies ? storedQuick(data.quick) : undefined;
  // Its title and sentence alone are nothing to approve from.
  const quick = short?.facts && short;
  const [full, setFull] = useState(false);
  const many = comments.length > 0 ? ` (${comments.length})` : '';
  const answer = (allow: boolean) =>
    send({
      type: 'permissionResponse',
      sessionId,
      requestId: data.requestId,
      allow,
      ...(allow ? {} : { denyMessage: KEEP_PLANNING_MESSAGE }),
      ...(comments.length ? { planComments: comments } : {}),
    });
  return (
    <AskCard label="Plan" className={styles.card} phone={phone} testId="plan-ask">
      {quick ? (
        <QuickAnswer quick={quick} plan="brief" fullLabel="Full plan" open={full} onToggle={() => setFull((v) => !v)} />
      ) : (
        <AskHeader mark="none" wrap title={title ?? 'Plan ready'} aside={title ? 'Plan' : undefined} />
      )}
      {(!quick || full) && (
        <div className={`${askStyles.planBody} ${styles.plan}`}>
          <Markdown text={quick ? text : body} />
        </div>
      )}
      {mode && mode !== 'plan' && (
        <div className={askStyles.note}>Approving continues in {permissionModeLabel(mode)}.</div>
      )}
      <AskFooter>
        <UnstyledButton className={cs.ghostButton} onClick={() => answer(false)}>
          {many ? `Refine with comments${many}` : 'Keep planning'}
        </UnstyledButton>
        <UnstyledButton className={`${cs.primaryButton} ${askStyles.planButton}`} onClick={() => answer(true)}>
          {many ? `Approve with comments${many}` : 'Approve'}
        </UnstyledButton>
      </AskFooter>
    </AskCard>
  );
}
