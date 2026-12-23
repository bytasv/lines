import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { messageActionsShown, revealActions, tapsMessage } from '../../web/src/lib/pointer.ts';

/**
 * The hover rule, tested from the server's runner because that is the only test
 * runner this repo has. `pointer.ts` is a pure function for exactly this reason
 * — the hook beside it touches `matchMedia`, which node does not have.
 */
describe('revealActions', () => {
  test('a mouse keeps the behaviour it always had', () => {
    assert.equal(revealActions(true, false), true);
    assert.equal(revealActions(false, false), false);
  });

  test('a finger sees the actions without hovering', () => {
    // Touch never sets `hovered`, so under the old rule delete, rewind and edit
    // simply did not exist on a phone.
    assert.equal(revealActions(false, true), true);
  });
});

describe('message actions', () => {
  test('a mouse shows them on hover, whatever was clicked', () => {
    assert.equal(messageActionsShown({ hovered: true, coarse: false, tapped: false }), true);
    assert.equal(messageActionsShown({ hovered: false, coarse: false, tapped: true }), false);
  });

  test('a finger shows them with a tap, never outright', () => {
    assert.equal(messageActionsShown({ hovered: false, coarse: true, tapped: false }), false);
    // iOS leaves the last tapped thing hovered.
    assert.equal(messageActionsShown({ hovered: true, coarse: true, tapped: false }), false);
    assert.equal(messageActionsShown({ hovered: false, coarse: true, tapped: true }), true);
  });

  test('only a tap on the message itself counts', () => {
    const tap = { coarse: true, onControl: false, selecting: false };
    assert.equal(tapsMessage(tap), true);
    assert.equal(tapsMessage({ ...tap, onControl: true }), false);
    assert.equal(tapsMessage({ ...tap, selecting: true }), false);
    // With a mouse a click on the text is just a click.
    assert.equal(tapsMessage({ ...tap, coarse: false }), false);
  });
});
