import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TranscriptEvent } from '@lines/shared';
import { backgroundTaskOrigins } from '../../web/src/lib/transcript.ts';

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: 1_000 * seq, kind, data });

const prompt = () => ev('user', { text: 'Go' });
const assistant = (...content: unknown[]) => ev('sdk', { type: 'assistant', message: { content } });
const text = (value: string) => ({ type: 'text', text: value });
const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id, name, input });
const started = (task_id: string, extra: Record<string, unknown>) =>
  ev('sdk', { type: 'system', subtype: 'task_started', task_id, ...extra });

describe('backgroundTaskOrigins', () => {
  test('a subagent: its type, start, prompt, reason and launching call', () => {
    const launch = assistant(
      text('Mapping the composer first.'),
      call('t1', 'Task', { subagent_type: 'Explore', prompt: 'Map the composer column' }),
    );
    const start = started('a', { task_type: 'local_agent', subagent_type: 'Explore', prompt: 'Map the composer column', tool_use_id: 't1' });
    const origin = backgroundTaskOrigins([prompt(), launch, start], [{ id: 'a', type: 'local_agent' }]).get('a');
    assert.deepEqual(origin, {
      kind: 'Explore agent',
      subagentType: 'Explore',
      startedAt: start.ts,
      runs: 'Map the composer column',
      reason: 'Mapping the composer first.',
      seq: launch.seq,
      toolUseId: 't1',
    });
  });

  test("the agent type comes from the launching call when the start event doesn't say", () => {
    const events = [
      prompt(),
      assistant(call('t1', 'Agent', { subagent_type: 'caveman:cavecrew-reviewer', prompt: 'Review' })),
      started('a', { task_type: 'local_agent', tool_use_id: 't1' }),
    ];
    const origin = backgroundTaskOrigins(events, [{ id: 'a', type: 'local_agent' }]).get('a');
    assert.equal(origin?.subagentType, 'caveman:cavecrew-reviewer');
    assert.equal(origin?.kind, 'caveman:cavecrew-reviewer agent');
  });

  test('a Bash task carries its command and no agent type', () => {
    const events = [
      prompt(),
      assistant(call('t1', 'Bash', { command: 'npm run dev -w web', run_in_background: true })),
      started('b', { task_type: 'local_bash', tool_use_id: 't1' }),
    ];
    const origin = backgroundTaskOrigins(events, [{ id: 'b', type: 'local_bash' }]).get('b');
    assert.equal(origin?.kind, 'Bash');
    assert.equal(origin?.runs, 'npm run dev -w web');
    assert.equal(origin?.subagentType, undefined);
  });

  test('a task whose start is not loaded gets only its kind', () => {
    const origins = backgroundTaskOrigins([prompt()], [
      { id: 'a', type: 'local_agent' },
      { id: 'w', type: 'local_workflow' },
    ]);
    assert.deepEqual(origins.get('a'), { kind: 'Agent' });
    assert.deepEqual(origins.get('w'), { kind: 'local_workflow' });
  });

  test('two launches with no text of their own share the narration before them, within the turn', () => {
    const tasks = [
      { id: 'a', type: 'local_bash' },
      { id: 'b', type: 'local_bash' },
    ];
    const launches = [
      assistant(call('t1', 'Bash', { command: 'sleep 1' })),
      started('a', { task_type: 'local_bash', tool_use_id: 't1' }),
      assistant(call('t2', 'Bash', { command: 'sleep 2' })),
      started('b', { task_type: 'local_bash', tool_use_id: 't2' }),
    ];
    const shared = backgroundTaskOrigins([prompt(), assistant(text('Starting both.')), ...launches], tasks);
    assert.equal(shared.get('a')?.reason, 'Starting both.');
    assert.equal(shared.get('b')?.reason, 'Starting both.');

    const earlierTurn = backgroundTaskOrigins([assistant(text('Old news.')), prompt(), ...launches], tasks);
    assert.equal(earlierTurn.get('a')?.reason, undefined);
  });
});
