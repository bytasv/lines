import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeCodex, pushCodex, shutdownCodex, turnInput } from './workerCodex.ts';

/**
 * What the worker really sends to `codex app-server`, read back from a fake
 * executable that speaks its JSON-RPC and records every request. The bridge-level
 * tests stop at the push, so they cannot see a policy that binds once and is
 * never sent again.
 */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-codex-turn-'));
const LOG = path.join(TMP, 'requests.jsonl');
const FAKE_CODEX = path.join(TMP, 'codex');
fs.writeFileSync(
  FAKE_CODEX,
  `#!${process.execPath}
const fs = require('node:fs');
let threads = 0;
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ method, params }) + '\\n');
  if (method === 'thread/start') return send({ id, result: { thread: { id: 'thread-' + ++threads } } });
  if (method !== 'turn/start') return send({ id, result: {} });
  send({ id, result: { turn: { id: 'turn' } } });
  send({ method: 'turn/started', params: { threadId: params.threadId, turn: { id: 'turn' } } });
  if (JSON.stringify(params.input).includes('stay open')) return;
  send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn', status: 'completed' } } });
});
`,
  { mode: 0o755 },
);
after(() => {
  shutdownCodex();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const OPTIONS = {
  workingDirectory: '/work',
  sandboxMode: 'read-only',
  approvalPolicy: 'on-request',
  codexHome: TMP,
  codexPath: FAKE_CODEX,
};

const requests = (method: string) =>
  fs
    .readFileSync(LOG, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })
    .filter((r) => r.method === method)
    .map((r) => r.params);

/** Run one turn to its end and return the `turn/start` it made. */
async function turn(sessionId: string, message: unknown, options: Record<string, unknown> = {}) {
  await new Promise<void>((resolve, reject) =>
    pushCodex(sessionId, { ...OPTIONS, ...options }, message, {
      event: () => {},
      ended: (_id, error) => (error ? reject(new Error(error)) : resolve()),
      approve: async () => ({}),
    }),
  );
  return requests('turn/start').at(-1)!;
}

test('images go ahead of the text, and an image-only prompt has no text item', () => {
  const text = { type: 'text', text: 'hi', text_elements: [] };
  assert.deepEqual(turnInput('hi', ['/a.png', '/b.png']), [
    { type: 'localImage', path: '/a.png' },
    { type: 'localImage', path: '/b.png' },
    text,
  ]);
  assert.deepEqual(turnInput('', ['/a.png']), [{ type: 'localImage', path: '/a.png' }]);
  assert.deepEqual(turnInput('hi', []), [text]);
});

test('turn/start carries the prompt’s images', async () => {
  const both = await turn('images', { text: 'what is this', images: ['/a.png'] });
  assert.deepEqual(both.input, turnInput('what is this', ['/a.png']));
  const only = await turn('images', { text: '', images: ['/a.png'] });
  assert.deepEqual(only.input, [{ type: 'localImage', path: '/a.png' }]);
  const plain = await turn('images', { text: 'thanks' });
  assert.deepEqual(plain.input, [{ type: 'text', text: 'thanks', text_elements: [] }]);
});

test('turn/steer carries the message’s images too', async () => {
  const started = new Promise<void>((resolve) =>
    pushCodex('steer', OPTIONS, { text: 'stay open' }, {
      event: (_id: string, e: unknown) => {
        if ((e as { method?: string }).method === 'turn/started') resolve();
      },
      ended: () => {},
      approve: async () => ({}),
    }),
  );
  await started;
  const sink = { event: () => {}, ended: () => {}, approve: async () => ({}) };
  pushCodex('steer', OPTIONS, { text: 'and this', images: ['/a.png'], steer: true, clientId: 'c1' }, sink);
  while (!requests('turn/steer').length) await new Promise((r) => setTimeout(r, 10));
  const sent = requests('turn/steer').at(-1)!;
  assert.deepEqual(sent.input, turnInput('and this', ['/a.png']));
  assert.equal(sent.clientUserMessageId, 'c1');
  assert.equal(sent.expectedTurnId, 'turn');
  closeCodex('steer');
});

test('leaving Bypass takes full access away from the thread already running', async () => {
  const before = requests('thread/start').length;
  const bypass = await turn('mode', { text: 'a' }, { sandboxMode: 'danger-full-access', approvalPolicy: 'never' });
  assert.deepEqual(bypass.sandboxPolicy, { type: 'dangerFullAccess' });
  assert.equal(bypass.approvalPolicy, 'never');

  const normal = await turn('mode', { text: 'b' });
  assert.equal(normal.threadId, bypass.threadId);
  assert.equal(requests('thread/start').length, before + 1, 'the same thread, not a new one');
  assert.deepEqual(normal.sandboxPolicy, { type: 'readOnly', networkAccess: false });
  assert.equal(normal.approvalPolicy, 'on-request');
});

test('Accept edits may write in every project folder', async () => {
  const sent = await turn('roots', { text: 'a' }, { sandboxMode: 'workspace-write', additionalDirectories: ['/docs'] });
  assert.deepEqual(sent.sandboxPolicy, {
    type: 'workspaceWrite',
    writableRoots: ['/work', '/docs'],
    networkAccess: false,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false,
  });
  closeCodex('roots');
});
