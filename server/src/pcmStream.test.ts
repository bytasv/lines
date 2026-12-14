import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDownsampler, int16ToBase64 } from '../../web/src/lib/pcmStream.ts';

test('48 kHz to 16 kHz in arbitrary pieces equals the whole', () => {
  const tone = new Float32Array(4800).map((_, i) => Math.sin(i / 7) * 0.5);
  const whole = createDownsampler(48_000)(tone);
  const d = createDownsampler(48_000);
  const parts = [d(tone.subarray(0, 1000)), d(tone.subarray(1000, 3001)), d(tone.subarray(3001))];
  const joined = Int16Array.from(parts.flatMap((p) => [...p]));
  assert.equal(whole.length, 1600);
  assert.deepEqual(joined, whole);
});

test('a non-integer ratio (44.1 kHz) keeps time: 0.1 s in, 0.1 s out', () => {
  const d = createDownsampler(44_100);
  let n = 0;
  for (let i = 0; i < 10; i++) n += d(new Float32Array(441)).length;
  assert.ok(Math.abs(n - 1600) <= 1, String(n));
});

test('levels and clipping', () => {
  const out = createDownsampler(16_000)(Float32Array.from([0.5, -0.5, 2, -2]));
  assert.deepEqual([...out], [16384, -16384, 32767, -32768]);
});

test('base64 of little-endian samples', () => {
  assert.equal(int16ToBase64(Int16Array.from([1, -1])), Buffer.from([1, 0, 255, 255]).toString('base64'));
});
