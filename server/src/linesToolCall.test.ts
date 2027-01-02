import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesKit } from './linesTestKit.ts';
import { CARD_IS_UP, runLinesCall, STILL_WORKING } from './linesToolCall.ts';
import type { McpToolSession } from './mcpWorkflowTools.ts';
import type { McpToolResult } from './workerProtocol.ts';

const rest = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 2));
};
const STEP = { name: 'Plan', promptTemplate: 'Plan it', model: 'claude-opus-5-6', permissionMode: 'plan', autoAdvance: false, freshStart: false };
const WORKFLOW = { name: 'Garden', steps: [STEP] };

function caller(model: string, agy?: 'session' | 'job', permissionMode = 'default') {
  const kit = linesKit({ sessions: [{ id: 's1', model, permissionMode: permissionMode as never, status: 'idle' }], openai: true, settings: { quickReplies: false } });
  const answers: string[] = [];
  const call = async (tool: string, args: Record<string, unknown>, session: Partial<McpToolSession> = {}, waitMs?: number) => {
    const signal = new AbortController().signal;
    const run = runLinesCall(kit.ctx, {
      tool, args, agy, signal, waitMs,
      session: { sessionId: 's1', signal, ...session } as McpToolSession,
      answer: (r: McpToolResult) => answers.push((r.content[0] as { text: string }).text),
    });
    await rest();
    return run;
  };
  const card = () => kit.cards('s1').filter((c) => !c.resolution).at(-1);
  const made = () => kit.workflows.list().some((w) => w.name === 'Garden');
  return { ...kit, answers, call, card, made };
}

test('GPT: a write waits for its card, and the answer is the call’s', async () => {
  const c = caller('gpt-6.3-astra');
  const run = c.call('create_workflow', WORKFLOW);
  await rest();
  assert.deepEqual(c.answers, []);
  assert.equal(c.card()?.toolName, 'mcp__lines__create_workflow');
  c.sessions.resolvePermission('s1', c.card()!.requestId, true);
  await run;
  assert.equal(c.answers.length, 1);
  assert.equal(c.made(), true);
});

test('Gemini: the call is answered when the card is up, and its outcome wakes the agent once the turn is over', async () => {
  for (const allow of [true, false]) {
    const c = caller('agy:gemini-helium', 'session');
    c.sessions.prompt('s1', 'make me a workflow');
    await rest();
    const run = c.call('create_workflow', WORKFLOW);
    await rest();
    assert.deepEqual(c.answers, [CARD_IS_UP]);
    c.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', is_error: false, _engine: 'antigravity' } as never);
    await rest();
    assert.equal(c.sessions.get('s1')!.status, 'waiting-permission');
    assert.equal(c.pushes.length, 1);
    c.sessions.resolvePermission('s1', c.card()!.requestId, allow);
    await run;
    await rest();
    assert.equal(c.made(), allow);
    assert.equal(c.answers.length, 1, 'answered once');
    assert.equal(c.pushes.length, 2);
    assert.match(c.pushes[1]!.text, allow ? /Your call of create_workflow has its answer/ : /User denied this tool call/);
  }
});

test('Gemini: a stop closes the card and starts nothing', async () => {
  const c = caller('agy:gemini-helium', 'session');
  c.sessions.prompt('s1', 'make me a workflow');
  await rest();
  const run = c.call('create_workflow', WORKFLOW);
  await rest();
  c.sessions.interrupt('s1');
  await run;
  await rest();
  assert.equal(c.pushes.length, 1);
  assert.equal(c.made(), false);
});

test('a helper asks nobody, and reads as ever', async () => {
  const c = caller('agy:gemini-helium', 'job');
  await c.call('create_workflow', WORKFLOW);
  assert.match(c.answers[0]!, /A helper cannot ask the user/);
  assert.equal(c.card(), undefined);
  await c.call('list_workflows', {});
  assert.ok(Array.isArray(JSON.parse(c.answers[1]!)));
});

test('the gate is Claude’s own: what its settings refuse is refused without a card', async () => {
  for (const [model, agy] of [['gpt-6.3-astra', undefined], ['agy:gemini-helium', 'session']] as const) {
    const c = caller(model, agy, 'plan');
    c.store.saveSettings({ planModeRejectWrites: true });
    await c.call('create_workflow', WORKFLOW);
    assert.match(c.answers[0]!, /[Pp]lan mode/, model);
    assert.equal(c.card(), undefined);
  }
});

test('Gemini: a wait that would be cut off is answered in time', async () => {
  const c = caller('agy:gemini-helium', 'session');
  let done = (_: unknown) => {};
  const run = c.call('list_components', { wait: true }, { kubiDesign: () => new Promise((r) => (done = r)) as never }, 20);
  await rest();
  assert.deepEqual(c.answers, [STILL_WORKING]);
  done({ ok: false, error: 'late' });
  await run;
  assert.equal(c.answers.length, 1);
});
