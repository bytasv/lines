import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { draftFor, priceOf, type GenModel, type GenPrice } from '../../../shared/genAi.ts';
import { CHARGE_GRACE_MS, actualCost, estimateFor, jobCost, monthStart } from './pricing.ts';
import { DONE, fixtureCatalog } from './testKit.ts';

const catalog = fixtureCatalog();
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const REF = { id: 'a', name: 'a.png', ratio: 16 / 9 };

describe('estimates from wiro’s own price lists', () => {
  const cost = async (slug: string, values: Record<string, string>, refs = 0, prompt = 'a cat') => {
    const m = (await catalog.get(slug))!;
    return estimateFor(m, draftFor(m, { prompt, values, refs: Array.from({ length: refs }, (_, i) => ({ ...REF, id: String(i) })) }));
  };

  test('per output file, with each image attached', async () => {
    near(await cost('google/nano-banana-2', { resolution: '4k', count: '2' }), 0.302);
    near(await cost('openai/gpt-image-2-6-flare', { aspect: '16:9', count: '4' }), 0.052);
    near(await cost('openai/gpt-image-2-6-flare', { aspect: '16:9' }, 2), 0.013 + 2 * 0.01);
  });
  test('per run, by length and size', async () => near(await cost('google/veo3-1-fast', { duration: '8', resolution: '1080p' }), 0.96));
  test('per megapixel', async () => {
    near(await cost('black-forest-labs/flux-2-pro', {}), 0.03);
    near(await cost('black-forest-labs/flux-2-pro', { resolution: '4mp' }), 0.03 + 3 * 0.015);
    near(await cost('black-forest-labs/flux-2-pro', { aspect: '1:1' }, 1), 0.045);
  });
  test('per character', async () => near(await cost('elevenlabs/eleven-v4', {}, 0, 'x'.repeat(1000)), 0.08));
  test('both halves of a split model', async () => {
    near(await cost('qwen/qwen-image', {}), 0.03);
    near(await cost('qwen/qwen-image', { count: '2' }, 1), 0.28);
  });
  test('a price reported after the run is an estimate that still counts against the cap', async () => {
    assert.ok((await cost('topaz/image-upscale', {}, 1)) > 0);
    // wiro's own sum: by the second, and more with a clip to read.
    const KLING = 'klingai/kling-v4';
    near(await cost(KLING, { duration: '5', resolution: '1080p', refsAs: 'references' }, 2), 5 * 0.235);
    const m = (await catalog.get(KLING))!;
    const refs = [REF, { id: 'v', name: 'v.mp4', kind: 'video' as const, seconds: 8 }];
    near(estimateFor(m, draftFor(m, { prompt: 'x', refs, values: { duration: '5', resolution: '1080p' } })), 13 * 0.141);
  });
  test('by the second', () => {
    const line = (method: GenPrice['method']): GenModel => ({ slug: 'x/y', params: [], prices: [{ when: {}, usd: 0.01, method }], fixed: {}, name: 'X', maker: 'Y', makerId: 'x', kind: 'video', makes: 'video', blurb: '', seconds: 20, placeholder: '' });
    const run = priceOf(line('per-run-second'), {}, 0);
    near(run.total, 0.2);
    assert.equal(run.approx, true);
    near(priceOf(line('per-output-video-second'), { duration: '6' }, 0).total, 0.06);
  });
});

describe('what it cost', () => {
  test('the charge, once booked; the list price only when it stays away', () => {
    assert.equal(actualCost(DONE, 0), 0.05);
    const unbooked = { ...DONE, chargedUsd: null };
    assert.equal(actualCost(unbooked, 0), undefined);
    assert.equal(actualCost(unbooked, CHARGE_GRACE_MS), 0.06);
  });
  test('a failure is free only when wiro says so', () => {
    const failed = { ...DONE, state: 'failed' as const };
    assert.equal(actualCost({ ...failed, chargedUsd: 0 }, 0), 0);
    assert.equal(actualCost({ ...failed, chargedUsd: null }, CHARGE_GRACE_MS), null);
  });
  test('a job costs what its runs did', () => {
    near(jobCost([{ actualUsd: 0.1 }, { actualUsd: null }, { actualUsd: 0.2 }])!, 0.3);
    assert.equal(jobCost([{ actualUsd: null }]), null);
  });
  test('the month starts in UTC', () => assert.equal(monthStart(Date.UTC(2026, 11, 27, 23)).toISOString(), '2026-12-01T00:00:00.000Z'));
});
