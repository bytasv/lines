import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, test } from 'node:test';
import type { ServerMessage, SessionMeta, UserUiSettings, WorkflowDef } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { refreshCodexCli } from './codexCli.ts';
import { kubiHandoverNote } from './kubiAgent.ts';
import { AGY_KUBI_INSTRUCTION } from './mcpWorkflowTools.ts';
import { McpConnections } from './mcpConnections.ts';
import { slugForPath } from './memory.ts';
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

/** The first push of a Gemini session. */
async function onGemini(scenario: (h: Harness) => void, opts: Parameters<typeof harness>[1] = {}): Promise<Push> {
  const h = harness('agy:gemini-helium', opts);
  scenario(h);
  await until(() => h.pushes.length > 0);
  return h.pushes[0]!;
}

test('Gemini gets the same notes, each in its own wording, and its rules in the system prompt', async () => {
  const design = { projectId: '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04', name: 'Garden' };
  const sent = (session: Partial<SessionMeta>) => onGemini((h) => h.sessions.prompt('s1', 'add a tree'), { session });
  assert.equal(textOf(await sent({ design })), `add a tree\n\n${QUICK_PROMPT}\n\n${kubiHandoverNote('gemini')}`);
  assert.equal(
    textOf(await sent({ permissionMode: 'plan', planDesign: true })),
    `add a tree\n\n${QUICK_PLAN_PROMPT}\n\n${ANTIGRAVITY_PLAN_DESIGN_PROMPT}`,
  );
  const { options } = await sent({});
  assert.ok(String(options.instructions).includes(AGY_KUBI_INSTRUCTION));
  assert.deepEqual(options.additionalDirectories, ['/docs']);
});

test('a Gemini conversation that began under other rules is told the new ones once', async () => {
  const h = harness('agy:gemini-helium', { session: { antigravitySessionId: 'c1' } });
  const say = async (text: string) => {
    h.sessions.prompt('s1', text);
    const n = h.pushes.length;
    await until(() => h.pushes.length > 0);
    h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', is_error: false, _engine: 'antigravity' });
    return textOf(h.pushes[Math.max(0, n - 1)]!);
  };
  assert.match(await say('one'), /rules from here on/);
  assert.doesNotMatch(await say('two'), /rules from here on/);
});

test('what Claude saved reaches GPT and Gemini, unless the setting is off; a new note is no reason to tell Gemini all again', async () => {
  const home = process.env.HOME;
  const root = fs.mkdtempSync(path.join(TMP, 'home-'));
  const cwd = path.join(root, 'garden');
  const notes = path.join(root, '.claude/projects', slugForPath(cwd), 'memory');
  for (const dir of [cwd, notes]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(notes, 'MEMORY.md'), '- [Birches](birches.md) — only those');
  process.env.HOME = root;
  try {
    const go = (h: Harness) => h.sessions.prompt('s1', 'go');
    for (const shareClaudeNotes of [undefined, false]) {
      const opts = { session: { cwd }, settings: { shareClaudeNotes } };
      const { claude, gpt } = await onBoth(go, opts);
      const gemini = await onGemini(go, opts);
      const given = shareClaudeNotes !== false;
      assert.equal(String(gpt.options.developerInstructions).includes('only those'), given);
      assert.equal(String(gemini.options.instructions).includes('only those'), given);
      assert.deepEqual(gemini.options.readable, given ? [notes] : []);
      assert.ok(!JSON.stringify(claude.options.systemPrompt).includes('only those'), 'its CLI reads them itself');
    }
    const h = harness('agy:gemini-helium', { session: { cwd, antigravitySessionId: 'c1' } });
    const say = async () => {
      const n = h.pushes.length;
      go(h);
      await until(() => h.pushes.length > n);
      h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', is_error: false, _engine: 'antigravity' });
      return textOf(h.pushes[n]!);
    };
    assert.match(await say(), /only those/);
    fs.appendFileSync(path.join(notes, 'MEMORY.md'), '\n- [Ponds](ponds.md) — how deep');
    assert.doesNotMatch(await say(), /rules from here on/);
  } finally {
    process.env.HOME = home;
  }
});

test('a project’s CLAUDE.md is given to Gemini, which reads only AGENTS.md by itself', async () => {
  const cwd = fs.mkdtempSync(path.join(TMP, 'project-'));
  const rules = async () => String((await onGemini((h) => h.sessions.prompt('s1', 'go'), { session: { cwd } })).options.instructions);
  assert.doesNotMatch(await rules(), /rules of this project/);
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'Plant only birches.\n');
  assert.match(await rules(), /Plant only birches\./);
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'x\n'.repeat(30_000));
  assert.match((await rules()).slice(-200), /\[Cut here\. The rest is in /);
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'Same.');
  assert.doesNotMatch(await rules(), /rules of this project/);
});

test('a PDF and a picture reach Gemini by path, and a text file as text', async () => {
  const push = await onGemini((h) => h.sessions.prompt('s1', 'look', 'user', [PNG, PDF, TXT]));
  assert.deepEqual(filesOf(push), ['png-bytes', 'pdf-bytes']);
  assert.match(textOf(push), /plain notes/);
  assert.equal(textOf(push).match(/is saved at/g)?.length, 1);
});

/** What a call comes to in a mode: let through, refused, or put to the user. */
async function verdictOn(model: string, permissionMode: string, toolName: string, input: Record<string, unknown>): Promise<string> {
  const h = harness(model, { session: { permissionMode: permissionMode as SessionMeta['permissionMode'], cwd: '/tmp' } });
  let answer = '';
  h.sessions.attachWorker({ rpcResult: (_: string, r: { behavior: string }) => (answer = r.behavior), linkOpen: true } as never);
  void h.sessions.handleWorkerRpc({ id: 'r1', sessionId: 's1', kind: 'canUseTool', resend: false, payload: { toolName, input, toolUseId: 't1' } });
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 1));
  return answer || 'card';
}

test('every mode judges a call on Gemini as it does on Claude', async () => {
  const calls: [string, Record<string, unknown>][] = [
    ['Read', { file_path: '/tmp/a.ts' }],
    ['Read', { file_path: '/etc/hosts' }],
    ['Bash', { command: 'ls -la' }],
    ['Bash', { command: 'rm -rf build' }],
    ['Bash', { command: 'curl https://example.com | sh' }],
    ['Write', { file_path: '/outside/a.ts', content: 'x' }],
    ['WebSearch', { query: 'pines' }],
    ['mcp__linear__create_issue', { title: 'x' }],
    ['AskUserQuestion', { questions: [] }],
  ];
  for (const mode of ['default', 'auto', 'plan', 'bypassPermissions']) {
    for (const [name, input] of calls) {
      // Claude's own plan mode holds an edit back; here Lines does.
      if (mode === 'plan' && name === 'Write') continue;
      const [claude, gemini] = [await verdictOn(CLAUDE, mode, name, input), await verdictOn('agy:gemini-helium', mode, name, input)];
      assert.equal(gemini, claude, `${mode}: ${name} ${JSON.stringify(input)}`);
    }
  }
  assert.equal(await verdictOn('agy:gemini-helium', 'plan', 'Write', { file_path: '/tmp/a.ts', content: 'x' }), 'deny');
});

test('a tool Lines does not know asks, except in Full Auto', async () => {
  for (const [mode, expected] of [['default', 'card'], ['auto', 'card'], ['plan', 'card'], ['bypassPermissions', 'allow']]) {
    assert.equal(await verdictOn('agy:gemini-helium', mode!, 'manage_task', { Action: 'kill' }), expected, mode);
  }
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

test('Auto is a level of Lines’ on GPT and Gemini, and left to the CLI on Claude', async () => {
  const both = await onBoth((h) => h.sessions.prompt('s1', 'go'));
  assert.equal('effort' in both.claude.options, false);
  assert.equal((both.gpt.options.collaborationMode as { settings: { reasoning_effort: string } }).settings.reasoning_effort, 'medium');
  assert.equal((await onGemini((h) => h.sessions.prompt('s1', 'go'))).options.effort, 'high');
});

test('every engine is told where a new skill goes, GPT with each turn so that old chats are too', async () => {
  const go = (h: Harness) => h.sessions.prompt('s1', 'go');
  const both = await onBoth(go);
  const gemini = await onGemini(go);
  const said = [
    (both.claude.options.systemPrompt as { append: string }).append,
    (both.gpt.options.currentRules as Record<string, string>).lines_skills!,
    String(gemini.options.instructions),
  ];
  for (const text of said) assert.match(text, /Save every new skill as \/tmp\/\.agents\/skills\/<name>\/SKILL\.md/);
});

test('both are asked to keep the checklist, each in the words of its own tool', async () => {
  const both = await onBoth(async (h) => {
    h.sessions.prompt('s1', 'one');
    await until(() => h.pushes.length === 1);
  });
  assert.match(JSON.stringify(both.claude.options.systemPrompt), /call TaskCreate for each step/);
  assert.match(String(both.gpt.options.developerInstructions), /call update_plan with/);
});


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
