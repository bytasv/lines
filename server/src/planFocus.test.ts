import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldAutoOpenPlanFocus } from '../../web/src/lib/planFocus.ts';

test('a plan card opens focus mode in a focused tab', () => {
  assert.equal(shouldAutoOpenPlanFocus({ tabFocused: true, dismissed: false, designing: false }), true);
});

test('never in a background tab, or once dismissed', () => {
  assert.equal(shouldAutoOpenPlanFocus({ tabFocused: false, dismissed: false, designing: false }), false);
  assert.equal(shouldAutoOpenPlanFocus({ tabFocused: true, dismissed: true, designing: false }), false);
});

test('never while the session is in Design mode', () => {
  assert.equal(shouldAutoOpenPlanFocus({ tabFocused: true, dismissed: false, designing: true }), false);
});
