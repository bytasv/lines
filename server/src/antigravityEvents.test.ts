import test from 'node:test';
import assert from 'node:assert/strict';
import { agyUsage, agyTextDelta } from '../../shared/antigravity.ts';

test('normalize text and count cached tokens once', () => {
  assert.equal(agyTextDelta('abc').event.delta.text, 'abc');
  assert.equal(agyUsage({ inputTokens: 40, cachedReadTokens: 10 }).input_tokens, 30);
});
