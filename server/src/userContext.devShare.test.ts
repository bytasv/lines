import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { SessionMeta } from '@lines/shared';
import type { WorkerClient } from './workerClient.ts';

// Read once at import, as the bridge does, so it is set before the module loads.
const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-shared-'));
process.env.LINES_SHARED_ROOT = shared;
const { buildUserContext, READ_ONLY_MESSAGES, READ_ONLY_SESSION } = await import('./userContext.ts');

const meta = (id: string): SessionMeta =>
  ({ id, name: id, cwd: '/tmp', model: 'claude-opus-5-5', permissionMode: 'default', status: 'idle', createdAt: 1, updatedAt: 5 }) as SessionMeta;

function devContext() {
  const sharedUser = path.join(shared, 'users', 'u1');
  fs.mkdirSync(path.join(sharedUser, 'transcripts'), { recursive: true });
  fs.writeFileSync(
    path.join(sharedUser, 'transcripts', 'p1.jsonl'),
    JSON.stringify({ seq: 0, ts: 0, kind: 'user', data: { text: 'from prod' } }) + '\n',
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-dev-'));
  const ctx = buildUserContext('u1', root, {
    push: () => {},
    interrupt: () => {},
    stopTask: () => {},
    close: () => {},
  } as unknown as WorkerClient);
  const pushed: string[] = [];
  // Mirrors the real sync: a push made while pulled state is applied is not sent.
  ctx.sync.pushSession = (m: SessionMeta) => {
    if (!ctx.sync.applying) pushed.push(m.id);
  };
  return { ctx, root, pushed };
}

test('a session pulled from storage is read only, with its transcript read from the shared root', () => {
  const { ctx } = devContext();
  ctx.sync.applying = true;
  ctx.sessions.adoptSynced(meta('p1'));
  ctx.sync.applying = false;
  assert.equal(ctx.lockReason('p1'), READ_ONLY_SESSION);
  assert.equal(ctx.presentSession(ctx.sessions.get('p1')!).readOnly, true);
  assert.equal(ctx.sessions.get('p1')!.readOnly, undefined, 'the flag is never stored');
  assert.deepEqual(ctx.store.loadTranscript('p1').map((e) => e.seq), [0]);
});

test('a session first seen outside a pull is this bridge’s own and never pushed', () => {
  const { ctx, root, pushed } = devContext();
  ctx.sessions.adoptSynced(meta('d1'));
  assert.equal(ctx.lockReason('d1'), null);
  assert.equal(ctx.presentSession(ctx.sessions.get('d1')!).readOnly, undefined);
  assert.deepEqual(pushed, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'dev-sessions.json'), 'utf8')), ['d1']);
});

function pull(ctx: ReturnType<typeof devContext>['ctx'], m: SessionMeta) {
  ctx.sync.applying = true;
  ctx.sessions.adoptSynced(m);
  ctx.sync.applying = false;
}

test('forking a pulled session continues it in a new dev-owned session, leaving the source untouched', async () => {
  const { ctx, root, pushed } = devContext();
  const attachments = path.join(shared, 'users', 'u1', 'attachments', 'p1');
  fs.mkdirSync(attachments, { recursive: true });
  fs.writeFileSync(path.join(attachments, 'a-shot.png'), 'png-bytes');
  pull(ctx, { ...meta('p1'), claudeSessionId: 'prod-claude' });
  const forkedFrom: string[] = [];
  ctx.sessions.forkSession = (async (id: string) => {
    forkedFrom.push(id);
    return { sessionId: 'dev-claude' };
  }) as unknown as typeof ctx.sessions.forkSession;

  const copy = await ctx.forkLockedSession('p1');

  assert.notEqual(copy.id, 'p1');
  assert.equal(ctx.lockReason(copy.id), null);
  assert.deepEqual(forkedFrom, ['prod-claude']);
  assert.equal(ctx.sessions.get(copy.id)!.claudeSessionId, 'dev-claude');
  assert.equal(ctx.sessions.get('p1')!.claudeSessionId, 'prod-claude');
  assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'dev-sessions.json'), 'utf8')).includes(copy.id));
  assert.deepEqual(pushed, []);
  // Transcript copied into the dev root; the installed app's file is unchanged.
  const events = ctx.store.loadTranscript(copy.id);
  assert.deepEqual(events.map((e) => (e.data as { text?: string }).text), ['from prod']);
  assert.ok(fs.existsSync(path.join(root, 'transcripts', `${copy.id}.jsonl`)));
  assert.equal(
    fs.readFileSync(path.join(shared, 'users', 'u1', 'transcripts', 'p1.jsonl'), 'utf8').trim().split('\n').length,
    1,
  );
  assert.equal(Buffer.from(ctx.store.loadAttachmentBase64(copy.id, 'a-shot.png')!, 'base64').toString(), 'png-bytes');
  assert.ok(fs.existsSync(path.join(root, 'attachments', copy.id, 'a-shot.png')));
});

test('forking is refused for a session this bridge owns', async () => {
  const { ctx } = devContext();
  ctx.sessions.adoptSynced(meta('d2'));
  await assert.rejects(ctx.forkLockedSession('d2'), /not read-only/);
});

test('forking is refused while the installed app runs a turn in the session', async () => {
  const { ctx } = devContext();
  pull(ctx, meta('p2'));
  fs.writeFileSync(
    path.join(shared, 'users', 'u1', 'transcripts', 'p2.jsonl'),
    JSON.stringify({ seq: 0, ts: 1, kind: 'user', data: { text: 'prod turn' } }) + '\n',
  );
  // The shared-transcript watcher is fs.watch based, so the turn lands asynchronously.
  // Up to ~6 s: under a loaded suite (or CI's Linux watcher) the event can take well over 2 s.
  for (let i = 0; i < 300 && ctx.presentSession(ctx.sessions.get('p2')!).status !== 'running'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(ctx.presentSession(ctx.sessions.get('p2')!).status, 'running');
  await assert.rejects(ctx.forkLockedSession('p2'), /Wait for the installed app's turn to finish/);
});

test('the lock gate lets forkLockedSession through and still refuses a prompt', () => {
  assert.ok(READ_ONLY_MESSAGES.has('forkLockedSession'));
  assert.ok(!READ_ONLY_MESSAGES.has('prompt'));
});

test('a pulled session can be put aside in this inbox, and its row stays the installed app’s', () => {
  const { ctx, root, pushed } = devContext();
  pull(ctx, meta('p1'));
  ctx.putAside('p1', { inboxHidden: true });
  ctx.putAside('p1', { seenAt: 5 });
  const shown = () => ctx.presentSession(ctx.sessions.get('p1')!);
  assert.deepEqual([shown().inboxHidden, shown().seenAt, shown().readOnly], [true, 5, true]);
  assert.equal(ctx.sessions.get('p1')!.inboxHidden, undefined);
  assert.deepEqual(pushed, []);
  // The installed app's next word on it changes nothing about that.
  pull(ctx, { ...meta('p1'), updatedAt: 9 });
  assert.equal(shown().inboxHidden, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'dev-inbox.json'), 'utf8')), { p1: { inboxHidden: true, seenAt: 5 } });
  ctx.putAside('p1', { inboxHidden: undefined });
  assert.equal(shown().inboxHidden, undefined);
  // This bridge's own go by their row.
  ctx.sessions.adoptSynced(meta('d9'));
  ctx.putAside('d9', { inboxHidden: true });
  assert.equal(ctx.presentSession(ctx.sessions.get('d9')!).inboxHidden, undefined);
});
