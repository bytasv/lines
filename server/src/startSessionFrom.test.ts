import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { SessionMeta, StepContent, WorkflowDef } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { UserContext } from './userContext.ts';
import type { WorkerClient } from './workerClient.ts';
import { startSessionFrom } from './workflowCommands.ts';
import { WorkflowEngine } from './workflows.ts';

const step = (over: Partial<StepContent> = {}): StepContent => ({
  name: 'Plan',
  promptTemplate: 'Plan: {task}',
  model: 'claude-sonnet-5-6',
  permissionMode: 'plan',
  autoAdvance: false,
  freshStart: false,
  ...over,
});

function harness(over: Partial<SessionMeta> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-start-'));
  const main = path.join(root, 'repo');
  const tree = path.join(root, 'tree');
  for (const dir of [main, tree]) fs.mkdirSync(dir);
  const store = createStore(root);
  store.saveProjects([{ path: main, worktrees: [{ path: tree, branch: 'feature/x' }] }]);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  sessions.attachWorker({
    push: () => {},
    close: () => {},
    setModel: () => {},
    setPermissionMode: () => {},
    setEffort: () => {},
    linkOpen: true,
  } as unknown as WorkerClient);
  // The auto-namer would title the session from its prompt.
  sessions.helper = async () => 'Auto title';
  const workflows = new WorkflowEngine(store, sessions, () => {}, 'u1');
  const ctx = { userId: 'u1', store, sessions, workflows } as unknown as UserContext;
  const parent = sessions.createSession({
    name: 'Secret parent',
    cwd: main,
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    reasoningEffort: 'high',
  });
  Object.assign(parent, over);
  return {
    ctx,
    main,
    tree,
    parent,
    sessions,
    workflows,
    children: () => sessions.list().filter((s) => s.id !== parent.id),
    prompts: (id: string) =>
      store
        .loadTranscript(id)
        .filter((e) => e.kind === 'user')
        .map((e) => (e.data as { text: string }).text),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const TASK = { title: 'Fix the footer', prompt: 'Fix the footer link' };

test('a chat inherits the parent’s settings and gets the prompt once, with a backlink', async () => {
  const h = harness({ groupId: 'g1', permissionMode: 'plan', planDesign: true });
  const { session, workflow } = startSessionFrom(h.ctx, h.parent.id, TASK);
  await settle();

  assert.equal(workflow, undefined);
  const child = h.sessions.get(session.id)!;
  assert.equal(child.cwd, h.main);
  assert.equal(child.model, 'claude-opus-5-5');
  assert.equal(child.reasoningEffort, 'high');
  assert.equal(child.permissionMode, 'plan');
  assert.equal(child.groupId, 'g1');
  assert.equal(child.planDesign, undefined, 'Design mode stays with the parent');
  assert.equal(child.workflow, undefined);
  assert.equal(child.name, 'Fix the footer', 'the approved title is kept');

  const prompts = h.prompts(session.id);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0]!.startsWith('Fix the footer link'));
  assert.ok(prompts[0]!.includes(`(/session/${h.parent.id})`));
  assert.ok(!prompts[0]!.includes('Secret parent'), 'the parent’s name is not handed over');
});

test('a workflow starts its first step with the prompt as the task', async () => {
  const h = harness({ groupId: 'g1' });
  const wf = h.workflows.save({ id: '', name: 'Ship it', steps: [step(), step({ name: 'Build' })] } as WorkflowDef);
  const { session, workflow } = startSessionFrom(h.ctx, h.parent.id, { ...TASK, workflow: 'ship IT' });
  await settle();

  assert.equal(workflow?.id, wf.id);
  const child = h.sessions.get(session.id)!;
  assert.equal(child.workflow?.workflowId, wf.id);
  assert.equal(child.workflow?.started, true);
  assert.equal(child.workflow?.stepStatuses[0], 'running');
  assert.ok(child.workflow?.task?.startsWith('Fix the footer link'));
  // The step's own settings, not the parent's; the group is still the parent's.
  assert.equal(child.model, 'claude-sonnet-5-6');
  assert.equal(child.permissionMode, 'plan');
  assert.equal(child.groupId, 'g1');
  assert.equal(child.name, 'Fix the footer');
  assert.equal(h.prompts(session.id).length, 1);
  assert.match(h.prompts(session.id)[0]!, /^Plan: Fix the footer link/);
});

test('a shared workflow can be started by id', () => {
  const h = harness();
  h.workflows.setShared([{ id: 'f1', name: 'Theirs', steps: [step()], ownerId: 'u2', published: true }]);
  // Content another user signed runs only once it is trusted here.
  const shared = h.workflows.listShared()[0]!;
  if (shared.untrusted) h.workflows.trustWorkflow('u2', 'f1', shared.untrusted.digest);
  assert.equal(startSessionFrom(h.ctx, h.parent.id, { ...TASK, workflow: 'f1' }).workflow?.id, 'f1');
});

test('a missing or unverified workflow creates no session', () => {
  const h = harness();
  assert.throws(() => startSessionFrom(h.ctx, h.parent.id, { ...TASK, workflow: 'ghost' }), /no single workflow/);
  const wf = h.workflows.save({ id: '', name: 'Held', steps: [step()] } as WorkflowDef);
  h.workflows.assertRunnable = () => {
    throw new Error('not verified');
  };
  assert.throws(() => startSessionFrom(h.ctx, h.parent.id, { ...TASK, workflow: wf.id }), /not verified/);
  assert.deepEqual(h.children(), []);
});

test('a workflow that cannot be attached leaves no session behind', () => {
  const h = harness();
  const wf = h.workflows.save({ id: '', name: 'Broken', steps: [step()] } as WorkflowDef);
  h.workflows.attach = () => {
    throw new Error('bad package');
  };
  assert.throws(() => startSessionFrom(h.ctx, h.parent.id, { ...TASK, workflow: wf.id }), /bad package/);
  assert.deepEqual(h.children(), []);
});

test('a parent under a permission ceiling starts a chat under it, never a workflow', () => {
  const h = harness({ permissionCeiling: 'default' });
  const wf = h.workflows.save({ id: '', name: 'Bypass', steps: [step({ permissionMode: 'bypassPermissions' })] } as WorkflowDef);
  assert.throws(() => startSessionFrom(h.ctx, h.parent.id, { ...TASK, workflow: wf.id }), /only start a chat/);
  assert.deepEqual(h.children(), []);
  assert.equal(startSessionFrom(h.ctx, h.parent.id, TASK).session.permissionCeiling, 'default');
});

test('a parent in a linked work tree starts it in the project’s main root', () => {
  const h = harness();
  h.parent.cwd = h.tree;
  assert.equal(startSessionFrom(h.ctx, h.parent.id, TASK).session.cwd, h.main);
});

test('a parent that is gone starts nothing', () => {
  const h = harness();
  assert.throws(() => startSessionFrom(h.ctx, 'nope', TASK), /no longer exists/);
  assert.deepEqual(h.children(), []);
});
