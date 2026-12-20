import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionMeta } from '@lines/shared';
import { sessionForClient } from './sessionWire.ts';

const base = { id: 's1', name: 'One', cwd: '/r', model: 'm', permissionMode: 'default', status: 'idle', createdAt: 1 } as SessionMeta;

test('a workflow session reaches browsers without what only the bridge reads', () => {
  const session = {
    ...base,
    diffBaselines: { a: 'x'.repeat(1000) },
    workflow: {
      workflowId: 'w',
      stepIndex: 2,
      stepStatuses: ['done', 'done', 'running'],
      task: 'a very long pasted spec',
      outputs: { plan: 'step output' },
      lastStepOutput: 'step output',
      diffBaselines: { b: 'y' },
    },
  } as unknown as SessionMeta;
  const sent = sessionForClient(session) as unknown as Record<string, any>;
  assert.equal(sent.diffBaselines, undefined);
  assert.deepEqual(sent.workflow, { workflowId: 'w', stepIndex: 2, stepStatuses: ['done', 'done', 'running'] });
  assert.equal((session as any).workflow.outputs.plan, 'step output', "the bridge's own record is untouched");
});

test('a session with nothing to drop is passed through as is', () => {
  assert.equal(sessionForClient(base), base);
});
