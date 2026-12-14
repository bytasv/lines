import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  cleanSegment,
  endOfTurnSilenceMs,
  INCOMPLETE_EXTRA_MS,
  joinSegments,
  looksComplete,
} from '../../web/src/lib/turnEnd.ts';

describe('turnEnd', () => {
  test('a finished sentence is complete', () => {
    for (const t of ['Fix the login bug.', 'Can you run the tests?', 'Do it now!', 'Ship it.)']) {
      assert.equal(looksComplete(t), true, t);
    }
  });

  test('a thought that trails off is not', () => {
    for (const t of [
      "So I'm just checking how this works and I want to see if the",
      'I want to see if the.',
      'and then...',
      'first the parser,',
      'Let me think…',
      'Also update the',
      '',
    ]) {
      assert.equal(looksComplete(t), false, t);
    }
  });

  test('an incomplete thought waits longer', () => {
    assert.equal(endOfTurnSilenceMs('Done.', 900), 900);
    assert.equal(endOfTurnSilenceMs('I want to see if the', 900), 900 + INCOMPLETE_EXTRA_MS);
  });

  test('segments are tidied and joined into one message', () => {
    assert.equal(cleanSegment("- Yeah, so I think it's cutting off"), "Yeah, so I think it's cutting off");
    assert.equal(cleanSegment('Thank you.'), '');
    assert.equal(
      joinSegments(["So I'm just checking how this works and I want to see if the", '', 'conversation works.']),
      "So I'm just checking how this works and I want to see if the conversation works.",
    );
  });
});
