import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { connectRetryDelay } from '../../web/src/lib/kubiConnectRetry.ts';

/** The Design pane's automatic retries of a failed live-components connect (web/src/lib/kubiConnectRetry.ts). */
describe('connectRetryDelay', () => {
  test('waits 5, 15 and 30 s for the first three retries', () => {
    assert.equal(connectRetryDelay(0), 5_000);
    assert.equal(connectRetryDelay(1), 15_000);
    assert.equal(connectRetryDelay(2), 30_000);
  });

  test('stops after three retries', () => {
    assert.equal(connectRetryDelay(3), null);
    assert.equal(connectRetryDelay(10), null);
  });

  test('rejects attempts that are not a count', () => {
    assert.equal(connectRetryDelay(-1), null);
    assert.equal(connectRetryDelay(Number.NaN), null);
    assert.equal(connectRetryDelay(1.5), null);
  });
});
