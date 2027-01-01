import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyQuota } from './antigravityCli.ts';

test('quota uses consumed percentage and ignores unknown rows', () => {
  assert.equal(
    parseAgyQuota('Gemini Models\tWeekly Limit Remaining\t74%\t2027-01-08T12:21:22Z')?.windows[0].utilization,
    26
  );
  assert.equal(parseAgyQuota('unknown'), undefined);
});
