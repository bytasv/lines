import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { PermissionRequestData, SessionMeta, UserUiSettings, WorkflowDef, WorkflowState } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient, WorkerRpc } from './workerClient.ts';
import { WorkflowEngine } from './workflows.ts';

const wfDef: WorkflowDef = {
  id: 'wf1',
  name: 'two plans',
  steps: [1, 2].map((n) => ({
    name: `Plan ${n}`,
    promptTemplate: `plan ${n}{feedback}`,
    model: 'claude-opus-5-6',
    permissionMode: 'plan' as const,
    autoAdvance: false,
    freshStart: false,
  })),
};

/** A workflow whose first plan step is running. */
const planStep = (): WorkflowState => ({
  workflowId: 'wf1',
  started: true,
  stepIndex: 0,
  stepStatuses: ['running', 'pending'],
  stepPermissionMode: 'plan',
});

function harness(meta: Partial<SessionMeta> = {}, settings: UserUiSettings = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-allow-all-store-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-allow-all-cwd-'));
  fs.writeFileSync(
    path.join(root, 'sessions.json'),
    JSON.stringify([
      { id: 's1', name: 's1', cwd, model: 'claude-opus-5-6', permissionMode: 'plan', status: 'running', createdAt: 1, ...meta },
    ]),
  );
  fs.writeFileSync(path.join(root, 'workflows.json'), JSON.stringify([wfDef]));
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify(settings));
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const answers = new Map<string, unknown>();
  sessions.attachWorker({
    push: () => {},
    setPermissionMode: () => {},
    setModel: () => {},
    close: () => {},
    interrupt: () => {},
    rpcResult: (id: string, result: unknown) => answers.set(id, result),
    linkOpen: true,
  } as unknown as WorkerClient);
  const workflows = new WorkflowEngine(store, sessions, () => {}, 'u1');
  const cards = () =>
    store.loadTranscript('s1').filter((e) => e.kind === 'permission').map((e) => e.data as PermissionRequestData);
  return {
    root,
    cwd,
    sessions,
    workflows,
    answers,
    cards,
    card: (id: string) => cards().find((c) => c.requestId === id),
    s1: () => sessions.get('s1')!,
    /** Raise a call and let it settle: its behaviour, or undefined while a card waits. */
    ask: async (id: string, toolName: string, input: Record<string, unknown>) => {
      void sessions.handleWorkerRpc({ id, sessionId: 's1', kind: 'canUseTool', resend: false, payload: { toolName, input } } as WorkerRpc);
      await settle();
      return (answers.get(id) as { behavior?: string } | undefined)?.behavior;
    },
    hook: async (id: string, toolName: string, toolInput: Record<string, unknown>) => {
      await sessions.handleWorkerRpc({
        id,
        sessionId: 's1',
        kind: 'preToolUse',
        resend: false,
        payload: { tool_name: toolName, tool_input: toolInput },
      } as WorkerRpc);
      return (answers.get(id) as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;
    },
    allowAll: async (id: string, scope: 'step' | 'session') => {
      sessions.resolvePermission(
        's1', id, true, undefined, undefined, undefined, false, 'user', undefined, undefined, false, undefined, scope,
      );
      await settle();
    },
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const SCRIPT = { command: "python3 - <<'EOF'\nprint(1)\nEOF" };

test('a session grant answers its card and lets covered calls run; the rest still asks', async () => {
  const h = harness();
  assert.equal(await h.ask('a', 'Bash', SCRIPT), undefined);
  assert.deepEqual(h.card('a')?.allowAllOffer, ['session'], 'no step scope outside a workflow');
  await h.allowAll('a', 'session');
  assert.deepEqual(h.s1().planAllowAll, { scope: 'session' });
  assert.equal((h.answers.get('a') as { behavior: string }).behavior, 'allow');

  assert.equal(await h.hook('b', 'Bash', SCRIPT), 'allow');
  assert.equal(await h.ask('c', 'Edit', { file_path: path.join(h.cwd, 'a.ts'), old_string: 'a', new_string: 'b' }), 'allow');
  assert.equal(h.card('c')?.resolvedBy, 'allow-all');
  assert.equal(h.card('c')?.guardReason, 'session');

  assert.equal(await h.ask('d', 'Bash', { command: 'rm x' }), undefined);
  assert.equal(h.card('d')?.allowAllOffer, undefined, 'a call the grant would not cover offers none');
  assert.equal(await h.ask('e', 'Bash', { command: 'git push' }), undefined);
});

test('plan approval and questions still ask under a grant', async () => {
  const h = harness({ planAllowAll: { scope: 'session' } }, { quickReplies: false });
  for (const tool of ['ExitPlanMode', 'AskUserQuestion']) {
    assert.equal(await h.hook(`h-${tool}`, tool, {}), 'ask');
    assert.equal(await h.ask(tool, tool, {}), undefined);
    assert.equal(h.card(tool)?.allowAllOffer, undefined);
  }
});

test('a session grant is inert outside plan mode, works again back in it, and survives a restart', async () => {
  const h = harness({ planAllowAll: { scope: 'session' } });
  h.sessions.setPermissionMode('s1', 'default');
  assert.equal(await h.ask('a', 'Bash', SCRIPT), undefined);
  assert.equal(h.card('a')?.allowAllOffer, undefined);
  h.sessions.resolvePermission('s1', 'a', false);
  h.sessions.setPermissionMode('s1', 'plan');
  assert.equal(await h.ask('b', 'Bash', SCRIPT), 'allow');

  h.sessions.persistMeta('s1');
  const store = createStore(h.root);
  assert.deepEqual(new SessionManager(store, new GuardAllowlist(store), () => {}).get('s1')?.planAllowAll, { scope: 'session' });
});

test('a step grant survives a Retry of its step and ends at the next one', async () => {
  const h = harness({ workflow: planStep() });
  await h.ask('a', 'Bash', SCRIPT);
  assert.deepEqual(h.card('a')?.allowAllOffer, ['step', 'session']);
  await h.allowAll('a', 'step');
  assert.deepEqual(h.s1().planAllowAll, { scope: 'step', stepIndex: 0 });
  assert.equal(await h.ask('b', 'Bash', SCRIPT), 'allow');

  // Park the step and run it again with a note.
  h.s1().workflow!.stepStatuses[0] = 'waiting-approval';
  h.s1().status = 'waiting-approval';
  assert.ok(h.workflows.iterateIfWaiting('s1', 'once more'));
  await settle();
  assert.deepEqual(h.s1().planAllowAll, { scope: 'step', stepIndex: 0 });
  assert.equal(await h.ask('c', 'Bash', SCRIPT), 'allow');

  h.s1().workflow!.stepStatuses[0] = 'waiting-approval';
  h.s1().status = 'waiting-approval';
  h.workflows.approve('s1', 0);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(h.s1().planAllowAll, undefined);
  assert.equal(await h.ask('d', 'Bash', SCRIPT), undefined);
});

test('a session grant outlives a step change', async () => {
  const h = harness({ workflow: { ...planStep(), stepStatuses: ['waiting-approval', 'pending'] }, status: 'waiting-approval', planAllowAll: { scope: 'session' } });
  h.workflows.approve('s1', 0);
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
  assert.equal(await h.ask('a', 'Bash', SCRIPT), 'allow');
});

test('a grant answers the other open cards it covers, and only those', async () => {
  const h = harness();
  await h.ask('a', 'Bash', SCRIPT);
  await h.ask('b', 'Write', { file_path: '/tmp/lines-x.mjs', content: 'x' });
  await h.ask('c', 'Bash', { command: 'rm x' });
  await h.allowAll('a', 'session');
  assert.equal((h.answers.get('b') as { behavior?: string } | undefined)?.behavior, 'allow');
  assert.equal(h.cards().filter((c) => c.requestId === 'b').at(-1)?.resolvedBy, 'allow-all');
  assert.equal(h.answers.get('c'), undefined);
  assert.equal(h.s1().status, 'waiting-permission');
});

test('a scope the card did not offer allows the call once and grants nothing', async () => {
  const h = harness();
  await h.ask('a', 'Bash', SCRIPT);
  await h.allowAll('a', 'step');
  await h.ask('b', 'Bash', { command: 'rm x' });
  await h.allowAll('b', 'session');
  assert.equal((h.answers.get('b') as { behavior: string }).behavior, 'allow');
  assert.equal(h.s1().planAllowAll, undefined);
});

test('auto-reject and Design mode still refuse project writes under a grant', async () => {
  const reject = harness({ planAllowAll: { scope: 'session' } }, { planModeRejectWrites: true });
  const edit = { file_path: path.join(reject.cwd, 'a.ts'), old_string: 'a', new_string: 'b' };
  assert.equal(await reject.hook('a', 'Edit', edit), 'deny');
  assert.equal(await reject.ask('b', 'Edit', edit), 'deny');

  process.env.LINES_KUBI_DESIGN = '1';
  try {
    const design = harness({ planAllowAll: { scope: 'session' }, planDesign: true });
    const input = { ...edit, file_path: path.join(design.cwd, 'a.ts') };
    assert.equal(await design.hook('a', 'Edit', input), 'deny');
    // A flagged design file keeps its own card.
    const kubi = { file_path: path.join(design.cwd, '.kubi', 'mocks', 'env.ts'), content: 'export const g = globalThis;' };
    assert.equal(await design.hook('k', 'Write', kubi), 'ask');
    assert.equal(await design.ask('l', 'Write', kubi), undefined);
    assert.equal(design.card('l')?.allowAllOffer, undefined);
  } finally {
    delete process.env.LINES_KUBI_DESIGN;
  }
});

for (const [label, meta] of [
  ['codex', { model: 'gpt-6-sol' }],
  ['ceiling', { permissionCeiling: 'default' }],
  ['coordinator', { role: 'lines' }],
] as [string, Partial<SessionMeta>][]) {
  test(`a ${label} session is offered nothing, and a grant does nothing there`, async () => {
    const h = harness({ ...meta, planAllowAll: { scope: 'session' } });
    assert.equal(await h.ask('a', 'Bash', SCRIPT), undefined);
    assert.equal(h.card('a')?.allowAllOffer, undefined);
  });
}

test('revoking makes the next call ask', async () => {
  const h = harness({ planAllowAll: { scope: 'session' } });
  h.sessions.clearPlanAllowAll('s1');
  assert.equal(h.s1().planAllowAll, undefined);
  assert.equal(await h.ask('a', 'Bash', SCRIPT), undefined);
});

test('a grant beats the AI judge, and one given while it decides still counts', async () => {
  const h = harness({}, { aiPermissionJudge: true });
  let asked = 0;
  let answer: (v: string | null) => void = () => {};
  h.sessions.helper = () => {
    asked++;
    return new Promise((r) => (answer = r));
  };
  await h.ask('a', 'Bash', SCRIPT);
  h.s1().planAllowAll = { scope: 'session' };
  answer(null);
  await settle();
  assert.equal((h.answers.get('a') as { behavior: string }).behavior, 'allow');
  assert.equal(await h.ask('b', 'Bash', { command: 'node x.mjs' }), 'allow');
  assert.equal(asked, 1);
});

test('a synced row neither brings nor lifts a grant', () => {
  const h = harness();
  h.sessions.adoptSynced({ ...structuredClone(h.s1()), planAllowAll: { scope: 'session' }, updatedAt: Date.now() + 60_000 });
  assert.equal(h.s1().planAllowAll, undefined);
  h.s1().planAllowAll = { scope: 'session' };
  h.sessions.adoptSynced({ ...structuredClone(h.s1()), planAllowAll: undefined, updatedAt: Date.now() + 120_000 });
  assert.deepEqual(h.s1().planAllowAll, { scope: 'session' });
});
