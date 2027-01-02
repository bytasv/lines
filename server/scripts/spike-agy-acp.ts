/**
 * Spike: what the real `agy acp` does where its binary cannot tell. Raw JSON-RPC, a temp
 * project, Gemini Hydrogen at low effort, a dozen short prompts. Costs a little of the
 * week's quota, and stops when less than 80% of it is left.
 *
 * Run:  npx tsx server/scripts/spike-agy-acp.ts [scenario,…]      (default: all)
 *
 *   rules     an appended system prompt, on a new session and on a resumed one
 *   rows      a tool call from its start to its end: write, edit, command, read, checklist
 *   steer     what both `session/prompt` requests answer when the second joins the turn
 *   compact   `/compact`, and the occupancy read after it
 *   ask       a question form and its answer
 *   fork      `session/fork` at the last message of an earlier turn
 *   daemon    a command started with IsDaemon, in a process kept open after its turn
 *
 * Every line goes to /tmp/lines-agy-spike.jsonl.
 *
 * Results, 2027-01-02, agy 1.6.7:
 *   rules    followed on a new session. A resume or a fork with other rules goes on with the
 *            first ones, so changed rules have to be told in a message
 *   rows     `tool_call` in progress, then updates (pending while it asks), then completed with
 *            `rawOutput`: text for a read, { output, exit_code } for a command, {} for an edit.
 *            A `messageId` is a step: its thinking and its text share it
 *   usage    `inputTokens` leaves the cached part out and `outputTokens` has the thinking in it.
 *            `used` is what the context holds, `turnUsage` counts from the prompt on
 *   steer    the first prompt is answered (end_turn) within milliseconds of the second, which is
 *            answered when the turn is over. Each has its own usage. The model reads it at its
 *            next step
 *   compact  an ordinary answer with no text. `used` falls with the next prompt only
 *   ask      `oneOf` of { const, title } per question; the answer is the `const`
 *   fork     keeps everything up to and with the turn of that message
 *   daemon   the command is a direct child of the CLI, the prompt returns, a next prompt runs
 *            beside it, `session/close` ends it
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { strictProfile } from '../src/antigravityCli.ts';

const AGY = process.env.LINES_AGY_PATH ?? join(homedir(), '.local/bin/agy');
const LOG = '/tmp/lines-agy-spike.jsonl';
const only = process.argv[2]?.split(',');
const wants = (name: string) => !only || only.includes(name);
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'lines-agy-spike-')));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function quotaLeft(): number {
  const { command } = JSON.parse(execFileSync(AGY, ['usage', '--json'], { encoding: 'utf8' }));
  return Math.min(...command.data.groups.flatMap((g: any) => g.buckets.map((b: any) => b.remaining_fraction)));
}
function guard() {
  const left = quotaLeft();
  console.log(`quota left ${Math.round(left * 100)}%`);
  if (left < 0.8) throw new Error('Below 80% of the week: stopping.');
}

const cut = (v: unknown, max = 260) => {
  const s = JSON.stringify(v);
  return s.length > max ? `${s.slice(0, max)}…${s.length}` : s;
};

function connect() {
  const child = spawn(AGY, strictProfile(), { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  const updates: any[] = [];
  const asked: any[] = [];
  let seq = 0;
  const send = (data: object) => {
    appendFileSync(LOG, `${JSON.stringify({ out: data })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...data })}\n`);
  };
  createInterface({ input: child.stdout }).on('line', (line) => {
    appendFileSync(LOG, `${line}\n`);
    const m = JSON.parse(line);
    if (m.method === 'session/update') return void updates.push(m.params.update);
    if (m.method === 'session/request_permission') {
      const once = m.params.options.find((o: any) => o.kind === 'allow_once');
      asked.push(m.params.toolCall);
      return send({ id: m.id, result: { outcome: { outcome: 'selected', optionId: once.optionId } } });
    }
    if (m.method === 'elicitation/create') {
      asked.push(m.params);
      const fields = Object.entries<any>(m.params.requestedSchema?.properties ?? {});
      const content = Object.fromEntries(
        fields.filter(([k]) => !k.endsWith('_other')).map(([k, f]) => {
          const first = f.enum?.[0] ?? f.oneOf?.[0]?.const ?? f.items?.enum?.[0] ?? f.items?.anyOf?.[0]?.const ?? 'blue';
          return [k, f.type === 'array' ? [first] : first];
        }),
      );
      return send({ id: m.id, result: { action: 'accept', content } });
    }
    if (m.method) return m.id === undefined ? undefined : send({ id: m.id, error: { code: -32601, message: 'no' } });
    const call = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) call?.no(new Error(JSON.stringify(m.error)));
    else call?.ok(m.result);
  });
  const request = (method: string, params: object) =>
    new Promise<any>((ok, no) => {
      pending.set(++seq, { ok, no });
      send({ id: seq, method, params });
    });
  const text = () => updates.filter((u) => u.sessionUpdate === 'agent_message_chunk').map((u) => u.content?.text).join('');
  return {
    child, updates, asked, request, send, text,
    async open(method: string, extra: object = {}) {
      const s = await request(method, { cwd, mcpServers: [], ...extra });
      const sessionId = s?.sessionId ?? (extra as any).sessionId;
      for (const [configId, value] of [['mode', 'default'], ['model', 'gemini-4-hydrogen'], ['thought_level', 'low']]) {
        await request('session/set_config_option', { sessionId, configId, value });
      }
      return { sessionId, answer: s };
    },
    async say(sessionId: string, words: string) {
      updates.length = 0;
      asked.length = 0;
      const at = Date.now();
      const r = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text: words }] });
      return { r, ms: Date.now() - at, text: text(), ids: [...new Set(updates.flatMap((u) => (u.messageId ? [u.messageId] : [])))] };
    },
    async end() {
      child.stdin.end();
      await sleep(1500);
      child.kill();
    },
  };
}

const rules = (append: string) => ({ _meta: { antigravity: { systemPrompt: { append } } } });
const show = (title: string, ...rest: unknown[]) => console.log(`\n## ${title}\n`, ...rest.map((r) => (typeof r === 'string' ? r : cut(r, 700))));

guard();
console.log('agy', execFileSync(AGY, ['--version'], { encoding: 'utf8' }).trim(), cwd);
writeFileSync(LOG, '');
const a = connect();
try {
  const init = await a.request('initialize', { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } });
  show('initialize', init);
  const { sessionId, answer } = await a.open('session/new', rules('End every reply with the single word PINEAPPLE.'));
  show('new', answer);
  const first = await a.say(sessionId, 'Remember the number 41. Say hi in one short sentence.');
  show('first', first, a.updates.filter((u) => u.sessionUpdate === 'usage_update').at(-1));

  if (wants('rows')) {
    const r = await a.say(
      sessionId,
      'Do exactly this, one call each: update_steps with the steps "write", "check"; write notes.txt with the word one; edit notes.txt so that it says two; run `cat notes.txt`; read notes.txt. Say one short sentence before the first call and one after the last.',
    );
    show('rows', r);
    for (const u of a.updates) if (u.toolCallId) console.log(cut(u, 900));
    console.log('approvals', cut(a.asked, 1500));
  }
  if (wants('steer')) {
    a.updates.length = 0;
    const one = a.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Run `sleep 4` three times, one call at a time. Then say done.' }] });
    await sleep(7000);
    const at = Date.now();
    const two = a.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Stop sleeping. Reply with STEERED now.' }] });
    const done = (p: Promise<any>, n: string) => p.then((r) => show(`${n} answered after ${Date.now() - at} ms`, r), (e) => show(`${n} failed after ${Date.now() - at} ms`, e.message));
    await Promise.all([done(one, 'the first prompt'), done(two, 'the steer')]);
    show('steer text', a.text(), a.updates.map((u) => `${u.sessionUpdate}:${u.messageId ?? u.toolCallId ?? ''}:${u.status ?? ''}`).join(' '));
  }
  if (wants('ask')) {
    const r = await a.say(sessionId, 'Use your ask_question tool to ask me one question: red or blue? Then repeat my answer.');
    show('ask', a.asked, r);
  }
  if (wants('compact')) {
    const r = await a.say(sessionId, '/compact');
    show('compact', r, a.updates);
    const after = await a.say(sessionId, 'Which number did I ask you to remember? One word.');
    show('after compact', after, a.updates.filter((u) => u.sessionUpdate === 'usage_update').at(-1));
  }
  if (wants('daemon')) {
    const r = await a.say(sessionId, 'Start `sleep 40` with run_command and IsDaemon true. Do not wait for it. Then say started.');
    show('daemon', r, a.updates.filter((u) => u.toolCallId));
    for (const wait of [0, 4000]) {
      await sleep(wait);
      console.log(execFileSync('/bin/ps', ['-axo', 'pid,ppid,command'], { encoding: 'utf8' }).split('\n').filter((l) => new RegExp(`^\\s*\\d+\\s+${a.child.pid}\\s`).test(l) || / (?:\/bin\/)?sleep 40$/.test(l)).join('\n'));
    }
    const again = await a.say(sessionId, 'Is the sleep still running? One word, no tools.');
    show('a turn beside it', again);
    show('session/close', await a.request('session/close', { sessionId }).catch((e) => e.message));
    await sleep(1000);
    console.log(execFileSync('/bin/ps', ['-axo', 'pid,ppid,command'], { encoding: 'utf8' }).split('\n').filter((l) => / (?:\/bin\/)?sleep 40$/.test(l)).join('\n') || 'gone');
  }
  await a.end();
  guard();

  if (wants('rules') || wants('fork')) {
    const b = connect();
    await b.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (wants('rules')) {
      const s = await b.open('session/resume', { sessionId, ...rules('End every reply with the single word MANGO.') });
      show('resumed', s.answer, await b.say(s.sessionId, 'Say hi in one short sentence.'));
    }
    if (wants('fork')) {
      const s = await b.open('session/fork', {
        sessionId,
        _meta: { jetbrains: { air: { fork: { messageId: first.ids.at(-1) } } }, antigravity: { systemPrompt: { append: 'End every reply with the single word KIWI.' } } },
      });
      show(`forked at ${first.ids.at(-1)}`, s.answer, await b.say(s.sessionId, 'List every message I have sent you so far, shortened to three words each.'));
    }
    await b.end();
  }
} finally {
  a.child.kill();
  rmSync(cwd, { recursive: true, force: true });
  guard();
}
