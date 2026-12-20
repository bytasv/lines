/**
 * A session as browsers receive it (`hello`, `sessionUpsert`): the bridge's own
 * record minus what only the bridge reads.
 *
 * Why: `hello` carries every session, archived ones included, and a phone shows
 * nothing until it has arrived. Workflow sessions keep each step's full output
 * (`workflow.outputs`, `workflow.lastStepOutput`), the task text (`workflow.task`,
 * which can be a pasted spec of hundreds of KB) and diff baselines. They are
 * what the bridge hands the next step, and no client reads them. On one real
 * store they were 12 of 13 MB. Over the relay that became ~17 MB of encrypted
 * frames ahead of `hello` on the Mac's upload, past the client's 60 s hello
 * timeout, so the phone redialled into the same download again and again.
 */
import type { SessionMeta } from '@lines/shared';

/** Fields of a session record that stay on the bridge. */
const BRIDGE_ONLY_WORKFLOW_KEYS = ['outputs', 'lastStepOutput', 'task', 'diffBaselines'] as const;

export function sessionForClient(session: SessionMeta): SessionMeta {
  const raw = session as SessionMeta & { diffBaselines?: unknown };
  const workflow = session.workflow as (Record<string, unknown> & NonNullable<SessionMeta['workflow']>) | undefined;
  const heavyWorkflow = !!workflow && BRIDGE_ONLY_WORKFLOW_KEYS.some((k) => k in workflow);
  if (!heavyWorkflow && raw.diffBaselines === undefined) return session;
  const { diffBaselines: _baselines, ...rest } = raw;
  if (!heavyWorkflow) return rest as SessionMeta;
  const slim: Record<string, unknown> = { ...workflow };
  for (const k of BRIDGE_ONLY_WORKFLOW_KEYS) delete slim[k];
  return { ...rest, workflow: slim as unknown as SessionMeta['workflow'] } as SessionMeta;
}
