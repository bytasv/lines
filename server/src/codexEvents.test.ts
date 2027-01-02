import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addCodexUsage,
  CODEX_NOTIFICATION,
  codexToolUseId,
  codexUsageStep,
  isCodexNotification,
  normalizeCodexNotification,
} from '@lines/shared';
import type { TokenUsageBreakdown } from '@lines/shared';

/** Deterministic ids, so a mapping assertion is about the mapping. */
function deps(extra: Record<string, unknown> = {}) {
  let n = 0;
  return { newId: () => `id${++n}`, model: 'gpt-5.6-terra', ...extra };
}

/** The `content` blocks of a normalized assistant message. */
function blocks(msg: Record<string, unknown>): Record<string, unknown>[] {
  return (msg as unknown as { message: { content: Record<string, unknown>[] } }).message.content;
}

/** The `event` payload of a normalized stream message. */
function streamOf(msg: Record<string, unknown>): Record<string, unknown> {
  return (msg as unknown as { event: Record<string, unknown> }).event;
}

const run = (method: string, params: Record<string, unknown> = {}, extra = {}) =>
  normalizeCodexNotification(method, params, deps(extra));

test('thread/started captures the resume pointer and emits nothing', () => {
  const out = run('thread/started', { thread: { id: 'th_1' } });
  assert.equal(out.threadId, 'th_1');
  assert.deepEqual(out.messages, []);
});

test('an unknown notification is inert, not an error', () => {
  // The protocol is experimental and grows; a method we do not read must not
  // break a turn.
  assert.deepEqual(run('thread/goal/updated', { threadId: 't' }), { messages: [] });
});

test('a plan update is the whole checklist, in the row Gemini’s is drawn from', () => {
  const plan = [{ step: 'Look', status: 'completed' }, { step: 'Build', status: 'inProgress' }, { step: 'Check', status: 'pending' }];
  const [call, result] = run('turn/plan/updated', { plan }).messages;
  const [use] = blocks(call!);
  assert.equal(use!.name, 'update_steps');
  assert.deepEqual(use!.input, {
    steps: [{ title: 'Look', status: 'completed' }, { title: 'Build', status: 'in_progress' }, { title: 'Check', status: 'pending' }],
  });
  assert.equal(blocks(result!)[0]!.tool_use_id, use!.id);
  assert.deepEqual(run('turn/plan/updated', { plan: [] }).messages, []);
});

// --- streaming ------------------------------------------------------------
// The envelope is what matters: `isDroppable` on the bridge and the supersede
// rule in the client store both key off kind:'sdk' + type:'stream_event'. A
// delta in any other shape would be undroppable and pile up client-side.

test('every streamed message wears the droppable stream_event envelope', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['turn/started', {}],
    ['item/started', { item: { type: 'agentMessage', id: 'i1', text: '' } }],
    ['item/agentMessage/delta', { delta: 'hi' }],
    ['item/reasoning/textDelta', { delta: 'mm' }],
  ];
  for (const [method, params] of cases) {
    const [msg] = run(method, params).messages;
    assert.equal(msg?.type, 'stream_event', method);
  }
});

test('an agent message delta streams as text, reasoning as thinking', () => {
  const text = streamOf(run('item/agentMessage/delta', { delta: 'hello' }).messages[0]);
  assert.equal(text.type, 'content_block_delta');
  assert.deepEqual(text.delta, { type: 'text_delta', text: 'hello' });

  const thinking = streamOf(run('item/reasoning/textDelta', { delta: 'hmm' }).messages[0]);
  assert.deepEqual(thinking.delta, { type: 'thinking_delta', thinking: 'hmm' });
  // The summary variant is the same phase to the user.
  const summary = streamOf(run('item/reasoning/summaryTextDelta', { delta: 'hmm' }).messages[0]);
  assert.deepEqual(summary.delta, { type: 'thinking_delta', thinking: 'hmm' });
});

test('an empty delta produces nothing rather than an empty block', () => {
  assert.deepEqual(run('item/agentMessage/delta', { delta: '' }).messages, []);
});

test('a starting item opens the block its live row needs', () => {
  const started = (item: Record<string, unknown>) =>
    streamOf(run('item/started', { item }).messages[0]).content_block;
  assert.deepEqual(started({ type: 'agentMessage', id: 'i', text: '' }), { type: 'text' });
  assert.deepEqual(started({ type: 'reasoning', id: 'i', summary: [], content: [] }), {
    type: 'thinking',
  });
  assert.deepEqual(started({ type: 'commandExecution', id: 'i', command: 'ls' }), {
    type: 'tool_use',
    name: 'Bash',
  });
});

// --- durable items --------------------------------------------------------

test('an agent message becomes an assistant text message with a uuid', () => {
  const out = run('item/completed', {
    item: { type: 'agentMessage', id: 'i1', text: 'hello' },
  });
  const msg = out.messages[0];
  assert.equal(msg.type, 'assistant');
  // The rewind anchor scan keys off this; a message without one is invisible to it.
  assert.equal(typeof msg.uuid, 'string');
  assert.deepEqual(blocks(msg), [{ type: 'text', text: 'hello' }]);
  assert.equal(msg._engine, 'codex');
});

test("codex's echo of the user's own prompt is dropped", () => {
  // Lines already wrote its own 'user' event when the prompt was sent; keeping
  // this one would double every prompt in the transcript.
  assert.deepEqual(
    run('item/completed', { item: { type: 'userMessage', id: 'i', content: [] } }).messages,
    [],
  );
});

test('reasoning prefers the readable summary over the raw trace', () => {
  const out = run('item/completed', {
    item: { type: 'reasoning', id: 'i', summary: ['short'], content: ['long raw trace'] },
  });
  assert.deepEqual(blocks(out.messages[0]), [
    { type: 'thinking', thinking: 'short', signature: '' },
  ]);
  // With no summary the raw content is better than nothing.
  const raw = run('item/completed', {
    item: { type: 'reasoning', id: 'i', summary: [], content: ['long raw trace'] },
  });
  assert.match(String(blocks(raw.messages[0])[0].thinking), /long raw trace/);
});

test('a command execution maps to a paired tool_use and tool_result', () => {
  const out = run('item/completed', {
    item: {
      type: 'commandExecution',
      id: 'i7',
      command: 'ls -la',
      aggregatedOutput: 'a\nb',
      exitCode: 0,
      status: 'completed',
    },
  });
  const [call, result] = out.messages;
  const use = blocks(call)[0];
  assert.equal(use.name, 'Bash');
  assert.deepEqual(use.input, { command: 'ls -la' });
  // Derived from the item id, not minted: this is what pairs the two messages in
  // the renderer with no shared state.
  assert.equal(use.id, codexToolUseId('i7'));
  const block = (result as unknown as { message: { content: Record<string, unknown>[] } }).message
    .content[0];
  assert.equal(block.tool_use_id, codexToolUseId('i7'));
  assert.equal(block.is_error, undefined);
});

test('a non-zero exit code makes the tool result an error', () => {
  const out = run('item/completed', {
    item: {
      type: 'commandExecution',
      id: 'i8',
      command: 'false',
      aggregatedOutput: '',
      exitCode: 1,
      status: 'completed',
    },
  });
  const block = (out.messages[1] as unknown as { message: { content: Record<string, unknown>[] } })
    .message.content[0];
  assert.equal(block.is_error, true);
});

test('a search that found nothing is not an error, and keeps its exit code in the text', () => {
  const result = (command: string, exitCode: number, aggregatedOutput: string | null = '') =>
    blocks(
      run('item/completed', {
        item: { type: 'commandExecution', id: 'i', command, aggregatedOutput, exitCode, status: 'failed' },
      }).messages[1],
    )[0];

  for (const command of [
    `/bin/zsh -lc "rg -n 'const SHIP' a.ts"`,
    `/bin/zsh -lc "ls -a | grep -E '(AGENTS|CLAUDE)'"`,
    // The code is the last command's: what came before it does not matter.
    `/bin/zsh -lc "cat a.ts\nrg -n 'x' b.ts"`,
    'test -d web && ls web; egrep x a.ts',
    `/bin/zsh -lc "python3 - <<'PY'\nexit(0)\nPY\nrg x a.ts"`,
  ]) {
    assert.equal(result(command, 1).is_error, undefined, command);
    assert.equal(result(command, 2).is_error, true, `${command}: exit 2 is a real failure`);
  }
  assert.equal(result('rg x', 1, null).content, '\nExit code: 1');

  for (const command of [
    'false',
    'rg x a.ts | wc -l',
    'npm run build && rg x dist',
    'npm run build && cat out.log | grep warning',
    'test -f a.ts || rg x b.ts',
    'cd web || exit 1; rg x src',
    'set -e; npm run build; rg x dist',
    'for f in *.ts; do grep x $f; done',
    '(npm run build && rg x dist)',
    "echo 'done; rg x'",
  ]) {
    assert.equal(result(command, 1).is_error, true, command);
  }
  // zsh refused the glob, so `rg` never ran.
  assert.equal(result('rg x src/lib/useRow*', 1, 'zsh:1: no matches found: src/lib/useRow*\n').is_error, true);
  assert.equal(result('cd web; rg x src', 1, 'bash: line 1: cd: web: No such file or directory\n').is_error, true);
});

test('a file change renders plain, never as an edit tool', () => {
  // Codex reports no before/after, so pairing it into a diff card would promise a
  // diff that does not exist — and the file-write tool names are what the
  // server's change attribution scans for.
  const out = run('item/completed', {
    item: {
      type: 'fileChange',
      id: 'i9',
      changes: [
        { path: '/repo/a.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' },
        { path: '/repo/b.ts', kind: { type: 'add' }, diff: 'b\n' },
      ],
      status: 'completed',
    },
  });
  const use = blocks(out.messages[0])[0];
  assert.equal(use.name, 'ApplyPatch');
  assert.ok(!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(String(use.name)));
  assert.equal(blocks(out.messages[1])[0].content, 'update /repo/a.ts\nadd /repo/b.ts');
});

test('items with a real Claude-shaped home use it rather than being dropped', () => {
  // Each of these has an existing home the renderer already knows how to draw, so
  // dropping them lost information for no reason.
  const toolName = (item: Record<string, unknown>) =>
    blocks(run('item/completed', { item }).messages[0])[0].name;

  // Codex sub-agents land in the Task card Claude subagents already use.
  assert.equal(
    toolName({ type: 'subAgentActivity', id: 'i', kind: 'started', agentThreadId: 't', agentPath: 'explore' }),
    'Task',
  );
  const card = (agentPath: string) =>
    blocks(run('item/completed', { item: { type: 'subAgentActivity', id: 'i', kind: 'started', agentThreadId: 't', agentPath } }).messages[0])[0]
      .input as { subagent_type: string; description: string };
  assert.deepEqual(card('/root/api_research'), { subagent_type: 'api_research', description: 'Api research', agentThreadId: 't' });
  // The Kubi helper goes by one name on every engine, however the job is called.
  assert.deepEqual(card('/root/kubi_designer_pine_row'), { subagent_type: 'kubi-designer', description: 'Pine row', agentThreadId: 't' });
  assert.equal(card('/root/kubi_designer').subagent_type, 'kubi-designer');
  // Its end, or a message to it, is news about that card, not a second one.
  for (const kind of ['completed', 'interacted']) {
    assert.deepEqual(run('item/completed', { item: { type: 'subAgentActivity', id: 'i2', kind, agentThreadId: 't', agentPath: '/root/x' } }).messages, []);
  }
  assert.equal(toolName({ type: 'functionCallOutput', id: 'i', name: 'lookup', output: 'ok' }), 'lookup');
  assert.equal(toolName({ type: 'imageView', id: 'i', path: '/tmp/a.png' }), 'ViewImage');
});

test('the compaction notification maps to the same boundary as the item', () => {
  // Two routes, one record: measured, 0.154.0 sends the item — but whichever
  // arrives, the bridge reads one boundary.
  const [msg] = run('thread/compacted', { threadId: 't' }).messages;
  assert.equal(msg.subtype, 'compact_boundary');
});

test('a compaction marker becomes the boundary the bridge already reads', () => {
  // system/compact_boundary is what self-corrects the occupancy reading and
  // records that a compaction happened — a tool card would do neither.
  const [msg] = run('item/completed', { item: { type: 'contextCompaction', id: 'i' } }).messages;
  assert.equal(msg.type, 'system');
  assert.equal(msg.subtype, 'compact_boundary');
});

test('an item with no Claude-shaped home is dropped, not invented', () => {
  // A made-up tool row would read as work the agent did not do.
  assert.deepEqual(
    run('item/completed', { item: { type: 'enteredReviewMode', id: 'i', review: 'x' } }).messages,
    [],
  );
});

// --- settling -------------------------------------------------------------

test('usage is carried forward and folded into the settling result', () => {
  const usage = {
    totalTokens: 137,
    inputTokens: 100,
    cachedInputTokens: 20,
    cacheWriteInputTokens: 5,
    outputTokens: 30,
    reasoningOutputTokens: 7,
  };
  // Usage arrives on its own notification ahead of the turn settling, carrying
  // the latest request and the thread's running total side by side.
  const total = { ...usage, totalTokens: 400, inputTokens: 300 };
  const seen = run('thread/tokenUsage/updated', { tokenUsage: { last: usage, total } });
  assert.deepEqual(seen.usage, usage);
  assert.deepEqual(seen.usageTotal, total);
  assert.deepEqual(seen.messages, []);

  // The caller sums the turn (see codexUsageStep) and hands it back to settle.
  const out = normalizeCodexNotification(
    'turn/completed',
    { turn: { id: 't', status: 'completed', durationMs: 1234 } },
    deps({ turnUsage: usage }),
  );
  const result = out.messages[0] as unknown as Record<string, unknown> & {
    usage: Record<string, number>;
  };
  assert.equal(result.type, 'result');
  assert.equal(result.is_error, false);
  // Codex counts the cached 20 as input; the SDK's field is what was not cached.
  assert.equal(result.usage.input_tokens, 80);
  // The reasoning is part of it, and carried beside it for information.
  assert.equal(result.usage.output_tokens, 30);
  assert.equal(result.usage.reasoning_output_tokens, 7);
  assert.equal(result.usage.cache_read_input_tokens, 20);
  assert.equal(result.usage.cache_creation_input_tokens, 5);
  assert.equal(result.duration_ms, 1234);
  // Codex reports tokens, never a price.
  assert.equal(result.total_cost_usd, undefined);
});

const breakdown = (inputTokens: number, outputTokens: number): TokenUsageBreakdown => ({
  totalTokens: inputTokens + outputTokens,
  inputTokens,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens,
  reasoningOutputTokens: 0,
});

test('a turn of several requests is the growth of the running total, not its last request', () => {
  // Measured against codex's rollout files: `total` grows by exactly `last` on
  // every model request, across turns. A turn making three requests spent all
  // three, though `last` only ever names one.
  let turn: TokenUsageBreakdown | undefined;
  let total: TokenUsageBreakdown | undefined = breakdown(1_000, 100); // earlier turns
  for (const request of [breakdown(500, 10), breakdown(600, 20), breakdown(700, 30)]) {
    const next: TokenUsageBreakdown = addCodexUsage(total, request)!;
    turn = addCodexUsage(turn, codexUsageStep(total, request, next));
    total = next;
  }
  assert.deepEqual(turn, breakdown(1_800, 60));
});

test('a repeated usage notification adds nothing', () => {
  const total = breakdown(1_500, 110);
  assert.deepEqual(codexUsageStep(total, breakdown(500, 10), total), breakdown(0, 0));
});

test('a running total that went down started counting again, so all of it is new', () => {
  assert.deepEqual(
    codexUsageStep(breakdown(9_000, 900), breakdown(400, 5), breakdown(700, 12)),
    breakdown(700, 12),
  );
});

test('with no running total to compare, the request the notification names is what is known', () => {
  assert.deepEqual(codexUsageStep(undefined, breakdown(400, 5), breakdown(9_000, 90)), breakdown(400, 5));
  assert.deepEqual(codexUsageStep(undefined, breakdown(400, 5), undefined), breakdown(400, 5));
});

test('a failed turn is an error result with its message, its usage and what codex says it hit', () => {
  const usage = breakdown(1_000, 50);
  const failed = (error: Record<string, unknown>) =>
    normalizeCodexNotification('turn/completed', { turn: { id: 't', status: 'failed', error } }, deps({ turnUsage: usage })).messages[0];
  const out = failed({ message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' });
  assert.equal(out.type, 'result');
  assert.equal(out.is_error, true);
  assert.equal(out.result, "You've hit your usage limit.");
  assert.equal(out._failureKind, 'quota');
  assert.equal((out.usage as { input_tokens: number }).input_tokens, 1_000);
  assert.equal(failed({ message: 'x', codexErrorInfo: 'serverOverloaded' })._failureKind, 'overloaded');
  assert.equal(failed({ message: 'x', codexErrorInfo: 'contextWindowExceeded' })._failureKind, 'context');
  assert.equal(failed({ message: 'x', codexErrorInfo: 'cyberPolicy' })._failureKind, 'filtered');
  assert.equal(failed({ message: 'x', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 500 } } })._failureKind, undefined);
});

test('the context is the latest request, never the running total', () => {
  // A real record: 13% of the window, which the total made 397%.
  const last = { ...breakdown(33_600, 400), cachedInputTokens: 30_000 };
  const total = { ...breakdown(1_024_000, 9_000), cachedInputTokens: 900_000 };
  const { contextUsage } = run('thread/tokenUsage/updated', { tokenUsage: { last, total, modelContextWindow: 258_400 } });
  assert.equal(contextUsage?.inputTokens, 3_600);
  assert.equal(contextUsage?.cacheReadTokens, 30_000);
  assert.equal(contextUsage?.outputTokens, 400);
  assert.equal(contextUsage?.maxTokens, 258_400);
});

test('an MCP result is its text and its pictures, as a Claude one is', () => {
  const out = run('item/completed', {
    item: {
      type: 'mcpToolCall', id: 'm', server: 'lines', tool: 'read_design', arguments: {}, status: 'completed', error: null,
      result: { content: [{ type: 'text', text: 'hi' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], structuredContent: null },
    },
  });
  const result = out.messages[1] as unknown as { message: { content: { content: unknown }[] }; _codex: { result: unknown } };
  assert.deepEqual(result.message.content[0].content, [
    { type: 'text', text: 'hi' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
  ]);
  assert.equal(result._codex.result, null, 'the picture is stored once');
});

test('an interrupted turn settles, and is flagged as stopped rather than failed', () => {
  const out = run('turn/completed', { turn: { id: 't', status: 'interrupted' } });
  assert.equal(out.interrupted, true);
  assert.equal(out.messages[0].type, 'result');
  assert.equal(out.messages[0].is_error, false);
});

test('only the codex envelope routes to the normalizer', () => {
  assert.equal(
    isCodexNotification({ type: CODEX_NOTIFICATION, method: 'item/started', params: {} }),
    true,
  );
  // SDK message types must never be mistaken for codex notifications — that is
  // what lets one handleWorkerEvent accept both engines.
  for (const type of ['assistant', 'user', 'result', 'system', 'stream_event']) {
    assert.equal(isCodexNotification({ type }), false, type);
  }
  // A half-built envelope is not one: params is read without a guard downstream.
  assert.equal(isCodexNotification({ type: CODEX_NOTIFICATION, method: 'x' }), false);
  assert.equal(isCodexNotification(null), false);
});

test('image generation pairs the live id with a saved path or error without retaining base64', () => {
  const item = { type: 'imageGeneration', id: 'image', result: 'encoded-picture', savedPath: '/tmp/out.png', status: 'completed' };
  const start = run('item/started', { item }).messages[0];
  const id = codexToolUseId(item.id);
  assert.deepEqual(streamOf(start).content_block, { type: 'tool_use', name: 'ImageGeneration', id, input: {} });
  const done = run('item/completed', { item }).messages;
  assert.equal(blocks(done[0])[0].id, id);
  assert.equal(blocks(done[1])[0].content, item.savedPath);
  assert.ok(!JSON.stringify(done).includes(item.result));
  const failed = run('item/completed', { item: { ...item, savedPath: undefined, status: 'failed' } }).messages;
  assert.equal(blocks(failed[1])[0].is_error, true);
});
