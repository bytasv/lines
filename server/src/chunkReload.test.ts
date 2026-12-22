import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LOOP_GUARD_MS, shouldReload } from '../../web/src/lib/chunkReload.ts';

/**
 * When a missing lazy chunk may reload the page (web/src/lib/chunkReload.ts).
 * Lives here because the web workspace has no test runner — same arrangement as
 * diagBuffer.test.ts.
 */

const now = 1_800_000_000_000;
const first = { now, lastAt: 0, online: true, dirty: false };

describe('shouldReload', () => {
  test('reloads on the first failure', () => {
    assert.equal(shouldReload(first), true);
  });

  test('does not reload again within the loop guard', () => {
    assert.equal(shouldReload({ ...first, lastAt: now - LOOP_GUARD_MS + 1 }), false);
  });

  test('reloads again once the loop guard has passed', () => {
    assert.equal(shouldReload({ ...first, lastAt: now - LOOP_GUARD_MS }), true);
  });

  test('does not reload while offline', () => {
    assert.equal(shouldReload({ ...first, online: false }), false);
  });

  test('does not reload over unsaved edits', () => {
    assert.equal(shouldReload({ ...first, dirty: true }), false);
  });
});
