import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Attachment, PromptAttachment, SessionMeta, SessionStatus } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { QUICK_PROMPT } from './quickPrompt.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';

/** Assets of the library, attached to a chat message: the agent learns which they are, also after a wait in the queue. */

const roots: string[] = [];
process.on('exit', () => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
const settle = () => new Promise((r) => setTimeout(r, 5));

function harness(status: SessionStatus) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-asset-message-')));
  roots.push(root);
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([{ id: 's1', name: 's1', cwd: root, model: 'claude-opus-5-5', permissionMode: 'default', status, createdAt: 1 }]));
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const pushed: { message: { content: { type: string; text?: string }[] } }[] = [];
  sessions.attachWorker({ push: (_id: string, m: never) => pushed.push(m), close: () => {}, setModel: () => {}, setPermissionMode: () => {}, rpcResult: () => {} } as never);
  const sent = () => (store.loadTranscript('s1').find((e) => e.kind === 'user')?.data as { attachments?: Attachment[] })?.attachments;
  return { sessions, pushed, sent, meta: () => sessions.get('s1') as SessionMeta };
}

const picture: PromptAttachment = { name: 'two-dogs.webp', mediaType: 'image/webp', data: Buffer.from('webp').toString('base64'), asset: 'a1' };
const clip: PromptAttachment = { name: 'dogs-running', mediaType: 'video/mp4', data: '', asset: 'a2' };

const told = (content: { type: string; text?: string }[]) => content.map((b) => b.text ?? b.type);
const NOTES = [
  'Attached from the user\'s asset library: "two-dogs.webp", asset a1 (image/webp).',
  'image',
  'Attached from the user\'s asset library: "dogs-running", asset a2 (video/mp4). mcp__lines__asset_get opens it for you; mcp__lines__asset_transcribe says what is said in it, and when.',
  'what do you think?',
  QUICK_PROMPT,
];

test('a picture is seen at once and known by its id, a clip is there to be opened', async () => {
  const h = harness('idle');
  h.sessions.userPrompt('s1', 'what do you think?', [picture, clip]);
  await settle();
  assert.deepEqual(told(h.pushed[0].message.content), NOTES);
  assert.deepEqual(h.sent()!.map((a) => [a.name, a.asset]), [['two-dogs.webp', 'a1'], ['dogs-running', 'a2']], 'and the transcript knows which they are');
});

test('the same once it has waited for the turn before it', async () => {
  const h = harness('running');
  h.sessions.userPrompt('s1', 'what do you think?', [picture, clip]);
  assert.deepEqual(h.meta().queued?.[0].attachments?.map((a) => a.asset), ['a1', 'a2']);
  assert.equal(h.pushed.length, 0);
  h.meta().status = 'idle';
  (h.sessions as unknown as { maybeFlush: (id: string) => void }).maybeFlush('s1');
  await settle();
  assert.deepEqual(told(h.pushed[0].message.content), NOTES);
});
