import assert from 'node:assert/strict';
import { test } from 'node:test';
import { peaksOf } from '../../web/src/lib/soundPeaks.ts';

test('the shape of a sound: the loudest of each stretch, against the loudest of all', () => {
  assert.deepEqual(peaksOf(new Float32Array([0, -0.5, 0.25, 0.1, 0, 0]), 3), [100, 50, 0]);
  assert.deepEqual(peaksOf(new Float32Array(4), 2), [0, 0], 'silence');
  assert.equal(peaksOf(new Float32Array(2), 3), undefined, 'too short to have one');
});
