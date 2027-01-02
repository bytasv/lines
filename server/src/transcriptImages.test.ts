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

test('a picture codex made shows under the reply, unless the reply names it', () => {
  const made = (path: string) =>
    normalizeCodexNotification('item/completed', { item: { type: 'imageGeneration', id: path, status: 'completed', savedPath: path, result: 'xx' } }, { newId: () => 'id', model: 'test' }).messages;
  const says = (text: string) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  const kinds = (...messages: unknown[]) => buildTranscript(events(...messages)).items.map((i) => (i.kind === 'made-files' ? i.files : i.kind));
  const end = { type: 'result', subtype: 'success', is_error: false };
  assert.deepEqual(kinds(...made('/home/a/pine.png'), says('Here is your pine.'), end), ['tool-group', 'assistant', 'result', ['/home/a/pine.png']]);
  assert.deepEqual(kinds(...made('/home/a/pine.png'), says('[Your pine](/home/a/pine.png)'), end), ['tool-group', 'assistant', 'result']);
  // A failed turn keeps its failure last: that is where Retry is.
  assert.deepEqual(kinds(...made('/home/a/pine.png'), { type: 'result', is_error: true, result: 'boom' }), ['tool-group', ['/home/a/pine.png'], 'result']);
});
