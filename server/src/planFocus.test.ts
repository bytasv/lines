import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldAutoOpenPlan } from '../../web/src/lib/planFocus.ts';

const arrives = { phone: false, tabFocused: true, closed: false, designing: false };

test('a new plan opens beside the chat in a focused desktop window', () => {
  assert.equal(shouldAutoOpenPlan(arrives), true);
});

test('never on a phone', () => {
  assert.equal(shouldAutoOpenPlan({ ...arrives, phone: true }), false);
});

test('never in an unfocused window, or once the user has closed a plan in the session', () => {
  assert.equal(shouldAutoOpenPlan({ ...arrives, tabFocused: false }), false);
  assert.equal(shouldAutoOpenPlan({ ...arrives, closed: true }), false);
});

test('never while the session is in Design mode', () => {
  assert.equal(shouldAutoOpenPlan({ ...arrives, designing: true }), false);
});
