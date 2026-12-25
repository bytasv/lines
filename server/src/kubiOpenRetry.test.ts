import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openRetryDelay } from '../../web/src/lib/kubiOpenRetry.ts';

/** The Design pane's automatic reloads of a document Kubi could not open (web/src/lib/kubiOpenRetry.ts). */
describe('openRetryDelay', () => {
  test('retries a failed load after 2 and 8 s, then stops', () => {
    assert.equal(openRetryDelay('load-failed', 0), 2_000);
    assert.equal(openRetryDelay('load-failed', 1), 8_000);
    assert.equal(openRetryDelay('load-failed', 2), null);
    assert.equal(openRetryDelay('load-failed', 10), null);
  });

  test('never retries what a reload cannot fix', () => {
    for (const problem of ['signedOut', 'forbidden', 'not-found', null]) {
      assert.equal(openRetryDelay(problem, 0), null, String(problem));
    }
  });

  test('rejects attempts that are not a count', () => {
    for (const attempt of [-1, Number.NaN, 1.5]) assert.equal(openRetryDelay('load-failed', attempt), null, String(attempt));
  });
});
