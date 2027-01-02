/**
 * Spike: a GPT session's Kubi work in a background sub-agent, through Lines' own code.
 * The codex twin of spike-kubi-background.ts, and run for the same reason: the unit
 * tests feed the bridge the events we believe codex sends; this feeds it the real ones.
 *
 * Run:  npx tsx server/scripts/spike-codex-background.ts
 *
 * It starts the installed `codex` in a home of its own, answers its model calls from a
 * local server with fixed replies (no login, no cost), and drives it with the real
 * SessionManager, worker half and Lines MCP server. Only the canvas is a stand-in. It
 * proves what codex and Lines do, not that a model chooses to hand work over.
 */
import http from 'node:http';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'lines-codex-bg-')));
// Before anything of Lines is loaded: it reads where its files are as it loads.
process.env.LINES_APP_ROOT = root;
process.env.LINES_KUBI_DESIGN = '1';
const { GuardAllowlist } = await import('../src/autoGuard.ts');
const { SessionManager } = await import('../src/sessions.ts');
const { createStore } = await import('../src/store.ts');
const { codexLiveInfo, closeCodex, interruptCodex, pushCodex, shutdownCodex, stopCodexTask } = await import('../src/workerCodex.ts');
const { codexToolManifest } = await import('../src/mcpWorkflowTools.ts');
const { runtimeFilePath } = await import('../src/workerProtocol.ts');
const { codexCliStatus } = await import('../src/codexCli.ts');
const { buildTranscript, toolsIn } = await import('../../web/src/lib/transcript.ts');
const { kubiHelpers, kubiPrep, prepStart } = await import('../../web/src/lib/kubiPrep.ts');

const t0 = Date.now();
const log = (...parts: unknown[]) => console.log(`${String(Date.now() - t0).padStart(6)}ms`, ...parts);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 25_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) {
      log(`gave up waiting: ${what}`);
      return false;
    }
    await sleep(50);
  }
  return true;
}

// ── The scripted model ───────────────────────────────────────────────────────

type Reply = { text: string } | { js: string } | { spawn: string };
interface ModelRequest {
  input: { type?: string; role?: string; content?: unknown }[];
  client_metadata?: unknown;
}
/** The last message the main agent was sent, for each of its requests. */
const mainSaw: string[] = [];

function reply(body: ModelRequest): Reply {
  const calls = body.input.filter((i) => i.type === 'custom_tool_call' || i.type === 'function_call').length;
  const all = JSON.stringify(body.input);
  if (JSON.stringify(body.client_metadata ?? '').includes('parent_thread_id')) {
    if (all.includes('kubi_designer_slow')) return calls ? { text: 'Stopped.' } : { js: 'text(await tools.mcp__lines__edit_3d({ name: "slow" }))' };
    if (calls === 0) return { js: 'text(await tools.mcp__lines__edit_3d({ name: "pine" }))' };
    if (calls === 1) {
      return { js: 'text(await tools.exec_command({ cmd: "true", sandbox_permissions: "require_escalated", justification: "spike" }))' };
    }
    return { text: 'Drew Pine (#n1).' };
  }
  const users = body.input.filter((i) => i.role === 'user');
  const last = JSON.stringify(users.at(-1)?.content ?? '');
  mainSaw.push(last);
  const since = body.input.slice(body.input.lastIndexOf(users.at(-1)!)).filter((i) => i.type?.endsWith('tool_call') || i.type === 'function_call').length;
  if (last.includes('Draw a pine')) {
    // Draws by itself first, to be sent to a sub-agent instead.
    if (since === 0) return { js: 'text(await tools.mcp__lines__edit_3d({ name: "inline" }))' };
    if (since === 1) return { spawn: 'kubi_designer_pine_row' };
    return { text: 'A pine is being made.' };
  }
  if (last.includes('Draw it slowly') && since === 0) return { spawn: 'kubi_designer_slow' };
  const serve = /Serve for (\d+)/.exec(last);
  if (serve && since === 0) return { js: `text(await tools.exec_command({ cmd: "sleep ${serve[1]}", yield_time_ms: 300 }))` };
  return { text: last.includes('Drew Pine (#n1)') ? 'The pine is there: #n1.' : 'Fine.' };
}

function sse(r: Reply): string {
  const id = Math.random().toString(36).slice(2);
  const item =
    'js' in r
      ? { type: 'custom_tool_call', id: `ct_${id}`, call_id: `c_${id}`, name: 'exec', status: 'completed', input: r.js }
      : 'spawn' in r
        ? {
            type: 'function_call',
            id: `fc_${id}`,
            call_id: `c_${id}`,
            namespace: 'collaboration',
            name: 'spawn_agent',
            arguments: JSON.stringify({ task_name: r.spawn, message: r.spawn, fork_turns: 'none' }),
          }
        : { type: 'message', id: `m_${id}`, role: 'assistant', content: [{ type: 'output_text', text: r.text, annotations: [] }] };
  const usage = { input_tokens: 100, output_tokens: 10, total_tokens: 110, input_tokens_details: null, output_tokens_details: null };
  return [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id, usage } },
  ]
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join('');
}

const body = async (req: http.IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
};
const listen = async (server: http.Server) => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  return (server.address() as AddressInfo).port;
};

let modelRequests = 0;
const modelPort = await listen(
  http.createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url?.includes('/responses')) return void res.writeHead(404).end('{}');
    const asked = (await body(req)) as unknown as ModelRequest;
    const r = reply(asked);
    // Lines' own one-line summary of a turn is not the session's spend.
    if (!JSON.stringify(asked.input).includes('activity card')) modelRequests++;
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(sse(r));
  }),
);

// ── Lines ────────────────────────────────────────────────────────────────────

// Codex starts the Lines MCP server in the session's folder, and from source that needs tsx there.
const cwd = path.join(import.meta.dirname, '..');
fs.writeFileSync(
  path.join(root, 'sessions.json'),
  JSON.stringify([{ id: 's1', name: 's1', cwd, model: 'gpt-6-sol', permissionMode: 'default', status: 'idle', createdAt: 1 }]),
);
const store = createStore(root);
fs.mkdirSync(store.codexHome(), { recursive: true });
// No plugins: codex downloads its catalogue into a new home, and goes on after it is closed.
fs.writeFileSync(
  path.join(store.codexHome(), 'config.toml'),
  `model_provider = "spike"\n[features]\nplugins = false\n[model_providers.spike]\nname = "spike"\nbase_url = "http://127.0.0.1:${modelPort}/v1"\nwire_api = "responses"\n`,
);
const events: TranscriptEvent[] = [];
const loggedIn = { isLoggedIn: () => true, getStatus: () => ({ loggedIn: true }) } as never;
const sessions = new SessionManager(
  store,
  new GuardAllowlist(store),
  (msg) => {
    if (msg.type === 'event') events.push(msg.event);
  },
  undefined,
  undefined,
  loggedIn,
);
const sink = {
  event: (id: string, m: Record<string, unknown>) => sessions.handleWorkerEvent(id, m as { type: string }),
  ended: (id: string, error?: string) => sessions.handleWorkerEnded(id, error),
  approve: (sessionId: string, toolName: string, input: Record<string, unknown>) =>
    new Promise<{ behavior?: string }>((resolve) => {
      const id = `rpc-${Math.random()}`;
      waiting.set(id, resolve);
      void sessions.handleWorkerRpc({ id, sessionId, kind: 'canUseTool', resend: false, payload: { toolName, input } } as never);
    }),
};
const waiting = new Map<string, (r: never) => void>();
sessions.attachWorker({
  linkOpen: true,
  push: (id: string, message: unknown, options: unknown) => pushCodex(id, options, message, sink),
  interrupt: interruptCodex,
  close: closeCodex,
  stopTask: stopCodexTask,
  rpcResult: (id: string, result: never) => waiting.get(id)?.(result),
  contextUsage: () => Promise.reject(new Error('no-live-session')),
} as never);

const drew: string[] = [];
let aborted = false;
/** The bridge's /lines-mcp route (index.ts, which cannot be loaded without starting a bridge), with a stand-in canvas. */
const bridgePort = await listen(
  http.createServer(async (req, res) => {
    const call = await body(req);
    const answer = (value: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (call.op === 'manifest') return void answer(codexToolManifest({ kubi: true }));
    const said = (text: string, isError = false) => answer({ content: [{ type: 'text', text }], isError });
    const id = sessions.sessionIdForCodexThread(call.threadId) ?? sessions.sessionIdForCodexThread(call.parentThreadId);
    if (!id) return void said('no session', true);
    const inline = sessions.refuseInlineKubi(id, call.threadId, String(call.tool));
    if (inline) return void said(inline, true);
    const name = String((call.args as { name?: unknown })?.name);
    log('canvas:', call.tool, name);
    res.on('close', () => {
      if (!res.writableEnded) aborted = true;
    });
    await sleep(name === 'slow' ? 20_000 : 1500);
    if (res.destroyed) return;
    drew.push(name);
    said('3D scene #n1');
  }),
);
const runFile = runtimeFilePath('bridge');
fs.mkdirSync(path.dirname(runFile), { recursive: true });
fs.writeFileSync(runFile, JSON.stringify({ port: bridgePort, token: 'spike' }));

// ── The run ──────────────────────────────────────────────────────────────────

const s1 = () => sessions.get('s1') as SessionMeta;
const results = () => events.filter((e) => e.kind === 'sdk' && (e.data as { type?: string }).type === 'result').length;
const durable = () => events.filter((e) => (e.data as { type?: string }).type !== 'stream_event');
const checks: [string, boolean][] = [];
const check = (what: string, ok: boolean) => checks.push([what, ok]);

sessions.prompt('s1', 'Draw a pine');
await until('first turn', () => results() === 1);
check('the main agent was refused the drawing call and handed it over', !drew.includes('inline') && s1().backgroundTasks?.length === 1);
check('the main turn settled while the sub-agent works', s1().status === 'done' && !drew.length);
check('the row has words for the job', s1().backgroundTasks?.[0]?.description === 'Pine row');
{
  const helpers = kubiHelpers(durable(), s1().backgroundTasks);
  check('the Design pane knows it as the Kubi helper', helpers.ids.size === 1 && prepStart(durable(), helpers) === 0);
  kubiPrep(buildTranscript(durable()).items, false, helpers.ids);
}
sessions.prompt('s1', 'How are you?');
await until('chat turn', () => results() === 2);
check('a message is answered meanwhile', results() === 2 && s1().backgroundTasks?.length === 1);
await until('card', () => s1().status === 'waiting-permission');
check('its permission card reaches the user', s1().pendingPermissionTool === 'Bash' && drew.includes('pine'));
const card = events.findLast((e) => e.kind === 'permission')?.data as { requestId: string } | undefined;
if (card) sessions.resolvePermission('s1', card.requestId, true);
await until('report turn', () => results() === 3);
await sleep(500);
check('the main agent was woken with its report', !!mainSaw.at(-1)?.includes('Drew Pine (#n1)') && results() === 3);
check('the row is gone and the session settled', !s1().backgroundTasks?.length && s1().status === 'done');
{
  const { items } = buildTranscript(durable());
  const helper = items.flatMap(toolsIn).find((t) => t.name === 'Task');
  const inside = helper?.children?.flatMap(toolsIn).map((t) => t.name) ?? [];
  check('its work is under its card', inside.includes('mcp__lines__edit_3d') && inside.includes('Bash'));
  check('the card says it is done', helper?.background?.status === 'completed' && helper.input.subagent_type === 'kubi-designer');
  check('one card for one sub-agent', items.flatMap(toolsIn).filter((t) => t.name === 'Task').length === 1);
}
check('every model request was billed', s1().totalTokens === modelRequests * 110);

sessions.prompt('s1', 'Draw it slowly');
await until('slow start', () => !!s1().backgroundTasks?.length && results() === 4);
await sleep(1000);
check('the worker names it to a bridge that restarts', codexLiveInfo()[0]?.backgroundTasks.length === 1);
sessions.stopBackgroundTasks('s1', s1().backgroundTasks?.[0]?.id);
await until('abort', () => aborted, 10_000);
await sleep(1000);
check('Stop cancels its drawing call and nothing more is drawn', aborted && !drew.includes('slow') && !s1().backgroundTasks?.length);
check('stopping it wakes nobody', results() === 4);

// A command that outlives its turn: listed until it ends, by itself or by a stop.
const settled = results();
sessions.prompt('s1', 'Serve for 6');
await until('serving', () => results() === settled + 1);
await until('its row', () => !!s1().backgroundTasks?.length, 4000);
check('a command still running after the turn is listed', s1().backgroundTasks?.[0]?.type === 'local_bash' && /sleep 6/.test(s1().backgroundTasks![0]!.description));
check('and the chat is free', s1().status === 'done');
await until('its end', () => !s1().backgroundTasks?.length, 15_000);
await until('the news of it', () => results() === settled + 2, 8000);
check('its end is told, once', results() === settled + 2 && !!mainSaw.at(-1)?.includes('sleep 6') && s1().status === 'done');
sessions.prompt('s1', 'Serve for 300');
await until('serving again', () => !!s1().backgroundTasks?.length, 10_000);
sessions.stopBackgroundTasks('s1', s1().backgroundTasks?.[0]?.id);
await sleep(4000);
check('Stop ends it, and wakes nobody', !s1().backgroundTasks?.length && !codexLiveInfo()[0]?.backgroundTasks.length && results() === settled + 3);

console.log(`\ncodex ${codexCliStatus().version ?? '?'}, scripted model`);
for (const [what, ok] of checks) console.log(ok ? 'PASS' : 'FAIL', what);
shutdownCodex();
await sleep(300);
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
