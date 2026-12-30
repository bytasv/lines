import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { PermissionMode, SessionMeta, UserUiSettings } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import {
  CODEX_PLAN_DESIGN_PROMPT,
  CODEX_PLAN_DESIGN_SETTLE_PROMPT,
  PLAN_DESIGN_PROMPT,
  PLAN_DESIGN_SETTLE_PROMPT,
  PLAN_DESIGN_WRITE_DENY,
  SessionManager,
} from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient, WorkerRpc } from './workerClient.ts';

/**
 * Design mode: Plan's Kubi sub-mode. The CLI runs in SDK 'default' (so its
 * plan-mode reminder does not force a card every turn) while Lines keeps app
 * files read-only through explicit hook decisions.
 */

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-plan-design-')));
before(() => {
  process.env.LINES_KUBI_DESIGN = '1';
});
after(() => {
  delete process.env.LINES_KUBI_DESIGN;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function harness(
  opts: { mode?: PermissionMode; planDesign?: boolean; model?: string; settings?: Partial<UserUiSettings>; status?: string } = {},
) {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-plan-design-store-'));
  const meta = {
    id: 's1',
    name: 's1',
    cwd: repo,
    model: opts.model ?? 'claude-opus-5-5',
    permissionMode: opts.mode ?? 'plan',
    status: opts.status ?? 'running',
    createdAt: 1,
    ...(opts.planDesign ? { planDesign: true } : {}),
  } as SessionMeta;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta]));
  const store = createStore(root);
  if (opts.settings) store.saveSettings({ ...(store.loadSettings() ?? {}), ...opts.settings, updatedAt: 1 } as never);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const answered: unknown[] = [];
  const modePushes: string[] = [];
  const wire: string[] = [];
  const pushed: Record<string, unknown>[] = [];
  sessions.attachWorker({
    push: (_id: string, message: Record<string, unknown>) => pushed.push(message),
    setPermissionMode: (_id: string, mode: string) => {
      modePushes.push(mode);
      wire.push(`mode:${mode}`);
    },
    close: () => {},
    interrupt: () => {},
    rpcResult: (_id: string, result: unknown) => {
      answered.push(result);
      wire.push('rpc');
    },
    linkOpen: true,
  } as unknown as WorkerClient);
  return { repo, store, sessions, answered, modePushes, wire, pushed, s1: () => sessions.get('s1')! };
}

const hook = (id: string, toolName: string, toolInput: Record<string, unknown>): WorkerRpc => ({
  id,
  sessionId: 's1',
  kind: 'preToolUse',
  resend: false,
  payload: { tool_name: toolName, tool_input: toolInput },
});
const canUse = (id: string, toolName: string, input: Record<string, unknown>): WorkerRpc => ({
  id,
  sessionId: 's1',
  kind: 'canUseTool',
  resend: false,
  payload: { toolName, input },
});
const decision = (r: unknown) =>
  (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;
const reason = (r: unknown) =>
  (r as { hookSpecificOutput?: { permissionDecisionReason?: string } }).hookSpecificOutput?.permissionDecisionReason;
async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}
const spawnMode = (h: ReturnType<typeof harness>) =>
  (
    h.sessions as unknown as { buildQueryOptions: (m: SessionMeta, t: string | null) => { permissionMode: string } }
  ).buildQueryOptions(h.s1(), null).permissionMode;

test('the SDK runs in default while designing, at spawn and on a live switch', () => {
  const h = harness();
  assert.equal(spawnMode(h), 'plan');
  h.sessions.setPlanDesign('s1', true);
  assert.equal(h.s1().planDesign, true);
  assert.deepEqual(h.modePushes, ['default']);
  assert.equal(spawnMode(h), 'default');
  assert.equal(h.s1().permissionMode, 'plan', 'Lines still enforces Plan');
  h.sessions.setPlanDesign('s1', false);
  assert.deepEqual(h.modePushes, ['default', 'plan']);
});

test('the background Kubi helper is started without a card while designing, and cannot write app code', async () => {
  const h = harness({ planDesign: true, status: 'done' });
  const byHelper = (id: string, toolName: string, input: Record<string, unknown>): WorkerRpc => {
    const rpc = hook(id, toolName, input);
    return { ...rpc, payload: { ...rpc.payload, agent_id: 'a1', agent_type: 'kubi-designer' } };
  };
  await h.sessions.handleWorkerRpc(hook('h1', 'Agent', { subagent_type: 'kubi-designer', description: 'Draw two cards', prompt: 'x' }));
  await h.sessions.handleWorkerRpc(byHelper('h2', 'mcp__lines__render_design', { name: 'Card', html: '<div/>' }));
  await h.sessions.handleWorkerRpc(byHelper('h3', 'Write', { file_path: path.join(h.repo, 'src/Card.tsx'), content: 'x' }));
  await settle();
  assert.deepEqual(h.answered.map(decision), ['allow', 'allow', 'deny']);
  assert.equal(reason(h.answered[2]), PLAN_DESIGN_WRITE_DENY);
});

test('Design mode only turns on in plan mode, on either engine', () => {
  const h = harness({ mode: 'default' });
  h.sessions.setPlanDesign('s1', true);
  assert.equal(h.s1().planDesign, undefined);
  const codex = harness({ model: 'gpt-6.1-terra' });
  codex.sessions.setPlanDesign('s1', true);
  assert.equal(codex.s1().planDesign, true);
  assert.deepEqual(codex.modePushes, [], 'codex takes its mode with the next turn');
});

test('codex: answering "Design it in Kubi first" enters Design mode with no mode push', async () => {
  const h = harness({ model: 'gpt-6.1-terra' });
  const question = 'Design first?';
  void h.sessions.handleWorkerRpc(canUse('q1', 'AskUserQuestion', { questions: [{ question, options: [] }] }));
  await settle();
  h.sessions.resolvePermission('s1', 'q1', true, undefined, { [question]: 'Design it in Kubi first' });
  await settle();
  assert.equal(h.s1().planDesign, true);
  assert.deepEqual(h.wire, ['rpc']);
});

test('codex: an app write is denied while designing', async () => {
  const h = harness({ model: 'gpt-6.1-terra', planDesign: true });
  await h.sessions.handleWorkerRpc(canUse('w1', 'ApplyPatch', {}));
  assert.deepEqual(h.answered[0], { behavior: 'deny', message: PLAN_DESIGN_WRITE_DENY });
});

test('codex: Settle asks for the plan in words it can act on, and waits for the running turn', () => {
  const h = harness({ model: 'gpt-6.1-terra', planDesign: true });
  const text = h.sessions.settlePlanDesign('s1');
  assert.equal(text, CODEX_PLAN_DESIGN_SETTLE_PROMPT);
  assert.equal(h.s1().planDesign, undefined);
  h.sessions.userPrompt('s1', text!, [], [], { queue: true });
  assert.equal(h.s1().queued?.at(-1)?.text, CODEX_PLAN_DESIGN_SETTLE_PROMPT);
  assert.deepEqual(h.pushed, [], 'nothing is steered into the design turn');
  for (const t of [CODEX_PLAN_DESIGN_PROMPT, CODEX_PLAN_DESIGN_SETTLE_PROMPT]) {
    assert.doesNotMatch(t, /AskUserQuestion|ExitPlanMode|EnterPlanMode/);
  }
});

for (const rejectWrites of [false, true]) {
  test(`a recognised app write is denied while designing (planModeRejectWrites ${rejectWrites})`, async () => {
    const h = harness({ planDesign: true, settings: { planModeRejectWrites: rejectWrites } });
    await h.sessions.handleWorkerRpc(hook('w1', 'Write', { file_path: path.join(h.repo, 'src', 'App.tsx'), content: 'x' }));
    assert.equal(decision(h.answered[0]), 'deny');
    assert.equal(reason(h.answered[0]), PLAN_DESIGN_WRITE_DENY);
    // The canUseTool backstop rejects it the same way.
    await h.sessions.handleWorkerRpc(canUse('w2', 'Edit', { file_path: path.join(h.repo, 'src', 'App.tsx'), old_string: 'a', new_string: 'b' }));
    assert.deepEqual(h.answered[1], { behavior: 'deny', message: PLAN_DESIGN_WRITE_DENY });
  });
}

test('an unrecognised Bash call gets an explicit ask, never a bare continue', async () => {
  const h = harness({ planDesign: true });
  await h.sessions.handleWorkerRpc(hook('b1', 'Bash', { command: 'make test' }));
  assert.equal(decision(h.answered[0]), 'ask');
});

test('design files, the plan file and reads still pass while designing', async () => {
  const h = harness({ planDesign: true });
  await h.sessions.handleWorkerRpc(
    hook('k1', 'Write', { file_path: path.join(h.repo, '.kubi', 'components', 'Card.kubi.tsx'), content: 'export default {}' }),
  );
  assert.equal(decision(h.answered[0]), 'allow');
  await h.sessions.handleWorkerRpc(
    hook('p1', 'Write', { file_path: path.join(os.homedir(), '.claude', 'plans', 'plan-design.md'), content: '# plan' }),
  );
  assert.equal(decision(h.answered[1]), 'allow');
  await h.sessions.handleWorkerRpc(hook('r1', 'Read', { file_path: path.join(h.repo, 'package.json') }));
  assert.equal(decision(h.answered[2]), 'allow');
});

test('a flagged .kubi write asks rather than continuing', async () => {
  const h = harness({ planDesign: true });
  await h.sessions.handleWorkerRpc(
    hook('k1', 'Write', {
      file_path: path.join(h.repo, '.kubi', 'components', 'Card.kubi.tsx'),
      content: "import { execSync } from 'node:child_process';\nexecSync('x');",
    }),
  );
  assert.equal(decision(h.answered[0]), 'ask');
});

test('the agent calling EnterPlanMode leaves Design mode', async () => {
  const h = harness({ planDesign: true });
  await h.sessions.handleWorkerRpc(hook('e1', 'EnterPlanMode', {}));
  assert.equal(decision(h.answered[0]), 'allow');
  assert.equal(h.s1().planDesign, undefined);
  assert.equal(h.s1().permissionMode, 'plan');
  assert.equal(spawnMode(h), 'plan');
});

test('switching to a non-plan mode clears Design mode', () => {
  const h = harness({ planDesign: true });
  h.sessions.setPermissionMode('s1', 'auto');
  assert.equal(h.s1().planDesign, undefined);
  assert.deepEqual(h.modePushes, ['acceptEdits']);
});

test('answering "Design it in Kubi first" enters Design mode, after the card resolves', async () => {
  const h = harness();
  const question = 'How should we approach the redesign?';
  void h.sessions.handleWorkerRpc(
    canUse('q1', 'AskUserQuestion', {
      questions: [{ question, options: [{ label: 'Design it in Kubi first' }, { label: 'Skip, implement' }] }],
    }),
  );
  await settle();
  h.sessions.resolvePermission('s1', 'q1', true, undefined, { [question]: 'Design it in Kubi first' });
  assert.equal(h.s1().planDesign, true);
  assert.deepEqual(h.modePushes, [], 'nothing is pushed under the live request');
  await settle();
  assert.deepEqual(h.wire, ['rpc', 'mode:default'], 'the mode goes out after the answer');
});

test('what to show first, after "Design it in Kubi first", still enters Design mode', async () => {
  for (const answer of ['Design it in Kubi first (Recommended), A few directions', 'Design it in Kubi first, the header, then the list']) {
    const h = harness();
    const question = 'Design first?';
    void h.sessions.handleWorkerRpc(canUse('q1', 'AskUserQuestion', { questions: [{ question, options: [] }] }));
    await settle();
    h.sessions.resolvePermission('s1', 'q1', true, undefined, { [question]: answer });
    assert.equal(h.s1().planDesign, true, answer);
  }
});

test('answering "Skip, implement" leaves the mode alone', async () => {
  const h = harness();
  const question = 'Design first?';
  void h.sessions.handleWorkerRpc(canUse('q1', 'AskUserQuestion', { questions: [{ question, options: [] }] }));
  await settle();
  h.sessions.resolvePermission('s1', 'q1', true, undefined, { [question]: 'Skip, implement' });
  await settle();
  assert.equal(h.s1().planDesign, undefined);
  assert.deepEqual(h.modePushes, []);
});

test('Settle clears Design mode, pushes plan, and its prompt queues while a turn runs', () => {
  const h = harness({ planDesign: true });
  const text = h.sessions.settlePlanDesign('s1');
  assert.equal(text, PLAN_DESIGN_SETTLE_PROMPT);
  assert.equal(h.s1().planDesign, undefined);
  assert.deepEqual(h.modePushes, ['plan']);
  h.sessions.userPrompt('s1', text!, [], [], { queue: true });
  assert.equal(h.s1().queued?.at(-1)?.text, PLAN_DESIGN_SETTLE_PROMPT);
  assert.equal(h.sessions.settlePlanDesign('s1'), null, 'nothing to settle twice');
});

test('Settle under a live permission request holds the mode until it is answered', async () => {
  const h = harness({ planDesign: true });
  void h.sessions.handleWorkerRpc(canUse('b1', 'Bash', { command: 'make test' }));
  await settle();
  h.sessions.settlePlanDesign('s1');
  assert.deepEqual(h.modePushes, []);
  h.sessions.resolvePermission('s1', 'b1', false);
  await settle();
  assert.deepEqual(h.wire, ['rpc', 'mode:plan']);
});

test('PLAN_DESIGN_PROMPT rides the pushed prompt only while designing', async () => {
  for (const planDesign of [false, true]) {
    const h = harness({ planDesign, status: 'idle' });
    h.sessions.prompt('s1', 'hi');
    await settle();
    assert.equal(h.pushed.length, 1);
    assert.equal(JSON.stringify(h.pushed[0]).includes(JSON.stringify(PLAN_DESIGN_PROMPT).slice(1, -1)), planDesign);
  }
});
