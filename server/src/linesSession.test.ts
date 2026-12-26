import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ClientMessage, SessionMeta } from '@lines/shared';
import { hiddenFromGuests } from './guestWorkflows.ts';
import { ensureLinesSession, LINES_FRESH_AFTER_MS, linesRefusal } from './linesSession.ts';
import { linesKit } from './linesTestKit.ts';
import { buildUserContext, guestPayloadFor, guestSession, guestTranscript } from './userContext.ts';
import type { WorkerClient } from './workerClient.ts';

test('there is one, on the user’s own defaults, and it always asks', () => {
  const h = linesKit({ settings: { newSessionDefaults: { model: 'claude-sonnet-5-6', permissionMode: 'bypassPermissions', reasoningEffort: 'low' } } });
  assert.equal(h.lines.role, 'lines');
  assert.equal(h.lines.model, 'claude-sonnet-5-6');
  assert.equal(h.lines.reasoningEffort, 'low');
  assert.equal(h.lines.permissionMode, 'default');
  assert.equal(h.lines.nameAuto, false);
  assert.equal(h.lines.routingPaused, true);
  assert.equal(h.lines.cwd, path.join(h.root, 'lines'));
  assert.ok(!h.store.loadRecentDirs().includes(h.lines.cwd));
  assert.equal(ensureLinesSession(h.ctx).id, h.lines.id);

  h.sessions.setPermissionMode(h.lines.id, 'bypassPermissions');
  assert.equal(h.sessions.get(h.lines.id)!.permissionMode, 'default');
});

test('a context has none until an owner connects, and it never reaches storage', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-ctx-'));
  const ctx = buildUserContext('u1', root, { push: () => {}, close: () => {} } as unknown as WorkerClient);
  const pushed: string[] = [];
  ctx.sync.pushSession = (s: SessionMeta) => void pushed.push(s.name);
  assert.equal(ctx.sessions.list().length, 0);
  const lines = ensureLinesSession(ctx);
  ctx.sessions.setLinesState(lines.id, { wakes: 1 });
  ctx.sessions.createSession({ name: 'other', cwd: root, model: 'claude-opus-5-6', permissionMode: 'default' });
  assert.deepEqual([...new Set(pushed)], ['other']);
});

test('a synced row neither brings one nor changes the one here', () => {
  const h = linesKit();
  h.sessions.adoptSynced({ ...h.lines, id: 'theirs', updatedAt: Date.now() + 1e6 });
  assert.equal(h.sessions.get('theirs'), undefined);
  const { role: _role, ...plain } = h.lines;
  h.sessions.adoptSynced({ ...plain, name: 'Taken over', permissionMode: 'bypassPermissions', updatedAt: Date.now() + 1e6 });
  assert.equal(h.sessions.get(h.lines.id)!.name, 'Lines');
});

test('guests are never told of it', () => {
  const h = linesKit();
  assert.equal(hiddenFromGuests(h.lines), true);
  assert.deepEqual(guestPayloadFor({ type: 'sessionUpsert', session: h.lines }), { type: 'sessionDeleted', sessionId: h.lines.id });
});

test('a guest of another session sees its messages, not what the owner had asked', () => {
  const h = linesKit({ sessions: [{ id: 's1' }] });
  const via = { via: 'relay', viaAsk: 'private words' } as const;
  h.sessions.messageFromLines('s1', 'Log every retry.', via);
  const event = h.broadcasts.filter((m) => m.type === 'event' && m.event.kind === 'user').at(-1)!;
  assert.match(JSON.stringify(event), /private words/);
  assert.doesNotMatch(JSON.stringify(guestPayloadFor(event)), /private words/);
  const lines = guestTranscript(h.store.loadTranscriptRaw('s1'));
  assert.match(lines.at(-1)!, /"via":"relay"/);
  assert.doesNotMatch(lines.join(), /private words/);
  const meta = { ...h.sessions.get('s1')!, queued: [{ id: 'q', ts: 1, text: 'x', ...via }], workflow: { workflowId: 'w', taskVia: via } } as unknown as SessionMeta;
  assert.doesNotMatch(JSON.stringify(guestSession(meta)), /private words/);
});

test('it cannot be put away, renamed, shared or given other rules', () => {
  const h = linesKit({ sessions: [{ id: 's1' }] });
  const refused: ClientMessage['type'][] = [
    'deleteSession', 'archiveSession', 'completeSession', 'renameSession', 'setPermissionMode', 'setGoal', 'rewindSession',
    'setPendingWorkflow', 'workflowApprove', 'mintGuestGrant',
  ];
  for (const type of refused) {
    assert.ok(linesRefusal(h.lines, type), type);
    assert.equal(linesRefusal(h.sessions.get('s1'), type), null, type);
  }
  for (const type of ['prompt', 'interrupt', 'permissionResponse', 'setModel', 'ackSession', 'loadTranscript'] as const) {
    assert.equal(linesRefusal(h.lines, type), null, type);
  }
});

test('it looks into every project and work tree, and leaves out one that is gone', () => {
  const h = linesKit();
  const tree = path.join(h.root, 'tree');
  fs.mkdirSync(tree);
  h.store.saveProjects([{ path: h.web, worktrees: [{ path: tree, branch: 'x' }] }, { path: path.join(h.root, 'gone') }]);
  h.say('hi');
  assert.deepEqual(h.pushes[0]!.options.additionalDirectories, [h.web, tree]);
  assert.match(JSON.stringify(h.pushes[0]!.options.systemPrompt), /You are Lines/);
});

test('it reads without a card and asks before anything else, whatever the allowlist says', async () => {
  const h = linesKit({ sessions: [{ id: 's1' }] });
  (h.sessions as unknown as { guard: { add: (e: unknown) => unknown } }).guard.add({ tool: 'Bash', prefix: 'npm publish' });
  h.say('look');
  assert.equal(await h.hook(h.lines.id, 'Read', { file_path: path.join(h.web, 'a.ts') }), 'allow');
  assert.equal(await h.hook(h.lines.id, 'Bash', { command: `git -C ${h.web} diff` }), 'allow');
  assert.equal(await h.hook(h.lines.id, 'Bash', { command: 'npm publish' }), 'ask');
  assert.equal(await h.hook(h.lines.id, 'Edit', { file_path: path.join(h.web, 'a.ts') }), 'ask');
  assert.equal(await h.hook(h.lines.id, 'Write', { file_path: path.join(h.web, '.kubi/components/A.kubi.tsx'), content: 'export default 1' }), 'ask');
  assert.equal(await h.hook(h.lines.id, 'EnterPlanMode'), 'deny');
  assert.equal(h.sessions.get(h.lines.id)!.permissionMode, 'default');
});

test('the AI judge is not asked for it, and its cards offer no “always allow”', async () => {
  const h = linesKit({ settings: { aiPermissionJudge: true } });
  let asked = 0;
  h.sessions.helper = async () => {
    asked++;
    return '{"safe":true,"reason":"fine"}';
  };
  h.say('do it');
  await h.ask(h.lines.id, 'r1', 'Bash', { command: 'npm install left-pad' });
  assert.equal(asked, 0);
  assert.equal(h.cards(h.lines.id).at(-1)!.requestId, 'r1');
  assert.equal(h.cards(h.lines.id).at(-1)!.alwaysAllowEntry, null);
});

test('it is told what is on screen, by name, and ignores ids it does not know', () => {
  const h = linesKit({ sessions: [{ id: 's1', name: 'Relay retry' }] });
  h.say('what is this doing?', { onScreen: { sessionId: 's1' } });
  assert.match(h.pushes[0]!.text, /Relay retry/);
  assert.doesNotMatch(String(h.data(h.lines.id, 'user')[0]!.text), /Relay retry/);
  h.finish(h.lines.id);
  h.say('and now?', { onScreen: { sessionId: 'nope', project: '/etc' } });
  assert.doesNotMatch(h.pushes[1]!.text, /etc|screen/);
});

test('after eight idle hours it starts over, with the last exchanges along', () => {
  const h = linesKit({ sessions: [{ id: 's1' }] });
  h.say('first question');
  h.sessions.handleWorkerEvent(h.lines.id, {
    type: 'assistant',
    session_id: 'c1',
    message: { content: [{ type: 'text', text: 'first answer' }] },
  });
  h.finish(h.lines.id);
  const later = Date.now() + LINES_FRESH_AFTER_MS;

  h.say('soon after', { now: later - 60_000 });
  assert.equal(h.data(h.lines.id, 'lines').length, 0);
  h.finish(h.lines.id);

  // Something it still waits for keeps the conversation.
  const watch = { id: 'w', sessionIds: ['s1'], note: 'check', asked: true, at: 1 };
  h.sessions.setLinesState(h.lines.id, { watches: [watch] });
  h.say('waiting', { now: later + 60_000 });
  assert.equal(h.data(h.lines.id, 'lines').length, 0);
  h.finish(h.lines.id);
  h.sessions.setLinesState(h.lines.id, { watches: [] });

  h.say('next morning', { now: later + 120_000 });
  assert.deepEqual(h.data(h.lines.id, 'lines'), [{ type: 'fresh' }]);
  assert.equal(h.sessions.get(h.lines.id)!.claudeSessionId, undefined);
  const last = h.pushes.at(-1)!;
  assert.equal(last.options.resume, undefined);
  assert.match(last.text, /first answer/);
  assert.match(last.text, /next morning/);
});
