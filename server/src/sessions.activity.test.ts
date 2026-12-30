import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { SessionMeta } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';

/** The activity clock (`SessionMeta.activeAt`): what moves it, what does not, and what `markSeen` puts aside by it. */

const OLD = 1_000;
const meta = (extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id: 's1',
    name: 's1',
    cwd: '/tmp',
    model: 'claude-opus-5-6',
    permissionMode: 'default',
    status: 'idle',
    createdAt: 1,
    updatedAt: OLD,
    ...extra,
  }) as SessionMeta;

function harness(...seed: SessionMeta[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-activity-'));
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify(seed));
  // Without a transcript a session never ran here, and reconcile leaves it alone.
  fs.mkdirSync(path.join(root, 'transcripts'));
  for (const { id } of seed) {
    fs.writeFileSync(path.join(root, 'transcripts', `${id}.jsonl`), '{"seq":0,"ts":0,"kind":"sdk","data":{"type":"assistant"}}\n');
  }
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  sessions.attachWorker({ push: () => {}, interrupt: () => {}, close: () => {}, setModel: () => {} } as never);
  return { sessions, s1: () => sessions.get('s1')! };
}
const parked = { workflowId: 'w', started: true, stepIndex: 0, stepStatuses: ['waiting-approval', 'pending'] } as SessionMeta['workflow'];

test('a session from before the clock starts from its last change', () => {
  assert.equal(harness(meta()).s1().activeAt, OLD);
  assert.equal(harness(meta({ updatedAt: undefined })).s1().activeAt, 1);
  assert.equal(harness(meta({ activeAt: 7 })).s1().activeAt, 7);
});

test('looking at a session, or changing what it is called and set to, is not activity', () => {
  const h = harness(meta({ status: 'done' }));
  h.sessions.ackSession('s1');
  assert.equal(h.s1().status, 'idle');
  h.sessions.renameSession('s1', 'Another name');
  h.sessions.setSessionGroup('s1', 'g1');
  h.sessions.setModel('s1', 'claude-sonnet-5-5');
  h.sessions.setInboxHidden('s1', true);
  h.sessions.persistMeta('s1');
  assert.ok(h.s1().updatedAt! > OLD, 'they were saved');
  assert.equal(h.s1().activeAt, OLD);
});

test('attaching a workflow writes the status back as it was, which is not activity either', () => {
  for (const status of ['done', 'error', 'waiting-approval'] as const) {
    const h = harness(meta({ status }));
    h.sessions.setStatus('s1', h.s1().status);
    assert.equal(h.s1().activeAt, OLD, status);
  }
});

test('a turn that starts, and every way it ends', () => {
  const ends: Record<string, (sessions: SessionManager) => void> = {
    done: (s) => s.handleWorkerEvent('s1', { type: 'result', subtype: 'success' }),
    'failed result': (s) => s.handleWorkerEvent('s1', { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['no'] }),
    failed: (s) => s.failTurn('s1', 'no'),
    stopped: (s) => s.interrupt('s1'),
    'lost with the worker': (s) => s.reconcileWithWorker([], { autoContinue: false }),
  };
  for (const [name, end] of Object.entries(ends)) {
    const h = harness(meta());
    h.sessions.setStatus('s1', 'running');
    const started = h.s1().activeAt!;
    assert.ok(started > OLD, 'started');
    end(h.sessions);
    assert.notEqual(h.s1().status, 'running', name);
    assert.ok(h.s1().activeAt! > started, name);
  }
});

test('stopping a session that is not at work is nothing', () => {
  const h = harness(meta({ status: 'done' }));
  h.sessions.interrupt('s1');
  assert.equal(h.s1().activeAt, OLD);
});

test('a parked step put back after a restart is no newer for it', () => {
  const h = harness(meta({ status: 'running', workflow: parked }));
  h.sessions.reconcileWithWorker([], { autoContinue: false });
  assert.equal(h.s1().status, 'waiting-approval');
  assert.equal(h.s1().activeAt, OLD);
});

test('marked seen, a finished turn and a parked step are looked at too', () => {
  const done = harness(meta({ status: 'done' }));
  done.sessions.markSeen('s1', OLD);
  assert.deepEqual([done.s1().status, done.s1().seenAt, done.s1().activeAt], ['idle', OLD, OLD]);

  const step = harness(meta({ status: 'waiting-approval', workflow: parked }));
  step.sessions.markSeen('s1', OLD);
  assert.deepEqual([step.s1().status, step.s1().workflow!.parkSeen, step.s1().seenAt], ['waiting-approval', true, OLD]);
});

test('a session hidden from the inbox stays so whatever happens in it, until it is put back', () => {
  const h = harness(meta());
  h.sessions.setInboxHidden('s1', true);
  h.sessions.setStatus('s1', 'running');
  h.sessions.failTurn('s1', 'no');
  assert.equal(h.s1().inboxHidden, true);
  h.sessions.setInboxHidden('s1', false);
  assert.equal(h.s1().inboxHidden, undefined);
});

test('what came after the user looked is not marked seen, nor is anything by a word that is no time', () => {
  const h = harness(meta({ status: 'done' }));
  for (const at of [OLD - 1, NaN, undefined, '9999999999999']) h.sessions.markSeen('s1', at);
  assert.deepEqual([h.s1().status, h.s1().seenAt], ['done', undefined]);
  // A clock ahead of this one puts aside no more than there is.
  h.sessions.markSeen('s1', Number.MAX_SAFE_INTEGER);
  assert.equal(h.s1().seenAt, OLD);
});

test('a row from a machine without the clock keeps the one known here', () => {
  const h = harness(meta({ activeAt: 500 }));
  h.sessions.adoptSynced(meta({ updatedAt: OLD + 5 }));
  assert.equal(h.s1().activeAt, 500);
  h.sessions.adoptSynced(meta({ updatedAt: OLD + 6, activeAt: 600, seenAt: 600 }));
  assert.deepEqual([h.s1().activeAt, h.s1().seenAt], [600, 600]);
  h.sessions.adoptSynced(meta({ id: 's2', updatedAt: 40 }));
  assert.equal(h.sessions.get('s2')!.activeAt, 40);
});
