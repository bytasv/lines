import test from 'node:test';
import assert from 'node:assert/strict';
import { agyAnswers, agyCall, agyQuestions, agyResultMessage, agyTextDelta, agyUsage, isUnknownAgyTool } from '../../shared/antigravity.ts';

test('the input already leaves the cached part out, and the output has the thinking in it', () => {
  assert.equal(agyTextDelta('abc').event.delta.text, 'abc');
  // A real record: 2415 + 464 + 10105 is its own total of 12984.
  const usage = agyUsage({ inputTokens: 2415, outputTokens: 464, cachedReadTokens: 10105 });
  assert.deepEqual([usage.input_tokens, usage.output_tokens, usage.cache_read_input_tokens], [2415, 464, 10105]);
});

test('known tools carry Claude\'s names, whichever of their arguments come along', () => {
  const at = (f: string) => `/repo/${f}`;
  const call = (tool: string, raw: Record<string, unknown>) => agyCall(tool, raw, at, () => 'old\n');
  assert.deepEqual(call('read_file', { Path: 'a.ts' }), { name: 'Read', input: { file_path: '/repo/a.ts' } });
  assert.deepEqual(
    call('run_command', { CommandLine: 'npm run dev', IsDaemon: true, WaitMsBeforeAsync: 500, NotificationTimeoutSeconds: 9, toolSummary: 'Dev server' }),
    { name: 'Bash', input: { command: 'npm run dev', description: 'Dev server', run_in_background: true } },
  );
  assert.deepEqual(call('write_file', { Path: 'a.ts', Content: 'new', Append: true }).input, { file_path: '/repo/a.ts', content: 'old\nnew' });
  assert.deepEqual(call('edit_file', { Path: 'a.ts', Edits: [{ Target: 'x', Replacement: 'y' }] }), {
    name: 'MultiEdit',
    input: { file_path: '/repo/a.ts', edits: [{ old_string: 'x', new_string: 'y', replace_all: true }] },
  });
  assert.equal(call('search_web', { query: 'q' }).name, 'WebSearch');
  assert.equal(call('call_mcp_tool', { ServerName: 'linear', ToolName: 'list', Arguments: {}, toolSummary: 'List' }).name, 'mcp__linear__list');
});

test('an argument Lines does not know keeps the whole call in view, under its own name', () => {
  const raw = { CommandLine: 'ls', RunAs: 'root' };
  assert.deepEqual(agyCall('run_command', raw), { name: 'run_command', input: raw });
  assert.equal(isUnknownAgyTool('run_command'), true);
  assert.equal(isUnknownAgyTool('manage_task'), true);
  for (const known of ['Bash', 'update_steps', 'mcp__linear__list']) assert.equal(isUnknownAgyTool(known), false, known);
});

test('a command that failed is an error, a search that found nothing is not', () => {
  const end = (command: string, output: string, exit_code: number) =>
    agyResultMessage({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed', rawOutput: { output, exit_code } }, { name: 'Bash', input: { command } }, 'u')!
      .message.content[0];
  assert.equal(end('npm test', 'boom', 2).is_error, true);
  assert.equal(end('rg x', '', 1).is_error, undefined);
  assert.equal(end('ls', 'a', 0).content, 'a');
});

test('several answers go back as several values, and words of the user\'s own beside them', () => {
  const form = {
    properties: {
      q1: { type: 'array', title: 'Which?', items: { anyOf: [{ const: '1', title: 'red' }, { const: '2', title: 'red, dark' }, { const: '3', title: 'blue' }] } },
      q1_other: { type: 'string' },
    },
  };
  assert.equal((agyQuestions(form).questions as { multiSelect: boolean }[])[0].multiSelect, true);
  assert.deepEqual(agyAnswers(form, { 'Which?': 'red, dark, blue, and mauve' }), { q1: ['2', '3'], q1_other: 'and mauve' });
});
