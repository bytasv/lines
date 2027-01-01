import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeCodex, codexLiveInfo, pushCodex, shutdownCodex, stopCodexTask, turnInput } from './workerCodex.ts';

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
  if (method === 'thread/resume') return send({ id, result: { thread: { id: params.threadId } } });
  if (method === 'thread/start') return send({ id, result: { thread: { id: 'thread-' + ++threads } } });
  if (method !== 'turn/start') return send({ id, result: {} });
  send({ id, result: { turn: { id: 'turn' } } });
  send({ method: 'turn/started', params: { threadId: params.threadId, turn: { id: 'turn' } } });
  if (JSON.stringify(params.input).includes('stay open')) return;
  if (JSON.stringify(params.input).includes('spawn')) {
    const kid = 'kid-' + params.threadId;
    const activity = (kind) => ({ type: 'subAgentActivity', id: 'spawn', kind, agentThreadId: kid, agentPath: '/root/kubi_designer_pine_row' });
    // Its turn may be announced ahead of its card, or only once the main turn is over.
    const begin = () => send({ method: 'turn/started', params: { threadId: kid, turn: { id: 'kid-turn' } } });
    const late = JSON.stringify(params.input).includes('late');
    if (!late) begin();
    send({ method: 'item/completed', params: { threadId: params.threadId, item: activity('started') } });
    send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn', status: 'completed' } } });
    if (late) setTimeout(begin, 200);
    send({ method: 'item/completed', params: { threadId: kid, item: { type: 'agentMessage', id: 'm', text: 'Drew it.' } } });
    send({ id: 'ask', method: 'item/commandExecution/requestApproval', params: { threadId: kid, command: 'make' } });
    if (JSON.stringify(params.input).includes('ends')) send({ method: 'turn/completed', params: { threadId: kid, turn: { id: 'kid-turn', status: 'completed' } } });
    return;
  }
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

test('rules that hold now go with the turn, where a thread keeps the instructions it began with', async () => {
  const sent = await turn('rules', { text: 'a' }, { currentRules: { lines_kubi: 'Hand it over.' } });
  assert.deepEqual(sent.additionalContext, { lines_kubi: { value: 'Hand it over.', kind: 'application' } });
  const none = await turn('rules', { text: 'b' });
  assert.equal('additionalContext' in none, false);
  closeCodex('rules');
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

/** Run a turn that starts a sub-agent, and collect what the bridge is sent until `done`. */
async function spawning(sessionId: string, text: string, done: (events: Record<string, unknown>[]) => boolean) {
  const events: Record<string, unknown>[] = [];
  const asked: string[] = [];
  let ended = 0;
  pushCodex(sessionId, OPTIONS, { text }, {
    event: (_id: string, e: Record<string, unknown>) => void events.push(e),
    ended: () => void ended++,
    approve: async (_id: string, toolName: string) => {
      asked.push(toolName);
      return { behavior: 'allow' };
    },
  });
  while (!done(events) || !asked.length) await new Promise((r) => setTimeout(r, 10));
  return { events, asked, ended: () => ended };
}
const subtypes = (events: Record<string, unknown>[]) => events.map((e) => e.subtype).filter(Boolean);

test('a sub-agent is reported as a background task of its session, which outlives the turn', async () => {
  const run = await spawning('spawn', 'spawn one that ends', (e) => subtypes(e).includes('task_notification'));
  assert.deepEqual(subtypes(run.events), ['background_tasks_changed', 'task_started', 'task_notification', 'background_tasks_changed']);
  const of = (subtype: string) => run.events.find((e) => e.subtype === subtype)!;
  assert.equal(of('task_started').tool_use_id, 'codex_spawn');
  assert.equal(of('task_started').subagent_type, 'kubi-designer');
  assert.equal(of('task_started').description, 'Pine row');
  assert.equal(of('task_notification').status, 'completed');
  assert.equal(of('task_notification').summary, 'Drew it.', 'its last message is its report');
  assert.deepEqual(run.asked, ['Bash'], 'its approvals reach the user');
  assert.equal(run.ended(), 1, 'only the main turn ends the turn');
  const child = run.events.find((e) => e.child) as { child: { toolUseId: string } };
  assert.equal(child.child.toolUseId, 'codex_spawn');
  closeCodex('spawn');
});

test('a sub-agent at work is named to a new bridge, can be stopped, and goes with its session', async () => {
  const isLive = (e: Record<string, unknown>[]) => subtypes(e).includes('task_started');
  await spawning('stop', 'spawn', isLive);
  const live = () => codexLiveInfo().find((s) => s.sessionId === 'stop')!;
  assert.equal(live().busy, false);
  const id = live().backgroundTasks[0].task_id;
  const stops = () => requests('turn/interrupt').filter((r) => r.threadId === id);
  stopCodexTask('another', id);
  stopCodexTask('stop', id);
  while (!stops().length) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(stops(), [{ threadId: id, turnId: 'kid-turn' }]);
  closeCodex('stop');
  while (stops().length < 2) await new Promise((r) => setTimeout(r, 10));
  assert.equal(live(), undefined);
});

test('it counts from the moment it is started: the main turn can end before its own is announced', async () => {
  let atEnd = -1;
  await new Promise<void>((resolve) =>
    pushCodex('late', OPTIONS, { text: 'spawn late' }, {
      event: () => {},
      ended: () => {
        atEnd = codexLiveInfo().find((s) => s.sessionId === 'late')!.backgroundTasks.length;
        resolve();
      },
      approve: async () => ({ behavior: 'allow' }),
    }),
  );
  assert.equal(atEnd, 1);
  // Stopped with no turn to stop yet: as soon as there is one.
  const id = codexLiveInfo().find((s) => s.sessionId === 'late')!.backgroundTasks[0].task_id;
  stopCodexTask('late', id);
  const stops = () => requests('turn/interrupt').filter((r) => r.threadId === id);
  assert.equal(stops().length, 0);
  while (!stops().length) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(stops(), [{ threadId: id, turnId: 'kid-turn' }]);
  closeCodex('late');
});

test('historical IDs reach thread creation, resume and subsequent turns', async () => {
  const model = 'gpt-6-astra';
  const first = await turn('historical', { text: 'first' }, { model });
  assert.equal(requests('thread/start').at(-1)?.model, model);
  assert.equal(first.model, model);
  const resumed = await turn('resumed', { text: 'continue' }, { model, threadId: 'old-thread' });
  assert.equal(requests('thread/resume').at(-1)?.model, model);
  assert.equal(resumed.threadId, 'old-thread');
  assert.equal((await turn('resumed', { text: 'next' }, { model: 'gpt-6.2-astra' })).model, 'gpt-6.2-astra');
});
