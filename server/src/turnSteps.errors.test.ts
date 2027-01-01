import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TranscriptItem } from '../../web/src/lib/transcript.ts';
import { turnSteps } from '../../web/src/lib/turnSteps.ts';

const actions: TranscriptItem = {
  kind: 'tool-group',
  key: 'checks',
  tools: ['first', 'second'].map((id) => ({
    type: 'tool', id, name: 'Bash', input: { command: id }, isError: true, result: `${id} failed`,
  })),
};

test('multiple errors stay available in step details without failing the turn', () => {
  for (const live of [true, false]) {
    const entries = turnSteps([actions], live);
    assert.equal(entries.length, 1);
    const [step] = entries;
    assert.equal(step.kind, 'step');
    assert.equal(step.status, live ? 'active' : 'done');
    assert.deepEqual(step.items, [actions]);
    assert.deepEqual(step.tools.map((tool) => tool.result), ['first failed', 'second failed']);
  }
});

test('attention, stopped turns and turn errors remain visible after failed actions', () => {
  for (const item of [
    { kind: 'permission', key: 'prompt', data: { toolName: 'Bash' } },
    { kind: 'result', key: 'stop', stopped: true, isError: false },
    { kind: 'result', key: 'failure', stopped: false, isError: true },
  ] as TranscriptItem[]) {
    const entries = turnSteps([actions, item], item.kind === 'permission');
    assert.deepEqual(entries.at(-1), { kind: 'passthrough', item });
  }
});
