/**
 * Spike: a Gemini session's Kubi work in a helper Lines runs itself, with the real CLI and the
 * real model. The Antigravity twin of spike-codex-background.ts; `agy` cannot be given scripted
 * replies, so this costs a little of the week's quota (Hydrogen, low effort) and stops when less
 * than 80% of it is left. Only the canvas is a stand-in.
 *
 * Run:  npx tsx server/scripts/spike-agy-background.ts
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'lines-agy-bg-')));
process.env.LINES_APP_ROOT = root;
process.env.LINES_KUBI_DESIGN = '1';
const { GuardAllowlist } = await import('../src/autoGuard.ts');
const { SessionManager } = await import('../src/sessions.ts');
const { createStore } = await import('../src/store.ts');
const { agyLiveInfo, closeAgy, forkAgy, interruptAgy, pushAntigravity, shutdownAgy, stopAgyTask } = await import('../src/workerAntigravity.ts');
const { agyToolManifest } = await import('../src/mcpWorkflowTools.ts');
const { runtimeFilePath } = await import('../src/workerProtocol.ts');
const { buildTranscript, toolsIn } = await import('../../web/src/lib/transcript.ts');
const { kubiHelpers } = await import('../../web/src/lib/kubiPrep.ts');

const left = () => {
  const { command } = JSON.parse(execFileSync(path.join(homedir(), '.local/bin/agy'), ['usage', '--json'], { encoding: 'utf8' }));
  return Math.min(...command.data.groups.flatMap((g: any) => g.buckets.map((b: any) => b.remaining_fraction))) as number;
};
const before = left();
if (before < 0.8) throw new Error('Less than 80% of the week is left: stopping.');

const t0 = Date.now();
const log = (...parts: unknown[]) => console.log(`${String(Date.now() - t0).padStart(6)}ms`, ...parts);
async function until(what: string, ok: () => boolean, ms = 90_000): Promise<boolean> {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 50))) {
    if (Date.now() > end) return log(`gave up waiting: ${what}`), false;
  }
  return true;
}

const cwd = path.join(import.meta.dirname, '..');
fs.writeFileSync(
  path.join(root, 'sessions.json'),
  JSON.stringify([
    { id: 's1', name: 's1', cwd, model: 'agy:gemini-4-hydrogen', reasoningEffort: 'low', permissionMode: 'default', status: 'idle', createdAt: 1, design: { projectId: 'p1', name: 'Garden' } },
  ]),
);
const store = createStore(root);
store.saveSettings({ quickReplies: false });
const events: TranscriptEvent[] = [];
const sessions = new SessionManager(store, new GuardAllowlist(store), (msg) => {
  if (msg.type === 'event') events.push(msg.event);
});
sessions.helper = async () => null;
const waiting = new Map<string, (r: never) => void>();
const sink = {
  event: (id: string, m: Record<string, unknown>) => sessions.handleWorkerEvent(id, m as { type: string }),
  ended: (id: string, error?: string) => (error && log('ended:', error), sessions.handleWorkerEnded(id, error)),
  approve: (sessionId: string, toolName: string, input: Record<string, unknown>, toolUseId?: string) =>
    new Promise<{ behavior?: string }>((resolve) => {
      const id = `rpc-${Math.random()}`;
      waiting.set(id, resolve);
      void sessions.handleWorkerRpc({ id, sessionId, kind: 'canUseTool', resend: false, payload: { toolName, input, toolUseId } } as never);
    }),
};
sessions.attachWorker({
  linkOpen: true,
  push: (id: string, message: unknown, options: Record<string, unknown>) => void pushAntigravity(id, options, message, sink),
  interrupt: interruptAgy, close: closeAgy, stopTask: stopAgyTask, setModel() {}, setPermissionMode() {},
  rpcResult: (id: string, result: never) => waiting.get(id)?.(result),
  agyFork: (_: string, from: { cwd: string; conversation: string; messageId?: string }) => forkAgy(from.cwd, from.conversation, from.messageId),
  contextUsage: () => Promise.reject(new Error('no-live-session')),
} as never);

/** The bridge's /lines-mcp route with a stand-in canvas. */
const drew: { tool: string; name: string; by: unknown }[] = [];
let refused = 0;
const bridge = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const call = JSON.parse(Buffer.concat(chunks).toString());
  const answer = (value: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (call.op === 'manifest') return void answer(agyToolManifest({ kubi: true }));
  const said = (text: string, isError = false) => answer({ content: [{ type: 'text', text }], isError });
  const id = sessions.sessionIdForCodexThread(call.threadId);
  if (!id) return void said('no session', true);
  const inline = sessions.refuseInlineKubi(id, call.threadId, call.tool);
  log('tool:', call.tool, 'from', call.threadId, inline ? '(refused)' : '');
  if (inline) return void (refused++, said(inline, true));
  const job = /^agy:[^:]+:(.+)$/.exec(call.threadId)?.[1];
  if (call.tool === 'kubi_job') return void answer(sessions.kubiJob(id, call.args, job));
  if (call.tool === 'list_components') return void said('No islands are defined in this repo. Draw with plain HTML.');
  if (call.tool === 'read_design') return void said('The page "Garden" is empty.');
  if (call.tool === 'mark_work') return void said('Marked.');
  if (call.tool !== 'render_design') return void said('Not needed here.', true);
  await new Promise((r) => setTimeout(r, 3000));
  drew.push({ tool: call.tool, name: String(call.args?.name ?? ''), by: job });
  said(`Drawn in Kubi: 2 layers, root #H${drew.length} "${String(call.args?.name ?? 'Frame')}"`);
});
await new Promise<void>((r) => bridge.listen(0, '127.0.0.1', r));
bridge.unref();
const runFile = runtimeFilePath('bridge');
fs.mkdirSync(path.dirname(runFile), { recursive: true });
fs.writeFileSync(runFile, JSON.stringify({ port: (bridge.address() as AddressInfo).port, token: 'spike' }));

const s1 = () => sessions.get('s1') as SessionMeta;
const results = () => events.filter((e) => e.kind === 'sdk' && (e.data as { type?: string }).type === 'result').length;
const said = () => events.filter((e) => (e.data as any)?.type === 'assistant' && !(e.data as any).parent_tool_use_id).flatMap((e) => (e.data as any).message.content).filter((b: any) => b.type === 'text').map((b: any) => b.text as string);
const checks: [string, boolean][] = [];
const check = (what: string, ok: boolean) => checks.push([what, ok]);

try {
  sessions.prompt('s1', 'Draw one small frame in Kubi: a green square named Pine. Read no files and no theme for it.');
  await until('the job', () => !!s1().backgroundTasks?.length);
  await until('first turn', () => results() === 1);
  log('said:', said().at(-1));
  check('the main agent handed the work over', s1().backgroundTasks?.[0]?.type === 'local_agent' || drew.length > 0);
  check('its card is the helper’s', kubiHelpers(store.loadTranscript('s1') as never, s1().backgroundTasks).ids.size === 1);
  sessions.prompt('s1', 'Meanwhile: what is 6 times 7? Answer with the number only.');
  await until('chat turn', () => said().some((t) => t.trim().startsWith('42')));
  check('a message is answered meanwhile', said().some((t) => t.trim().startsWith('42')));
  await until('the report', () => !s1().backgroundTasks?.length && s1().status !== 'running' && /Pine|#H1/.test(said().at(-1) ?? ''), 150_000);
  log('said:', said().at(-1));
  check('the helper drew it', drew.length >= 1 && drew.every((d) => d.by !== undefined));
  check('the chat was told by itself', /Pine|#H1/.test(said().at(-1) ?? ''));
  const helper = buildTranscript(store.loadTranscript('s1') as never).items.flatMap(toolsIn).find((t) => t.name === 'Task');
  check('its work is under its card, which is done', helper?.background?.status === 'completed' && !!helper.children?.flatMap(toolsIn).some((t) => t.name === 'mcp__lines__render_design'));
  check('the ring has a reading', (s1().contextUsage?.inputTokens ?? 0) > 1000 && s1().contextUsage?.maxTokens === 1_048_576);
  check('the spend is estimated', (s1().totalCostUsd ?? 0) > 0);
  const second = store.loadTranscript('s1').filter((e) => e.kind === 'user')[1]!;
  check('a rewind copies the conversation', (await sessions.rewindSession('s1', second.seq)).ok);
  const n = results();
  sessions.prompt('s1', 'Without any tool: which shape did I ask you to have drawn first? One word.');
  await until('after the rewind', () => results() > n);
  log('said:', said().at(-1));
  check('which goes on from there', /square|frame|pine/i.test(said().at(-1) ?? ''));
  log('live at the end:', JSON.stringify(agyLiveInfo()), 'refused', refused);
} finally {
  shutdownAgy();
  console.log(`\nquota ${Math.round(before * 100)}% before, ${Math.round(left() * 100)}% after`);
  for (const [what, ok] of checks) console.log(ok ? 'PASS' : 'FAIL', what);
  setTimeout(() => process.exit(0), 3500);
}
