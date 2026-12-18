import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { PermissionMode, PermissionRequestData, SessionMeta } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient, WorkerRpc } from './workerClient.ts';

/**
 * "Design it in Kubi first" is the user's consent for the agent to write Kubi's
 * design scaffolding (.kubi/**) while designing, plan mode included — and only
 * that: app files keep their gate, and a link cannot carry a write out of .kubi.
 */

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-scaffold-')));
before(() => {
  process.env.LINES_KUBI_DESIGN = '1';
});
after(() => {
  delete process.env.LINES_KUBI_DESIGN;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function harness(permissionMode: PermissionMode, cwd: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-scaffold-store-'));
  const store = createStore(root);
  const meta = { id: 's1', name: 's1', cwd, model: 'claude-opus-5-5', permissionMode, status: 'running', createdAt: 1 } as SessionMeta;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta]));
  // Plan mode as the user runs it: recognised writes are rejected without a card.
  store.saveSettings({ ...(store.loadSettings() ?? {}), planModeRejectWrites: true, updatedAt: 1 } as never);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const answered: unknown[] = [];
  sessions.attachWorker({ push: () => {}, close: () => {}, rpcResult: (_id: string, r: unknown) => answered.push(r) } as unknown as WorkerClient);
  return {
    store,
    sessions,
    answered,
    cards: () => store.loadTranscript('s1').filter((e) => e.kind === 'permission').map((e) => e.data as PermissionRequestData),
  };
}

const write = (file: string, id = 'w1'): WorkerRpc => ({
  id,
  sessionId: 's1',
  kind: 'preToolUse',
  resend: false,
  payload: { tool_name: 'Write', tool_input: { file_path: file, content: 'export default {}' } },
});

const decision = (r: unknown) => (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;

async function chooseKubi(h: ReturnType<typeof harness>, label: string) {
  const ask: WorkerRpc = {
    id: 'q1',
    sessionId: 's1',
    kind: 'canUseTool',
    resend: false,
    payload: {
      toolName: 'AskUserQuestion',
      input: { questions: [{ question: 'Design first?', header: 'Design', multiSelect: false, options: [{ label: 'Design it in Kubi first' }, { label: 'Skip, implement' }] }] },
    },
  };
  const asked = h.sessions.handleWorkerRpc(ask);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  h.sessions.resolvePermission('s1', 'q1', true, undefined, { 'Design first?': label });
  await asked;
  h.answered.length = 0;
}

test('without the choice, a .kubi write in plan mode is refused like any write', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo);
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'components', 'Card.kubi.tsx')));
  assert.equal(decision(h.answered[0]), 'deny');
});

test('after "Design it in Kubi first", .kubi writes pass in plan mode; app files still do not', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo);
  await chooseKubi(h, 'Design it in Kubi first');
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'components', 'Card.kubi.tsx')));
  assert.equal(decision(h.answered[0]), 'allow');
  assert.match(h.cards().at(-1)?.guardReason ?? '', /design in Kubi first/);
  await h.sessions.handleWorkerRpc(write(path.join(repo, 'src', 'App.tsx'), 'w2'));
  assert.equal(decision(h.answered[1]), 'deny', 'the app stays read-only in plan mode');
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', '..', 'src', 'x.ts'), 'w3'));
  assert.equal(decision(h.answered[2]), 'deny', 'no climbing out of .kubi');
});

test('"Skip, implement" gives no such consent', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo);
  await chooseKubi(h, 'Skip, implement');
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'components', 'Card.kubi.tsx')));
  assert.equal(decision(h.answered[0]), 'deny');
});

test('a .kubi that links out of the repo is not scaffolding', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const elsewhere = fs.mkdtempSync(path.join(tmp, 'elsewhere-'));
  fs.symlinkSync(elsewhere, path.join(repo, '.kubi'));
  const h = harness('plan', repo);
  await chooseKubi(h, 'Design it in Kubi first');
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'evil.ts')));
  assert.equal(decision(h.answered[0]), 'deny');
});

test('default mode: the choice skips the card for .kubi writes', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('default', repo);
  await chooseKubi(h, 'Design it in Kubi first');
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'kubi.config.tsx')));
  assert.equal(decision(h.answered[0]), 'allow');
});

test('the choice survives a bridge restart: it is read back from the transcript', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo);
  await chooseKubi(h, 'Design it in Kubi first (Recommended)');
  // A new SessionManager over the same store stands in for the restarted bridge.
  const restarted = new SessionManager(h.store, new GuardAllowlist(h.store), () => {});
  const answered: unknown[] = [];
  restarted.attachWorker({ push: () => {}, close: () => {}, rpcResult: (_id: string, r: unknown) => answered.push(r) } as unknown as WorkerClient);
  await restarted.handleWorkerRpc(write(path.join(repo, '.kubi', 'components', 'Card.kubi.tsx')));
  assert.equal(decision(answered[0]), 'allow');
});
