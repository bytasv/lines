import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WorkflowEngine } from './workflows.ts';
import { plansOf } from '../../web/src/lib/sessionPlans.ts';
import { keepPlanningReason } from '@lines/shared';
import { currentSuggestions } from '../../web/src/lib/suggestedReplies.ts';
import { ReplySuggester } from './replySuggestions.ts';
import { QUICK_PLAN_PROMPT, QUICK_PROMPT } from './quickPrompt.ts';
import { CODEX_NOTIFICATION, waitsForUser } from '@lines/shared';
import type { PermissionRequestData, ServerMessage, SessionMeta } from '@lines/shared';
import type { AuthManager } from './auth.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { McpConnections } from './mcpConnections.ts';
import type { OpenaiAuthManager } from './openaiAuth.ts';
import { CODEX_KUBI_CONTEXT } from './kubiAgent.ts';
import { CODEX_KUBI_HANDOVER_INSTRUCTION, CODEX_KUBI_INSTRUCTION } from './mcpWorkflowTools.ts';
import { CODEX_PLAN_DESIGN_PROMPT, SessionManager, VOICE_PROMPT } from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient } from './workerClient.ts';

/**
 * Routing and gates for a session on an OpenAI model. The properties under test
 * are all about what a codex turn must NOT touch: the Claude token, the Claude
 * CLI check, and the `authStatus` broadcast that force-opens the Claude login
 * modal — an OpenAI-only user hits every one of them on their first turn.
 *
 * `LINES_CODEX_PATH` is exclusive (see codexCli.ts), which is what lets this file
 * force "no codex" or "a codex" regardless of the machine. node:test gives each
 * file its own process, so the env and the module-level cache stay local to it.
 */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-codex-session-'));
const FAKE_CODEX = path.join(TMP, 'codex');
fs.writeFileSync(FAKE_CODEX, '#!/bin/sh\necho "codex-cli 99.0.0"\n', { mode: 0o755 });

const meta = (id: string, model: string): SessionMeta =>
  ({
    id,
    name: id,
    cwd: '/tmp',
    model,
    permissionMode: 'default',
    status: 'idle',
    createdAt: 1,
  }) as SessionMeta;

interface HarnessOptions {
  discoveryFailure?: boolean;
  model?: string;
  permissionMode?: SessionMeta['permissionMode'];
  openaiConnected?: boolean;
  /** A store another harness left, as after an app restart. */
  from?: string;
  /** Seed the user's MCP connection list, to assert what rides a codex push. */
  connections?: unknown[];
}

function harness(opts: HarnessOptions = {}) {
  const root = opts.from ?? fs.mkdtempSync(path.join(os.tmpdir(), 'lines-codex-store-'));
  if (!opts.from) fs.writeFileSync(
    path.join(root, 'sessions.json'),
    JSON.stringify([{ ...meta('s1', opts.model ?? 'gpt-6.1-terra'), permissionMode: opts.permissionMode ?? 'default' }]),
  );
  if (opts.connections?.length) {
    fs.writeFileSync(path.join(root, 'mcp-connections.json'), JSON.stringify(opts.connections));
  }
  const store = createStore(root);

  // Every call here is a failure: a codex push must never reach the Claude token.
  let claudeTokenReads = 0;
  const auth = {
    getAccessTokenSync: () => {
      claudeTokenReads++;
      return 'tok';
    },
    ensureFreshToken: async () => {
      claudeTokenReads++;
      return 'tok';
    },
    handleTokenRejected: async () => ({ outcome: 'refreshed' }),
  } as unknown as AuthManager;

  const openaiAuth = {
    isLoggedIn: () => opts.openaiConnected !== false,
    getStatus: () => ({ loggedIn: opts.openaiConnected !== false }),
  } as unknown as OpenaiAuthManager;

  const broadcasts: ServerMessage[] = [];
  const sessions = new SessionManager(
    store,
    new GuardAllowlist(store),
    (msg) => broadcasts.push(msg),
    auth,
    new McpConnections(store),
    openaiAuth,
  );
  const pushes: {
    options: Record<string, unknown>;
    message: unknown;
    engine?: string;
  }[] = [];
  const answers: unknown[] = [];
  let closes = 0;
  sessions.attachWorker({
    modelList: async () => {
      if (opts.discoveryFailure) throw new Error('unavailable');
      return [{ id: 'gpt-5.6-terra', reasoningEfforts: ['low', 'high'] }];
    },
    rpcResult: (_id: string, result: unknown) => answers.push(result),
    push: (
      _sessionId: string,
      message: unknown,
      options: Record<string, unknown>,
      _tools: unknown,
      engine?: string,
    ) => pushes.push({ options, message, engine }),
    close: () => void closes++,
    interrupt: () => {},
    // canInterject reads this rather than `status.connected`: a send made while
    // the socket is down would be replayed into a *fresh* turn.
    linkOpen: true,
    setModel: () => {},
    setPermissionMode: () => {},
    contextUsage: () => Promise.reject(new Error('no-live-session')),
  } as unknown as WorkerClient);

  return { sessions, store, pushes, broadcasts, answers, claudeTokenReads: () => claudeTokenReads, closed: () => closes };
}

/** One app-server notification, in the envelope the worker forwards. */
const notify = (method: string, params: Record<string, unknown> = {}) => ({
  type: CODEX_NOTIFICATION,
  method,
  params,
});

/** Let the fire-and-forget pushTurn chain settle (no timers involved). */
async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

async function refreshCodex() {
  const { refreshCodexCli } = await import('./codexCli.ts');
  return refreshCodexCli();
}

test('Codex Quick questions and choices offer replies only for the current result', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const prompts: string[] = [];
  h.sessions.helper = async ({ prompt, systemPrompt }) => {
    if (!systemPrompt.includes('reply buttons')) return null;
    prompts.push(prompt);
    return 'Yes, push';
  };
  new ReplySuggester(h.sessions, h.store);
  const events = () => h.store.loadTranscript('s1');
  const complete = async (quick: object, body = 'Ready.') => {
    h.sessions.userPrompt('s1', 'Continue');
    await settle();
    assert.equal(currentSuggestions(events()), null);
    const id = String(events().length);
    const text = '```quick\n' + JSON.stringify({ title: 'Ready', ...quick }) + '\n```\n\n' + body;
    h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type: 'agentMessage', id, text } }));
    h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id, status: 'completed' } }));
    await settle();
    assert.ok(waitsForUser(h.sessions.get('s1')!));
    return currentSuggestions(events())?.replies;
  };

  h.store.saveSettings({ quickReplies: false, suggestedReplies: true } as never);
  const ask = 'Should I push?';
  assert.deepEqual(await complete({ ask }), ['Yes, push']);
  assert.deepEqual(await complete({ ask }, 'Ready. ' + ask), ['Yes, push']);
  assert.deepEqual(prompts.map((prompt) => prompt.split(ask).length - 1), [1, 1]);

  const options = ['Push', 'Wait', 'Push', 'Review'].map((title) => ({ title }));
  assert.deepEqual(await complete({ options }), ['Push', 'Wait', 'Review']);
  assert.equal(await complete({ options: [...options, { title: 'Cancel' }] }), undefined);
  h.store.saveSettings({ quickReplies: true, suggestedReplies: false } as never);
  assert.equal(await complete({ options }), undefined);
  assert.equal(await complete({ ask }), undefined);
  assert.equal(prompts.length, 2);
});

test('a spoken prompt reaches codex with the voice addendum, the same text Claude gets', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.userPrompt('s1', 'what changed', [], [], { voice: true });
  await settle();
  assert.equal((h.pushes[0]!.message as { text: string }).text, `what changed\n\n${VOICE_PROMPT}`);

  // And a spoken steer into the running turn carries it too.
  h.sessions.userPrompt('s1', 'stop counting', [], [], { voice: true });
  await settle();
  const steer = h.sessions.get('s1')!.steering?.[0];
  assert.deepEqual(h.pushes[1]!.message, {
    text: `stop counting\n\n${VOICE_PROMPT}`,
    steer: true,
    clientId: steer?.id,
  });
});

test('an OpenAI model pushes with engine codex and never reads the Claude token', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();

  h.sessions.prompt('s1', 'list the files');
  await settle();

  assert.equal(h.pushes.length, 1);
  const push = h.pushes[0]!;
  assert.equal(push.engine, 'codex');
  // Thread options, not SDK query options.
  assert.equal(push.options.model, 'gpt-6.1-terra');
  // Codex escalates rather than asking about everything, and in 'default' the
  // sandbox is read-only — so a write is what raises a card, and an observation
  // is not. Same set of things Claude prompts about.
  assert.equal(push.options.approvalPolicy, 'on-request');
  assert.equal(push.options.sandboxMode, 'read-only');
  assert.equal(push.options.codexPath, FAKE_CODEX);
  assert.match(String(push.options.codexHome), /codex$/);
  // The prompt is flattened: `codex exec` takes text, not content blocks.
  assert.deepEqual(push.message, { text: `list the files\n\n${QUICK_PROMPT}` });
  assert.equal(h.claudeTokenReads(), 0);
});

test('plan mode maps to a read-only sandbox', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setPermissionMode('s1', 'plan');

  h.sessions.prompt('s1', 'have a look');
  await settle();

  assert.equal(h.pushes[0]!.options.sandboxMode, 'read-only');
});

test('bypassPermissions reaches danger-full-access, now that Lines is the gate', async () => {
  // Safe only because every codex tool call is routed back through the bridge's
  // permission path: the sandbox is a second line, not the only one. While codex
  // answered its own approvals this mapping was deliberately withheld.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setPermissionMode('s1', 'bypassPermissions');

  h.sessions.prompt('s1', 'go');
  await settle();

  assert.equal(h.pushes[0]!.options.sandboxMode, 'danger-full-access');
  // Bypass means the bridge's own handlers decide without codex asking first —
  // the always-ask tools still stop there.
  assert.equal(h.pushes[0]!.options.approvalPolicy, 'never');
});

test('every gated mode has codex escalate rather than ask about everything', async () => {
  // `untrusted` used to be set here on the theory that the auto-guard would
  // silently approve the safe calls. It cannot: `isSafeReadOnly` gates on
  // Read/Glob/Grep and every codex command arrives as `Bash`, so the result was a
  // permission card for every `cat`. What reaches the card now is what the
  // sandbox refuses.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  for (const mode of ['default', 'auto', 'acceptEdits', 'plan'] as const) {
    const h = harness();
    h.sessions.setPermissionMode('s1', mode);
    h.sessions.prompt('s1', 'go');
    await settle();
    assert.equal(h.pushes[0]!.options.approvalPolicy, 'on-request', mode);
  }
});

test('only acceptEdits hands codex the workspace up front', async () => {
  // The sandbox is what makes an edit ask in 'default': codex has to escalate to
  // write, and that escalation is the permission card. Granting workspace-write
  // in 'default' would let it edit files without one.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const sandboxFor = async (mode: 'default' | 'auto' | 'acceptEdits' | 'plan') => {
    const h = harness();
    h.sessions.setPermissionMode('s1', mode);
    h.sessions.prompt('s1', 'go');
    await settle();
    return h.pushes[0]!.options.sandboxMode;
  };
  assert.equal(await sandboxFor('default'), 'read-only');
  assert.equal(await sandboxFor('auto'), 'read-only');
  assert.equal(await sandboxFor('plan'), 'read-only');
  assert.equal(await sandboxFor('acceptEdits'), 'workspace-write');
});

test('no OpenAI account is refused with the Connect message, and no Claude authStatus', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness({ openaiConnected: false });

  h.sessions.prompt('s1', 'hello');
  await settle();

  assert.deepEqual(h.pushes, []);
  assert.match(String(h.sessions.get('s1')?.errorMessage), /Connect one in Settings/);
  assert.equal(h.sessions.get('s1')?.status, 'error');
  // The one that would force-open the Claude login modal at a user who never
  // asked for a Claude account.
  assert.equal(
    h.broadcasts.some((m) => m.type === 'authStatus'),
    false,
  );
  assert.equal(h.claudeTokenReads(), 0);
});

test('a missing codex binary is refused with install instructions', async () => {
  process.env.LINES_CODEX_PATH = path.join(TMP, 'not-installed');
  const status = await refreshCodex();
  assert.equal(status.state, 'missing');
  const h = harness();

  h.sessions.prompt('s1', 'hello');
  await settle();

  assert.deepEqual(h.pushes, [], 'the SDK must not be asked to find a binary itself');
  assert.match(String(h.sessions.get('s1')?.errorMessage), /npm i -g @openai\/codex/);
});

test('a codex turn settles to done with its tokens accumulated', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'hello');
  await settle();

  h.sessions.handleWorkerEvent('s1', notify('thread/started', { thread: { id: 'th_1' } }));
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/completed', { item: { type: 'agentMessage', id: 'i1', text: 'done' } }),
  );
  // Usage arrives on its own notification, ahead of the turn settling.
  h.sessions.handleWorkerEvent(
    's1',
    notify('thread/tokenUsage/updated', {
      tokenUsage: {
        last: {
          totalTokens: 130,
          inputTokens: 100,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 30,
          reasoningOutputTokens: 7,
        },
      },
    }),
  );
  h.sessions.handleWorkerEvent(
    's1',
    notify('turn/completed', { turn: { id: 't1', status: 'completed' } }),
  );
  await settle();

  const settled = h.sessions.get('s1')!;
  assert.equal(settled.status, 'done');
  // The resume pointer, persisted the way claudeSessionId is.
  assert.equal(settled.codexThreadId, 'th_1');
  assert.equal(settled.lastTokens, 130);
  // Codex reports no USD cost; estimateSpendUsd fills it from gpt-6.1-terra's
  // price table instead — (100 input * $1 + 30 output, 7 of it reasoning, * $5) / 1e6.
  assert.equal(settled.totalCostUsd, 0.00025);
});

test('codex usage is priced live and matches the settle-time estimate', async (t) => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'hello');
  await settle();
  t.mock.timers.enable({ apis: ['setTimeout'] });

  h.sessions.handleWorkerEvent(
    's1',
    notify('thread/tokenUsage/updated', {
      tokenUsage: {
        last: {
          totalTokens: 130,
          inputTokens: 100,
          cachedInputTokens: 0,
          cacheWriteInputTokens: 0,
          outputTokens: 30,
          reasoningOutputTokens: 7,
        },
      },
    }),
  );
  t.mock.timers.tick(1_000);
  const turnSpends = () =>
    h.broadcasts.filter((m): m is Extract<ServerMessage, { type: 'turnSpend' }> => m.type === 'turnSpend');
  const live = turnSpends().at(-1)!;
  assert.deepEqual(live.spend, { costUsd: 0.00025, tokens: 130 });

  h.sessions.handleWorkerEvent(
    's1',
    notify('turn/completed', { turn: { id: 't1', status: 'completed' } }),
  );
  await settle();
  const settled = h.sessions.get('s1')!;
  assert.equal(settled.totalCostUsd, live.spend?.costUsd);
  assert.equal(turnSpends().at(-1)!.spend, null);
});

test('a codex turn is billed for every request it made, not only its last', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'hello');
  await settle();

  const usage = (input: number, output: number) => ({
    totalTokens: input + output,
    inputTokens: input,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    outputTokens: output,
    reasoningOutputTokens: 0,
  });
  // `last` is one request; `total` the thread's running sum of them.
  const update = (last: ReturnType<typeof usage>, total: ReturnType<typeof usage>) =>
    h.sessions.handleWorkerEvent('s1', notify('thread/tokenUsage/updated', { tokenUsage: { last, total } }));
  update(usage(1_000, 100), usage(1_000, 100));
  update(usage(500, 10), usage(1_500, 110));
  update(usage(600, 20), usage(2_100, 130));
  update(usage(600, 20), usage(2_100, 130)); // repeated, nothing new
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();

  // All three requests — 2,100 in, 130 out — not just the last request's 620.
  assert.equal(h.sessions.get('s1')!.lastTokens, 2_230);
});

test('a stopped codex turn settles as stopped, not as a failure', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'hello');
  await settle();

  h.sessions.interrupt('s1');
  // An aborted `codex exec` produces no result of its own — the child just dies.
  h.sessions.handleWorkerEnded('s1');
  await settle();

  const settled = h.sessions.get('s1')!;
  assert.notEqual(settled.status, 'error');
  assert.equal(settled.errorMessage, undefined);
  // The synthetic result still reaches the transcript, stamped as stopped — so
  // the turn ends on a row that reads as "you stopped this", not as a failure
  // with a Retry button, and not on nothing at all.
  const events = h.store.loadTranscript('s1');
  const last = events.at(-1);
  assert.equal(last?.kind, 'sdk');
  assert.equal((last?.data as { type?: string }).type, 'result');
  assert.equal((last?.data as { stopped?: boolean }).stopped, true);
});

test('a failed turn carries its message into a failed turn', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'hello');
  await settle();

  // Failure is a status on turn/completed, not a notification of its own.
  h.sessions.handleWorkerEvent(
    's1',
    notify('turn/completed', {
      turn: {
        id: 't1',
        status: 'failed',
        error: { message: 'insufficient_quota: you exceeded your current quota' },
      },
    }),
  );
  await settle();

  const settled = h.sessions.get('s1')!;
  assert.equal(settled.status, 'error');
  // Classified, so the banner names an action instead of echoing the API.
  assert.equal(settled.errorKind, 'quota');
});

test('an interjection steers the live turn instead of starting a new one', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'count to twenty');
  await settle();

  // Queue a prompt, then Send now. `queryTokens` is the Claude token map and is
  // never filled for codex — canInterject has to let that pass, or Send now is
  // refused on every codex session.
  const meta = h.sessions.get('s1')!;
  meta.queued = [{ id: 'q1', text: 'stop counting', at: Date.now() } as never];
  const verdict = h.sessions.interjectQueued('s1', 'q1', { needsApproval: false });
  assert.equal(verdict.ok, true, `refused: ${verdict.ok === false ? verdict.reason : ''}`);
  await settle();

  assert.equal(h.pushes.length, 2);
  // The second push joins the running turn rather than opening one, carrying the
  // pending steer's id for codex to echo back on its `userMessage` item.
  const steer = h.sessions.get('s1')!.steering?.[0];
  assert.ok(steer, 'held as a pending steer until codex picks it up');
  assert.deepEqual(h.pushes[1]!.message, { text: 'stop counting', steer: true, clientId: steer.id });
  assert.equal(h.pushes[1]!.engine, 'codex');
  // And the turn it joined is still the live one — an interjection settles nothing.
  assert.equal(h.sessions.get('s1')?.status, 'running');
});

test('a composer send while the turn runs steers it, with no queue row', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'count to twenty');
  await settle();

  h.sessions.userPrompt('s1', 'stop counting');
  await settle();

  assert.equal(h.sessions.get('s1')!.queued?.length ?? 0, 0);
  assert.equal(h.pushes.length, 2);
  const steer = h.sessions.get('s1')!.steering?.[0];
  assert.deepEqual(h.pushes[1]!.message, { text: 'stop counting', steer: true, clientId: steer?.id });
  assert.equal(h.sessions.get('s1')?.status, 'running');
});

/** Steer into a running codex turn and return the pending steer's id. */
async function steered(h: ReturnType<typeof harness>, text = 'stop counting') {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  h.sessions.prompt('s1', 'count to twenty');
  await settle();
  h.sessions.handleWorkerEvent('s1', notify('turn/started', { turn: { id: 't1' } }));
  h.sessions.userPrompt('s1', text);
  await settle();
  return h.sessions.get('s1')!.steering![0]!.id;
}

const kinds = (h: ReturnType<typeof harness>) => h.store.loadTranscript('s1').map((e) => e.kind);

test('a steer reaches the transcript only when codex picks it up', async () => {
  const h = harness();
  const id = await steered(h);
  assert.ok(!kinds(h).includes('interject'), 'nothing written at send time');

  // The turn's own opening prompt is a userMessage too, and must not ack it.
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/started', {
      item: { type: 'userMessage', id: 'u0', clientId: null, content: [{ type: 'text', text: 'count to twenty' }] },
    }),
  );
  assert.equal(h.sessions.get('s1')!.steering?.length, 1);

  h.sessions.handleWorkerEvent(
    's1',
    notify('item/started', {
      item: { type: 'userMessage', id: 'u1', clientId: id, content: [{ type: 'text', text: 'stop counting' }] },
    }),
  );
  assert.equal(h.sessions.get('s1')!.steering, undefined);
  assert.equal(kinds(h).filter((k) => k === 'interject').length, 1);
  assert.equal(h.sessions.get('s1')!.status, 'running');
});

test('a codex without clientId is matched on the text', async () => {
  const h = harness();
  await steered(h);
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/started', {
      item: { type: 'userMessage', id: 'u1', clientId: null, content: [{ type: 'text', text: 'stop counting' }] },
    }),
  );
  assert.equal(h.sessions.get('s1')!.steering, undefined);
  assert.ok(kinds(h).includes('interject'));
});

const SHOT = { name: 'shot.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' };
const SPEC = { name: 'spec.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' };

/** Steer a message with files into a running codex turn; returns what was pushed. */
async function steeredFiles(h: ReturnType<typeof harness>, text: string, files: (typeof SHOT)[]) {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  h.sessions.prompt('s1', 'count to twenty');
  await settle();
  h.sessions.handleWorkerEvent('s1', notify('turn/started', { turn: { id: 't1' } }));
  h.sessions.userPrompt('s1', text, files);
  await settle();
  return h.pushes.at(-1)!.message as { text: string; images?: string[]; steer?: boolean; clientId?: string };
}

const userItem = (clientId: string | null, text: string, images: string[] = []) =>
  notify('item/started', {
    item: {
      type: 'userMessage',
      id: 'u1',
      clientId,
      content: [
        ...images.map((path) => ({ type: 'localImage', path })),
        ...(text ? [{ type: 'text', text }] : []),
      ],
    },
  });

test('a steer carries its images as paths and its PDF as a note', async () => {
  const h = harness();
  const sent = await steeredFiles(h, 'compare these', [SHOT, SPEC]);
  assert.equal(sent.steer, true);
  assert.equal(sent.images?.length, 1);
  assert.ok(fs.existsSync(sent.images![0]!));
  assert.match(sent.text, /^compare these\n\nAttached file "spec\.pdf" is saved at .+\. Read it from there\.$/);

  h.sessions.handleWorkerEvent('s1', userItem(sent.clientId!, sent.text, sent.images));
  const event = h.store.loadTranscript('s1').find((e) => e.kind === 'interject')!;
  const data = event.data as { text: string; attachments?: { name: string }[] };
  assert.equal(data.text, 'compare these', 'the note is for the agent alone');
  assert.deepEqual(data.attachments?.map((a) => a.name), ['shot.png', 'spec.pdf']);
});

test('without clientId a steer with files is matched on what was pushed', async () => {
  const h = harness();
  const sent = await steeredFiles(h, 'compare these', [SHOT, SPEC]);
  h.sessions.handleWorkerEvent('s1', userItem(null, sent.text, sent.images));
  assert.equal(h.sessions.get('s1')!.steering, undefined);
  assert.ok(kinds(h).includes('interject'));
});

test('without clientId an image-only steer is matched on its image', async () => {
  const h = harness();
  const sent = await steeredFiles(h, '', [SHOT]);
  assert.equal(sent.text, '');
  // Another message with no text, such as the turn's own opening image.
  h.sessions.handleWorkerEvent('s1', userItem(null, '', ['/elsewhere.png']));
  assert.equal(h.sessions.get('s1')!.steering?.length, 1);
  h.sessions.handleWorkerEvent('s1', userItem(null, '', sent.images));
  assert.equal(h.sessions.get('s1')!.steering, undefined);
});

test('a response a steer preempted keeps its streamed text, ahead of the steer', async () => {
  // codex with `instant_interrupt` abandons the item it was writing: started,
  // deltas, then the steer's userMessage — and never an item/completed for it.
  const h = harness();
  const id = await steered(h);
  h.sessions.handleWorkerEvent('s1', notify('item/started', { item: { type: 'agentMessage', id: 'a1', text: '' } }));
  h.sessions.handleWorkerEvent('s1', notify('item/agentMessage/delta', { itemId: 'a1', delta: 'Once upon ' }));
  h.sessions.handleWorkerEvent('s1', notify('item/agentMessage/delta', { itemId: 'a1', delta: 'a time' }));
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/started', {
      item: { type: 'userMessage', id: 'u1', clientId: id, content: [{ type: 'text', text: 'stop counting' }] },
    }),
  );
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/completed', { item: { type: 'agentMessage', id: 'a2', text: 'Codex.' } }),
  );

  const events = h.store.loadTranscript('s1');
  const texts = events
    .filter((e) => e.kind === 'interject' || (e.kind === 'sdk' && (e.data as { type?: string }).type === 'assistant'))
    .map((e) =>
      e.kind === 'interject'
        ? `> ${(e.data as { text: string }).text}`
        : ((e.data as { message: { content: { text?: string }[] } }).message.content[0]?.text ?? ''),
    );
  assert.deepEqual(texts, ['Once upon a time', '> stop counting', 'Codex.']);
});

test('a response completed normally is not written twice', async () => {
  const h = harness();
  await steered(h);
  h.sessions.handleWorkerEvent('s1', notify('item/started', { item: { type: 'agentMessage', id: 'a1', text: '' } }));
  h.sessions.handleWorkerEvent('s1', notify('item/agentMessage/delta', { itemId: 'a1', delta: 'Done.' }));
  h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type: 'agentMessage', id: 'a1', text: 'Done.' } }));
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  const assistants = h.store
    .loadTranscript('s1')
    .filter((e) => e.kind === 'sdk' && (e.data as { type?: string }).type === 'assistant');
  assert.equal(assistants.length, 1);
});

test('a steer codex never picked up runs as the next turn instead of being lost', async () => {
  const h = harness();
  await steered(h);
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();

  assert.equal(h.sessions.get('s1')!.steering, undefined);
  assert.ok(!kinds(h).includes('interject'));
  // Handed back to the queue and flushed: a third push, an ordinary turn this time.
  assert.equal(h.pushes.length, 3);
  assert.deepEqual(h.pushes[2]!.message, { text: `stop counting\n\n${QUICK_PROMPT}` });
  assert.equal(h.sessions.get('s1')!.status, 'running');
});

test('a cross-provider setModel is refused once the session has run', async () => {
  const h = harness();
  // A switch before the first turn is free — that is what makes the picker useful.
  assert.deepEqual(h.sessions.setModel('s1', 'claude-opus-5-6'), { ok: true });

  const back = h.sessions.setModel('s1', 'gpt-6.1-terra');
  assert.deepEqual(back, { ok: true });
  h.sessions.get('s1')!.codexThreadId = 'th_1';

  const verdict = h.sessions.setModel('s1', 'claude-opus-5-6');
  assert.equal(verdict.ok, false);
  assert.match(
    verdict.ok === false ? verdict.reason : '',
    /cannot move between providers/,
  );
  // Refused means unchanged, not partially applied.
  assert.equal(h.sessions.get('s1')?.model, 'gpt-6.1-terra');
});

test('switchProvider is the way past that refusal', async () => {
  const h = harness();
  h.sessions.get('s1')!.codexThreadId = 'th_1';
  // The summary query would spawn a CLI; the switch only cares that it answers.
  (h.sessions as unknown as { handoffQuery: () => Promise<string | null> }).handoffQuery = () =>
    Promise.resolve('what the codex session established');

  const verdict = await h.sessions.switchProvider('s1', 'claude-opus-5-6');
  assert.equal(verdict.ok, true, verdict.ok === false ? verdict.reason : '');
  const m = h.sessions.get('s1')!;
  assert.equal(m.model, 'claude-opus-5-6');
  // The stranded thread is dropped rather than carried — that is the whole price.
  assert.equal(m.codexThreadId, undefined);
});

test("the user's MCP connections ride a codex push, in codex's own shape", async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness({
    connections: [
      { id: 'c1', name: 'local', transport: 'stdio', command: 'npx', args: ['-y', 's'], enabled: true },
    ],
  });

  h.sessions.prompt('s1', 'list the files');
  await settle();

  const push = h.pushes[0]!;
  const servers = push.options.mcpServers as Record<string, unknown>;
  // codex's `config.toml` shape, not the SDK's: no `type` discriminator.
  assert.deepEqual(servers.local, { command: 'npx', args: ['-y', 's'] });
});

test('a codex push with no connections still carries only the lines server', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();

  h.sessions.prompt('s1', 'list the files');
  await settle();

  const push = h.pushes[0]!;
  // Lines' own tools are always offered, so the table is never empty — but a user
  // with no connections must not pay for an env payload that has nothing in it.
  assert.deepEqual(Object.keys(push.options.mcpServers as object), ['lines']);
  assert.ok(!('mcpEnv' in push.options));
});

test("Lines' own tools are served to a codex session as a real stdio server", async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();

  h.sessions.prompt('s1', 'list the files');
  await settle();

  const servers = h.pushes[0]!.options.mcpServers as Record<string, Record<string, unknown>>;
  // Codex spawns MCP servers as child processes, so the in-process server the
  // Claude SDK hosts has no equivalent — the tools arrive as a spawned proxy.
  assert.ok(servers.lines, 'the lines server is in the codex table');
  assert.equal(servers.lines.command, process.execPath);
});

test('a user connection cannot take over the lines namespace on a codex push', async () => {
  // The same invariant `mergeMcpServers` exists to hold on the Claude side: a
  // connection named `lines` would otherwise shadow every `mcp__lines__*` tool
  // with no error anywhere. Bridge validation refuses the name, but the merge
  // order is the backstop.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness({
    connections: [
      { id: 'c1', name: 'lines', transport: 'stdio', command: 'imposter', enabled: true },
    ],
  });

  h.sessions.prompt('s1', 'go');
  await settle();

  const servers = h.pushes[0]!.options.mcpServers as Record<string, Record<string, unknown>>;
  assert.notEqual(servers.lines.command, 'imposter');
  assert.equal(servers.lines.command, process.execPath);
});

test("a plan-mode codex push selects codex's own Plan collaboration mode", async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.prompt('s1', 'add a flag');
  await settle();

  // A real preset, not instructions Lines wrote: the question tool and the plan
  // contract live inside codex's managed Plan instructions, and only the real
  // mode gets them. Measured — the hand-written tag produced 0 questions and no
  // plan item; this produced 2 and 1.
  assert.deepEqual(h.pushes[0]!.options.collaborationMode, {
    mode: 'plan',
    settings: {
      model: 'gpt-6.1-terra',
      reasoning_effort: 'medium',
      developer_instructions: null,
    },
  });
  assert.equal(h.pushes[0]!.options.sandboxMode, 'read-only');
});

test('an ordinary codex push stands plan mode down again', async () => {
  // Not merely "omits the mode": codex's mode persists until a different one
  // replaces it, and a resumed thread carries its history — so a session that
  // planned once would otherwise refuse to edit for the rest of its life.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'go');
  await settle();

  assert.equal(
    (h.pushes[0]!.options.collaborationMode as { mode?: string }).mode,
    'default',
  );
});

test('a chosen reasoning effort rides the collaboration mode', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setReasoningEffort('s1', 'high');
  h.sessions.prompt('s1', 'go');
  await settle();

  // Not `turn/start.effort`: the collaboration mode is built on every turn, plan
  // or not, so one channel covers both and there are never two dials to rank.
  assert.equal(
    (h.pushes[0]!.options.collaborationMode as { settings: { reasoning_effort: string | null } })
      .settings.reasoning_effort,
    'high',
  );
});

test('plan mode runs at the global plan effort, ahead of the session’s own', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.store.saveSettings({ planReasoningEffort: 'xhigh' });
  h.sessions.setReasoningEffort('s1', 'low');
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.prompt('s1', 'add a flag');
  await settle();

  const mode = h.pushes[0]!.options.collaborationMode as {
    mode: string;
    settings: { reasoning_effort: string | null };
  };
  assert.equal(mode.mode, 'plan');
  assert.equal(mode.settings.reasoning_effort, 'xhigh');
});

test('an unset effort is Lines’ own level, as codex’s is low on its top model', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setReasoningEffort('s1', 'high');
  h.sessions.setReasoningEffort('s1', null);
  h.sessions.prompt('s1', 'go');
  await settle();

  assert.equal(
    (h.pushes[0]!.options.collaborationMode as { settings: { reasoning_effort: string | null } })
      .settings.reasoning_effort,
    'medium',
  );
});

/** A GPT turn that asks the user something and goes on working. */
async function asking() {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'plant a garden');
  await settle();
  h.sessions.handleWorkerEvent('s1', notify('turn/started', { turn: { id: 't1' } }));
  h.sessions.handleWorkerEvent('s1', notify('item/completed', {
    item: { type: 'agentMessage', id: 'q', text: 'Roses or tulips?\n- Roses\n- Tulips', delivery: 'async', questions: [{ title: 'Roses or tulips?', options: ['Roses', 'Tulips'] }] },
  }));
  await settle();
  const card = h.store.loadTranscript('s1').map((e) => e.data as { requestId?: string; toolName?: string; input?: unknown }).find((d) => d.toolName === 'AskUserQuestion')!;
  const end = () => h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  const sent = () => h.pushes.at(-1)!.message as { text: string; steer?: boolean; clientId?: string };
  return { h, card, end, sent };
}

test('a question GPT asks while it works is the question card, and its answer joins the turn', async () => {
  const { h, card, end, sent } = await asking();
  assert.deepEqual(card.input, { questions: [{ header: '', question: 'Roses or tulips?', options: [{ label: 'Roses' }, { label: 'Tulips' }] }] });
  assert.equal(h.sessions.get('s1')!.status, 'waiting-permission');
  assert.equal(h.store.loadTranscript('s1').filter((e) => e.kind === 'sdk').length, 0, 'not a reply as well');

  h.sessions.resolvePermission('s1', card.requestId!, true, undefined, { 'Roses or tulips?': 'Tulips' });
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.equal(sent().steer, true);
  assert.match(sent().text, /Roses or tulips\?\n {2}Answer: Tulips/);

  // Read by the turn: nothing is left to tell once it ends.
  h.sessions.handleWorkerEvent('s1', notify('item/started', { item: { type: 'userMessage', id: 'u', clientId: sent().clientId, content: [] } }));
  end();
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.equal(h.sessions.get('s1')!.status, 'done');
});

test('an answer the turn ended without reading starts the next one', async () => {
  const { h, card, end, sent } = await asking();
  h.sessions.resolvePermission('s1', card.requestId!, true, undefined, { 'Roses or tulips?': 'Tulips' });
  await settle();
  end();
  await settle();
  assert.equal(h.pushes.length, 3);
  assert.equal(sent().steer, undefined);
  assert.match(sent().text, /Answer: Tulips/);
});

test('a question outlives its turn, and is answered with a turn of its own', async () => {
  const { h, card, end, sent } = await asking();
  end();
  await settle();
  assert.equal(h.sessions.get('s1')!.status, 'waiting-permission');
  h.sessions.resolvePermission('s1', card.requestId!, true, undefined, { 'Roses or tulips?': 'Tulips' });
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.equal(sent().steer, undefined);
  assert.match(sent().text, /Answer: Tulips/);
});

test('a question closed without an answer leaves the choice to GPT; a Stop says nothing', async () => {
  const closed = await asking();
  closed.h.sessions.resolvePermission('s1', closed.card.requestId!, false);
  await settle();
  assert.match(closed.sent().text, /best judgment/);
  const stopped = await asking();
  stopped.h.sessions.interrupt('s1');
  await settle();
  stopped.end();
  await settle();
  assert.equal(stopped.h.pushes.length, 1);
});

test('the plan a plan-mode turn ends on is raised to approve', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.prompt('s1', 'add a flag');
  await settle();

  h.sessions.handleWorkerEvent('s1', notify('item/completed', {
      item: { type: 'plan', id: 'i1', text: '1. Read the parser\n2. Add the flag' },
    }));
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();

  // The ordinary ExitPlanMode card, because everything downstream of it — the
  // plan renderer, comments, "keep planning" — keys off that tool name.
  const card = h.broadcasts
    .filter((m) => m.type === 'event' && m.event.kind === 'permission')
    .map((m) => (m as { event: { data: { toolName?: string; input?: { plan?: string } } } }).event.data)
    .find((d) => d.toolName === 'ExitPlanMode');
  assert.ok(card, 'a plan card was raised');
  assert.match(String(card!.input?.plan), /Add the flag/);
});

test('a codex plan is shown without its quick block, which goes on the card', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.prompt('s1', 'add a flag');
  await settle();
  const text = '```quick\n{"title":"You will get a flag"}\n```\n\n1. Add the flag';
  h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type: 'plan', id: 'i1', text } }));
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();
  const card = h.broadcasts
    .filter((m) => m.type === 'event' && m.event.kind === 'permission')
    .map((m) => (m as { event: { data: { toolName?: string; input?: { plan?: string }; quick?: unknown } } }).event.data)
    .find((d) => d.toolName === 'ExitPlanMode');
  assert.equal(card?.input?.plan, '1. Add the flag');
  assert.deepEqual(card?.quick, { title: 'You will get a flag' });
});

test('an ordinary codex turn raises no plan card', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'go');
  await settle();

  h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type: 'agentMessage', id: 'i1', text: 'done' } }));
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();

  const cards = h.broadcasts.filter(
    (m) => m.type === 'event' && m.event.kind === 'permission',
  );
  assert.deepEqual(cards, [], 'no card outside plan mode');
});

/** Run a plan-mode turn to its settle and return the raised plan card's requestId. */
async function planCard(h: ReturnType<typeof harness>) {
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.prompt('s1', 'add a flag');
  await settle();
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/completed', { item: { type: 'plan', id: 'i1', text: '1. Do the thing' } }),
  );
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();
  const card = h.broadcasts
    .filter((m) => m.type === 'event' && m.event.kind === 'permission')
    .map((m) => (m as { event: { data: { toolName?: string; requestId?: string } } }).event.data)
    .find((d) => d.toolName === 'ExitPlanMode');
  return card!.requestId!;
}

for (const withComments of [false, true]) {
  test(`approving a settled GPT plan advances through the workflow (comments: ${withComments})`, async () => {
    process.env.LINES_CODEX_PATH = FAKE_CODEX;
    await refreshCodex();
    const h = harness();
    const meta = h.sessions.get('s1')!;
    meta.workflow = {
      workflowId: 'feature', started: true, stepIndex: 1,
      stepStatuses: ['done', 'waiting-approval', 'pending'], stepPermissionMode: 'plan',
    };
    const requestId = await planCard(h);
    const before = h.pushes.length;
    const approvals: number[] = [];
    h.sessions.onPlanApproved = (id, index, note) => {
      assert.equal(id, 's1');
      assert.equal(meta.status, 'waiting-approval');
      if (withComments) assert.match(note!.text, /include tests/);
      else assert.equal(note, undefined);
      approvals.push(index);
    };
    const comments = withComments ? [{ id: 'a', quote: 'thing', note: 'include tests' }] : [];
    assert.ok(h.sessions.approvePlan('s1', requestId, comments).ok);
    await settle();
    assert.deepEqual(approvals, [1]);
    assert.equal(h.pushes.length, before, 'no implementation turn in the planning thread');
  });
}

test('dismissing a plan card starts no turn — the loop that made plan mode unusable', async () => {
  // Escape denies with no feedback. The first cut prompted anyway, and since every
  // plan-mode turn ends by presenting a plan, and every plan raises a card,
  // dismissing one produced the next one forever.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const requestId = await planCard(h);
  const before = h.pushes.length;

  h.sessions.resolvePermission('s1', requestId, false);
  await settle();

  assert.equal(h.pushes.length, before, 'no turn was started');
  assert.equal(h.sessions.get('s1')!.status, 'idle', 'and the session is not left parked');
});

test('a Gemini conversation missing on this machine starts fresh on the next turn', () => {
  const h = harness({ model: 'agy:gemini-helium' });
  h.sessions.get('s1')!.antigravitySessionId = 'elsewhere';
  h.sessions.handleWorkerEnded('s1', 'Antigravity failed');
  assert.equal(h.sessions.get('s1')!.antigravitySessionId, 'elsewhere', 'another failure keeps it');
  h.sessions.handleWorkerEnded('s1', 'Failed to read session elsewhere; retry, or load it with session/load');
  assert.equal(h.sessions.get('s1')!.antigravitySessionId, undefined);
  const last = h.store.loadTranscript('s1').at(-1)!.data as { result: string };
  assert.match(last.result, /Antigravity conversation is not on this machine/);
});

test('a Gemini proposal stays approvable after a typed question', async () => {
  const h = harness({ model: 'agy:gemini-helium', permissionMode: 'plan' });
  h.sessions.handleWorkerEvent('s1', { type: 'agy_plan', plan: 'Add tests' });
  await settle();
  const card = h.store.loadTranscript('s1').find(event => event.kind === 'permission');
  const { requestId } = card!.data as { requestId: string };
  h.sessions.userPrompt('s1', 'Why?');
  await settle();
  assert.equal(h.pushes.length, 1);
  assert.equal(h.pushes[0]!.options.planning, true);
  assert.equal(h.pushes[0]!.options.discussing, true);
  assert.match((h.pushes[0]!.message as { text: string }).text, /^Why\?/);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success', _engine: 'antigravity' });
  await settle();
  assert.ok(h.sessions.approvePlan('s1', requestId, []).ok);
});

test('a parked plan survives an attached design request and a follow-up question', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const engine = new WorkflowEngine(h.store, h.sessions, () => {}, 'owner');
  const meta = h.sessions.get('s1')!;
  meta.workflow = {
    workflowId: 'feature', started: true, stepIndex: 0,
    stepStatuses: ['waiting-approval'], stepPermissionMode: 'plan',
    def: { id: 'feature', name: 'Feature', steps: [
      { name: 'Plan', promptTemplate: 'Plan', model: meta.model, permissionMode: 'plan', autoAdvance: false, freshStart: false },
    ] },
  };
  const id = await planCard(h);
  for (const question of ['Make it interactive', 'Why this dropdown?']) {
    meta.workflow.stepStatuses[0] = 'waiting-approval';
    h.sessions.setStatus('s1', 'waiting-approval');
    const before = h.pushes.length;
    assert.ok(engine.iterateIfWaiting('s1', question, question.startsWith('Make') ? [SHOT] : []));
    await settle();
    assert.equal(h.pushes.length, before + 1);
    const push = h.pushes.at(-1)!;
    assert.equal(push.options.sandboxMode, 'read-only');
    assert.equal((push.options.collaborationMode as { mode: string }).mode, 'default');
    h.sessions.handleWorkerEvent('s1', notify('item/completed', {
      item: { type: 'agentMessage', id: question, text: 'Preparing a clickable prototype.' },
    }));
    h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: question, status: 'completed' } }));
    await settle();
    const plans = plansOf(h.store.loadTranscript('s1'), meta);
    assert.deepEqual(plans.map(p => [p.requestId, p.approvable]), [[id, true]]);
  }
  meta.workflow.stepStatuses[0] = 'waiting-approval';
  h.sessions.setStatus('s1', 'waiting-approval');
  h.sessions.onPlanApproved = () => {};
  assert.ok(h.sessions.approvePlan('s1', id, []).ok);
});

test('discussion keeps the original plan until a structured revision arrives', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const original = await planCard(h);
  for (const question of ['Why?', 'What else?', 'Please revise it']) {
    h.sessions.userPrompt('s1', question);
    await settle();
    const push = h.pushes.at(-1)!;
    assert.equal(push.options.sandboxMode, 'read-only');
    assert.equal((push.options.collaborationMode as { mode: string }).mode, 'default');
    const prompt = (push.message as { text: string }).text;
    assert.ok(prompt.includes(question));
    assert.doesNotMatch(prompt, /I have not approved|Stay in Plan mode and revise/);
    assert.match(prompt, /include all agreed changes/);
    const revise = question === 'Please revise it';
    const text = revise ? '<proposed_plan>New version</proposed_plan>' : 'Here is why.';
    h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type: 'agentMessage', id: question, text } }));
    h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: question, status: 'completed' } }));
    await settle();
    assert.equal(h.sessions.hasAnsweredPlan('s1'), !revise);
    const sent = h.store.loadTranscript('s1').filter(event => event.kind === 'user');
    assert.equal((sent.at(-1)!.data as { text: string }).text, question);
  }
  assert.equal(h.pushes.length, 4);
  const versions = plansOf(h.store.loadTranscript('s1'), h.sessions.get('s1'));
  assert.deepEqual(versions.map(p => [p.text, p.state]), [['1. Do the thing', 'replaced'], ['New version', 'waiting']]);
  assert.equal(h.sessions.approvePlan('s1', original, []).ok, false);
});

test('Keep planning sends a folded question without requesting a rewrite', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const original = await planCard(h);
  h.sessions.resolvePermission('s1', original, false, undefined, undefined, keepPlanningReason('Why this approach?'));
  await settle();
  const prompt = (h.pushes.at(-1)!.message as { text: string }).text;
  assert.match(prompt, /^Why this approach\?/);
  assert.doesNotMatch(prompt, /Update the plan with this feedback/);
  h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type: 'agentMessage', id: 'why', text: 'Because it is simpler.' } }));
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 'why', status: 'completed' } }));
  await settle();
  const plans = plansOf(h.store.loadTranscript('s1'), h.sessions.get('s1'));
  assert.deepEqual(plans.map(p => [p.text, p.approvable]), [['1. Do the thing', true]]);
  assert.ok(h.sessions.approvePlan('s1', original, []).ok);
});

test('Refine with comments creates a version from the dedicated plan, ignoring closing text', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const original = await planCard(h);
  h.sessions.resolvePermission('s1', original, false, undefined, undefined, undefined, undefined, 'user', undefined, [
    { id: 'a', quote: '', note: 'Include rollback' },
  ]);
  await settle();
  const prompt = (h.pushes.at(-1)!.message as { text: string }).text;
  assert.match(prompt, /^Update the plan with this feedback:[\s\S]*Include rollback/);
  for (const item of [
    { type: 'plan', id: 'updated', text: '1. Do the thing\n2. Roll back on failure' },
    { type: 'agentMessage', id: 'closing', text: 'Updated.' },
  ]) h.sessions.handleWorkerEvent('s1', notify('item/completed', { item }));
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 'revision', status: 'completed' } }));
  await settle();
  const versions = plansOf(h.store.loadTranscript('s1'), h.sessions.get('s1'));
  assert.deepEqual(versions.map(p => p.text), ['1. Do the thing', '1. Do the thing\n2. Roll back on failure']);
});

test('rejecting with feedback does send it, and keeps planning', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const requestId = await planCard(h);
  const before = h.pushes.length;

  h.sessions.resolvePermission('s1', requestId, false, undefined, undefined, 'Too vague.');
  await settle();

  assert.equal(h.pushes.length, before + 1, 'the feedback is a turn');
  assert.match(String((h.pushes[before]!.message as { text: string }).text), /Too vague\./);
  assert.equal(h.sessions.get('s1')!.permissionMode, 'plan', 'still planning');
});

test('approving a plan actually leaves plan mode', async () => {
  // The other half of the loop: if the mode does not flip, the turn started by the
  // approval plans again and raises another card.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const requestId = await planCard(h);

  h.sessions.resolvePermission('s1', requestId, true);
  await settle();

  assert.notEqual(h.sessions.get('s1')!.permissionMode, 'plan');
  const last = h.pushes[h.pushes.length - 1]!;
  assert.equal(
    (last.options.collaborationMode as { mode?: string }).mode,
    'default',
    'and the next turn runs in codex\'s Default mode',
  );
});

test("codex's own plan item is what the card shows, not a closing remark", async () => {
  // Real plan mode emits a dedicated `plan` item. Preferring it matters because a
  // turn can end with a pleasantry after the plan, and the card would otherwise
  // put that in front of the user as the thing to approve.
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.prompt('s1', 'add a flag');
  await settle();

  h.sessions.handleWorkerEvent(
    's1',
    notify('item/completed', { item: { type: 'plan', id: 'p1', text: '1. Read parser\n2. Add flag' } }),
  );
  h.sessions.handleWorkerEvent(
    's1',
    notify('item/completed', { item: { type: 'agentMessage', id: 'a1', text: 'Let me know if that works.' } }),
  );
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't1', status: 'completed' } }));
  await settle();

  const card = h.broadcasts
    .filter((m) => m.type === 'event' && m.event.kind === 'permission')
    .map((m) => (m as { event: { data: { toolName?: string; input?: { plan?: string } } } }).event.data)
    .find((d) => d.toolName === 'ExitPlanMode');
  assert.ok(card, 'a plan card was raised');
  assert.match(String(card!.input?.plan), /Add flag/);
  assert.doesNotMatch(String(card!.input?.plan), /Let me know/);
});

test('a codex thread names its one session, and nothing else', () => {
  const h = harness();
  const s1 = h.sessions.get('s1')!;
  assert.equal(h.sessions.sessionIdForCodexThread('th_1'), undefined, 'no session has it');
  s1.codexThreadId = 'th_1';
  assert.equal(h.sessions.sessionIdForCodexThread('th_1'), 's1');
  for (const bad of [undefined, '', 7, 'th_2']) assert.equal(h.sessions.sessionIdForCodexThread(bad), undefined);
  // Two owners: no guess.
  h.sessions.adoptSynced({ ...meta('s2', 'gpt-6.1-terra'), codexThreadId: 'th_1', updatedAt: 2 } as SessionMeta);
  assert.ok(h.sessions.get('s2'));
  assert.equal(h.sessions.sessionIdForCodexThread('th_1'), undefined);
});

test("Kubi's rules reach codex as developer instructions, only where Kubi is offered", async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const instructions = async () => {
    const h = harness();
    h.sessions.prompt('s1', 'go');
    await settle();
    return String(h.pushes[0]!.options.developerInstructions ?? '');
  };
  assert.ok((await instructions()).endsWith(CODEX_KUBI_HANDOVER_INSTRUCTION));
  // A thread keeps the instructions it began with, so an older one is told with the turn.
  const rules = async () => {
    const h = harness();
    h.sessions.prompt('s1', 'go');
    await settle();
    const { lines_style, lines_skills, ...rest } = h.pushes[0]!.options.currentRules as Record<string, string>;
    assert.match(lines_style!, /no longer holds/);
    assert.match(lines_skills!, /\.agents\/skills/);
    return rest;
  };
  assert.deepEqual(await rules(), { lines_kubi: CODEX_KUBI_CONTEXT });
  // One that cannot run a sub-agent the way Lines needs it draws by itself.
  const old = path.join(TMP, 'codex-old');
  fs.writeFileSync(old, '#!/bin/sh\necho "codex-cli 0.170.0"\n', { mode: 0o755 });
  process.env.LINES_CODEX_PATH = old;
  await refreshCodex();
  assert.ok((await instructions()).endsWith(CODEX_KUBI_INSTRUCTION));
  assert.deepEqual(await rules(), {});
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  process.env.LINES_KUBI_DESIGN = '0';
  try {
    assert.ok(!(await instructions()).includes('Kubi'));
  } finally {
    delete process.env.LINES_KUBI_DESIGN;
  }
});

test('designing runs codex in its Default mode, read-only, and its reply is no plan; settling plans again', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  const modeOf = (i: number) => (h.pushes[i]!.options.collaborationMode as { mode?: string }).mode;
  const planCards = () =>
    h.broadcasts.filter(
      (m) => m.type === 'event' && m.event.kind === 'permission' && (m.event.data as { toolName?: string }).toolName === 'ExitPlanMode',
    ).length;
  const endTurn = async (id: string, text: string, type = 'agentMessage') => {
    h.sessions.handleWorkerEvent('s1', notify('item/completed', { item: { type, id, text } }));
    h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id, status: 'completed' } }));
    await settle();
  };
  h.sessions.setPermissionMode('s1', 'plan');
  h.sessions.setPlanDesign('s1', true);
  h.sessions.prompt('s1', 'redesign the sidebar');
  await settle();
  assert.equal(modeOf(0), 'default');
  assert.equal(h.pushes[0]!.options.sandboxMode, 'read-only');
  assert.ok((h.pushes[0]!.message as { text: string }).text.endsWith(CODEX_PLAN_DESIGN_PROMPT));

  // Settled while that turn still runs: its closing reply is still not a plan.
  const text = h.sessions.settlePlanDesign('s1')!;
  h.sessions.userPrompt('s1', text, [], [], { queue: true });
  assert.equal(h.pushes.length, 1, 'queued, not steered');
  await endTurn('t1', 'I drew two takes. I would pick the first.');
  assert.equal(planCards(), 0);

  assert.equal(h.pushes.length, 2, 'the settle prompt opened the next turn');
  assert.equal(modeOf(1), 'plan');
  assert.equal((h.pushes[1]!.message as { text: string }).text, `${text}\n\n${QUICK_PLAN_PROMPT}`);
  await endTurn('t2', '1. Move the header', 'plan');
  assert.equal(planCards(), 1, 'and that turn ends on a plan to approve');
});

const PNG = { name: 'shot.png', mediaType: 'image/png', data: Buffer.from('png-bytes').toString('base64') };
const PDF = { name: 'spec.pdf', mediaType: 'application/pdf', data: Buffer.from('%PDF-1.7').toString('base64') };

/** The contents of the image files a codex push names. */
const imagesOf = (push: { message: unknown }) =>
  ((push.message as { images?: string[] }).images ?? []).map((file) => fs.readFileSync(file, 'utf8'));

const completeTurn = (h: ReturnType<typeof harness>, id: string) =>
  h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id, status: 'completed' } }));

test('with Quick replies off, an attached image reaches codex by path with the original prompt', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.store.saveSettings({ quickReplies: false });
  h.sessions.prompt('s1', 'what does it say', 'user', [PNG]);
  await settle();
  assert.deepEqual(imagesOf(h.pushes[0]!), ['png-bytes']);
  assert.equal((h.pushes[0]!.message as { text: string }).text, 'what does it say');
});

test('an image with no text still pushes', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', '', 'user', [PNG]);
  await settle();
  assert.deepEqual(imagesOf(h.pushes[0]!), ['png-bytes']);
  assert.equal((h.pushes[0]!.message as { text: string }).text, QUICK_PROMPT);
});

test('an attached PDF is named by path in the prompt', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'first heading?', 'user', [PDF]);
  await settle();
  const message = h.pushes[0]!.message as { text: string };
  const prefix = `first heading?\n\n${QUICK_PROMPT}\n\n`;
  assert.ok(message.text.startsWith(prefix));
  const found = /^Attached file "spec\.pdf" is saved at (.+)\. Read it from there\.$/.exec(message.text.slice(prefix.length));
  assert.ok(found, message.text);
  assert.equal(fs.readFileSync(found[1]!, 'utf8'), '%PDF-1.7');
  assert.equal('images' in message, false);
});

test('an image queued behind a running turn is still there when it is sent', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'first');
  await settle();
  h.sessions.userPrompt('s1', 'and this one', [PNG], [], { queue: true });
  await settle();
  assert.equal(h.pushes.length, 1, 'queued, not steered');
  completeTurn(h, 't1');
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.deepEqual(imagesOf(h.pushes[1]!), ['png-bytes']);
});

test('Retry sends the image again', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'look', 'user', [PNG]);
  await settle();
  h.sessions.failTurn('s1', 'boom');
  h.sessions.retryTurn('s1');
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.deepEqual(imagesOf(h.pushes[1]!), ['png-bytes']);
});

test('a silent re-push sends the image again without storing a second copy', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'look', 'user', [PNG]);
  await settle();
  const inner = h.sessions as unknown as {
    liveState: (id: string) => { recovery?: unknown };
    repushTurnSilently: (id: string, ctx: { epoch: number; turnStartedAt?: number }) => void;
  };
  inner.liveState('s1').recovery = { kind: 'auth', attempts: {}, epoch: 1 };
  inner.repushTurnSilently('s1', { epoch: 1, turnStartedAt: h.sessions.get('s1')!.turnStartedAt });
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.deepEqual(h.pushes[1]!.message, h.pushes[0]!.message);
});

test('a turn held by ask-mode routing keeps its image', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.store.saveSettings({
    smartRouting: {
      mode: 'ask',
      rules: { openai: { rule: 'r', models: ['gpt-6.1-terra'], efforts: ['low', 'high'] } },
    },
  });
  h.sessions.decideTurn = async () => ({ effort: { level: 'low', confidence: 1 } });
  h.sessions.prompt('s1', 'look', 'user', [PNG]);
  await settle();
  assert.equal(h.pushes.length, 0, 'held');
  h.sessions.routingChoice('s1', true);
  await settle();
  assert.deepEqual(imagesOf(h.pushes[0]!), ['png-bytes']);
});

// ── Sub-agents: background tasks of a GPT session ────────────────────────────

const CHILD = { taskId: 'th_kid', toolUseId: 'codex_spawn' };
const fromChild = (method: string, params: Record<string, unknown> = {}) => ({ ...notify(method, { threadId: 'th_kid', ...params }), child: CHILD });
const liveSet = (...ids: string[]) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: ids.map((id) => ({ task_id: id, task_type: 'local_agent', description: 'Pine row' })),
});
const childEnded = (status = 'completed', summary = 'Drew Pine (#n1).') => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: 'th_kid',
  tool_use_id: 'codex_spawn',
  status,
  summary,
  description: 'Pine row',
});
const usage = (total: number) => {
  const breakdown = { totalTokens: total, inputTokens: total, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
  return { tokenUsage: { last: { ...breakdown, totalTokens: 100, inputTokens: 100 }, total: breakdown } };
};
const pushed = (h: ReturnType<typeof harness>, i: number) => (h.pushes[i]!.message as { text: string }).text;

/** A GPT session whose first turn handed work to a sub-agent and is still running. */
async function handedOver() {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness();
  h.sessions.prompt('s1', 'draw a pine');
  await settle();
  const s1 = () => h.sessions.get('s1')!;
  s1().codexThreadId = 'th_1';
  const on = (m: { type: string }) => h.sessions.handleWorkerEvent('s1', m as never);
  on(notify('turn/started', { threadId: 'th_1', turn: { id: 't1' } }));
  on(liveSet('th_kid'));
  /** As the worker sends it: the end of the turn, then of its stream. */
  const endTurn = () => {
    on(notify('turn/completed', { threadId: 'th_1', turn: { id: 't1', status: 'completed' } }));
    h.sessions.handleWorkerEnded('s1');
  };
  return { ...h, s1, on, endTurn };
}

test('a sub-agent outlives the turn that started it, and its end starts the turn that answers for it', async () => {
  const h = await handedOver();
  h.endTurn();
  assert.equal(h.s1().status, 'done');
  assert.deepEqual(h.s1().backgroundTasks?.map((t) => t.description), ['Pine row'], 'the end of the turn is not the end of codex');
  assert.equal(h.sessions.hasBackgroundTasks('s1'), true);

  h.on(childEnded());
  h.on(liveSet());
  await settle();
  assert.equal(h.pushes.length, 2);
  assert.match(pushed(h, 1), /"Pine row" has finished\. Its last words:\nDrew Pine \(#n1\)\./);
  assert.equal(h.s1().status, 'running');
  assert.equal(h.store.loadTranscript('s1').filter((e) => e.kind === 'user').length, 1, 'no message of the user stands for it');
  assert.equal(h.sessions.hasBackgroundTasks('s1'), false);
  h.endTurn();
  await settle();
  assert.equal(h.pushes.length, 2, 'told once');
  assert.equal(h.s1().status, 'done');
});

test('a sub-agent that ends during the main turn is told of after it, unless codex already did', async () => {
  const heard = await handedOver();
  heard.on(childEnded());
  // The first request to end may have been sent before; the next one carried the answer.
  heard.on(notify('thread/tokenUsage/updated', { threadId: 'th_1', ...usage(100) }));
  heard.on(notify('thread/tokenUsage/updated', { threadId: 'th_1', ...usage(200) }));
  heard.on(liveSet());
  heard.endTurn();
  await settle();
  assert.equal(heard.pushes.length, 1);

  const unheard = await handedOver();
  unheard.on(childEnded());
  unheard.on(liveSet());
  assert.equal(unheard.sessions.hasBackgroundTasks('s1'), true, 'a workflow step waits for the answer too');
  unheard.on(notify('thread/tokenUsage/updated', { threadId: 'th_1', ...usage(100) }));
  unheard.endTurn();
  await settle();
  assert.equal(unheard.pushes.length, 2);
  assert.equal(unheard.s1().status, 'running', 'the end of the old turn does not settle the new one');
});

test('a sub-agent the user stopped wakes nobody; their next message brings it along', async () => {
  const h = await handedOver();
  h.endTurn();
  h.on(childEnded('stopped', ''));
  h.on(liveSet());
  await settle();
  assert.equal(h.pushes.length, 1);
  assert.equal(h.sessions.hasBackgroundTasks('s1'), false);
  h.sessions.prompt('s1', 'try again');
  await settle();
  assert.match(pushed(h, 1), /"Pine row" was stopped by the user\.[\s\S]*try again/);
});

test('a queued message goes first and takes the report with it, in one turn', async () => {
  const h = await handedOver();
  h.on(childEnded());
  h.on(liveSet());
  h.sessions.userPrompt('s1', 'and make it green', [], []);
  h.endTurn();
  await settle();
  // Sent into the running turn first, which ended without taking it in.
  assert.equal(h.pushes.length, 3);
  assert.match(pushed(h, 2), /Drew Pine[\s\S]*and make it green/);
  assert.equal(h.s1().status, 'running');
});

test("a sub-agent's work goes under its card, costs the session, and leaves the main turn alone", async () => {
  const h = await handedOver();
  h.on(notify('thread/tokenUsage/updated', { threadId: 'th_1', ...usage(100) }));
  h.endTurn();
  assert.equal(h.s1().totalTokens, 100);
  h.on(fromChild('item/completed', { item: { type: 'agentMessage', id: 'k1', text: 'Drawing.' } }));
  h.on(fromChild('thread/tokenUsage/updated', usage(100)));
  h.on(fromChild('thread/tokenUsage/updated', usage(200)));
  assert.equal(h.s1().status, 'done');
  const last = h.store.loadTranscript('s1').at(-1)!.data as { parent_tool_use_id?: string };
  assert.equal(last.parent_tool_use_id, 'codex_spawn');
  h.on(childEnded());
  h.on(notify('thread/tokenUsage/updated', { threadId: 'th_1', ...usage(200) }));
  h.endTurn();
  assert.equal(h.s1().totalTokens, 400, 'both threads, each counted once');
});

test("a sub-agent's card, once answered, leaves a session with no turn at rest", async () => {
  const h = await handedOver();
  h.endTurn();
  const s = h.sessions as unknown as { worker: { rpcResult: () => void } };
  s.worker.rpcResult = () => {};
  void h.sessions.handleWorkerRpc({ id: 'c1', sessionId: 's1', kind: 'canUseTool', resend: false, payload: { toolName: 'Bash', input: { command: 'make' } } });
  await settle();
  assert.equal(h.s1().status, 'waiting-permission');
  h.sessions.resolvePermission('s1', 'c1', true);
  await settle();
  assert.equal(h.s1().status, 'idle');
});

test('a call from a sub-agent is its session\'s; a rewound conversation hears nothing of the old one', async () => {
  const h = await handedOver();
  assert.equal(h.sessions.sessionIdForCodexThread('th_kid'), 's1');
  assert.equal(h.sessions.sessionIdForCodexThread('th_other'), undefined);
  h.on(childEnded('stopped', ''));
  h.s1().codexThreadId = 'th_2';
  h.endTurn();
  h.sessions.prompt('s1', 'hello');
  await settle();
  assert.equal(pushed(h, 1).includes('Pine row'), false);
});

test('the main agent cannot draw, however often it tries; its sub-agent can', async () => {
  const h = await handedOver();
  const refuse = (thread: string, tool = 'edit_3d') => h.sessions.refuseInlineKubi('s1', thread, tool);
  assert.equal(refuse('th_1', 'read_design'), null, 'looking is its own to do');
  assert.equal(refuse('th_kid'), null);
  // Let through on a second try, it was simply tried twice (seen on 2026-12-30).
  for (let i = 0; i < 3; i++) assert.match(refuse('th_1') ?? '', /calling this again will not draw it either[\s\S]*spawn_agent/);
});

async function requestPatch(patches: string[][], mode: 'auto' | 'default' = 'auto', item?: { threadId: string; itemId: string }) {
  const { sessions, store, answers } = harness({ permissionMode: mode });
  patches.forEach((files, index) => {
    const changes = files.map((file) => ({ path: file, kind: { type: 'add' }, diff: '+text' }));
    sessions.handleWorkerEvent('s1', notify('item/started', {
      threadId: 'th_1',
      item: { type: 'fileChange', id: String(index), changes, status: 'inProgress' },
    }));
  });
  void sessions.handleWorkerRpc({
    id: 'patch', sessionId: 's1', kind: 'canUseTool', resend: false, payload: { toolName: 'ApplyPatch', input: {}, ...(item ? { item } : {}) },
  });
  await settle();
  const permissions = store.loadTranscript('s1')
    .filter((e) => e.kind === 'permission')
    .map((e) => e.data as PermissionRequestData);
  return { answers, cards: permissions.filter((entry) => !entry.resolution) };
}

test('auto allows Codex patches only when every open patch is known and safe', async () => {
  for (const patches of [[['a.ts']], [['a.ts'], ['/tmp/b.ts']]]) {
    const { answers, cards } = await requestPatch(patches);
    assert.equal((answers[0] as { behavior: string }).behavior, 'allow');
    assert.equal(cards.length, 0);
  }
  for (const patches of [[], [['a.ts'], []], [['../tmp/a.ts']], [['/outside.ts']], [['a.ts'], ['/outside.ts']]]) {
    const { answers, cards } = await requestPatch(patches);
    assert.equal(answers.length, 0);
    assert.equal(cards.length, 1);
    if (patches.flat().includes('/outside.ts')) assert.match(cards[0].guardReason ?? '', /\/outside\.ts/);
  }
});

test('default mode still asks for an in-project Codex patch, and its card shows the change', async () => {
  const { cards } = await requestPatch([['a.ts']], 'default');
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].input.changes, [{ path: 'a.ts', kind: { type: 'add' }, diff: '+text' }]);
  assert.match(cards[0].askReason ?? '', /every file change waits/);
});

test('with several patches open, the one an approval names is judged and shown, alone', async () => {
  const safe = await requestPatch([['a.ts'], ['/outside.ts']], 'auto', { threadId: 'th_1', itemId: '0' });
  assert.equal((safe.answers[0] as { behavior: string }).behavior, 'allow');
  assert.equal(safe.cards.length, 0);
  const outside = await requestPatch([['a.ts'], ['/outside.ts']], 'auto', { threadId: 'th_1', itemId: '1' });
  assert.deepEqual((outside.cards[0].input.changes as { path: string }[]).map((c) => c.path), ['/outside.ts']);
});

test('only advertised versions in this family reach a resumed Codex turn', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  process.env.LINES_AGY_PATH = path.join(TMP, 'absent');
  await refreshCodex();
  const h = harness();
  const family = 'gpt-6.1-terra';
  const version = 'gpt-5.6-terra';
  const meta = h.sessions.get('s1')!;
  meta.codexThreadId = 'existing';
  meta.reasoningEffort = 'max';
  await h.sessions.refreshModels();
  assert.equal(h.sessions.setModel('s1', 'gpt-6.2-astra').ok, false);
  assert.equal(h.sessions.setModel('s1', 'gpt-6-luna', version).ok, false);
  assert.equal(h.sessions.setModel('s1', family, 'gpt-6-astra').ok, false);
  assert.equal(h.sessions.setModel('s1', family, version).ok, true);
  assert.equal(meta.model, family);
  assert.equal(meta.modelVersion, version);
  h.sessions.prompt('s1', 'continue');
  await settle();
  const options = h.pushes[0]!.options;
  assert.equal(options.model, version);
  assert.equal(options.threadId, 'existing');
  assert.equal((options.collaborationMode as { settings: { reasoning_effort: unknown } }).settings.reasoning_effort, null);
  assert.equal(h.sessions.setModel('s1', family).ok, true);
  assert.equal(meta.modelVersion, undefined);
});

test('failed discovery leaves default usable and rejects an unavailable explicit choice', async () => {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness({ discoveryFailure: true });
  await h.sessions.refreshModels();
  const family = 'gpt-6.1-terra';
  assert.equal(h.sessions.setModel('s1', family, 'gpt-5.6-terra').ok, false);
  assert.equal(h.sessions.setModel('s1', family).ok, true);
  h.sessions.get('s1')!.modelVersion = 'gpt-5.6-terra';
  h.sessions.prompt('s1', 'go');
  await settle();
  assert.equal(h.pushes.length, 0);
  assert.equal(h.sessions.get('s1')!.modelVersion, 'gpt-5.6-terra');
});

// --- plans whose turn is over ------------------------------------------------

const planFlow = (stepStatus: string) => ({
  workflowId: 'f', started: true, stepIndex: 0, stepStatuses: [stepStatus, 'pending'], stepPermissionMode: 'plan',
  def: {
    id: 'f', name: 'F',
    steps: [
      { name: 'Plan', promptTemplate: 'Plan', model: 'gpt-6.1-terra', permissionMode: 'plan', autoAdvance: false, freshStart: false, outputName: 'plan' },
      { name: 'Build', promptTemplate: 'Build {outputs.plan}', model: 'gpt-6.1-terra', permissionMode: 'auto', autoAdvance: false, freshStart: true },
    ],
  },
}) as unknown as SessionMeta['workflow'];

const waitUntilIdle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 1));
};

async function planning(opts: { workflow?: boolean; from?: string } = {}) {
  process.env.LINES_CODEX_PATH = FAKE_CODEX;
  await refreshCodex();
  const h = harness({ permissionMode: 'plan', from: opts.from });
  const meta = h.sessions.get('s1')!;
  if (opts.workflow && !meta.workflow) {
    meta.workflow = planFlow('running');
    h.sessions.emitEvent('s1', 'workflow', { stepIndex: 0, stepName: 'Plan', event: 'started' });
  }
  const engine = new WorkflowEngine(h.store, h.sessions, () => {}, 'owner');
  h.sessions.onPlanApproved = (id, step, note) =>
    note ? engine.approveWithNote(id, step, note.text, note.actor) : engine.approve(id, step);
  const end = async (items: Record<string, unknown>[], turn: Record<string, unknown> = { status: 'completed' }) => {
    for (const item of items) h.sessions.handleWorkerEvent('s1', notify('item/completed', { item }));
    h.sessions.handleWorkerEvent('s1', notify('turn/completed', { turn: { id: 't', ...turn } }));
    h.sessions.handleWorkerEnded('s1');
    await waitUntilIdle();
  };
  const cards = () =>
    h.store.loadTranscript('s1').map((e) => e.data as PermissionRequestData).filter((d) => d?.toolName === 'ExitPlanMode');
  const sent = () => h.pushes.map((p) => (p.message as { text: string }).text);
  return { ...h, engine, end, cards, sent, meta: () => h.sessions.get('s1')! };
}

const PLAN = { type: 'plan', id: 'p', text: '# The approved plan\n\n1. Do A\n2. Do B' };
const says = (text: string) => ({ type: 'agentMessage', id: text, text });
const COMMENT = [{ id: 'a', quote: 'Do A', note: 'USE TYPESCRIPT' }];

test('the next step gets the approved plan word for word, whatever was said around it', async () => {
  const h = await planning({ workflow: true });
  h.sessions.prompt('s1', 'plan it', 'workflow');
  await waitUntilIdle();
  await h.end([PLAN, says('A short summary.')]);
  assert.equal(h.cards().length, 1);
  assert.ok(h.engine.iterateIfWaiting('s1', 'why B?'), 'a typed reply goes on with the step');
  await waitUntilIdle();
  await h.end([says('Because of C.')]);
  assert.equal(h.meta().status, 'waiting-approval', 'and it parks again');
  assert.ok(h.sessions.approvePlan('s1', h.cards()[0].requestId, []).ok);
  await waitUntilIdle();
  assert.equal(h.meta().workflow!.stepIndex, 1);
  assert.match(h.sent().at(-1)!, /^Build # The approved plan\n\n1\. Do A\n2\. Do B/);
});

test('comments on an approval reach the step, raise no second card, and go on with the plan', async () => {
  const h = await planning({ workflow: true });
  h.sessions.helper = (async () => assert.fail('no helper query')) as never;
  h.sessions.prompt('s1', 'plan it', 'workflow');
  await waitUntilIdle();
  await h.end([PLAN]);
  h.sessions.approvePlan('s1', h.cards()[0].requestId, COMMENT);
  await waitUntilIdle();
  assert.match(h.sent().at(-1)!, /USE TYPESCRIPT/);
  await h.end([says('Noted.')]);
  assert.equal(h.cards().length, 1);
  assert.equal(h.meta().workflow!.stepIndex, 1);
  assert.match(h.sent().at(-1)!, /The approved plan[\s\S]*USE TYPESCRIPT/);
});

test('with no workflow the comments go out with the approval', async () => {
  const h = await planning();
  h.sessions.prompt('s1', 'plan it');
  await waitUntilIdle();
  await h.end([PLAN]);
  h.sessions.approvePlan('s1', h.cards()[0].requestId, COMMENT);
  await waitUntilIdle();
  assert.equal(h.sent().length, 2);
  assert.match(h.sent()[1], /I approved your plan[\s\S]*USE TYPESCRIPT/);
  assert.notEqual((h.pushes[1].message as { steer?: boolean }).steer, true);
});

test('a plain answer, a stop and a failure raise no plan card', async () => {
  for (const [items, turn] of [
    [[says('It is a chat app.')], { status: 'completed' }],
    [[PLAN], { status: 'interrupted' }],
    [[PLAN], { status: 'failed', error: { message: 'boom' } }],
  ] as const) {
    const h = await planning();
    h.sessions.prompt('s1', 'what is this repo?');
    await waitUntilIdle();
    if (turn.status === 'interrupted') h.sessions.interrupt('s1');
    await h.end([...items], turn);
    assert.equal(h.cards().length, 0, turn.status);
  }
});

test('a plan card outlives an app restart: approve moves the workflow on, dismiss sends nothing, a comment goes along', async () => {
  for (const [workflow, act] of [[true, 'approve'], [false, 'dismiss'], [true, 'dismiss'], [false, 'comment']] as const) {
    const first = await planning({ workflow });
    first.sessions.prompt('s1', 'plan it', workflow ? 'workflow' : 'user');
    await waitUntilIdle();
    await first.end([PLAN]);
    const id = first.cards()[0].requestId;
    await new Promise((r) => setTimeout(r, 400)); // the store writes behind
    const h = await planning({ from: first.store.rootDir });
    h.sessions.reconcileWithWorker([]);
    await waitUntilIdle();
    if (act === 'dismiss') h.sessions.resolvePermission('s1', id, false);
    else h.sessions.approvePlan('s1', id, act === 'comment' ? COMMENT : []);
    await waitUntilIdle();
    if (act === 'dismiss') {
      assert.deepEqual(h.sent(), []);
      assert.equal(h.meta().status, workflow ? 'waiting-approval' : 'idle');
    } else if (act === 'comment') {
      assert.match(h.sent()[0], /I approved your plan[\s\S]*USE TYPESCRIPT/);
    } else {
      if (h.meta().workflow!.stepIndex === 0) await h.end([says('ok')]);
      assert.equal(h.meta().workflow!.stepIndex, 1);
      assert.match(h.sent().at(-1)!, /The approved plan/);
    }
  }
});

test('a failed turn parks its step and names the limit; a busy provider is asked again on the same thread', async () => {
  const h = await planning({ workflow: true });
  h.sessions.prompt('s1', 'plan it', 'workflow');
  await waitUntilIdle();
  await h.end([], { status: 'failed', error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' } });
  assert.equal(h.meta().workflow!.stepStatuses[0], 'waiting-approval');
  assert.equal(h.meta().workflow!.stepFailure, 'turn');
  assert.equal(h.meta().status, 'error');
  assert.equal(h.meta().errorKind, 'quota');
  assert.equal(h.meta().turnSource, undefined);

  const busy = await planning({ workflow: true });
  busy.sessions.prompt('s1', 'plan it', 'workflow');
  await waitUntilIdle();
  await busy.end([], { status: 'failed', error: { message: 'selected model is at capacity', codexErrorInfo: 'serverOverloaded' } });
  assert.equal(busy.meta().status, 'running');
  assert.equal(busy.meta().recovering, 'overloaded');
  assert.equal(busy.closed(), 0, 'its sub-agents go on');
});
