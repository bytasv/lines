import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { estimateUsd, type EstimateRun, type GenEstimate } from '../../shared/genEstimate.ts';
import { WIRO } from './genFixtures.ts';

/** wiro's own sums for what a run costs, as its price lists have them. */

const listOf = (slug: string): GenEstimate => WIRO[slug].dynamicprice!.find((p) => p.estimate)!.estimate!;
const run = (fields: EstimateRun['fields'], files: EstimateRun['files'] = {}, seconds: EstimateRun['seconds'] = { video: 0, audio: 0 }): EstimateRun => ({ fields, files, seconds });
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** One sum on its own. */
const sum = (quantity: string, fields: EstimateRun['fields'] = {}, more: Partial<GenEstimate> = {}) => estimateUsd({ parts: [{ rate: 1, quantity }], ...more }, run(fields));

describe('a price list that is a sum', () => {
  test('by the second, at the resolution’s rate', () => {
    near(estimateUsd(listOf('klingai/kling-v4-reference'), run({ duration: '5', resolution: '1080p', dynamicRange: 'sdr' })), 5 * 0.235);
    near(estimateUsd(listOf('klingai/kling-v4-reference'), run({ duration: '5', resolution: '1080p', dynamicRange: 'hdr' }, { inputVideo: 1, inputAll: 1 }, { video: 8 })), 13 * 0.141 + 5 * 0.047 + 0.007);
    near(estimateUsd(listOf('google/gemini-omni-flash-r2v'), run({ duration: 5, resolution: '720p', mode: 'reference' }, { inputImage: 2 })), 0.35 + 0.004 + 0.005);
  });

  test('by the pixel, with a length left to the model at its usual one', () => {
    const seedance = listOf('bytedance/seedance-2-6-advanced');
    const tokens = (seconds: number) => (921600 * seconds * 24) / 1024;
    near(estimateUsd(seedance, run({ duration: '5', resolution: '720p', ratio: 'adaptive', taskType: 'auto' })), tokens(5 + 1 / 24) * 0.000014625);
    near(estimateUsd(seedance, run({ duration: 'auto', resolution: '720p', ratio: '16:9', taskType: 'auto' })), tokens(10 + 1 / 24) * 0.000014625);
  });

  test('a clip of unknown length counts as a usual one, and no clip as none', () => {
    const kling = listOf('klingai/kling-v4-reference');
    const fields = { duration: '5', resolution: '720p', dynamicRange: 'sdr' };
    near(estimateUsd(kling, run(fields, { inputVideo: 1 }, { video: undefined })), 10 * 0.094);
    near(estimateUsd(kling, run(fields)), 5 * 0.157);
  });
});

describe('its language', () => {
  test('counts as sums do', () => {
    assert.equal(sum('2 + 3 * 4'), 14);
    assert.equal(sum('(2 + 3) * 4 - -1'), 21);
    assert.equal(sum('min(max(1, 5), 3) + ceil(0.2) + round(2.4) + floor(1.9)'), 7);
    assert.equal(sum('missing ?? 6 / 2'), 3);
  });

  test('holds a part to its condition', () => {
    const when = (w: string, fields = {}) => estimateUsd({ parts: [{ when: w, rate: 1, quantity: 1 }] }, run(fields, { a: 2 }));
    assert.equal(when('mode == "x" and n.a > 1', { mode: 'x' }), 1);
    assert.equal(when('mode != "x" or n.b > 0', { mode: 'x' }), null);
    assert.equal(when('size <= 10', { size: '10' }), 1);
    assert.equal(when('size > 1', { size: 'auto' }), null, 'what is no number is not more than one');
  });

  test('looks a value up, with a rest for the others', () => {
    const list: GenEstimate = { values: { per: { by: 'tier', table: { low: 1, '*': { by: 'big', table: { true: 9, '*': 4 } } } } }, parts: [{ rate: 'per', quantity: 1 }] };
    const at = (fields: EstimateRun['fields']) => estimateUsd(list, run(fields));
    assert.deepEqual([at({ tier: 'low' }), at({ tier: 'x', big: true }), at({ tier: 'x' })], [1, 9, 4]);
  });

  test('is only ever read: nothing else in it runs, and what cannot be read has no price', () => {
    for (const bad of ['process.exit(1)', 'constructor("x")', '1 +', '(1', '1; 2', 'a = 1', '`x`', '']) assert.equal(sum(bad), null, bad);
    assert.equal(sum('a', {}, { values: { a: 'b', b: 'a' } }), null, 'worked out from itself');
    assert.equal(sum('2 * nobody'), null);
    assert.equal(sum('0 - 5'), 0, 'never less than nothing');
  });
});
