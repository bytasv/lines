/** The coordinator with a few sessions round it, on a made-up worker. Only for the lines*.test.ts files. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PermissionRequestData, ServerMessage, SessionMeta, TranscriptEvent, UserUiSettings } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { ensureLinesSession, promptLines } from './linesSession.ts';
import { runCoordinatorTool } from './linesTools.ts';
import { LinesWatcher } from './linesWatch.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { UserContext } from './userContext.ts';
import type { WorkerClient } from './workerClient.ts';
import { WorkflowEngine } from './workflows.ts';

export type EventData = Record<string, unknown> & { text?: string; via?: string; viaAsk?: string; source?: string; type?: string };

const HISTORY: TranscriptEvent[] = [
  { seq: 0, ts: 1, kind: 'user', data: { text: 'build it', source: 'user' } },
  { seq: 1, ts: 2, kind: 'sdk', data: { type: 'assistant', message: { content: [{ type: 'text', text: 'Built.' }] } } },
  { seq: 2, ts: 3, kind: 'sdk', data: { type: 'result', subtype: 'success' } },
];

export function linesKit(opts: { sessions?: (Partial<SessionMeta> & { id: string })[]; settings?: UserUiSettings; root?: string; delayMs?: number } = {}) {
  const root = opts.root ?? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-coordinator-')));
  const [web, api] = ['web', 'api'].map((name) => path.join(root, name)) as [string, string];
  if (!opts.root) {
    for (const dir of [web, api]) fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(root, 'sessions.json'),
      JSON.stringify(
        (opts.sessions ?? []).map((s) => ({
          name: s.id,
          cwd: web,
          model: 'claude-opus-5-6',
          permissionMode: 'default',
          status: 'done',
          createdAt: Date.now(),
          ...s,
        })),
      ),
    );
  }
  const store = createStore(root);
  if (!opts.root) {
    store.saveProjects([{ path: web }, { path: api }]);
    if (opts.settings) store.saveSettings(opts.settings);
    for (const s of opts.sessions ?? []) for (const e of HISTORY) store.appendTranscript(s.id, e);
  }
  const broadcasts: ServerMessage[] = [];
  let watcher: LinesWatcher | null = null;
  const sessions = new SessionManager(store, new GuardAllowlist(store), (msg) => {
    broadcasts.push(msg);
    watcher?.observe(msg);
  });
  const pushes: { id: string; text: string; options: Record<string, unknown>; message: Record<string, unknown> }[] = [];
  const interrupts: string[] = [];
  sessions.attachWorker({
    push: (id: string, message: Record<string, unknown>, options: Record<string, unknown>) =>
      pushes.push({ id, text: JSON.stringify(message), options, message }),
    close: () => {},
    interrupt: (id: string) => interrupts.push(id),
    stopTask: () => {},
    setModel: () => {},
    setPermissionMode: () => {},
    rpcResult: () => {},
    linkOpen: true,
  } as unknown as WorkerClient);
  sessions.helper = async () => null;
  const workflows = new WorkflowEngine(store, sessions, () => {}, 'u1');
  const ctx = { userId: 'u1', store, sessions, workflows } as unknown as UserContext;
  const lines = ensureLinesSession(ctx);
  watcher = new LinesWatcher(sessions, opts.delayMs);

  const events = (id: string, kind?: TranscriptEvent['kind']) =>
    store.loadTranscript(id).filter((e) => !kind || e.kind === kind);
  return {
    root,
    web,
    api,
    store,
    sessions,
    workflows,
    ctx,
    lines,
    broadcasts,
    pushes,
    interrupts,
    events,
    data: (id: string, kind: TranscriptEvent['kind']) => events(id, kind).map((e) => e.data as EventData),
    cards: (id: string) => events(id, 'permission').map((e) => e.data as PermissionRequestData),
    /** What the user types to Lines. */
    say: (text: string, more: Parameters<typeof promptLines>[3] = {}) => promptLines(ctx, lines, text, more),
    /** The turn in flight ends well. */
    finish: (id: string) => sessions.handleWorkerEvent(id, { type: 'result', subtype: 'success' }),
    /** A user event only, so the session is running with a query this bridge knows. */
    run: (id: string, text = 'go') => sessions.prompt(id, text),
    tool: async (name: string, args: Record<string, unknown> = {}) => {
      const result = await runCoordinatorTool(ctx, lines.id, name, args);
      const text = (result.content[0] as { text: string }).text;
      return { error: result.isError ? text : null, data: result.isError ? null : JSON.parse(text) };
    },
    gate: (name: string, input: Record<string, unknown> = {}, use = false) =>
      sessions.linesGate(lines.id, `mcp__lines__${name}`, input, use)?.kind ?? null,
    /** A tool call as the hook sees it. */
    hook: async (id: string, tool_name: string, tool_input: Record<string, unknown> = {}) => {
      let answer: { hookSpecificOutput?: { permissionDecision?: string } } | undefined;
      const worker = (sessions as unknown as { worker: { rpcResult: (id: string, r: unknown) => void } }).worker;
      worker.rpcResult = (_id, r) => {
        answer = r as typeof answer;
      };
      await sessions.handleWorkerRpc({ id: 'h', sessionId: id, kind: 'preToolUse', resend: false, payload: { tool_name, tool_input } });
      return answer?.hookSpecificOutput?.permissionDecision ?? null;
    },
    /** Raise a card in a session and leave it open. */
    ask: (id: string, requestId: string, toolName = 'Bash', input: Record<string, unknown> = { command: 'rm -rf build' }) => {
      void sessions.handleWorkerRpc({ id: requestId, sessionId: id, kind: 'canUseTool', resend: false, payload: { toolName, input } });
      return new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}
