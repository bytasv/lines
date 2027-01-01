import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, test } from 'node:test';
import type { ServerMessage, SessionMeta, UserUiSettings, WorkflowDef } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { COMPRESS_RESPONSES_PROMPT } from './caveman.ts';
import { refreshCodexCli } from './codexCli.ts';
import { kubiHandoverNote } from './kubiAgent.ts';
import { McpConnections } from './mcpConnections.ts';
import type { OpenaiAuthManager } from './openaiAuth.ts';
import { QUICK_PLAN_PROMPT, QUICK_PROMPT } from './quickPrompt.ts';
import { ANTIGRAVITY_PLAN_DESIGN_PROMPT, CODEX_PLAN_DESIGN_PROMPT, PLAN_DESIGN_PROMPT, promptTextOf, SessionManager, VOICE_PROMPT } from './sessions.ts';
import { createStore } from './store.ts';
import { WorkflowEngine } from './workflows.ts';

/**
 * The same gesture on a Claude session and on a GPT session, compared at the
 * push. The two engines take different shapes, so whatever one of them is given
 * and the other is not has to be a decision written down here, never a silent drop.
 *
 * No AuthManager is wired, which keeps the Claude push off the CLI check (see
 * pushTurn). `LINES_CODEX_PATH` is exclusive, so a fake binary covers the other.
 */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-parity-'));
const FAKE_CODEX = path.join(TMP, 'codex');
fs.writeFileSync(FAKE_CODEX, '#!/bin/sh\necho "codex-cli 99.0.0"\n', { mode: 0o755 });
before(() => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  refreshCodexCli();
});

const CLAUDE = 'claude-opus-5-6';
const GPT = 'gpt-6.1-terra';

interface Push {
  message: Record<string, unknown>;
  options: Record<string, unknown>;
}

function harness(model: string, opts: { session?: Partial<SessionMeta>; workflow?: WorkflowDef; settings?: UserUiSettings } = {}) {
  const root = fs.mkdtempSync(path.join(TMP, 'store-'));
  const session = (id: string) => ({ id, name: id, cwd: '/tmp', model, permissionMode: 'default', status: 'idle', createdAt: 1 });
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([{ ...session('s1'), ...opts.session }, session('s2')]));
  fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify([{ path: '/tmp', extraRoots: ['/docs'] }]));
  if (opts.workflow) fs.writeFileSync(path.join(root, 'workflows.json'), JSON.stringify([opts.workflow]));
  const store = createStore(root);
  if (opts.settings) store.saveSettings(opts.settings);
  const broadcast = (_: ServerMessage) => {};
  const sessions = new SessionManager(store, new GuardAllowlist(store), broadcast, undefined, new McpConnections(store), {
    isLoggedIn: () => true,
    getStatus: () => ({ loggedIn: true }),
  } as unknown as OpenaiAuthManager);
  const pushes: Push[] = [];
  sessions.attachWorker({
    push: (_id: string, message: Record<string, unknown>, options: Record<string, unknown>) => pushes.push({ message, options }),
    close: () => {},
    interrupt: () => {},
    linkOpen: true,
    setModel: () => {},
    setPermissionMode: () => {},
  } as never);
  const workflows = new WorkflowEngine(store, sessions, broadcast, 'u1');
  return { sessions, pushes, workflows };
}

type Harness = ReturnType<typeof harness>;

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), 'timed out');
}

/** Run one scenario on both engines and return the push each ended on. */
async function onBoth(
  scenario: (h: Harness) => void | Promise<void>,
  opts: Parameters<typeof harness>[1] = {},
  count = 1,
): Promise<{ claude: Push; gpt: Push }> {
  const run = async (model: string) => {
    const h = harness(model, opts);
    await scenario(h);
    await until(() => h.pushes.length >= count);
    return h.pushes.at(-1)!;
  };
  return { claude: await run(CLAUDE), gpt: await run(GPT) };
}

/** All the text the model is given, whichever shape the push has. */
const textOf = (push: Push) => (typeof push.message.text === 'string' ? push.message.text : promptTextOf(push.message));

/** The attached files the model can reach, as their contents. */
function filesOf(push: Push): string[] {
  if (typeof push.message.text === 'string') {
    const named = [...push.message.text.matchAll(/is saved at (.+)\. Read it from there\./g)].map((m) => m[1]!);
    return [...((push.message.images as string[] | undefined) ?? []), ...named].map((f) => fs.readFileSync(f, 'utf8'));
  }
  const content = (push.message as { message: { content: { source?: { data: string } }[] } }).message.content;
  return content.flatMap((b) => (b.source ? [Buffer.from(b.source.data, 'base64').toString()] : []));
}

const file = (name: string, mediaType: string, body: string) => ({ name, mediaType, data: Buffer.from(body).toString('base64') });
const PNG = file('shot.png', 'image/png', 'png-bytes');
const PDF = file('spec.pdf', 'application/pdf', 'pdf-bytes');
const TXT = file('notes.txt', 'text/plain', 'plain notes');
const SVG = file('icon.svg', 'image/svg+xml', '<svg/>');

test('every kind of attachment reaches the model, none dropped', async () => {
  const both = await onBoth((h) => h.sessions.prompt('s1', 'look', 'user', [PNG, PDF, TXT, SVG]));
  for (const [name, push] of Object.entries(both)) {
    assert.deepEqual(filesOf(push), ['png-bytes', 'pdf-bytes'], name);
    assert.match(textOf(push), /Attached file "notes\.txt":\n```\nplain notes/, name);
    assert.match(textOf(push), /Attached file "icon\.svg":\n```\n<svg\/>/, name);
    assert.match(textOf(push), /look/, name);
  }
});

test('a CAD file is named and never pasted, whatever its type says, and a PDF says what it is called', async () => {
  const files = [file('House plan.dwg', 'image/vnd.dwg', 'AC1032 bytes'), file('site.DXF', 'application/octet-stream', '0\nSECTION'), PDF];
  const both = await onBoth((h) => h.sessions.prompt('s1', 'furnish it', 'user', files));
  for (const [name, push] of Object.entries(both)) {
    assert.deepEqual(filesOf(push), ['pdf-bytes'], name);
    assert.match(textOf(push), /Attached file "House plan\.dwg": a CAD drawing \(DWG, 1 kB\), which cannot be read as text\. mcp__lines__read_plan with `file` "House plan\.dwg" measures it\./, name);
    assert.match(textOf(push), /Attached file "site\.DXF": a CAD drawing \(DXF/, name);
    assert.doesNotMatch(textOf(push), /AC1032|SECTION/, name);
  }
  const { content } = (both.claude.message as { message: { content: { type: string; title?: string }[] } }).message;
  assert.equal(content.find((b) => b.type === 'document')?.title, 'spec.pdf');
});

test('an image survives the queue', async () => {
  const both = await onBoth(
    async (h) => {
      h.sessions.prompt('s1', 'first');
      await until(() => h.pushes.length === 1);
      h.sessions.userPrompt('s1', 'look', [PNG]);
      h.sessions.setStatus('s1', 'idle');
    },
    {},
    2,
  );
  assert.deepEqual(filesOf(both.claude), ['png-bytes']);
  assert.deepEqual(filesOf(both.gpt), ['png-bytes']);
});

test('an image survives Retry', async () => {
  const both = await onBoth(
    async (h) => {
      h.sessions.prompt('s1', 'look', 'user', [PNG]);
      await until(() => h.pushes.length === 1);
      h.sessions.failTurn('s1', 'boom');
      h.sessions.retryTurn('s1');
    },
    {},
    2,
  );
  assert.deepEqual(filesOf(both.claude), ['png-bytes']);
  assert.deepEqual(filesOf(both.gpt), ['png-bytes']);
});

test('an image sent as a workflow’s task reaches its first step', async () => {
  for (const model of [CLAUDE, GPT]) {
    const h = harness(model, {
      session: { workflow: { workflowId: 'wf1', started: false, stepIndex: 0, stepStatuses: ['pending'] } },
      workflow: {
        id: 'wf1',
        name: 'flow',
        steps: [{ name: 'One', promptTemplate: 'do {task}', model, permissionMode: 'default', autoAdvance: false, freshStart: false }],
      },
    });
    assert.equal(h.workflows.startIfPending('s1', 'look', [PNG]), true);
    await until(() => h.pushes.length === 1);
    assert.deepEqual(filesOf(h.pushes[0]!), ['png-bytes'], model);
  }
});

test('the voice, MCP and overlapping-edit notes are the same text', async () => {
  const both = await onBoth((h) => {
    (h.sessions as unknown as { overlapsOwed: Map<string, Map<string, Set<string>>> }).overlapsOwed.set(
      's1',
      new Map([['s2', new Set(['/tmp/a.ts'])]]),
    );
    h.sessions.prompt('s1', 'see https://linear.app/x/issue/ACME-1', 'user', [], [], undefined, undefined, true);
  });
  assert.equal(textOf(both.gpt), textOf(both.claude));
  assert.ok(textOf(both.gpt).includes(VOICE_PROMPT));
  assert.match(textOf(both.gpt), /<lines-mcp-hint>/);
  assert.match(textOf(both.gpt), /also edited `a\.ts`/);
});

test('Design mode’s note rides on both, each in its own engine’s wording', async () => {
  const both = await onBoth((h) => h.sessions.prompt('s1', 'redesign it'), {
    session: { permissionMode: 'plan', planDesign: true },
  });
  assert.equal(textOf(both.claude), `redesign it\n\n${QUICK_PLAN_PROMPT}\n\n${PLAN_DESIGN_PROMPT}`);
  assert.equal(textOf(both.gpt), `redesign it\n\n${QUICK_PLAN_PROMPT}\n\n${CODEX_PLAN_DESIGN_PROMPT}`);
});

test('a session with a design is told on both, with each message, that Kubi work goes to the background', async () => {
  const session = { design: { projectId: '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04', name: 'Garden' } };
  const both = await onBoth((h) => h.sessions.prompt('s1', 'add a tree'), { session });
  assert.equal(textOf(both.claude), `add a tree\n\n${QUICK_PROMPT}\n\n${kubiHandoverNote('claude')}`);
  assert.equal(textOf(both.gpt), `add a tree\n\n${QUICK_PROMPT}\n\n${kubiHandoverNote('gpt')}`);
});

test('Gemini is told neither to use a background agent nor another engine’s plan tools', async () => {
  const sent = async (session: Partial<SessionMeta>) => {
    const h = harness('agy:gemini-helium', { session });
    h.sessions.prompt('s1', 'add a tree');
    await until(() => h.pushes.length > 0);
    return textOf(h.pushes[0]!);
  };
  const design = { projectId: '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04', name: 'Garden' };
  assert.equal(await sent({ design }), `add a tree\n\n${QUICK_PROMPT}`);
  assert.equal(
    await sent({ permissionMode: 'plan', planDesign: true }),
    `add a tree\n\n${QUICK_PLAN_PROMPT}\n\n${ANTIGRAVITY_PLAN_DESIGN_PROMPT}`,
  );
});

test('the project’s other folders ride the push', async () => {
  const both = await onBoth((h) => h.sessions.prompt('s1', 'go'));
  assert.deepEqual(both.claude.options.additionalDirectories, ['/docs']);
  assert.deepEqual(both.gpt.options.additionalDirectories, ['/docs']);
});

test('reasoning effort and the plan effort resolve to the same value', async () => {
  const effortOf = (push: Push) =>
    (push.options.collaborationMode as { settings: { reasoning_effort: string } }).settings.reasoning_effort;
  for (const [permissionMode, expected] of [['default', 'low'], ['plan', 'high']] as const) {
    const both = await onBoth((h) => h.sessions.prompt('s1', 'go'), {
      session: { permissionMode, reasoningEffort: 'low' },
      settings: { planReasoningEffort: 'high' },
    });
    assert.equal(both.claude.options.effort, expected);
    assert.equal(effortOf(both.gpt), expected);
  }
});

test('"Compress responses" gives both the same instruction, and off gives neither', async () => {
  for (const compressResponses of [true, false]) {
    const both = await onBoth((h) => h.sessions.prompt('s1', 'go'), { settings: { compressResponses } });
    const claude = String((both.claude.options.systemPrompt as { append?: string }).append ?? '');
    const gpt = String(both.gpt.options.developerInstructions ?? '');
    assert.equal(claude.includes(COMPRESS_RESPONSES_PROMPT), compressResponses);
    assert.equal(gpt.includes(COMPRESS_RESPONSES_PROMPT), compressResponses);
  }
});

test('a permission mode changed between turns is on the next push', async () => {
  const both = await onBoth(
    async (h) => {
      h.sessions.prompt('s1', 'one');
      await until(() => h.pushes.length === 1);
      h.sessions.setStatus('s1', 'idle');
      h.sessions.setPermissionMode('s1', 'default');
      h.sessions.prompt('s1', 'two');
    },
    { session: { permissionMode: 'bypassPermissions' } },
    2,
  );
  assert.equal(both.claude.options.permissionMode, 'default');
  assert.equal(both.gpt.options.sandboxMode, 'read-only');
  assert.equal(both.gpt.options.approvalPolicy, 'on-request');
});

// Known gaps, kept visible here until they are closed.
test.todo('GPT: images returned by MCP tools are shown, not stored as JSON text (toolResultFor in shared/codex.ts)');
test.todo('GPT: turn/plan/updated is drawn as the turn’s task checklist');
test.todo('GPT: a project’s CLAUDE.md is read; Lines does not configure codex for it (confirm it reads only AGENTS.md)');
test.todo('GPT: a changed "Compress responses" setting reaches a thread that is already running');

test('saved legacy IDs upgrade, explicit versions keep routing and historical prices', async () => {
  const { effectiveModel, estimateSpendUsd, providerForModel } = await import('@lines/shared');
  const modelVersion = 'claude-opus-5-5';
  assert.equal(effectiveModel({ model: modelVersion }), 'claude-opus-5-6');
  assert.equal(effectiveModel({ model: 'claude-opus-5-6', modelVersion }), modelVersion);
  assert.equal(providerForModel('gpt-6.2-astra'), 'openai');
  assert.equal(providerForModel('gpt-6.1-sol'), 'openai');
  assert.equal(estimateSpendUsd('gpt-6.2-astra', { input_tokens: 1000000 }, true), undefined);
  assert.equal(estimateSpendUsd('gpt-5.6-terra', { input_tokens: 1000000 }, true), 2);
  assert.equal(estimateSpendUsd('gpt-5.6-terra', { input_tokens: 1000000 }), 1);
});
