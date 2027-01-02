import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { closeCodex, codexLiveInfo, codexMcpLogin, codexMcpStatus, forkCodex, pushCodex, shutdownCodex, stopCodexTask, turnInput } from './workerCodex.ts';
import { DENIED_IN_UI } from './workerProtocol.ts';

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
  if (JSON.stringify(params.input).includes('asks leave')) send({ id: 'leave', method: 'item/commandExecution/requestApproval', params: { threadId: params.threadId, command: 'make' } });
  if (/stay open|asks leave/.test(JSON.stringify(params.input))) return;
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
  const serving = JSON.stringify(params.input).includes('serve');
  const command = (status, extra) => ({ type: 'commandExecution', id: 'dev', command: "/bin/zsh -lc 'npm run dev'", processId: '77', status, aggregatedOutput: null, exitCode: null, ...extra });
  if (serving) send({ method: 'item/started', params: { threadId: params.threadId, item: command('inProgress') } });
  send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn', status: 'completed' } } });
  if (serving) setTimeout(() => send({ method: 'item/completed', params: { threadId: params.threadId, item: command('failed', { exitCode: 1, aggregatedOutput: 'port in use' }) } }), 300);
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

test('what the user said with a refusal follows into the turn; a bare refusal sends nothing', async () => {
  const refuse = async (sessionId: string, message: string) => {
    const before = requests('turn/steer').length;
    await new Promise<void>((resolve) =>
      pushCodex(sessionId, OPTIONS, { text: 'asks leave' }, {
        event: () => {},
        ended: () => {},
        approve: async () => {
          setTimeout(resolve, 150);
          return { behavior: 'deny', message };
        },
      }),
    );
    closeCodex(sessionId);
    return requests('turn/steer').slice(before);
  };
  const [note, ...more] = await refuse('words', 'Use pnpm instead.');
  assert.equal(more.length, 0);
  assert.equal(note!.expectedTurnId, 'turn');
  assert.match(JSON.stringify(note!.input), /Bash call that was just refused\) Use pnpm instead\./);
  assert.deepEqual(await refuse('bare', DENIED_IN_UI), []);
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

test('a command still running when the turn ends is a background task until it ends', async () => {
  const events: Record<string, any>[] = [];
  const order: string[] = [];
  pushCodex('serve', OPTIONS, { text: 'serve it' }, {
    event: (_id: string, e: Record<string, unknown>) => void (events.push(e), order.push(String(e.subtype ?? e.method))),
    ended: () => void order.push('ended'),
    approve: async () => ({}),
  });
  while (!order.includes('ended')) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(codexLiveInfo().find((s) => s.sessionId === 'serve')!.backgroundTasks, [{ task_id: 'codex_dev', task_type: 'local_bash', description: 'npm run dev' }]);
  // Listed before the turn settles, so that a workflow step waits for it, and with its card.
  assert.ok(order.indexOf('background_tasks_changed') < order.indexOf('turn/completed'));
  assert.ok(events.some((e) => e.method === 'item/completed' && /Still running/.test(e.params.item.aggregatedOutput)));
  stopCodexTask('serve', 'codex_dev');
  while (!order.includes('task_notification')) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(requests('thread/backgroundTerminals/terminate').map((r) => r.processId), ['77']);
  const note = events.find((e) => e.subtype === 'task_notification')!;
  assert.deepEqual([note.status, note.tool_use_id, note.summary], ['stopped', 'codex_dev', 'Exit code: 1\nport in use']);
  assert.equal(events.filter((e) => e.method === 'item/completed').length, 1, 'its end is no event of a turn that is over');
  assert.deepEqual(codexLiveInfo().find((s) => s.sessionId === 'serve')!.backgroundTasks, []);
  closeCodex('serve');
});

test('status, a sign-in and a copy of a whole thread need no turn to have run', async () => {
  shutdownCodex();
  assert.equal(await codexMcpStatus(), null);
  assert.deepEqual(await codexMcpStatus({ ...OPTIONS, mcpServers: { linear: { url: 'https://x' } } }), []);
  await codexMcpLogin('linear', OPTIONS);
  assert.deepEqual(requests('mcpServer/oauth/login'), [{ name: 'linear' }]);
  shutdownCodex();
  await forkCodex('fresh', undefined, 'old-thread', OPTIONS);
  assert.deepEqual(requests('thread/fork'), [{ threadId: 'old-thread' }]);
});
