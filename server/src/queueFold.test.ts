import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { QUEUE_FOLD_AT, isQueueFolded, wheelLeavesList } from '../../web/src/lib/queueFold.ts';

describe('isQueueFolded', () => {
  test('open up to four messages, folded from five', () => {
    assert.equal(QUEUE_FOLD_AT, 5);
    assert.equal(isQueueFolded({ count: 4, choice: null, editing: false }), false);
    assert.equal(isQueueFolded({ count: 5, choice: null, editing: false }), true);
  });

  test("the user's choice wins both ways", () => {
    assert.equal(isQueueFolded({ count: 9, choice: false, editing: false }), false);
    assert.equal(isQueueFolded({ count: 1, choice: true, editing: false }), true);
  });

  test('never folded while a message is being edited', () => {
    assert.equal(isQueueFolded({ count: 9, choice: null, editing: true }), false);
    assert.equal(isQueueFolded({ count: 9, choice: true, editing: true }), false);
  });
});

describe('wheelLeavesList', () => {
  const list = (scrollTop: number) => ({ scrollTop, scrollHeight: 320, clientHeight: 154 });

  test('at the top only the way up leaves', () => {
    assert.equal(wheelLeavesList(-10, list(0)), true);
    assert.equal(wheelLeavesList(10, list(0)), false);
  });

  test('in the middle the list keeps the wheel', () => {
    assert.equal(wheelLeavesList(-10, list(80)), false);
    assert.equal(wheelLeavesList(10, list(80)), false);
  });

  test('at the bottom only the way down leaves, a fraction of a pixel short included', () => {
    assert.equal(wheelLeavesList(10, list(166)), true);
    assert.equal(wheelLeavesList(10, list(165.4)), true);
    assert.equal(wheelLeavesList(-10, list(166)), false);
  });

  test('a list shorter than its cap never keeps it', () => {
    const short = { scrollTop: 0, scrollHeight: 64, clientHeight: 64 };
    assert.equal(wheelLeavesList(-10, short), true);
    assert.equal(wheelLeavesList(10, short), true);
  });
});
