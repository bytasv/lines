import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TranscriptEvent } from '@lines/shared';
import { lastSaid } from '../../web/src/lib/lastSaid.ts';

/** The line under a session in the phone's open sessions. */

let seq = 0;
const ev = (kind: string, data: unknown) => ({ seq: ++seq, ts: seq, kind, data }) as unknown as TranscriptEvent;
const agent = (text: string, extra: object = {}) =>
  ev('sdk', { type: 'assistant', message: { content: [{ type: 'text', text }] }, ...extra });

describe('the last thing said', () => {
  test('is the agent’s last words, past the tool calls and results after them', () => {
    const events = [
      ev('user', { text: 'Cap the delay' }),
      agent('Looking.'),
      agent('Done. It caps at 30 s.'),
      ev('sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: {} }] } }),
      ev('sdk', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] } }),
      ev('sdk', { type: 'result', is_error: false, result: 'Done. It caps at 30 s.' }),
    ];
    assert.equal(lastSaid(events), 'Done. It caps at 30 s.');
  });

  test('is the prompt until it has been answered', () => {
    assert.equal(lastSaid([agent('Done.'), ev('user', { text: 'Now the tests' })]), 'Now the tests');
  });

  test('is why a turn failed', () => {
    assert.equal(
      lastSaid([ev('user', { text: 'Go' }), ev('sdk', { type: 'result', is_error: true, result: 'API Error: 529' })]),
      'API Error: 529',
    );
  });

  test('leaves a subagent’s words out', () => {
    assert.equal(lastSaid([agent('Asking two agents.'), agent('Found it.', { parent_tool_use_id: 'task' })]), 'Asking two agents.');
  });

  test('is one plain line, without its code', () => {
    const text = '## Done\n\n- caps at **30 s**\n- see [the file](web/src/ws.ts) and `nextDelay`\n\n```ts\nconst a = 1;\n```\n\nBoth pass.';
    assert.equal(lastSaid([agent(text)]), 'Done caps at 30 s see the file and nextDelay Both pass.');
  });

  test('is nothing where nothing is loaded', () => {
    assert.equal(lastSaid([]), null);
    assert.equal(lastSaid([ev('sdk', { type: 'system', subtype: 'init' })]), null);
  });
});
