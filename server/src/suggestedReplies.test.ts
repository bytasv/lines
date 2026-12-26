import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TranscriptEvent } from '@lines/shared';
import { currentSuggestions, firstSaidAfter } from '../../web/src/lib/suggestedReplies.ts';

/**
 * Which suggested replies still apply (web/src/lib/suggestedReplies.ts). Lives
 * here because the web workspace has no test runner.
 */

const list = (...rows: [TranscriptEvent['kind'], unknown][]): TranscriptEvent[] =>
  rows.map(([kind, data], seq) => ({ seq, ts: 1, kind, data }));

const user = (text = 'go'): [TranscriptEvent['kind'], unknown] => ['user', { text }];
const says = (extra = {}): [TranscriptEvent['kind'], unknown] => [
  'sdk',
  { type: 'assistant', message: { content: [{ type: 'text', text: 'Push?' }] }, ...extra },
];
const result: [TranscriptEvent['kind'], unknown] = ['sdk', { type: 'result', subtype: 'success' }];
const offer = (resultSeq: number, replies = ['Push']): [TranscriptEvent['kind'], unknown] => [
  'reply-suggestions',
  { resultSeq, replies },
];

test('replies for the last result apply', () => {
  assert.deepEqual(currentSuggestions(list(user(), says(), result, offer(2)))?.replies, ['Push']);
});

test('bookkeeping after the result does not matter, on either side of the replies', () => {
  const events = list(
    user(), says(), result,
    ['turn-summary', { resultSeq: 2, summary: 'x' }],
    offer(2),
    ['workflow', { event: 'waiting-approval', stepIndex: 0 }],
    ['sdk', { type: 'system', subtype: 'status' }],
    says({ parent_tool_use_id: 'toolu_1' }),
  );
  assert.deepEqual(currentSuggestions(events)?.replies, ['Push']);
});

test('none without an offer, or with one for an older turn', () => {
  assert.equal(currentSuggestions([]), null);
  assert.equal(currentSuggestions(list(user(), says(), result)), null);
  assert.equal(currentSuggestions(list(user(), says(), result, says(), result, offer(2))), null);
});

test('none once anything newer was said', () => {
  const before = [user(), says(), result, offer(2)];
  assert.equal(currentSuggestions(list(...before, user('no'))), null);
  assert.equal(currentSuggestions(list(...before, ['interject', { text: 'wait' }])), null);
  assert.equal(currentSuggestions(list(...before, says())), null);
  assert.equal(currentSuggestions(list(...before, result)), null);
});

test('the latest of two offers for one result wins', () => {
  assert.deepEqual(currentSuggestions(list(user(), says(), result, offer(2, ['A']), offer(2, ['B'])))?.replies, ['B']);
});

test('firstSaidAfter finds the message a picked reply becomes', () => {
  const events = list(user(), says(), result, offer(2), user('Push'), says(), result, user('later'));
  assert.deepEqual(firstSaidAfter(events, 2), { seq: 4, text: 'Push' });
  assert.equal(firstSaidAfter(events.slice(0, 4), 2), null);
});
