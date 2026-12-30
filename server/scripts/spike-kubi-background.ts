/**
 * Throwaway spike: can Kubi work run in a background subagent? The Kubi helper
 * (server/src/kubiAgent.ts) rests on it.
 *
 * Run:  npx tsx server/scripts/spike-kubi-background.ts scripted [default|plan]
 *       npx tsx server/scripts/spike-kubi-background.ts claude [default|plan]
 *
 * Both start the real Claude CLI with a `background: true` agent, a stub Lines MCP
 * server, a PreToolUse hook and a canUseTool, and check the same things:
 *   1. the launch returns at once and the main turn settles while the agent works;
 *   2. `background_tasks_changed` lists the task;
 *   3. the agent's MCP call runs, and its hook input carries `agent_id`;
 *   4. a permission request of the agent arrives after the main turn's `result`;
 *   5. a notification turn follows once the agent is done;
 *   6. `stopTask` cancels an MCP call in flight and clears the task.
 *
 * `scripted` answers the CLI's API calls from a local server with fixed replies, so
 * it needs no login and costs nothing. It proves what the CLI does with a background
 * agent, not that a model chooses to hand work over.
 * `claude` uses a real model, and needs the terminal CLI signed in
 * (`claude auth status`): Lines' own login does not reach a script.
 */
import http from 'node:http';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createSdkMcpServer, query, tool, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { claudeCliStatus } from '../src/claudeCli.ts';

const [engine, mode = 'default'] = process.argv.slice(2);
if ((engine !== 'scripted' && engine !== 'claude') || (mode !== 'default' && mode !== 'plan')) {
  console.error('usage: spike-kubi-background.ts <scripted|claude> [default|plan]');
  process.exit(2);
}

const AGENT = 'kubi-designer';
const AGENT_MARK = 'You are the spike drawing helper.';
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'lines-kubi-bg-')));
const note = join(cwd, 'note.txt');
const t0 = Date.now();
const log = (...parts: unknown[]) => console.log(`${String(Date.now() - t0).padStart(6)}ms`, ...parts);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── The scripted model ───────────────────────────────────────────────────────

type Block = { type: 'text'; text: string } | { type: 'tool_use'; name: string; input: Record<string, unknown> };

/** What the model says to a request, by who asks and what was said last. */
function scriptedReply(body: { system?: unknown; messages?: { role: string; content: unknown }[]; tools?: unknown[] }): Block {
  const messages = body.messages ?? [];
  const all = JSON.stringify(messages);
  if (!body.tools?.length) return { type: 'text', text: 'ok' };
  if (JSON.stringify(body.system ?? '').includes(AGENT_MARK)) {
    const calls = messages.filter((m) => m.role === 'assistant').length;
    if (all.includes('SLOW')) return calls ? { type: 'text', text: 'Stopped.' } : { type: 'tool_use', name: 'mcp__lines__slow_draw', input: {} };
    if (calls === 0) return { type: 'tool_use', name: 'mcp__lines__render_design', input: { name: 'Card' } };
    if (calls === 1) return { type: 'tool_use', name: 'Write', input: { file_path: note, content: 'drawn' } };
    return { type: 'text', text: 'Drew Card (#n1).' };
  }
  // The user's last block alone: the CLI's own reminders ride around it, and name everything.
  const content = messages.filter((m) => m.role === 'user').at(-1)?.content ?? '';
  const last = JSON.stringify(Array.isArray(content) ? content.at(-1) : content);
  const asks = (word: string) => last.includes(word) && !last.includes('tool_result') && !last.includes('<task-notification>');
  const launch = (prompt: string): Block => ({ type: 'tool_use', name: 'Agent', input: { description: 'Draw a card', subagent_type: AGENT, prompt } });
  if (asks('Draw it slowly')) return launch('SLOW: call mcp__lines__slow_draw');
  if (asks('Draw a card')) return launch('Draw a card, then write the note');
  return { type: 'text', text: last.includes('<task-notification>') ? 'The card is drawn.' : 'Drawing it in the background.' };
}

function sse(block: Block, model: string): string {
  const id = Math.random().toString(36).slice(2);
  const start = block.type === 'text' ? { type: 'text', text: '' } : { type: 'tool_use', id: `toolu_${id}`, name: block.name, input: {} };
  const delta =
    block.type === 'text' ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) };
  const usage = { input_tokens: 10, output_tokens: 10 };
  const events: Record<string, unknown>[] = [
    { type: 'message_start', message: { id: `msg_${id}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage } },
    { type: 'content_block_start', index: 0, content_block: start },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: block.type === 'text' ? 'end_turn' : 'tool_use', stop_sequence: null }, usage },
    { type: 'message_stop' },
  ];
  return events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

/** The local API, and the environment that points the CLI at it and away from the user's own config. */
async function scriptedEnv(): Promise<Record<string, string>> {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(req.url?.includes('count_tokens') ? 200 : 404, { 'content-type': 'application/json' }).end('{"input_tokens":10}');
        return;
      }
      const body = JSON.parse(raw) as Parameters<typeof scriptedReply>[0] & { model: string };
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(sse(scriptedReply(body), body.model));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  return {
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ANTHROPIC_API_KEY: 'scripted',
    CLAUDE_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'lines-kubi-bg-config-')),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

// ── What was seen ────────────────────────────────────────────────────────────

const seen = {
  results: [] as number[],
  taskSets: [] as string[][],
  mcpRan: false,
  mcpHookAgent: undefined as string | undefined,
  cardAt: 0,
  cardAgent: undefined as string | undefined,
  notificationTurn: false,
  slowStarted: false,
  slowAborted: false,
};
let liveTasks: string[] = [];

const lines = createSdkMcpServer({
  name: 'lines',
  version: '0.0.0',
  tools: [
    tool('render_design', 'Draw a design. Give it a name.', { name: z.string() }, async () => {
      // Long enough for the main turn to settle first.
      await sleep(3000);
      seen.mcpRan = true;
      log('mcp render_design answered');
      return { content: [{ type: 'text' as const, text: 'Drawn in Kubi: 1 layer, root #n1' }] };
    }),
    tool('slow_draw', 'Draw slowly.', {}, async (_args, extra) => {
      seen.slowStarted = true;
      const signal = (extra as { signal?: AbortSignal }).signal;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 60_000);
        signal?.addEventListener('abort', () => {
          seen.slowAborted = true;
          clearTimeout(timer);
          log('mcp slow_draw aborted');
          resolve();
        });
      });
      return { content: [{ type: 'text' as const, text: 'late' }] };
    }),
  ],
});

const cli = claudeCliStatus();
if (!cli.path) throw new Error('no Claude CLI found on this machine');
const extraEnv = engine === 'scripted' ? await scriptedEnv() : {};
// A session's own shell marks its children as nested; the CLI under test is not one.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_CODE_|CLAUDECODE|CLAUDE_PID)/.test(k)));

const pending: SDKUserMessage[] = [];
let wake: () => void = () => {};
let ended = false;
const say = (text: string) => {
  log('user:', text);
  pending.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage);
  wake();
};

const q = query({
  prompt: (async function* () {
    while (!ended) {
      while (pending.length) yield pending.shift()!;
      await new Promise<void>((r) => (wake = r));
    }
  })(),
  options: {
    cwd,
    pathToClaudeCodeExecutable: cli.path,
    env: { ...env, ...extraEnv },
    settingSources: [],
    permissionMode: mode,
    mcpServers: { lines },
    agents: {
      [AGENT]: {
        description: 'Draws designs. Give it every drawing task.',
        prompt: `${AGENT_MARK} Do exactly what the brief says with the tools it names, then report in one line.`,
        background: true,
        disallowedTools: ['Agent', 'Task', 'AskUserQuestion'],
      },
    },
    hooks: {
      PreToolUse: [
        {
          hooks: [
            async (input) => {
              const h = input as { tool_name?: string; agent_id?: string; agent_type?: string };
              log('hook', h.tool_name, 'agent_id=', h.agent_id, 'agent_type=', h.agent_type);
              if (h.tool_name === 'mcp__lines__render_design') seen.mcpHookAgent = h.agent_id;
              // As Lines does: its own ungated tools are allowed here, the rest go on to canUseTool.
              return h.tool_name?.startsWith('mcp__lines__')
                ? { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'allow' as const } }
                : { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'ask' as const } };
            },
          ],
        },
      ],
    },
    canUseTool: async (name, input, opts) => {
      log('card', name, 'agentID=', opts.agentID);
      if (name === 'Write') {
        seen.cardAt = Date.now();
        seen.cardAgent = opts.agentID;
      }
      return { behavior: 'allow', updatedInput: input };
    },
  },
});

async function until(what: string, ok: () => boolean, ms = 90_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) {
      log(`gave up waiting: ${what}`);
      return false;
    }
    await sleep(100);
  }
  return true;
}

const reading = (async () => {
  for await (const m of q) {
    const msg = m as { type: string; subtype?: string; parent_tool_use_id?: string | null; tasks?: { task_id: string; task_type: string }[]; result?: string; status?: string };
    if (msg.type === 'system' && msg.subtype === 'background_tasks_changed') {
      liveTasks = (msg.tasks ?? []).map((t) => t.task_id);
      seen.taskSets.push(liveTasks);
      log('live set', JSON.stringify(msg.tasks));
    } else if (msg.type === 'system' && msg.subtype?.startsWith('task_')) log(msg.subtype, msg.status ?? '');
    else if (msg.type === 'result') {
      seen.results.push(Date.now());
      log('result', msg.subtype, JSON.stringify(msg.result));
    }
  }
})().catch((err) => log('query ended:', String(err).slice(0, 200)));

say(
  engine === 'scripted'
    ? 'Draw a card'
    : `Give this to the ${AGENT} agent, say one line and end your turn: call mcp__lines__render_design with name "Card", then write the word "drawn" to ${note} with the Write tool. When it reports, reply in one line.`,
);
await until('first result', () => seen.results.length > 0);
const firstResult = seen.results[0] ?? Infinity;
const liveAtResult = liveTasks.length;
const ranAtResult = seen.mcpRan;
await until('notification turn', () => seen.results.length > 1);
seen.notificationTurn = seen.results.length > 1;

say(engine === 'scripted' ? 'Draw it slowly' : `Give this to the ${AGENT} agent, say one line and end your turn: SLOW: call mcp__lines__slow_draw.`);
await until('slow call', () => seen.slowStarted && liveTasks.length > 0);
await sleep(1500);
if (liveTasks[0]) {
  log('stopTask', liveTasks[0]);
  await q.stopTask(liveTasks[0]);
}
await until('stop', () => seen.slowAborted && !liveTasks.length, 15_000);

const checks: [string, boolean][] = [
  ['launch returned at once: the main turn settled before the agent drew', firstResult < Infinity && !ranAtResult],
  ['the live set listed the task when the main turn settled', liveAtResult === 1],
  ['the background agent’s MCP call ran', seen.mcpRan],
  ['its PreToolUse hook carried agent_id', !!seen.mcpHookAgent],
  ['its permission request arrived after the main result', seen.cardAt > firstResult],
  ['the permission request named the agent', !!seen.cardAgent],
  ['a notification turn followed', seen.notificationTurn],
  ['stopTask aborted the MCP call in flight', seen.slowAborted],
  ['stopTask cleared the live set', !liveTasks.length],
];
console.log(`\nCLI ${cli.version}, ${engine}, permission mode ${mode}`);
for (const [what, ok] of checks) console.log(ok ? 'PASS' : 'FAIL', what);
ended = true;
wake();
q.close();
await Promise.race([reading, sleep(2000)]);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
