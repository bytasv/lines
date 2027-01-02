import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeAgy } from './agyTestKit.ts';
import { agyLiveInfo, askAgy, closeAgy, forkAgy, interruptAgy, pushAntigravity, stopAgyTask } from './workerAntigravity.ts';

const { dir, log } = fakeAgy();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 9000) {
  for (const end = Date.now() + ms; !ok(); await wait(10)) if (Date.now() > end) assert.fail('took too long');
}

type Seen = Record<string, any> & { type: string };

/** One session: what it was told, and what it asked. */
function session(id: string, allow: boolean | 'wait' | Record<string, unknown> = true) {
  const cancelled: string[] = [];
  const events: Seen[] = [];
  const asks: { name: string; input: Record<string, any>; toolUseId?: string }[] = [];
  const ended: (string | undefined)[] = [];
  const hooks = {
    event: (_: string, event: Seen) => void events.push(event),
    ended: (_: string, error?: string) => void ended.push(error),
    approve: async (_: string, name: string, input: Record<string, any>, toolUseId?: string, signal?: AbortSignal) => {
      asks.push({ name, input, toolUseId });
      if (allow === 'wait') return new Promise<Record<string, unknown>>((r) => signal!.addEventListener('abort', () => (cancelled.push(name), r({}))));
      return typeof allow === 'object' ? allow : { behavior: allow ? 'allow' : 'deny' };
    },
  };
  const push = (text: string, options: Record<string, unknown> = {}, more: Record<string, unknown> = {}) =>
    pushAntigravity(id, { model: 'agy:gemini-helium', cwd: dir, ...options }, { text, ...more }, hooks);
  const blocks = (type: string) =>
    events.flatMap((e) => (e.type === type && Array.isArray(e.message?.content) ? e.message.content.map((b: Seen) => ({ ...b, parent: e.parent_tool_use_id })) : []));
  return { events, asks, cancelled, ended, push, blocks, of: (type: string) => events.filter((e) => e.type === type) };
}
const sentTo = (method: string) =>
  readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.method === method);

test('invalid model refuses before launching any agent', async () => {
  const s = session('invalid');
  await s.push('hello', { model: 'gpt-6-luna' });
  assert.match(s.ended[0] ?? '', /Invalid Antigravity/);
  assert.deepEqual(agyLiveInfo(), []);
});

test('every call is a row under Claude\'s name with its input and output, and each message is one of its own', async () => {
  const file = join(dir, 'x.ts');
  const s = session('rows');
  await s.push(`rows ${file}`, { instructions: 'Be brief.', additionalDirectories: ['/tmp'] });
  assert.deepEqual(s.ended, []);
  const rows = s.blocks('assistant').filter((b: Seen) => b.type === 'tool_use');
  assert.deepEqual(
    rows.map((b: Seen) => [b.name, b.input]),
    [
      ['Read', { file_path: file, offset: 2, limit: 3 }],
      ['Edit', { file_path: file, old_string: 'a', new_string: 'b', replace_all: true }],
      ['Bash', { command: 'cat x', description: 'Show x' }],
      ['mcp__linear__list', { q: 1 }],
      ['update_steps', { steps: [{ title: 'look', status: 'in_progress' }] }],
    ],
  );
  // Asked about under the same names, by the id of the row.
  assert.deepEqual(s.asks.map((a) => [a.name, a.toolUseId]), rows.slice(0, 4).map((b: Seen) => [b.name, b.id]));
  assert.deepEqual(s.blocks('user').map((b: Seen) => b.content), ['two', '', 'hello', '[]', '']);
  assert.deepEqual(
    s.blocks('assistant').filter((b: Seen) => b.type !== 'tool_use').map((b: Seen) => b.text ?? b.thinking),
    ['Hm. ', 'First I look.', 'Then I am done.'],
  );
  const result = s.events.at(-1)!;
  assert.deepEqual([result.type, result._agyMessageId], ['result', 'step-9']);
  assert.deepEqual(result.usage, { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 10, cache_creation_input_tokens: 0 });
  assert.equal(s.of('agy_usage').at(-1)!.used, 500);
  const started = sentTo('session/new').at(-1).params;
  assert.equal(started._meta.antigravity.systemPrompt.append, 'Be brief.');
  assert.deepEqual(started.additionalDirectories, ['/tmp']);
});

test('never a lasting grant, and a turn that only hears no says so', async () => {
  const s = session('deny', false);
  await s.push('deny');
  assert.match(s.ended[0] ?? '', /denied/);
  assert.equal(s.blocks('user')[0].is_error, true);
  assert.equal(s.of('result').length, 0);
});

test('a plan is taken off the CLI without letting it write; a plain answer is none', async () => {
  const s = session('plan', false);
  await s.push('plan', { planning: true });
  assert.deepEqual(s.ended, []);
  assert.deepEqual(s.events.slice(-2).map((e) => e.type), ['result', 'agy_plan']);
  assert.equal(s.events.at(-1)!.plan, 'Add tests');
  assert.deepEqual(s.asks, []);
  assert.equal(s.blocks('assistant').length, 0, 'no row for the file it never wrote');
  const plain = session('plain');
  await plain.push('hello there', { planning: true });
  assert.equal(plain.of('agy_plan').length, 0);
});

test('a spent quota fails the turn, and a lost connection keeps what was said', async () => {
  const quota = session('quota');
  await quota.push('quota');
  assert.match(quota.ended[0] ?? '', /quota exhausted/);
  assert.equal(quota.of('assistant').length, 0);
  const cut = session('cut');
  await cut.push('cut');
  assert.match(cut.ended[0] ?? '', /connection lost/);
  assert.equal(cut.blocks('assistant').at(-1).text, 'Half an ans');
});

test('a question form is the question card, and its answer goes back in the form\'s fields', async () => {
  const s = session('ask', { behavior: 'allow', answers: { 'Which colour?': 'blue' } });
  await s.push('ask');
  assert.deepEqual(s.asks[0], {
    name: 'AskUserQuestion',
    input: { questions: [{ question: 'Which colour?', header: '', multiSelect: false, options: [{ label: 'red' }, { label: 'blue' }] }] },
    toolUseId: undefined,
  });
  assert.deepEqual(JSON.parse(s.blocks('assistant').at(-1).text), { action: 'accept', content: { q1: '2' } });
  const own = session('ask2', { behavior: 'allow', answers: { 'Which colour?': 'green' } });
  await own.push('ask');
  assert.deepEqual(JSON.parse(own.blocks('assistant').at(-1).text).content, { q1_other: 'green' });
});

test('a message into the running turn joins it, is acknowledged, and both are billed', async () => {
  const s = session('steer');
  const turn = s.push('long');
  await until(() => s.events.some((e) => e.type === 'stream_event' && e.event.delta));
  await s.push('look here', {}, { steer: true, clientId: 'm1' });
  await turn;
  assert.deepEqual(s.ended, []);
  assert.equal(s.of('result').length, 1);
  assert.equal(s.of('result')[0].usage.input_tokens, 6);
  const ack = s.events.findIndex((e) => e.isReplay && e.uuid === 'm1');
  const said = s.events.flatMap((e, i) => (e.type === 'assistant' ? [[i, e.message.content[0].text]] : []));
  assert.ok(said[0][0] < ack && ack < said[1][0], 'between what was said before and after it');
});

test('a stop settles with what was spent, and the next message waits for it', async () => {
  const s = session('stop');
  const turn = s.push('long');
  await until(() => s.events.some((e) => e.type === 'stream_event' && e.event.delta));
  interruptAgy('stop');
  const next = s.push('hello again');
  await Promise.all([turn, next]);
  assert.deepEqual(s.ended, []);
  assert.equal(s.of('result').length, 1, 'the stopped turn says nothing into the next one');
  assert.match(s.blocks('assistant').at(-1).text, /hello again/);
  const alone = session('alone');
  const stopped = alone.push('long');
  await until(() => alone.events.some((e) => e.type === 'stream_event' && e.event.delta));
  interruptAgy('alone');
  await stopped;
  assert.equal(alone.of('result').length, 1);
});

test('compacting ends on a boundary', async () => {
  const s = session('compact');
  await s.push('', { resume: 'c1' }, { compact: true });
  assert.deepEqual(s.events.slice(-2).map((e) => e.subtype), ['compact_boundary', 'success']);
});

test('a fork keeps the old conversation and answers the new one', async () => {
  assert.equal(await forkAgy(dir, 'c1', 'step-3'), 'fork-of-c1');
  assert.deepEqual(sentTo('session/fork').at(-1).params._meta, { jetbrains: { air: { fork: { messageId: 'step-3' } } } });
});

test('a helper question runs with no tools', async () => {
  assert.equal(await askAgy({ cwd: dir, system: 'Name it.', prompt: 'hello', timeoutMs: 5000 }), 'You said: hello');
  assert.deepEqual(sentTo('session/new').at(-1).params._meta.antigravity, { disableBuiltInTools: true, systemPrompt: { append: 'Name it.' } });
});

test('a Kubi job runs beside the chat under its card, takes a follow-up, and reports', async () => {
  const s = session('kubi');
  const mcpServers = { lines: { command: 'node', args: [] } };
  await s.push('job', { mcpServers });
  const card = s.blocks('assistant').find((b: Seen) => b.type === 'tool_use');
  assert.equal(card.name, 'Task');
  assert.deepEqual(card.input, { subagent_type: 'kubi-designer', description: 'Pine rows', prompt: 'Draw pine rows', run_in_background: true });
  // The bridge answers that call by starting the job.
  const job = s.push('draw Pine', { mcpServers }, { job: { id: 'k1', title: 'Pine rows' } });
  assert.deepEqual(agyLiveInfo(), [{ sessionId: 'kubi', busy: false, backgroundTasks: [{ task_id: 'k1', task_type: 'local_agent', description: 'Pine rows' }] }]);
  await s.push('hello', { mcpServers });
  assert.match(s.blocks('assistant').find((b: Seen) => /You said/.test(b.text))?.text ?? '', /hello/, 'the chat is free');
  await job;
  const drawn = s.blocks('assistant').find((b: Seen) => b.name === 'mcp__lines__render_design');
  assert.ok(drawn, 'its calls are shown');
  const note = s.events.find((e) => e.subtype === 'task_notification')!;
  assert.deepEqual([note.status, note.summary, note.description], ['completed', 'Made Pine.', 'Pine rows']);
  assert.deepEqual(agyLiveInfo(), []);
  assert.equal(s.asks.length, 0, "Lines' own tools are its route's to gate");
});

test('a job belongs to its card, is stopped once, and a failing one says why', async () => {
  const s = session('kubi2');
  const mcpServers = { lines: { command: 'node', args: [] } };
  const turn = s.push('job', { mcpServers });
  await until(() => s.blocks('assistant').some((b: Seen) => b.name === 'Task'));
  const job = s.push('long', { mcpServers }, { job: { id: 'k2', title: 'Pine rows' } });
  await turn;
  const card = s.blocks('assistant').find((b: Seen) => b.name === 'Task').id;
  assert.equal(s.events.find((e) => e.subtype === 'task_started')!.tool_use_id, card);
  await wait(300);
  stopAgyTask('kubi2', 'k2');
  await job;
  const notes = s.events.filter((e) => e.subtype === 'task_notification');
  assert.deepEqual(notes.map((n) => n.status), ['stopped']);
  await s.push('cut', { mcpServers }, { job: { id: 'k3', title: 'Other' } });
  const failed = s.events.filter((e) => e.subtype === 'task_notification').at(-1)!;
  assert.deepEqual([failed.status, failed.summary], ['failed', 'connection lost']);
  // Nothing of a job is streamed into the chat, and its messages name the card.
  assert.ok(s.events.filter((e) => e.type === 'assistant' && e.message.content[0].text === 'Half an ans').every((e) => e.parent_tool_use_id));
});

test('a command that outlives its turn keeps the process, and ends by itself, by a stop or with the session', { skip: process.platform === 'win32' }, async () => {
  const s = session('daemon');
  await s.push('daemon sleep 2');
  const [info] = agyLiveInfo();
  assert.deepEqual([info.busy, info.backgroundTasks.map((t) => [t.task_type, t.description])], [false, [['local_bash', 'Server']]]);
  const conversation = s.of('agy_session')[0].sessionId;
  const before = sentTo('session/new').length + sentTo('session/resume').length;
  await s.push('hello', { resume: conversation });
  assert.equal(sentTo('session/new').length + sentTo('session/resume').length, before, 'the next turn runs on the same process');
  await until(() => s.events.some((e) => e.subtype === 'task_notification'));
  assert.equal(s.events.find((e) => e.subtype === 'task_notification')!.status, 'completed');
  assert.deepEqual(agyLiveInfo(), []);

  assert.equal(s.blocks('user')[0].content, 'Running in the background.', 'its card is not left open');
  await s.push('daemon sleep 1; echo say');
  const notes = () => s.events.filter((e) => e.subtype === 'task_notification');
  await until(() => notes().length === 2);
  assert.deepEqual([notes()[1].status, notes()[1].summary], ['completed', 'bye'], 'what it printed comes along');
  assert.equal(s.blocks('user').length, 2);

  await s.push('daemon sleep 30');
  stopAgyTask('daemon', agyLiveInfo()[0].backgroundTasks[0].task_id);
  assert.equal(s.events.filter((e) => e.subtype === 'task_notification').at(-1)!.status, 'stopped');
  await s.push('daemon sleep 30');
  closeAgy('daemon');
  assert.deepEqual(agyLiveInfo(), []);
});

test("the CLI's own files never ask, through a link or from elsewhere they do", async () => {
  // A schema of a tool server: read before every call of it.
  const own = join(dir, '.gemini/lines-agy/mcp/lines');
  const { mkdirSync, realpathSync, symlinkSync } = await import('node:fs');
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'render_design.json'), '{}');
  process.env.HOME = realpathSync(dir);
  const s = session('own');
  await s.push(`rows ${join(realpathSync(own), 'render_design.json')}`);
  assert.deepEqual(s.asks.map((a) => a.name), ['Edit', 'Bash', 'mcp__linear__list'], 'read without asking, never written');
  symlinkSync(log, join(own, 'link.json'));
  const linked = session('linked');
  await linked.push(`rows ${join(realpathSync(own), 'link.json')}`);
  assert.equal(linked.asks[0].name, 'Read');
  assert.ok(existsSync(log));
});

test('the notes it is pointed at are read without asking, and only read', async () => {
  const { mkdirSync, realpathSync } = await import('node:fs');
  const notes = join(realpathSync(dir), 'notes');
  mkdirSync(notes, { recursive: true });
  writeFileSync(join(notes, 'a.md'), 'A note.');
  const s = session('notes');
  await s.push(`rows ${join(notes, 'a.md')}`, { readable: [notes] });
  assert.deepEqual(s.asks.map((a) => a.name), ['Edit', 'Bash', 'mcp__linear__list'], 'never written');
  for (const [command, asks] of [
    [`cat ${notes}/a.md`, 0],
    [`rg -n note ${notes}/a.md | head -5`, 0],
    [`cat ${notes}/../secret`, 1],
    [`cat ${notes}/a.md /etc/hosts`, 1],
    [`rm ${notes}/a.md`, 1],
  ] as const) {
    const one = session(`notes-${command}`);
    await one.push(`run ${command}`, { readable: [notes] });
    assert.equal(one.asks.length, asks, command);
  }
});

test('looking through a long output of its own asks nobody; a command that does anything more does', async () => {
  for (const [command, asks] of [
    ['rg -n "Button|CTA" CONV/out.txt', 0],
    ['rg -n -C 2 "the tall one" CONV/out.txt', 0],
    ['head -n 50 CONV/out.txt', 0],
    ['head -50 CONV/.system_generated/steps/9/output.txt', 0],
    ['/opt/homebrew/bin/rg -n x CONV/out.txt 2>/dev/null || /usr/bin/grep -n x CONV/out.txt | head -n 5', 0],
    ['/tmp/rg x CONV/out.txt', 1],
    ['cat CONV/out.txt | sh', 1],
    ['cat CONV/out.txt && rg x', 1],
    ['rg x CONV/out.txt & rg x CONV/out.txt', 1],
    ['rg x CONV/out.txt /etc/hosts', 1],
    ['cat CONV/../other/out.txt', 1],
    ['cat CONV/out.txt > /tmp/x', 1],
    ['cat CONV/out.txt; rm -rf /tmp/x', 1],
    ['rg --pre sh x CONV/out.txt', 1],
    ['grep -f /etc/hosts CONV/out.txt', 1],
    ['rm CONV/out.txt', 1],
    ['cat CONV/$(id)', 1],
  ] as const) {
    const s = session(`own-${command}`);
    await s.push(`run ${command}`);
    assert.equal(s.asks.length, asks, command);
  }
});

test('a job or a turn that is stopped takes its open card with it', async () => {
  const mcpServers = { lines: { command: 'node', args: [] } };
  const s = session('carded', 'wait');
  const job = s.push('run make', { mcpServers }, { job: { id: 'k9', title: 'Pine' } });
  await until(() => s.asks.length === 1);
  stopAgyTask('carded', 'k9');
  await job;
  assert.deepEqual(s.cancelled, ['Bash']);
  const turn = s.push('run make');
  await until(() => s.asks.length === 2);
  interruptAgy('carded');
  await turn;
  assert.deepEqual(s.cancelled, ['Bash', 'Bash']);
});
