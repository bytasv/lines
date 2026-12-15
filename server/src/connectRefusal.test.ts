import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  REFUSED_RETRY_BASE_MS,
  REFUSED_RETRY_CAP_MS,
  ENROLL_REQUIRED_REASON,
  clearRefusalFor,
  refusalFor,
  refusedReconnectDelay,
  setRefusalFor,
} from '../../web/src/lib/connectRefusal.ts';

/**
 * A refusal belongs to the machine that sent it. The window links to several
 * machines at once; a secondary one refusing used to put the enroll form on the
 * connecting screen of a machine this browser was already enrolled with.
 * Tested from the server's runner because that is the only test runner this repo has.
 */
describe('refusalFor', () => {
  const refusals = { 'machine-b': 'admits a guest only through the invite link' };

  test("another machine's refusal is invisible", () => {
    assert.equal(refusalFor(refusals, 'machine-a'), null);
  });

  test("a machine sees its own refusal", () => {
    assert.equal(refusalFor(refusals, 'machine-b'), refusals['machine-b']);
  });

  test('no refusal reads as none', () => {
    assert.equal(refusalFor({}, 'machine-a'), null);
  });

  test('an inherited property name is not a refusal', () => {
    assert.equal(refusalFor({}, 'toString'), null);
  });
});

describe('setRefusalFor', () => {
  test("another machine's refusal does not replace the primary's", () => {
    // The stuck-splash bug: a guest machine refused seconds after the primary,
    // and its refusal overwrote the primary's enrollable one.
    let refusals = setRefusalFor({}, 'primary', ENROLL_REQUIRED_REASON);
    refusals = setRefusalFor(refusals, 'guest', 'admits a guest only through the invite link');
    assert.equal(refusalFor(refusals, 'primary'), ENROLL_REQUIRED_REASON);
    assert.equal(refusalFor(refusals, 'guest'), 'admits a guest only through the invite link');
  });

  test('setting the same reason again returns the same object', () => {
    const refusals = { 'machine-a': 'refused' };
    assert.equal(setRefusalFor(refusals, 'machine-a', 'refused'), refusals);
  });

  test('does not mutate its input', () => {
    const refusals = {};
    setRefusalFor(refusals, 'machine-a', 'refused');
    assert.deepEqual(refusals, {});
  });
});

describe('clearRefusalFor', () => {
  const refusals = { 'machine-a': 'enrol me', 'machine-b': 'refused' };

  test("clearing one machine leaves another machine's refusal in place", () => {
    const next = clearRefusalFor(refusals, 'machine-b');
    assert.deepEqual(next, { 'machine-a': 'enrol me' });
    assert.equal(refusalFor(refusals, 'machine-b'), 'refused', 'input untouched');
  });

  test('clearing a machine with no refusal returns the same object', () => {
    assert.equal(clearRefusalFor(refusals, 'machine-c'), refusals);
  });
});

describe('refusedReconnectDelay', () => {
  test('starts at the ordinary reconnect delay and doubles', () => {
    assert.equal(refusedReconnectDelay(1), REFUSED_RETRY_BASE_MS);
    assert.equal(refusedReconnectDelay(2), REFUSED_RETRY_BASE_MS * 2);
    assert.equal(refusedReconnectDelay(3), REFUSED_RETRY_BASE_MS * 4);
  });

  test('caps at five minutes, however long the refusals run', () => {
    assert.equal(REFUSED_RETRY_CAP_MS, 300_000);
    assert.equal(refusedReconnectDelay(9), REFUSED_RETRY_CAP_MS);
    assert.equal(refusedReconnectDelay(10_000), REFUSED_RETRY_CAP_MS);
  });

  test('a nonsense count is treated as the first refusal', () => {
    assert.equal(refusedReconnectDelay(0), REFUSED_RETRY_BASE_MS);
    assert.equal(refusedReconnectDelay(-3), REFUSED_RETRY_BASE_MS);
  });
});
