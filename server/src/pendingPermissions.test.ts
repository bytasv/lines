import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PermissionRequestData, TranscriptEvent } from '@lines/shared';
import { pendingPermissions } from '../../web/src/lib/pendingPermissions.ts';

/** What a phone docks above the composer: the requests nobody has answered. */

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: 1_000 * seq, kind, data });
const ask = (requestId: string, toolName = 'Bash') =>
  ev('permission', { requestId, toolName, input: { command: 'ls' } });
const answer = (requestId: string, resolution: PermissionRequestData['resolution'], toolName = 'Bash') =>
  ev('permission', { requestId, toolName, input: {}, resolution });
const ids = (events: TranscriptEvent[]) => pendingPermissions(events).map((p) => p.requestId);

describe('pendingPermissions', () => {
  test('newest first', () => {
    assert.deepEqual(ids([ask('a'), ev('sdk', { type: 'assistant' }), ask('b')]), ['b', 'a']);
  });

  test('an answer or an expiry takes a request off', () => {
    assert.deepEqual(ids([ask('a'), ask('b'), ask('c'), answer('b', 'allow'), answer('c', 'expired')]), ['a']);
    assert.deepEqual(ids([ask('a'), answer('a', 'deny')]), []);
  });

  test('a call allowed without asking was never pending', () => {
    assert.deepEqual(ids([answer('auto', 'allow')]), []);
  });

  test('questions and plans have cards of their own', () => {
    assert.deepEqual(ids([ask('q', 'AskUserQuestion'), ask('p', 'ExitPlanMode'), ask('a')]), ['a']);
  });

  test('the request comes back as it was asked', () => {
    const [data] = pendingPermissions([ask('a')]);
    assert.deepEqual(data, { requestId: 'a', toolName: 'Bash', input: { command: 'ls' } });
  });
});
