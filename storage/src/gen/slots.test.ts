import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSlots } from './slots.ts';
import { WiroError } from './wiro.ts';

const full = (words: string) => new WiroError(words, 'busy', 96);

test('the limit is learnt from a refusal, tried again later, and grows as more is taken', () => {
  let at = 0;
  const s = createSlots(() => at);
  assert.equal(s.room(), null);
  s.refused(full('With your current balance of $50.00, you can run up to 5 tasks at the same time.'));
  assert.equal(s.room(), 5);
  s.taken(5);
  assert.equal(s.room(), 5);
  at += 11 * 60_000;
  assert.equal(s.room(), 6);
  s.taken(6);
  assert.equal(s.room(), 7);
  s.refused(full('you can run up to 1 task at the same time'));
  assert.equal(s.room(), 1);
});

test('one that names no number is a pause', () => {
  let at = 0;
  const s = createSlots(() => at);
  s.refused(full('Runs you cancelled are still finishing'));
  assert.equal(s.room(), 0);
  at += 31_000;
  assert.equal(s.room(), null);
});
