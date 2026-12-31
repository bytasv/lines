import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { costOf, draftFor, priceOf, type GenModel, type GenPrice } from '../../../shared/genAi.ts';
import { modelFromFal } from '../../../shared/genFal.ts';
import { krea3 } from './falModels.ts';
import { CHARGE_GRACE_MS, actualCost, estimateFor, jobCost, monthStart } from './pricing.ts';
import { DONE, falCatalog, fixtureCatalog } from './testKit.ts';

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
  test('a conversation as wiro charged one on 2026-12-31: by all that is sent', async () =>
    near(await cost('elevenlabs/eleven-v4-dialogue', {}, 0, 'Sarah: [excited] Did you see it? The build is green.\nGeorge: [curious] On the first try?\nSarah: Well… the fourth.'), 0.01592));
  test('by how long the text is, where wiro’s own sum says so', async () => {
    const at = (n: number) => cost('google/gemini-3-8-flash-tts', {}, 0, 'x'.repeat(n));
    near(await at(1000), 1000 / 4 * 5e-7 + 1700 * 9e-6);
    assert.ok((await at(4000)) > 3 * (await at(1000)));
  });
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
    const line = (method: GenPrice['method']): GenModel => ({ provider: 'wiro', slug: 'x/y', params: [], prices: [{ when: {}, usd: 0.01, method }], fixed: {}, name: 'X', maker: 'Y', makerId: 'x', kind: 'video', makes: 'video', blurb: '', seconds: 20, placeholder: '' });
    const run = priceOf(line('per-run-second'), {}, 0);
    near(run.total, 0.2);
    assert.equal(run.approx, true);
    near(priceOf(line('per-output-video-second'), { duration: '6' }, 0).total, 0.06);
  });
});

describe('estimates from fal’s list prices', () => {
  const fal = falCatalog();
  const cost = async (slug: string, values: Record<string, string> = {}, refs = 0, over: object = {}) => {
    const m = (await fal.get(slug))!;
    return estimateFor(m, draftFor(m, { prompt: 'x', values, refs: Array.from({ length: refs }, (_, i) => ({ ...REF, id: String(i), ...over })) }));
  };

  test('FLUX 3.1 by resolution, its references free', async () => {
    const at = async (slug: string, refs: number) => Promise.all(['1k', '2k', '4k'].map((resolution) => cost(slug, { resolution }, refs)));
    assert.deepEqual(await at('black-forest-labs/flux-3-1-image', 0), [0.03, 0.06, 0.28]);
    assert.deepEqual(await at('black-forest-labs/flux-3-1-image', 10), [0.03, 0.06, 0.28]);
    assert.deepEqual(await at('black-forest-labs/flux-3-1-image-fast', 1), [0.015, 0.04, 0.11]);
  });
  test('Krea by resolution, effort and each reference', async () => {
    const KREA = 'krea/krea-3';
    near(await cost(KREA), 0.03);
    near(await cost(KREA, { resolution: '2k' }), 0.06);
    near(await cost(KREA, { resolution: '2k', effort: 'high' }), 0.08);
    near(await cost(KREA, {}, 1), 0.05);
    near(await cost(KREA, {}, 2), 0.07);
    near(await cost(KREA, { resolution: '2k' }, 1), 0.13);
    near(await cost(KREA, { resolution: '2k' }, 2), 0.2);
    const marks = [{ id: 'm', kind: 'number', pts: [[0.5, 0.5]], comment: 'red' }];
    // The drawn copy is a picture more.
    near(await cost(KREA, { effort: 'medium' }, 1, { marks }), 0.07);
    near(await cost(KREA, { resolution: '2k' }, 1, { marks }), 0.2);
    // As regions there is no copy, and the high level.
    const byRegions = modelFromFal(krea3(true));
    near(estimateFor(byRegions, draftFor(byRegions, { prompt: 'x', values: { resolution: '2k' }, refs: [{ ...REF, marks: [{ ...marks[0], kind: 'number' }] }] })), 0.15);
  });
  test('Mureka by whose words are sung, and Qwen by the character', async () => {
    const SONG = 'mureka/v9-6-song';
    near(await cost(SONG), 0.5);
    near(await cost(SONG, { lyrics: '[verse]\nHello' }), 0.15);
    near(await cost(SONG, { lyrics: '  ', count: '2' }), 1);
    near(await cost('mureka/v9-6-instrumental', { duration: '300' }), 0.15);
    const qwen = (await fal.get('alibaba/qwen-audio-3-1-plus'))!;
    near(estimateFor(qwen, draftFor(qwen, { prompt: 'x'.repeat(1000) })), 0.03);
  });
  test('Mirelo by the second: of what is asked for, or of the clip', async () => {
    const [SFX, CLIP] = ['mirelo/sfx-2-1', 'mirelo/clip-sound-2-1'];
    near(await cost(SFX, { duration: '30', count: '2' }), 1.2);
    for (const slug of [SFX, CLIP]) {
      near(await cost(slug, {}, 1, { kind: 'video', seconds: 7.5 }), 0.15);
      near(await cost(slug, { count: '4' }, 1, { kind: 'video', seconds: 900 }), 48);
      const m = (await fal.get(slug))!;
      const unknown = costOf(m, draftFor(m, { refs: [{ id: 'v', name: 'v', kind: 'video' }] }));
      assert.deepEqual([unknown.total, unknown.approx], [0.2, true]);
    }
  });
  test('MAI is close, and says so', async () => {
    const MAI = 'microsoft/mai-image-2-7';
    near(await cost(MAI), 0.035);
    near(await cost(MAI, { resolution: '2k' }), 0.14);
    near(await cost(MAI, { count: '2' }, 2), 2 * 0.055);
    assert.equal(priceOf((await fal.get(MAI))!, {}, 1).approx, true);
  });
  test('into a photo: by the picture, and by the size it comes out at', async () => {
    near(await cost('bria/sketch-to-photo', {}, 1), 0.04);
    const BLOOM = 'topaz/bloom-realism';
    // fal's own example: 24 megapixels out are $0.96.
    near(await cost(BLOOM, { quality: '2' }, 1, { mp: 6 }), 0.96);
    near(await cost(BLOOM, { quality: '1' }, 1, { mp: 2.1 }), 0.16);
    near(await cost(BLOOM, { quality: '4' }, 1), 0.64);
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
  test('where the provider never says, the estimate holds at once', () => {
    const silent = { ...DONE, chargedUsd: null, totalUsd: null, cost: 'as-expected' as const };
    assert.equal(actualCost(silent, 0, 0.07), 0.07);
    assert.equal(actualCost({ ...silent, state: 'failed', cost: 'unsaid' }, 0, 0.07), null);
    assert.equal(actualCost({ ...silent, state: 'failed', cost: undefined, chargedUsd: 0 }, 0, 0.07), 0);
  });
  test('a job costs what its runs did', () => {
    near(jobCost([{ actualUsd: 0.1 }, { actualUsd: null }, { actualUsd: 0.2 }])!, 0.3);
    assert.equal(jobCost([{ actualUsd: null }]), null);
  });
  test('the month starts in UTC', () => assert.equal(monthStart(Date.UTC(2026, 11, 27, 23)).toISOString(), '2026-12-01T00:00:00.000Z'));
});
