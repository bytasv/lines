import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

/**
 * A machine that requires an enrolled key is remembered across reloads, so the
 * first dial after a reload or wake goes straight to the quiet enrollment hold
 * instead of re-learning the requirement from a refused plaintext frame.
 */

const backing = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => backing.get(k) ?? null,
  setItem: (k: string, v: string) => void backing.set(k, v),
  removeItem: (k: string) => void backing.delete(k),
};

const { forgetRequiresEnrollment, rememberRequiresEnrollment, requiresEnrollment } = await import(
  '../../web/src/lib/connectRefusal.ts'
);

describe('requiresEnrollment', () => {
  beforeEach(() => backing.clear());

  test('nothing is required before a refusal', () => {
    assert.equal(requiresEnrollment('a'), false);
  });

  test('remembered per machine, in storage', () => {
    rememberRequiresEnrollment('a');
    rememberRequiresEnrollment('a');
    assert.equal(requiresEnrollment('a'), true);
    assert.equal(requiresEnrollment('b'), false);
    assert.deepEqual(JSON.parse(backing.get('lines.e2ee.requires')!), ['a']);
  });

  test('forgetting one machine keeps the others', () => {
    rememberRequiresEnrollment('a');
    rememberRequiresEnrollment('b');
    forgetRequiresEnrollment('a');
    assert.equal(requiresEnrollment('a'), false);
    assert.equal(requiresEnrollment('b'), true);
    forgetRequiresEnrollment('b');
    assert.equal(backing.has('lines.e2ee.requires'), false);
  });

  test('corrupt storage reads as nothing required', () => {
    backing.set('lines.e2ee.requires', '{not json');
    assert.equal(requiresEnrollment('a'), false);
    backing.set('lines.e2ee.requires', '{"a":true}');
    assert.equal(requiresEnrollment('a'), false);
  });
});
