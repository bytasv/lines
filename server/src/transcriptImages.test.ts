import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeCodexNotification, type TranscriptEvent } from '@lines/shared';
import { buildTranscript } from '../../web/src/lib/transcript.ts';

const events = (...messages: unknown[]): TranscriptEvent[] =>
  messages.map((data, seq) => ({ kind: 'sdk', data, seq, ts: seq }));

test('parallel MCP pictures settle independently and stop at turn end', () => {
  const call = (id: string, input = {}, name = 'mcp__image_gen__imagegen') => ({ type: 'tool_use', id, input, name });
  const start = { type: 'assistant', message: { content: [
    call('new'), call('edit', { referenced_image_paths: ['/tmp/source.png'] }), call('clip', {}, 'mcp__video__generate_video'),
  ] } };
  const done = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'new', content: 'done' }] } };
  assert.deepEqual([...buildTranscript(events(start)).pictures], [['new', undefined], ['edit', '/tmp/source.png']]);
  assert.deepEqual([...buildTranscript(events(start, done)).pictures], [['edit', '/tmp/source.png']]);
  assert.equal(buildTranscript(events(start, done, { type: 'result', is_error: true })).pictures.size, 0);
});

test('Codex native and wrapped MCP calls appear at stream start and leave on completion', () => {
  for (const item of [
    { type: 'imageGeneration', id: 'native', status: 'completed' },
    { type: 'mcpToolCall', id: 'edit', server: 'image_gen', tool: 'imagegen', arguments: { referenced_image_paths: ['/edit.png'] } },
  ]) {
    const run = (method: string) => normalizeCodexNotification(method, { item }, { newId: () => 'id', model: 'test' }).messages;
    const start = run('item/started');
    assert.deepEqual([...buildTranscript(events(...start)).pictures], [['codex_' + item.id, item.arguments?.referenced_image_paths[0]]]);
    assert.equal(buildTranscript(events(...start, ...run('item/completed'))).pictures.size, 0);
  }
});
