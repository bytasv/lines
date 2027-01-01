import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { WorkflowDef } from '@lines/shared';
import { discoverAgyModels } from './antigravityCli.ts';
import { fakeClis, linesKit } from './linesTestKit.ts';
import { LINES_MESSAGES_MAX, LINES_STARTS_MAX, projectFor } from './linesTools.ts';
import { codexToolManifest, createMcpDispatcher, linesToolManifest, type McpToolSession } from './mcpWorkflowTools.ts';

const FREE = ['list_sessions', 'read_session', 'show_request', 'watch_sessions'];
const S1 = { session: 's1' };

describe('when it asks first', () => {
  test('in a turn the user asked for, only stopping work has a card', () => {
    const h = linesKit({ sessions: [{ id: 's1' }] });
    h.run('s1');
    h.say('go');
    for (const tool of FREE) assert.equal(h.gate(tool, S1), 'allow', tool);
    assert.equal(h.gate('message_session', S1), 'allow');
    assert.equal(h.gate('start_session'), 'allow');
    assert.equal(h.gate('stop_session', S1), 'ask');
  });

  test('in a turn it was woken for, so do starting and messages outside the user’s watch', () => {
    const h = linesKit({ sessions: [{ id: 's1' }, { id: 's2' }] });
    h.run('s1');
    h.sessions.wakeLines(h.lines.id, 'done', ['s1', 's2'], new Set(['s1']));
    for (const tool of FREE) assert.equal(h.gate(tool, S1), 'allow', tool);
    assert.equal(h.gate('message_session', S1), 'allow');
    assert.equal(h.gate('message_session', { session: 's2' }), 'ask');
    assert.equal(h.gate('start_session'), 'ask');
    assert.equal(h.gate('stop_session', S1), 'ask');
  });

  test('past ten messages or five starts it asks after all, woken or not', () => {
    const h = linesKit({ sessions: [{ id: 's1' }] });
    h.say('go');
    for (let i = 0; i < LINES_MESSAGES_MAX; i++) assert.equal(h.gate('message_session', S1, true), 'allow');
    assert.equal(h.gate('message_session', S1, true), 'ask');
    for (let i = 0; i < LINES_STARTS_MAX; i++) assert.equal(h.gate('start_session', {}, true), 'allow');
    assert.equal(h.gate('start_session', {}, true), 'ask');
    h.finish(h.lines.id);
    h.sessions.wakeLines(h.lines.id, 'done', ['s1'], new Set(['s1']));
    for (let i = 0; i < LINES_MESSAGES_MAX; i++) assert.equal(h.gate('message_session', S1, true), 'allow');
    assert.equal(h.gate('message_session', S1, true), 'ask');
  });

  test('the hook decides as the gate does, and counts a call once', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }] });
    h.say('go');
    for (let i = 0; i < LINES_MESSAGES_MAX; i++) assert.equal(await h.hook(h.lines.id, 'mcp__lines__message_session', S1), 'allow');
    assert.equal(await h.hook(h.lines.id, 'mcp__lines__message_session', S1), 'ask');
    assert.equal(await h.hook('s1', 'mcp__lines__message_session', { session: h.lines.id }), 'deny');
  });

  const asked = (h: ReturnType<typeof linesKit>) => h.sessions.linesAsk(h.lines.id).asked;

  test('what the user types, queues or steers in is asked for', () => {
    const h = linesKit();
    h.say('go');
    assert.equal(asked(h), true);
    h.finish(h.lines.id);
    assert.equal(asked(h), false, 'over with the turn');

    h.sessions.wakeLines(h.lines.id, 'done', [], new Set());
    assert.equal(asked(h), false);
    h.say('and do this');
    assert.equal(asked(h), false, 'not read yet');
    const steer = h.pushes.at(-1)!.message;
    h.sessions.handleWorkerEvent(h.lines.id, { type: 'user', isReplay: true, uuid: steer.uuid });
    assert.equal(asked(h), true);
    assert.equal(h.sessions.linesAsk(h.lines.id).ask, 'and do this');
    h.finish(h.lines.id);

    h.sessions.wakeLines(h.lines.id, 'done', [], new Set());
    h.say('later', { queue: true });
    h.finish(h.lines.id);
    assert.equal(asked(h), true, 'flushed from the queue');
  });

  test('a card answered with something to say is asked for, a bare no is not', async () => {
    const h = linesKit();
    h.sessions.wakeLines(h.lines.id, 'done', [], new Set());
    await h.ask(h.lines.id, 'r1');
    h.sessions.resolvePermission(h.lines.id, 'r1', false);
    assert.equal(asked(h), false);
    await h.ask(h.lines.id, 'r2');
    h.sessions.resolvePermission(h.lines.id, 'r2', true);
    assert.equal(asked(h), true);
    assert.equal(h.sessions.linesAsk(h.lines.id).ask, undefined, 'no words of theirs to pass on');
  });

  test('a retry, a restart, a recovered card and a background report are not', async () => {
    const h = linesKit();
    h.say('go');
    h.sessions.failTurn(h.lines.id, 'boom');
    h.sessions.retryTurn(h.lines.id);
    assert.equal(asked(h), false, 'retry');
    h.finish(h.lines.id);

    // A turn nobody opened: a background task reporting back.
    h.sessions.handleWorkerEvent(h.lines.id, { type: 'assistant', message: { content: [{ type: 'text', text: 'the task is done' }] } });
    assert.equal(h.sessions.get(h.lines.id)!.status, 'running');
    assert.equal(asked(h), false, 'background report');

    h.say('go');
    await h.ask(h.lines.id, 'r1');
    h.sessions.flushPersist();
    const again = linesKit({ root: h.root });
    assert.equal(asked(again), false, 'restart');
    again.sessions.resolvePermission(h.lines.id, 'r1', true);
    assert.equal(again.data(h.lines.id, 'user').at(-1)!.source, 'user');
    assert.equal(asked(again), false, 'recovered card');
  });
});

describe('the tools', () => {
  test('sessions are listed with their project and state, without its own and the archived', async () => {
    const h = linesKit({
      sessions: [{ id: 's1' }, { id: 'away', archived: true }, { id: 'old', updatedAt: 1, createdAt: 1 }, { id: 'ask' }],
    });
    h.run('s1');
    h.run('ask');
    await h.ask('ask', 'r1');
    const { data } = await h.tool('list_sessions');
    assert.deepEqual(data.sessions.map((s: { id: string }) => s.id).sort(), ['ask', 's1']);
    const row = data.sessions.find((s: { id: string }) => s.id === 's1');
    assert.deepEqual([row.project, row.state, row.link], ['web', 'running', '/session/s1']);
    assert.match(data.sessions.find((s: { id: string }) => s.id === 'ask').state, /waits on the user: Bash/);
    assert.deepEqual(data.projects.map((p: { name: string }) => p.name), ['web', 'api']);
  });

  test('it says which model each session is on, and which ones can run here', async (t) => {
    const claude = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-5-6', 'claude-haiku-5-5'];
    // Antigravity is on the list only when its CLI is here, signed in and has listed its models.
    const agyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-agy-tools-'));
    const agy = path.join(agyDir, 'agy');
    fs.writeFileSync(agy, '#!/bin/sh\ncase "$1" in\n--version) echo 1.6.7;;\nlogin) exit 0;;\nmodels) printf "gemini-helium-high\\tGemini\\ngemini-4-hydrogen-high\\tGemini\\n";;\nesac\n', { mode: 0o755 });
    const previousAgy = process.env.LINES_AGY_PATH;
    process.env.LINES_AGY_PATH = agy;
    t.after(() => {
      if (previousAgy === undefined) delete process.env.LINES_AGY_PATH;
      else process.env.LINES_AGY_PATH = previousAgy;
      fs.rmSync(agyDir, { recursive: true, force: true });
    });
    await discoverAgyModels(true);
    const gemini = ['agy:gemini-helium', 'agy:gemini-4-hydrogen'];
    const h = linesKit({
      // Retired since: it runs on what took its place.
      sessions: [{ id: 's1', model: 'gpt-6-sol' }],
      settings: { newSessionDefaults: { model: 'claude-sonnet-5-6', permissionMode: 'auto' } },
    });
    const { data } = await h.tool('list_sessions');
    assert.equal(data.sessions[0].model, 'gpt-6.2-sol');
    assert.deepEqual(data.models.map((m: { id: string }) => m.id), [...claude, ...gemini]);
    assert.deepEqual(data.models.filter((m: { default?: true }) => m.default).map((m: { id: string }) => m.id), ['claude-sonnet-5-6']);
    assert.deepEqual(data.otherModelsNeed, ['No OpenAI account is connected. Connect one in Settings → Account.']);

    const both = (await linesKit({ openai: true }).tool('list_sessions')).data;
    assert.ok(both.models.some((m: { id: string }) => m.id === 'gpt-6.2-sol'));
    assert.equal(both.otherModelsNeed, undefined);

    fakeClis({ codex: null });
    try {
      const without = (await linesKit({ openai: true }).tool('list_sessions')).data;
      assert.deepEqual(without.models.map((m: { id: string }) => m.id), [...claude, ...gemini]);
      assert.match(without.otherModelsNeed[0], /Codex CLI is not installed/);
    } finally {
      fakeClis();
    }
  });

  test('one that never ran here is not listed', async () => {
    const h = linesKit();
    h.sessions.adoptSynced({ id: 'far', name: 'far', cwd: h.web, model: 'claude-opus-5-6', permissionMode: 'default', status: 'idle', createdAt: Date.now(), updatedAt: Date.now() });
    assert.deepEqual((await h.tool('list_sessions')).data.sessions, []);
    assert.match(h.sessions.messageRefusal('far')!, /has not run on this computer/);
  });

  test('reading a session leaves out what its tools returned', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }] });
    h.run('s1', 'check the logs');
    h.sessions.handleWorkerEvent('s1', { type: 'user', message: { content: [{ type: 'tool_result', content: 'SECRET OUTPUT' }] } });
    h.sessions.handleWorkerEvent('s1', { type: 'assistant', message: { content: [{ type: 'text', text: 'Logs are clean.' }] } });
    h.finish('s1');
    const { data } = await h.tool('read_session', { session: 's1', turns: 1 });
    assert.deepEqual(data.turns, [{ told: 'check the logs', answered: 'Logs are clean.' }]);
    assert.doesNotMatch(JSON.stringify(data), /SECRET/);
  });

  test('an open card is shown, not answered', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }] });
    assert.match((await h.tool('show_request', S1)).error!, /no open card/);
    h.run('s1');
    await h.ask('s1', 'r1');
    assert.equal((await h.tool('show_request', S1)).error, null);
    assert.deepEqual(h.data(h.lines.id, 'lines'), [{ type: 'request', sessionId: 's1', requestId: 'r1' }]);
    assert.equal(h.sessions.get('s1')!.status, 'waiting-permission');
  });

  test('stopping ends the turn, but never one that waits for the user', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }, { id: 's2' }] });
    h.run('s1');
    h.run('s2');
    await h.ask('s2', 'r1');
    assert.equal((await h.tool('stop_session', S1)).error, null);
    assert.deepEqual(h.interrupts, ['s1']);
    assert.match((await h.tool('stop_session', { session: 's2' })).error!, /waiting for the user's permission/);
    assert.equal(h.gate('stop_session', { session: 's2' }), 'deny');
    assert.equal(h.cards('s2').filter((c) => c.resolution).length, 0);
  });

  test('a watch the user asked for goes on being theirs in the turn it leads to', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }, { id: 's2' }] });
    const watches = () => h.sessions.get(h.lines.id)!.lines!.watches;
    h.sessions.wakeLines(h.lines.id, 'x', ['s1'], new Set(['s1']));
    await h.tool('watch_sessions', { sessions: ['s1'], note: 'again' });
    await h.tool('watch_sessions', { sessions: ['s1', 's2'], note: 'both' });
    assert.deepEqual(watches().map((w) => w.asked), [true, false]);
    assert.match((await h.tool('watch_sessions', { sessions: [h.lines.id], note: 'me' })).error!, /No session/);
    assert.match((await h.tool('watch_sessions', { sessions: ['s1'] })).error!, /note/);
  });

  test('a project goes by name or path, and has to be said when there are several', () => {
    const projects = [{ path: '/a/web' }, { path: '/b/web' }, { path: '/a/api' }];
    assert.deepEqual(projectFor(projects, 'API'), { project: projects[2] });
    assert.deepEqual(projectFor(projects, '/b/web'), { project: projects[1] });
    assert.ok('error' in projectFor(projects, 'web'));
    assert.ok('error' in projectFor(projects, ''));
    assert.deepEqual(projectFor([projects[2]!], ''), { project: projects[2] });
  });
});

describe('starting sessions', () => {
  const start = (h: ReturnType<typeof linesKit>, args: Record<string, unknown>) =>
    createMcpDispatcher(h.ctx, { sessionId: h.lines.id } as McpToolSession, { allowWrites: true })('start_session', args);

  test('it starts in the project named, on the user’s defaults, as an agent’s words', async () => {
    const h = linesKit({ settings: { newSessionDefaults: { model: 'claude-sonnet-5-6', permissionMode: 'auto' } } });
    h.say('fix the footer in api');
    const result = await start(h, { title: 'Footer', prompt: 'Fix the footer link', project: 'api' });
    assert.ok(!result.isError);
    const child = h.sessions.list().find((s) => s.name === 'Footer')!;
    assert.deepEqual([child.cwd, child.model, child.permissionMode], [h.api, 'claude-sonnet-5-6', 'auto']);
    const [prompt] = h.data(child.id, 'user');
    assert.deepEqual([prompt!.text, prompt!.via, prompt!.viaAsk], ['Fix the footer link', 'lines', 'fix the footer in api']);
  });

  test('a workflow’s task is an agent’s words too, for as long as it runs', async () => {
    const h = linesKit();
    h.workflows.save({
      id: '',
      name: 'Ship',
      steps: [{ name: 'Build', promptTemplate: '{task}', model: 'claude-opus-5-6', permissionMode: 'auto', autoAdvance: false, freshStart: false }],
    } as WorkflowDef);
    h.say('ship it');
    await start(h, { title: 'Ship', prompt: 'Build the thing', project: 'web', workflow: 'Ship' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const child = h.sessions.list().find((s) => s.name === 'Ship')!;
    assert.deepEqual(child.workflow!.taskVia, { via: 'lines', viaAsk: 'ship it' });
    assert.equal(h.data(child.id, 'user')[0]!.via, 'lines');
  });

  const SHIP = {
    id: '',
    name: 'Ship',
    steps: [{ name: 'Build', promptTemplate: '{task}', model: 'claude-haiku-5-5', permissionMode: 'auto', autoAdvance: false, freshStart: false }],
  } as WorkflowDef;
  const answer = (result: Awaited<ReturnType<typeof start>>) => (result.content[0] as { text: string }).text;

  test('it starts on the model the user named, and says so', async () => {
    const h = linesKit({ openai: true });
    h.say('redesign the onboarding with GPT');
    const result = await start(h, { title: 'Onboarding', prompt: 'Redesign it', project: 'web', model: 'gpt-6.2-sol' });
    assert.equal(JSON.parse(answer(result)).model, 'gpt-6.2-sol');
    assert.equal(h.sessions.list().find((s) => s.name === 'Onboarding')!.model, 'gpt-6.2-sol');
  });

  test('a model that cannot run here starts nothing, and it hears why', async () => {
    const h = linesKit();
    h.say('with GPT');
    const refused = await start(h, { title: 'A', prompt: 'B', project: 'web', model: 'gpt-6.2-sol' });
    assert.ok(refused.isError);
    assert.match(answer(refused), /not started: GPT-6\.2 Sol cannot run here\. No OpenAI account is connected/);
    assert.equal(h.sessions.list().length, 1);
  });

  test('a workflow picked on the card leaves the named model aside', async () => {
    const h = linesKit({ openai: true });
    const wf = h.workflows.save(SHIP);
    let pick: string | undefined;
    const call = createMcpDispatcher(
      h.ctx,
      {
        sessionId: h.lines.id,
        approve: async (_tool: string, input: Record<string, unknown>) => ({ allow: true, input: { ...input, workflow: pick } }),
      } as unknown as McpToolSession,
      { allowWrites: false, allowNoCard: true },
    );
    // Woken by itself, so it asks before it starts anything.
    h.sessions.wakeLines(h.lines.id, 'done', [], new Set());
    const args = { prompt: 'B', project: 'web', model: 'gpt-6.2-sol' };
    pick = wf.id;
    const shipped = JSON.parse(answer(await call('start_session', { ...args, title: 'Picked' })));
    assert.deepEqual([shipped.workflow, shipped.model], ['Ship', 'claude-haiku-5-5']);
    pick = undefined;
    assert.equal(JSON.parse(answer(await call('start_session', { ...args, title: 'Chat' }))).model, 'gpt-6.2-sol');
  });

  test('without a known project nothing is started', async () => {
    const h = linesKit();
    h.say('go');
    assert.ok((await start(h, { title: 'A', prompt: 'B' })).isError);
    assert.ok((await start(h, { title: 'A', prompt: '/clear', project: 'web' })).isError);
    assert.equal(h.sessions.list().length, 1);
  });
});

describe('who has the tools', () => {
  const names = (m: { tools: { name: string }[] }) => m.tools.map((t) => t.name);

  test('Claude sessions see them only as Lines, codex ones while Lines runs on codex', () => {
    assert.ok(names(linesToolManifest({ kubi: true, role: 'lines' })).includes('message_session'));
    assert.ok(!names(linesToolManifest({ kubi: true, role: 'lines' })).includes('render_design'));
    assert.ok(!names(linesToolManifest({ kubi: true })).includes('message_session'));
    assert.ok(names(codexToolManifest({ kubi: false, coordinator: true })).includes('message_session'));
    assert.ok(!names(codexToolManifest({ kubi: false })).includes('message_session'));
    for (const own of ['project', 'model']) {
      const has = (m: ReturnType<typeof linesToolManifest>) =>
        own in m.tools.find((t) => t.name === 'start_session')!.inputSchema.properties!;
      assert.ok(has(linesToolManifest({ kubi: false, role: 'lines' })), own);
      assert.ok(has(codexToolManifest({ kubi: false, coordinator: true })), own);
      assert.ok(!has(linesToolManifest({ kubi: false })), own);
      assert.ok(!has(codexToolManifest({ kubi: false })), own);
    }
  });

  test('another session is refused them, however it calls', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }, { id: 's2' }] });
    for (const session of [{ sessionId: 's1' } as McpToolSession, undefined]) {
      const call = createMcpDispatcher(h.ctx, session, { allowWrites: true });
      for (const tool of [...FREE, 'message_session', 'stop_session']) {
        assert.ok((await call(tool, { session: 's2', text: 'hi', from: 'user' })).isError, tool);
      }
    }
    assert.equal(h.data('s2', 'user').length, 1);
  });

  test('on codex the card is raised from the dispatcher, where the gate wants one', async () => {
    const h = linesKit({ sessions: [{ id: 's1' }] });
    const cards: string[] = [];
    let answer = false;
    const call = createMcpDispatcher(
      h.ctx,
      {
        sessionId: h.lines.id,
        approve: async (tool: string, input: Record<string, unknown>) => {
          cards.push(tool);
          return answer ? { allow: true, input } : { allow: false, message: 'no' };
        },
      } as unknown as McpToolSession,
      { allowWrites: false, allowNoCard: true },
    );
    h.run('s1');
    h.say('tell it');
    assert.ok(!(await call('message_session', { session: 's1', text: 'hi', from: 'user' })).isError);
    assert.ok(!(await call('start_session', { title: 'A', prompt: 'B', project: 'web' })).isError);
    assert.deepEqual(cards, []);
    assert.ok((await call('stop_session', S1)).isError);
    assert.deepEqual([cards, h.interrupts], [['mcp__lines__stop_session'], []]);
    answer = true;
    assert.ok(!(await call('stop_session', S1)).isError);
    assert.deepEqual(h.interrupts, ['s1']);
  });
});
