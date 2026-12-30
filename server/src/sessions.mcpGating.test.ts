import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { PermissionMode, PermissionRequestData, SessionMeta, UserUiSettings } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient, WorkerRpc } from './workerClient.ts';

const meta = (permissionMode: PermissionMode): SessionMeta =>
  ({
    id: 's1',
    name: 's1',
    cwd: '/tmp',
    model: 'claude-opus-5-5',
    permissionMode,
    status: 'running',
    createdAt: 1,
  }) as SessionMeta;

function harness(
  permissionMode: PermissionMode = 'default',
  opts: { meta?: Partial<SessionMeta>; settings?: UserUiSettings } = {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-mcp-gate-'));
  const store = createStore(root);
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([{ ...meta(permissionMode), ...opts.meta }]));
  if (opts.settings) fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify(opts.settings));
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const answered: unknown[] = [];
  sessions.attachWorker({
    push: () => {},
    close: () => {},
    rpcResult: (_id: string, result: unknown) => answered.push(result),
  } as unknown as WorkerClient);
  return {
    sessions,
    answered,
    cards: () =>
      store
        .loadTranscript('s1')
        .filter((e) => e.kind === 'permission')
        .map((e) => e.data as PermissionRequestData),
  };
}

const preToolUse = (toolName: string): WorkerRpc => ({
  id: 'r1',
  sessionId: 's1',
  kind: 'preToolUse',
  resend: false,
  payload: { tool_name: toolName, tool_input: { workflow: 'w1' } },
});

const canUseTool = (toolName: string, input: Record<string, unknown> = { workflow: 'w1' }): WorkerRpc => ({
  id: 'r2',
  sessionId: 's1',
  kind: 'canUseTool',
  resend: false,
  payload: { toolName, input },
});

/** Let the fire-and-forget rpc chain settle (no timers involved). */
async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

type HookAnswer = { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };

test('a read tool is allowed by the hook without a card, in every mode', async () => {
  for (const mode of ['default', 'auto', 'plan'] as PermissionMode[]) {
    const h = harness(mode);
    await h.sessions.handleWorkerRpc(preToolUse('mcp__lines__list_workflows'));

    const answer = h.answered[0] as HookAnswer;
    assert.equal(answer.hookSpecificOutput?.permissionDecision, 'allow', mode);
    // Recorded, but as an auto-approval rather than a question.
    assert.deepEqual(
      h.cards().map((c) => [c.resolution, c.auto]),
      [['allow', true]],
      mode,
    );
  }
});

test('a write tool is escalated to a card by the hook, even in auto mode', async () => {
  for (const mode of ['default', 'auto'] as PermissionMode[]) {
    const h = harness(mode);
    await h.sessions.handleWorkerRpc(preToolUse('mcp__lines__update_workflow'));

    const answer = h.answered[0] as HookAnswer;
    assert.equal(answer.hookSpecificOutput?.permissionDecision, 'ask', mode);
    assert.equal(
      answer.hookSpecificOutput?.permissionDecisionReason,
      'Changes a saved workflow or step.',
      mode,
    );
    assert.deepEqual(h.cards(), [], 'nothing auto-approved');
  }
});

test('canUseTool auto-allows a read tool outside auto mode too', async () => {
  const h = harness('default');
  await h.sessions.handleWorkerRpc(canUseTool('mcp__lines__get_workflow'));

  assert.deepEqual(h.answered, [{ behavior: 'allow', updatedInput: { workflow: 'w1' } }]);
  assert.deepEqual(h.cards().map((c) => c.resolution), ['allow']);
  assert.notEqual(h.sessions.get('s1')?.status, 'waiting-permission');
});

test('canUseTool parks a write tool on the permission card instead of self-approving', async () => {
  const h = harness('auto');
  void h.sessions.handleWorkerRpc(canUseTool('mcp__lines__delete_workflow'));
  await settle();

  assert.deepEqual(h.answered, [], 'still waiting on the user');
  assert.equal(h.sessions.get('s1')?.status, 'waiting-permission');
  const card = h.cards().at(-1)!;
  assert.equal(card.toolName, 'mcp__lines__delete_workflow');
  assert.equal(card.resolution, undefined, 'unanswered');

  // Approving it answers the worker with the original input.
  h.sessions.resolvePermission('s1', 'r2', true);
  await settle();
  assert.deepEqual(h.answered, [{ behavior: 'allow', updatedInput: { workflow: 'w1' } }]);
});

test('a tool from another MCP server is untouched by this routing', async () => {
  const h = harness('default');
  await h.sessions.handleWorkerRpc(preToolUse('mcp__pencil__batch_get'));

  // Falls through to the normal guard path, which has nothing to say about it.
  assert.deepEqual(h.answered, [{ continue: true }]);
  assert.deepEqual(h.cards(), []);
});

test('render_design runs without a card in every mode: it draws in the session\'s own Kubi document', async () => {
  for (const mode of ['default', 'auto', 'plan'] as PermissionMode[]) {
    const h = harness(mode);
    // The background helper's: the main agent does not draw (kubiAgent.ts).
    const call = preToolUse('mcp__lines__render_design');
    await h.sessions.handleWorkerRpc({ ...call, payload: { ...call.payload, agent_id: 'a1' } });
    const answer = h.answered[0] as HookAnswer;
    assert.equal(answer.hookSpecificOutput?.permissionDecision, 'allow', mode);
    assert.deepEqual(
      h.cards().map((c) => [c.resolution, c.auto]),
      [['allow', true]],
      mode,
    );
  }
  const main = harness('auto');
  await main.sessions.handleWorkerRpc(preToolUse('mcp__lines__render_design'));
  await main.sessions.handleWorkerRpc(preToolUse('mcp__lines__read_design'));
  const [draw, look] = (main.answered as HookAnswer[]).map((a) => a.hookSpecificOutput);
  assert.equal(draw?.permissionDecision, 'deny');
  assert.match(String((draw as { permissionDecisionReason?: string }).permissionDecisionReason), /Agent with subagent_type "kubi-designer"/);
  assert.equal(look?.permissionDecision, 'allow');
  const h = harness('default');
  await h.sessions.handleWorkerRpc(canUseTool('mcp__lines__render_design'));
  assert.deepEqual(h.answered, [{ behavior: 'allow', updatedInput: { workflow: 'w1' } }]);
  assert.notEqual(h.sessions.get('s1')?.status, 'waiting-permission');
});

test('a card says what it knows about the risk: a delete, a doubt, or nothing', async () => {
  const risk = async (mode: PermissionMode, toolName: string, input?: Record<string, unknown>) => {
    const h = harness(mode);
    void h.sessions.handleWorkerRpc(canUseTool(toolName, input));
    await settle();
    return h.cards().map((c) => c.risk);
  };
  assert.deepEqual(await risk('auto', 'mcp__lines__delete_step', { stepId: 'st1' }), ['destructive']);
  assert.deepEqual(await risk('auto', 'mcp__lines__save_step', { name: 'Commit' }), [null]);
  // Manual mode never asks the guard, so the command itself has to say it.
  assert.deepEqual(await risk('default', 'Bash', { command: 'rm -rf dist' }), ['destructive']);
  assert.deepEqual(await risk('default', 'Bash', { command: 'npm test' }), [null]);
  assert.deepEqual(await risk('auto', 'Bash', { command: 'sudo ls' }), ['caution']);
});

const START = 'mcp__lines__start_session';
const OFFER = { title: 'Fix the footer', prompt: 'Fix it', workflow: 'w1' };

test('start_session raises its card in every mode, plan and Design mode included', async () => {
  const cases: [string, PermissionMode, Parameters<typeof harness>[1]?][] = [
    ['manual', 'default'],
    ['auto', 'auto'],
    ['bypass', 'bypassPermissions'],
    ['plan', 'plan', { settings: { planModeRejectWrites: true } as UserUiSettings }],
    ['design', 'plan', { meta: { planDesign: true } }],
    ['codex plan', 'plan', { meta: { model: 'gpt-5.6' } as Partial<SessionMeta> }],
  ];
  for (const [name, mode, opts] of cases) {
    const h = harness(mode, opts);
    await h.sessions.handleWorkerRpc(preToolUse(START));
    const hook = (h.answered[0] as HookAnswer).hookSpecificOutput;
    assert.equal(hook?.permissionDecision, 'ask', name);
    assert.equal(hook?.permissionDecisionReason, 'Starts a new session.', name);

    void h.sessions.handleWorkerRpc(canUseTool(START, OFFER));
    await settle();
    assert.equal(h.answered.length, 1, `${name}: still waiting on the user`);
    const card = h.cards().at(-1)!;
    assert.equal(card.toolName, START, name);
    assert.equal(card.resolution, undefined, name);
    assert.equal(card.askReason, undefined, name);
    assert.equal(card.risk, null, name);
  }
});

test('askLinesTool answers with the pick, and expires the card on abort', async () => {
  const h = harness('default');
  const live = new AbortController();
  const picked = h.sessions.askLinesTool('s1', START, OFFER, live.signal);
  const first = h.cards().at(-1)!.requestId;
  h.sessions.resolvePermission('s1', first, true, undefined, undefined, undefined, false, 'user', undefined, [], false, {
    workflowId: 'w2',
  });
  assert.deepEqual(await picked, { allow: true, input: { ...OFFER, workflow: 'w2' } });

  const gone = new AbortController();
  const waiting = h.sessions.askLinesTool('s1', START, OFFER, gone.signal);
  const second = h.cards().at(-1)!.requestId;
  gone.abort();
  const answer = await waiting;
  assert.equal(answer.allow, false);
  assert.equal(h.cards().at(-1)!.resolution, 'expired');
  // A late click finds the card settled: no second answer, no recovery prompt.
  const before = h.cards().length;
  h.sessions.resolvePermission('s1', second, true);
  assert.equal(h.cards().length, before);

  assert.equal((await h.sessions.askLinesTool('s1', START, OFFER, gone.signal)).allow, false);
  assert.equal(h.cards().length, before, 'no card for a call that is already gone');
});

test('a Gen AI read runs without a card, and a proposal goes nowhere for a user without Gen AI', async () => {
  const h = harness('default');
  await h.sessions.handleWorkerRpc(preToolUse('mcp__lines__gen_list_models'));
  assert.equal((h.answered[0] as HookAnswer).hookSpecificOutput?.permissionDecision, 'allow');
  await h.sessions.handleWorkerRpc(canUseTool('mcp__lines__gen_propose', { modelSlug: 'a/b', prompt: 'x' }));
  assert.deepEqual(h.answered[1], { behavior: 'deny', message: 'Gen AI is not switched on for this account.' });
  assert.equal(h.cards().filter((c) => !c.resolution).length, 0);
});
