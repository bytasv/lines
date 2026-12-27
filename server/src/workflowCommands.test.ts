import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ServerMessage, StepContent, UserUiSettings, WorkflowDef } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { refreshClaudeCli } from './claudeCli.ts';
import { refreshCodexCli } from './codexCli.ts';
import type { OpenaiAuthManager } from './openaiAuth.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { UserContext } from './userContext.ts';
import { DEFAULT_WORKFLOW, ForeignWorkflowError, WorkflowEngine } from './workflows.ts';
import * as commands from './workflowCommands.ts';
import type { StorageSyncClient } from './sync.ts';
import type { WorkerClient } from './workerClient.ts';

const USER = 'u1';

/** The one display shape every view formats timestamps into: `YYYY-MM-DD HH:MM`. */
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

const content = (over: Partial<StepContent> = {}): StepContent => ({
  name: 'Plan',
  promptTemplate: 'Plan {task}',
  model: 'claude-opus-5-5',
  permissionMode: 'plan',
  autoAdvance: false,
  freshStart: false,
  ...over,
});

/** A real engine + store over a throwaway root, with sync calls recorded. */
function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-cmd-'));
  const store = createStore(root);
  const broadcasts: ServerMessage[] = [];
  const sessions = new SessionManager(store, new GuardAllowlist(store), (m) => broadcasts.push(m));
  sessions.attachWorker({ push: () => {}, close: () => {} } as unknown as WorkerClient);
  const workflows = new WorkflowEngine(store, sessions, (m) => broadcasts.push(m), USER);
  const syncCalls: string[] = [];
  const sync = {
    deleteWorkflow: (id: string) => syncCalls.push(`deleteWorkflow:${id}`),
    deleteStep: (id: string) => syncCalls.push(`deleteStep:${id}`),
    pullStepVersions: async () => null,
  } as unknown as StorageSyncClient;
  const ctx = { userId: USER, store, sessions, workflows, sync } as unknown as UserContext;
  return { ctx, workflows, sessions, store, broadcasts, syncCalls };
}

test('saveWorkflow stamps the owner and broadcasts, exactly as the WS case did', () => {
  const h = harness();
  const saved = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Mine', steps: [content()] } as WorkflowDef,
    ownerName: 'Ada',
  });

  assert.ok(saved.id, 'engine assigns an id');
  assert.equal(saved.ownerId, USER);
  assert.equal(saved.ownerName, 'Ada');
  assert.ok(saved.updatedAt);
  assert.ok(h.broadcasts.some((m) => m.type === 'workflows'));
  assert.ok(h.store.loadWorkflows().some((w) => w.id === saved.id), 'persisted');
});

/** Today's semantics: only an explicitly supplied ownerName touches the field. */
test('an absent ownerName leaves the existing label alone', () => {
  const h = harness();
  const first = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Mine', steps: [content()] } as WorkflowDef,
    ownerName: 'Ada',
  });
  const again = commands.saveWorkflow(h.ctx, { workflow: { ...first, name: 'Renamed' } });
  assert.equal(again.ownerName, 'Ada');
});

test('deleteWorkflow removes the row from storage as well as the engine', () => {
  const h = harness();
  const saved = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Mine', steps: [content()] } as WorkflowDef,
  });

  commands.deleteWorkflow(h.ctx, saved.id);

  assert.equal(h.workflows.list().some((w) => w.id === saved.id), false);
  // The 'workflows' broadcast only upserts what's left — the explicit delete is
  // the only thing that removes it remotely.
  assert.deepEqual(h.syncCalls, [`deleteWorkflow:${saved.id}`]);
});

test('saveStep versions the step and deleteStep removes it both places', () => {
  const h = harness();
  const step = commands.saveStep(h.ctx, { step: content(), published: true, ownerName: 'Ada' });
  assert.equal(step.version, 1);
  assert.equal(step.ownerId, USER);
  assert.equal(step.published, true);

  const edited = commands.saveStep(h.ctx, {
    step: content({ promptTemplate: 'changed' }),
    stepId: step.id,
    published: true,
  });
  assert.equal(edited.version, 2, 'a content change mints a new version');

  commands.deleteStep(h.ctx, step.id);
  assert.equal(h.workflows.listSteps().length, 0);
  assert.deepEqual(h.syncCalls, [`deleteStep:${step.id}`]);
  // The immutable versions stay cached for workflows pinned to them.
  assert.equal(h.workflows.listStepVersions(USER, step.id).length, 2);
});

test('resolveWorkflowRef matches by id and by unique case-insensitive name', () => {
  const h = harness();
  const saved = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'MVP Flow', steps: [content()] } as WorkflowDef,
  });

  const byId = commands.resolveWorkflowRef(h.ctx, saved.id);
  assert.equal(byId.ok && byId.workflow.id, saved.id);

  const byName = commands.resolveWorkflowRef(h.ctx, 'mvp flow');
  assert.equal(byName.ok && byName.workflow.id, saved.id);
});

test('two workflows of the same name resolve as ambiguous, with both candidates', () => {
  const h = harness();
  const a = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Dup', steps: [content()] } as WorkflowDef,
  });
  const b = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Dup', steps: [content()] } as WorkflowDef,
  });

  const result = commands.resolveWorkflowRef(h.ctx, 'Dup');
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, 'ambiguous');
  assert.deepEqual(
    !result.ok ? result.candidates.map((c) => c.id).sort() : [],
    [a.id, b.id].sort(),
  );
});

test('an unknown reference reports not-found and lists what the user does own', () => {
  const h = harness();
  const result = commands.resolveWorkflowRef(h.ctx, 'nope');
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, 'not-found');
  // The engine seeds the default workflow, so there is always at least one candidate.
  assert.ok(!result.ok && result.candidates.some((c) => c.id === DEFAULT_WORKFLOW.id));
});

/**
 * resolveWorkflowRef is the good error message; the engine is the guard. Both
 * legs are asserted here — a caller that skips the check gets a throw, never a
 * successful-looking save of nothing.
 */
test('a foreign workflow is refused, by the check and by save() itself', () => {
  const h = harness();
  const foreign: WorkflowDef = {
    id: 'foreign-1',
    name: 'Someone Elses',
    steps: [content()],
    ownerId: 'u2',
    published: true,
  };
  h.workflows.setShared([foreign]);

  for (const ref of ['foreign-1', 'someone elses']) {
    const result = commands.resolveWorkflowRef(h.ctx, ref);
    assert.equal(result.ok, false, ref);
    assert.equal(!result.ok && result.reason, 'foreign', ref);
  }

  // And the engine refuses it outright rather than pretending to save it.
  const before = h.workflows.list().length;
  assert.throws(() => h.workflows.save({ ...foreign, name: 'Hijacked' }), ForeignWorkflowError);
  assert.equal(h.workflows.list().length, before, 'stored nothing');
});

test('readWorkflowView resolves pinned refs and reports the ones it cannot', () => {
  const h = harness();
  const published = commands.saveStep(h.ctx, {
    step: content({ name: 'Shared Plan' }),
    published: true,
  });
  const saved = commands.saveWorkflow(h.ctx, {
    workflow: {
      id: '',
      name: 'Pinned',
      steps: [
        { kind: 'ref', stepId: published.id, ownerId: USER, version: published.version },
        { kind: 'ref', stepId: 'ghost', ownerId: 'u2', version: 9 },
        content({ name: 'Inline' }),
      ],
    } as WorkflowDef,
  });

  const view = commands.readWorkflowView(h.ctx, saved);
  assert.equal(view.stepCount, 3);
  assert.match(view.createdAt!, TIMESTAMP_RE);
  assert.match(view.updatedAt!, TIMESTAMP_RE);
  assert.deepEqual(view.steps.map((s) => s.name), ['Shared Plan', 'Inline']);
  assert.deepEqual(view.steps[0]!.pinned, { stepId: published.id, ownerId: USER, version: 1 });
  assert.deepEqual(view.unresolvedSteps, [{ index: 1, stepId: 'ghost', ownerId: 'u2', version: 9 }]);
});

test('list views scope to owned, shared, or both', () => {
  const h = harness();
  h.workflows.setShared([{ id: 'f1', name: 'Foreign', steps: [], ownerId: 'u2' }]);
  const mine = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Mine', steps: [content()] } as WorkflowDef,
  });

  const owned = commands.listWorkflowsView(h.ctx, 'owned');
  assert.equal(owned.every((w) => w.owned), true);
  assert.equal(owned.some((w) => w.id === 'f1'), false);
  const row = owned.find((w) => w.id === mine.id)!;
  assert.match(row.createdAt!, TIMESTAMP_RE);
  assert.match(row.updatedAt!, TIMESTAMP_RE);

  const shared = commands.listWorkflowsView(h.ctx, 'shared');
  assert.deepEqual(shared.map((w) => w.id), ['f1']);
  assert.equal(shared[0]!.owned, false);
  // A row with no timestamps at all formats to empty strings, never to a fake date.
  assert.equal(shared[0]!.createdAt, '');
  assert.equal(shared[0]!.updatedAt, '');

  assert.equal(commands.listWorkflowsView(h.ctx, 'all').length, owned.length + 1);
});

test('view timestamps are zero-padded local YYYY-MM-DD HH:MM', () => {
  const h = harness();
  const saved = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Padded', steps: [content()] } as WorkflowDef,
  });
  // Single-digit month, day, hour and minute — the padding case. Local-time
  // construction, because the format is local too. An earlier createdAt is
  // adopted by the engine's earliest-wins rule.
  const known = new Date(2021, 0, 5, 3, 7).getTime();
  commands.saveWorkflow(h.ctx, { workflow: { ...saved, createdAt: known } });

  const row = commands.listWorkflowsView(h.ctx, 'owned').find((w) => w.id === saved.id)!;
  assert.equal(row.createdAt, '2021-01-05 03:07');
});

test('step views carry the formatted pair; the version history stays numeric', async () => {
  const h = harness();
  const step = commands.saveStep(h.ctx, { step: content(), published: true });

  const listed = commands.listStepsView(h.ctx, 'owned').find((s) => s.id === step.id)!;
  assert.match(listed.createdAt!, TIMESTAMP_RE);
  assert.match(listed.updatedAt!, TIMESTAMP_RE);

  const read = commands.readStepView(h.ctx, step.id)!;
  assert.match(read.createdAt!, TIMESTAMP_RE);
  assert.match(read.updatedAt!, TIMESTAMP_RE);

  // The regression guard for the browser: index.ts hands this straight to the
  // version popover, whose relative-time labels need ms epochs.
  const versions = await commands.stepVersionsView(h.ctx, USER, step.id);
  assert.equal(typeof versions[0]!.updatedAt, 'number');
  assert.equal(typeof versions[0]!.createdAt, 'number');
});

test('a list limit is clamped rather than trusted', () => {
  const h = harness();
  for (let i = 0; i < 5; i++) {
    commands.saveWorkflow(h.ctx, { workflow: { id: '', name: `w${i}`, steps: [content()] } as WorkflowDef });
  }
  assert.equal(commands.listWorkflowsView(h.ctx, 'owned', 2).length, 2);
  assert.equal(commands.listWorkflowsView(h.ctx, 'owned', 0).length, 6, 'zero means default');
  assert.equal(commands.listWorkflowsView(h.ctx, 'owned', 10_000).length, 6);
});

test('ownerDisplayName recovers the label from what the user already saved', () => {
  const h = harness();
  assert.equal(commands.ownerDisplayName(h.ctx), undefined);
  commands.saveStep(h.ctx, { step: content(), published: false, ownerName: 'Ada' });
  assert.equal(commands.ownerDisplayName(h.ctx), 'Ada');
});

test('workflowInUse names the sessions currently running a workflow', () => {
  const h = harness();
  const saved = commands.saveWorkflow(h.ctx, {
    workflow: { id: '', name: 'Live', steps: [content()] } as WorkflowDef,
  });
  const meta = h.sessions.createSession({
    name: 'S',
    cwd: '/tmp',
    model: 'claude-opus-5-5',
    permissionMode: 'default',
  });
  h.workflows.attach(meta.id, saved.id);

  assert.deepEqual(commands.workflowInUse(h.ctx, saved.id), [{ sessionId: meta.id, name: 'S' }]);
  assert.deepEqual(commands.workflowInUse(h.ctx, 'other'), []);
});

test('stepVersionsView falls back to the local cache when storage is offline', async () => {
  const h = harness();
  const step = commands.saveStep(h.ctx, { step: content(), published: true });
  commands.saveStep(h.ctx, { step: content({ promptTemplate: 'v2' }), stepId: step.id, published: true });

  const versions = await commands.stepVersionsView(h.ctx, USER, step.id);
  assert.deepEqual(versions.map((s) => s.version), [2, 1], 'newest first');
});

// ---------------------------------------------------------------------------
// startSessionForLines: the coordinator starts a session, on a model it may name
// ---------------------------------------------------------------------------

/** Both CLIs made up, so that what can run does not depend on this machine (sessions.switchProvider.test.ts). */
const CLI_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-cmd-cli-'));
const CLIS = { LINES_CLAUDE_PATH: ['claude', '9.9.9 (Claude Code)'], LINES_CODEX_PATH: ['codex', 'codex-cli 99.0.0'] } as const;
for (const [env, [name, version]] of Object.entries(CLIS)) {
  process.env[env] = path.join(CLI_DIR, name);
  fs.writeFileSync(process.env[env]!, `#!/bin/sh\necho "${version}"\n`, { mode: 0o755 });
}
refreshClaudeCli();
refreshCodexCli();

/** Settings as the user has them, and an OpenAI account or none. */
function startKit({ openai = true, routing = false } = {}) {
  const store = createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-cmd-start-')));
  store.saveSettings({
    newSessionDefaults: { model: 'claude-sonnet-5-6', permissionMode: 'auto' },
    ...(routing ? { smartRouting: { mode: 'auto', rule: 'big work on big models', models: [], efforts: [] } } : {}),
  } as UserUiSettings);
  const auth = { isLoggedIn: () => openai, getStatus: () => ({ loggedIn: openai }) } as unknown as OpenaiAuthManager;
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {}, undefined, undefined, auth);
  sessions.attachWorker({ push: () => {}, close: () => {}, setModel: () => {}, setPermissionMode: () => {} } as unknown as WorkerClient);
  sessions.helper = async () => null;
  const workflows = new WorkflowEngine(store, sessions, () => {}, USER);
  const ctx = { userId: USER, store, sessions, workflows } as unknown as UserContext;
  const start = (over: { model?: string; workflow?: string } = {}) =>
    commands.startSessionForLines(ctx, 'lines', { title: 'New', prompt: 'Do it', cwd: '/tmp', ...over }).session;
  return { sessions, workflows, start };
}

test('a session the coordinator starts is on your default, unless it names a model', () => {
  const h = startKit();
  assert.equal(h.start().model, 'claude-sonnet-5-6');
  assert.equal(h.start({ model: '' }).model, 'claude-sonnet-5-6');
  assert.equal(h.start({ model: 'gpt-6.2-sol' }).model, 'gpt-6.2-sol');
  // As the picker writes it, and one that has been retired since.
  assert.equal(h.start({ model: 'GPT-6.3 Astra' }).model, 'gpt-6.3-astra');
  assert.equal(h.start({ model: 'gpt-6-sol' }).model, 'gpt-6.2-sol');
  assert.equal(h.start({ model: 'claude-opus-5' }).model, 'claude-opus-5-6');
});

test('a model that is unknown or cannot run here is refused before there is a session', () => {
  const none = startKit({ openai: false });
  assert.throws(() => none.start({ model: 'gpt-9-nova' }), /no model "gpt-9-nova"/);
  assert.throws(() => none.start({ model: 'GPT' }), /no model "GPT"/);
  assert.throws(() => none.start({ model: 'gpt-6.2-sol' }), /GPT-6\.2 Sol cannot run here.*No OpenAI account/);
  assert.deepEqual(none.sessions.list(), []);

  const h = startKit();
  const codex = process.env.LINES_CODEX_PATH;
  process.env.LINES_CODEX_PATH = path.join(CLI_DIR, 'not-installed');
  refreshCodexCli();
  try {
    assert.throws(() => h.start({ model: 'gpt-6.2-sol' }), /Codex CLI is not installed/);
    assert.deepEqual(h.sessions.list(), []);
    assert.equal(h.start({ model: 'claude-opus-5-6' }).model, 'claude-opus-5-6');
  } finally {
    process.env.LINES_CODEX_PATH = codex;
    refreshCodexCli();
  }
});

test('a workflow’s steps name their own models: one named beside it is left aside', () => {
  const h = startKit({ openai: false });
  const wf = h.workflows.save({ id: '', name: 'Ship', steps: [content({ model: 'claude-haiku-5-5', permissionMode: 'auto' })] } as WorkflowDef);
  // Not even looked at: this one could not run here.
  assert.equal(h.start({ workflow: wf.id, model: 'gpt-6.2-sol' }).model, 'claude-haiku-5-5');
});

test('routing leaves a named model alone, as one picked by hand', () => {
  const routed = startKit({ routing: true });
  assert.equal(routed.start({ model: 'gpt-6.2-sol' }).routingPaused, true);
  assert.equal(routed.start().routingPaused, undefined);
  // With routing off there is nothing to pause.
  assert.equal(startKit().start({ model: 'gpt-6.2-sol' }).routingPaused, undefined);
});
