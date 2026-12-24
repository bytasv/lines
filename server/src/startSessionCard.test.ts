import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PermissionRequestData, TranscriptEvent, WorkflowDef } from '@lines/shared';
import { pendingAsk } from '../../web/src/lib/conversationAsk.ts';
import { waitingPermissionMeta } from '../../web/src/lib/format.ts';
import { START_SESSION_TOOL, startPreselection, startVerdict } from '../../web/src/lib/startSession.ts';
import { buildTranscript } from '../../web/src/lib/transcript.ts';
import { START_SESSION_TOOL as SERVER_TOOL } from './mcpWorkflowTools.ts';

const wf = (id: string, name = id): WorkflowDef => ({ id, name, steps: [] });
const library = [wf('a', 'Ship a PR'), wf('b', 'Bug hunt'), wf('c', 'Twin'), wf('d', 'twin')];

test('the card and the bridge name the same tool, which reads as a question in the sidebar', () => {
  assert.equal(START_SESSION_TOOL, SERVER_TOOL);
  assert.equal(waitingPermissionMeta(START_SESSION_TOOL).label, 'needs answer');
});

test('preselected: the suggestion, then this session’s workflow, then the most recent, then a chat', () => {
  const from = { suggested: 'bug HUNT', current: 'a', recent: ['c'] };
  assert.equal(startPreselection(library, from), 'b');
  assert.equal(startPreselection(library, { ...from, suggested: 'b' }), 'b');
  assert.equal(startPreselection(library, { ...from, suggested: 'gone' }), 'a');
  // Two workflows by that name: the bridge would refuse to guess, so does the card.
  assert.equal(startPreselection(library, { ...from, suggested: 'twin' }), 'a');
  assert.equal(startPreselection(library, { current: 'gone', recent: ['gone', 'c'] }), 'c');
  assert.equal(startPreselection(library, { recent: [] }), null);
  // `runnable` leaves out what this machine has not reviewed.
  assert.equal(startPreselection([], from), null);
});

const event = (seq: number, data: Partial<PermissionRequestData>): TranscriptEvent =>
  ({ seq, ts: seq, kind: 'permission', data: { requestId: 'r1', toolName: '', input: {}, ...data } }) as TranscriptEvent;
const input = { title: 'Fix the footer\nnow', prompt: 'Fix it', workflow: 'a' };
const request = event(1, { toolName: START_SESSION_TOOL, input });

test('an answered card says what was picked, not what was suggested', () => {
  const read = (data: Partial<PermissionRequestData>) => {
    const { items } = buildTranscript([request, event(2, { resolvedBy: 'user', ...data })]);
    const item = items.find((i) => i.kind === 'permission');
    assert.ok(item?.kind === 'permission' && item.resolution);
    return startVerdict(item.data, item.resolution, library);
  };
  assert.equal(read({ resolution: 'allow', updatedInput: { ...input, workflow: 'b' } }), 'Started with Bug hunt');
  assert.equal(read({ resolution: 'allow', updatedInput: { title: 'T', prompt: 'P' } }), 'Started as a chat');
  assert.equal(read({ resolution: 'allow' }), 'Started with Ship a PR');
  assert.equal(read({ resolution: 'allow', updatedInput: { workflow: 'gone' } }), 'Started with a workflow');
  assert.equal(read({ resolution: 'deny' }), 'Continued here');
  assert.equal(read({ resolution: 'deny', resolvedBy: 'stop' }), undefined);
  assert.equal(read({ resolution: 'expired', resolvedBy: 'cancel' }), undefined);
});

test('conversation mode reads it as an offer', () => {
  const { items } = buildTranscript([request]);
  assert.deepEqual(pendingAsk(items), {
    kind: 'permission',
    requestId: 'r1',
    title: 'Start this as a new session?',
    detail: 'Fix the footer',
    offer: true,
  });
});
