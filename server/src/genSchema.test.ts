import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  attach,
  carryOver,
  costOf,
  defaultValues,
  detach,
  draftBlock,
  draftFor,
  filesSent,
  genTaskCounts,
  genTitle,
  givenTo,
  isChoice,
  listPrice,
  normalizeGenAnswer,
  optionsWith,
  NOTHING_GIVEN,
  optionPrice,
  paramsFor,
  priceOf,
  promptFor,
  settingsOf,
  switchModel,
  tagsIn,
  takesInWords,
  viewOf,
  type GenModel,
  type GenRef,
  type PictureMark,
} from '@lines/shared';
import { falInput, falSize, modelFromFal, regionOf } from '../../shared/genFal.ts';
import { modelFromWiro, wiroInput, type WiroTool } from '../../shared/genWiro.ts';
import { BLOOM_REALISM, FLUX_3_1, krea3, MAI_IMAGE_2_7, MAI_VOICE_2_1, MIRELO_CLIP, MIRELO_SFX, MUREKA_SONG, QWEN_AUDIO_PLUS, SKETCH_TO_PHOTO } from '../../storage/src/gen/falModels.ts';
import { CURATED } from '../../storage/src/gen/curated.ts';
import tools from '../../storage/src/gen/fixtures/wiro-tools.json' with { type: 'json' };
import { FLUX, GEMINI, GPT, KLING, MINIMAX, NANO, QWEN, SEEDANCE, UPSCALE, VEO, VOICE } from './genFixtures.ts';

const REF: GenRef = { id: 'a1', name: 'desk.jpg', ratio: 3 / 2 };
/** What a model is given of so many pictures. */
const givenOf = (m: GenModel, images: number) => (images ? givenTo(m, { refs: Array.from({ length: images }, (_, i) => ({ ...REF, id: `a${i}` })) }) : NOTHING_GIVEN);
const param = (m: GenModel, id: string, attached = false) => paramsFor(m, givenOf(m, attached ? 1 : 0)).find((p) => p.id === id);
const run = (files: string[] = [], over = {}) => ({ files, count: 1, seed: 42, ...over });

describe('a wiro model in Lines’ own shape', () => {
  test('the same setting has one id, whatever the model calls it', () => {
    assert.equal(param(NANO, 'aspect')?.field, 'aspectRatio');
    assert.equal(param(GPT, 'aspect')?.field, 'ratio');
    assert.equal(param(VEO, 'duration')?.field, 'durationSeconds');
    assert.equal(param(GPT, 'effort')?.field, 'complexity');
    for (const m of [NANO, FLUX, GPT, VEO]) assert.equal(param(m, 'aspect')?.concept, 'aspect');
  });

  test('the same value is spelled one way, and sent the model’s way', () => {
    assert.ok(param(NANO, 'resolution')?.options?.some((o) => o.value === '1k' && o.send === '1K'));
    assert.ok(param(GPT, 'resolution')?.options?.some((o) => o.value === '1k' && o.send === undefined));
    assert.deepEqual(
      param(VEO, 'aspect')?.options?.map((o) => [o.value, o.send]),
      [['auto', 'match_input_image'], ['16:9', undefined], ['9:16', undefined]],
    );
  });

  test('a width and a height become a ratio and a size', () => {
    assert.equal(FLUX.sized, true);
    assert.equal(param(FLUX, 'width'), undefined);
    assert.ok(param(FLUX, 'aspect') && param(FLUX, 'resolution'));
    const draft = draftFor(FLUX, { prompt: 'x', values: { aspect: '16:9' } });
    const input = wiroInput(FLUX, draft, run());
    assert.deepEqual([input.width, input.height], [1360, 768]);
    assert.ok(!('aspect' in input) && !('resolution' in input));
    // Never past what it takes, whatever the shape.
    const wide = wiroInput(FLUX, { ...draft, values: { ...draft.values, aspect: '21:9', resolution: '4mp' } }, run());
    assert.equal(wide.width, 2048);
  });

  test('images: optional, or what the model works from', () => {
    assert.deepEqual([NANO.needsRef, NANO.references?.takes.image?.max], [undefined, 14]);
    assert.equal(UPSCALE.needsRef, true);
    assert.equal(VOICE.references, undefined);
    assert.equal(draftBlock(UPSCALE, draftFor(UPSCALE)), 'Add the image to upscale first');
    assert.equal(draftBlock(UPSCALE, draftFor(UPSCALE, { refs: [REF] })), null);
    assert.equal(draftBlock(NANO, draftFor(NANO)), 'Write a prompt first');
  });
});

describe('what a run sends', () => {
  test('effort on Auto is left out', () => {
    const draft = draftFor(GPT, { prompt: 'x' });
    assert.ok(!('complexity' in wiroInput(GPT, draft, run())));
    assert.equal(wiroInput(GPT, { ...draft, values: { ...draft.values, effort: 'high' } }, run()).complexity, 'high');
  });

  test('Auto with an image, on each kind of model', () => {
    const at = (m: GenModel) => wiroInput(m, draftFor(m, { prompt: 'x', refs: [REF] }), run(['https://x/a.jpg']));
    // One with its own auto.
    assert.equal(at(NANO).aspectRatio, '');
    // One with none: the nearest ratio it has.
    assert.equal(at(GPT).ratio, '3:2');
    // One that takes a size: none at all.
    assert.ok(!('width' in at(FLUX)));
    // A clip keeps the shape of its start frame.
    assert.equal(at(VEO).aspectRatio, 'match_input_image');
    assert.deepEqual(at(NANO).inputImage, ['https://x/a.jpg']);
  });

  test('a seed left alone is a new one each run', () => {
    assert.equal(wiroInput(FLUX, draftFor(FLUX, { prompt: 'x' }), run()).seed, 42);
    assert.equal(wiroInput(FLUX, draftFor(FLUX, { prompt: 'x', values: { seed: '7' } }), run()).seed, 7);
  });

  test('one task per result, unless the model counts by itself', () => {
    assert.deepEqual(genTaskCounts(NANO, draftFor(NANO, { values: { count: '2' } })), [1, 1]);
    assert.deepEqual(genTaskCounts(GPT, draftFor(GPT, { values: { count: '4' } })), [4]);
    assert.equal(wiroInput(GPT, draftFor(GPT, { prompt: 'x' }), run([], { count: 4 })).samples, 4);
  });
});

describe('settings with an image, and from model to model', () => {
  test('every image model offers Auto once an image is there', () => {
    const first = (m: GenModel, attached: boolean) => param(m, 'aspect', attached)!.options![0];
    assert.equal(first(GPT, false).value, '1:1');
    assert.deepEqual([first(GPT, true).value, first(GPT, true).hint], ['auto', 'As your image']);
    assert.equal(first(NANO, false).hint, 'Model decides');
    assert.equal(first(NANO, true).hint, 'As your image');
    assert.equal(first(VEO, true).hint, 'As the start frame');
    assert.equal(param(GPT, 'aspect', true)!.options!.filter((o) => o.value === 'auto').length, 1);
  });

  test('a split model has the other half’s settings and price with an image', () => {
    assert.equal(param(QWEN, 'steps')?.initial, '25');
    assert.equal(param(QWEN, 'steps', true)?.initial, '45');
    assert.equal(costOf(QWEN, draftFor(QWEN, { prompt: 'x' })).total, 0.03);
    assert.equal(costOf(QWEN, draftFor(QWEN, { prompt: 'x', refs: [REF] })).total, 0.14);
  });

  test('carryOver keeps what the next model has, and the nearest shape', () => {
    const kept = carryOver({ aspect: '4:1', resolution: '2k' }, paramsFor(NANO), paramsFor(GPT));
    assert.deepEqual(kept, { resolution: '2k', aspect: '16:9' });
    assert.deepEqual(carryOver({ aspect: 'auto' }, paramsFor(NANO), paramsFor(GPT)), {});
  });

  test('how many starts again when the type changes, and stays otherwise', () => {
    const four = draftFor(NANO, { prompt: 'x', values: { count: '4' } });
    assert.equal(switchModel(four, NANO, GPT, false).values.count, '4');
    assert.equal(switchModel(four, NANO, VEO, false).values.count, '1');
  });

  test('an image waits in the draft for the next model that takes one', () => {
    const draft = draftFor(NANO, { prompt: 'x', refs: [REF] });
    const voice = switchModel(draft, NANO, VOICE, false);
    assert.deepEqual(voice.refs, [REF]);
    assert.equal(switchModel(voice, VOICE, GPT, false).values.aspect, 'auto');
  });
});

describe('priceOf', () => {
  const price = (m: GenModel, values = {}, chars = 0, images = 0) => priceOf(m, { ...defaultValues(m, givenOf(m, images)), ...values }, chars, givenOf(m, images));

  test('by the tier, times how many', () => {
    assert.equal(price(NANO).total, 0.067);
    assert.equal(price(NANO, { resolution: '4k', count: '2' }).total, 0.302);
    assert.equal(price(VEO, { duration: '8', resolution: '1080p' }).total, 0.96);
  });

  test('each image given adds its own', () => {
    assert.equal(Number(price(GPT, { aspect: '16:9' }, 0, 2).total.toFixed(4)), 0.033);
  });

  test('a shape left to the model is priced at the dearest, and says it is about', () => {
    const auto = price(GPT, { aspect: 'auto' }, 0, 1);
    assert.equal(auto.approx, true);
    assert.equal(Number(auto.total.toFixed(4)), 0.035);
    assert.equal(price(GPT, { aspect: '16:9' }, 0, 1).approx, false);
  });

  test('by megapixel, by character, and when only the run will tell', () => {
    assert.equal(Number(price(FLUX, { resolution: '4mp' }).total.toFixed(4)), 0.075);
    assert.equal(Number(price(VOICE, {}, 500).total.toFixed(4)), 0.04);
    assert.deepEqual([price(UPSCALE, {}, 0, 1).total, price(UPSCALE, {}, 0, 1).approx], [0.25, true]);
  });

  test('a line break and a quote are charged as two characters', () => {
    const prompt = 'He said "go".\nIt\'s on.';
    assert.equal(costOf(VOICE, draftFor(VOICE, { prompt })).total, priceOf(VOICE, defaultValues(VOICE), prompt.length + 4).total);
  });

  test('a choice shows its price only where it has one', () => {
    const resolution = param(NANO, 'resolution')!;
    assert.equal(optionPrice(NANO, defaultValues(NANO), resolution, '4k'), 0.151);
    assert.equal(optionPrice(NANO, defaultValues(NANO), param(NANO, 'safetySetting')!, 'OFF'), null);
    assert.equal(listPrice(VEO), '$0.10/s');
    assert.equal(listPrice(VOICE), '$0.08/1K chars');
    assert.equal(listPrice(UPSCALE, givenOf(UPSCALE, 1)), '≈$0.25');
  });
});

describe('normalizeGenAnswer', () => {
  test('keeps what the model has and drops the rest for its own', () => {
    const got = normalizeGenAnswer(NANO, {
      model: NANO.slug,
      prompt: 'a cat',
      values: { aspect: '16:9', resolution: '16k', count: 2, disableSafetyChecker: 'true' },
      refs: [],
      folder: '',
      extra: 'x',
    })!;
    assert.deepEqual(got, {
      model: NANO.slug,
      prompt: 'a cat',
      refs: [],
      folder: null,
      values: { count: '2', aspect: '16:9', resolution: '1k', safetySetting: 'OFF' },
    });
  });

  test('no more than the counts on offer, and no more images than it takes', () => {
    assert.equal(normalizeGenAnswer(NANO, { model: NANO.slug, values: { count: '100' } })!.values.count, '1');
    const refs = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, name: 'x' }));
    assert.equal(normalizeGenAnswer(VEO, { model: VEO.slug, refs })!.refs.length, 2, 'the first and the last frame');
    assert.deepEqual(normalizeGenAnswer(VOICE, { model: VOICE.slug, refs })!.refs, []);
    assert.deepEqual(normalizeGenAnswer(NANO, { model: NANO.slug, refs: [{ name: 'no id' }, null, 'x'] })!.refs, []);
  });

  test('is nothing at all for another model, or for no draft', () => {
    for (const raw of [null, 'x', [], {}, { model: 'other/model', prompt: 'x' }]) assert.equal(normalizeGenAnswer(NANO, raw), null);
  });
});

test('a card is headed by what it makes', () => {
  assert.equal(genTitle('image', 2, []), 'Two pictures');
  assert.equal(genTitle('image', 1, [REF]), 'A picture from desk.jpg');
  assert.equal(genTitle('video', 1, [REF]), 'A clip from desk.jpg');
  assert.equal(genTitle('image', 1, [REF, REF]), 'A picture from 2 images');
});

const picture = (id: string): GenRef => ({ id, name: `${id}.png`, ratio: 1 });
const MOVE: GenRef = { id: 'move', name: 'walk.mp4', kind: 'video', ratio: 16 / 9, seconds: 6 };
const SAID: GenRef = { id: 'said', name: 'voice.mp3', kind: 'audio', seconds: 4 };
const labels = (m: GenModel, draft: Parameters<typeof givenTo>[1]) => givenTo(m, draft).refs.map((r) => `${r.ref.id}: ${r.label}`);

describe('what is attached, and as what', () => {
  test('one picture starts a clip; two of them, a clip or a sound are references', () => {
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a')] }), ['a: Start frame']);
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a'), picture('b')] }), ['a: Image 1', 'b: Image 2']);
    assert.deepEqual(labels(SEEDANCE, { refs: [MOVE] }), ['move: Video 1']);
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a'), MOVE, picture('b'), SAID] }), ['a: Image 1', 'move: Video 1', 'b: Image 2', 'said: Audio 1']);
  });

  test('naming one in the prompt makes it a reference, and what somebody chose stands', () => {
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a')], prompt: '@Image 1 waves' }), ['a: Image 1']);
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a')], prompt: '@Image 1 waves', values: { refsAs: 'frames' } }), ['a: Start frame']);
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a'), picture('b')], values: { refsAs: 'frames' } }), ['a: Start frame', 'b: End frame']);
    assert.deepEqual(labels(SEEDANCE, { refs: [picture('a')], values: { refsAs: 'references' } }), ['a: Image 1']);
  });

  test('a clip is a picture to a model that takes no clips, and a sound is nothing to it', () => {
    assert.deepEqual(labels(NANO, { refs: [picture('a'), MOVE, SAID] }), ['a: Image 1', 'move: Image 2']);
    assert.deepEqual(labels(VEO, { refs: [MOVE] }), ['move: Start frame']);
    assert.deepEqual(labels(UPSCALE, { refs: [picture('a')] }), ['a: Image to upscale']);
    assert.equal(givenTo(VOICE, { refs: [picture('a')] }).way, 'none');
  });

  test('no more than there is room for, of each and of all', () => {
    const many = [...Array.from({ length: 12 }, (_, i) => picture(`p${i}`)), MOVE, { ...MOVE, id: 'm2' }, SAID, { ...SAID, id: 's2' }];
    const kinds = givenTo(MINIMAX, { refs: many }).refs.map((r) => r.kind);
    assert.deepEqual([kinds.length, kinds.filter((k) => k === 'image').length], [12, 9]);
    assert.equal(takesInWords(SEEDANCE), 'a start and an end frame, or up to 30 images, 10 clips and 10 sounds as references');
    assert.equal(takesInWords(VOICE), null);
  });

  test('one more fits in, turns frames into references, or takes the last one’s place', () => {
    const one = draftFor(SEEDANCE, { prompt: 'x', refs: [picture('a')], values: { refsAs: 'frames' } });
    const two = attach(SEEDANCE, one, picture('b'))!;
    assert.deepEqual(labels(SEEDANCE, two), ['a: Start frame', 'b: End frame']);
    assert.deepEqual(labels(SEEDANCE, attach(SEEDANCE, two, MOVE)!), ['a: Image 1', 'b: Image 2', 'move: Video 1'], 'a clip is no frame');
    const veo = attach(VEO, draftFor(VEO, { refs: [picture('a'), picture('b')] }), picture('c'))!;
    assert.deepEqual(labels(VEO, veo), ['a: Start frame', 'c: End frame']);
    assert.deepEqual(attach(UPSCALE, draftFor(UPSCALE, { refs: [picture('a')] }), picture('b'))!.refs.map((r) => r.id), ['b']);
    assert.equal(attach(NANO, draftFor(NANO), SAID), null);
    assert.equal(attach(VOICE, draftFor(VOICE), picture('a')), null);
    assert.equal(attach(NANO, draftFor(NANO, { refs: Array.from({ length: 14 }, (_, i) => picture(`p${i}`)) }), picture('z')), null, 'full');
  });
});

describe('a prompt that names them', () => {
  const refs = [picture('a'), MOVE, picture('b'), SAID];
  const prompt = '@Image 1 hugs @image2, as in @Video 1; “@Audio 1”. Mail me@image 1.';

  test('is sent the way each model reads it', () => {
    const sent = (m: GenModel, p = prompt) => wiroInput(m, draftFor(m, { prompt: p, refs }), run(refs.map((r) => `https://f/${r.id}`))).prompt;
    assert.equal(sent(SEEDANCE), '[Image 1] hugs [Image 2], as in [Video 1]; “[Audio 1]”. Mail me@image 1.');
    assert.equal(sent(KLING), '@image_1 hugs @image_2, as in @video_1; “@voice_1”. Mail me@image 1.');
    assert.equal(sent(GEMINI, '@Image 1, filmed as @Video 1'), 'reference image 1, filmed as the input video');
    assert.equal(sent(NANO, '@Image 1 on @Image 2'), 'image 1 on image 2');
  });

  test('a tag that wants a space after it gets one, and never two', () => {
    const given = { way: 'references' as const, refs: givenTo(SEEDANCE, { refs }).refs.map((r) => ({ ...r, tag: `@${r.name.toLowerCase().replace(' ', '')} ` })) };
    assert.equal(promptFor('@Image 1 waves, @Image 2, too', given), '@image1 waves, @image2 , too');
  });

  test('names the frames where the model does, and says what they are where it does not', () => {
    const sent = (m: GenModel) => wiroInput(m, draftFor(m, { prompt: 'from @Image 1 to @Image 2', refs: [picture('a'), picture('b')], values: { refsAs: 'frames' } }), run(['1', '2']));
    assert.equal(sent(KLING).prompt, 'from @image_1 to @image_2');
    assert.equal(sent(SEEDANCE).prompt, 'from the first frame to the last frame');
    assert.deepEqual([sent(SEEDANCE).inputImage, sent(SEEDANCE).inputImageLast], [['1'], ['2']]);
  });

  test('keeps saying the same when one is taken out, or another model counts them differently', () => {
    const draft = draftFor(SEEDANCE, { prompt: '@Image 1 hugs @Image 2 as in @Video 1.', refs });
    const less = detach(SEEDANCE, draft, 'a');
    assert.equal(less.prompt, 'hugs @Image 1 as in @Video 1.');
    assert.equal(detach(SEEDANCE, draft, 'move').prompt, '@Image 1 hugs @Image 2 as in.');
    // There the clip is a picture, and counts as one.
    const moved = switchModel(draft, SEEDANCE, NANO, false);
    assert.equal(moved.prompt, '@Image 1 hugs @Image 3 as in @Image 2.');
    assert.equal(switchModel(moved, NANO, SEEDANCE, false).prompt, draft.prompt);
    // And one that takes nothing leaves the words for the next.
    assert.equal(switchModel(switchModel(draft, SEEDANCE, VOICE, false), VOICE, KLING, false).prompt, draft.prompt);
  });

  test('finds its names, however they were typed', () => {
    const given = givenTo(SEEDANCE, { refs });
    const text = 'Put @image2 by @Image 1 and @Image 9';
    assert.deepEqual(tagsIn(text, given).map((t) => [text.slice(t.start, t.end), t.given.ref.id]), [['@image2', 'b'], ['@Image 1', 'a']]);
  });

  test('does not run when it names what is not there', () => {
    assert.equal(draftBlock(SEEDANCE, draftFor(SEEDANCE, { prompt: '@Image 3 waves', refs })), 'There is no @Image 3: attach it, or take it out of the prompt');
    assert.equal(draftBlock(VOICE, draftFor(VOICE, { prompt: 'Hello @Image 1' })), 'Eleven V4 takes no images: take @Image 1 out of the prompt');
    assert.equal(draftBlock(SEEDANCE, draftFor(SEEDANCE, { prompt, refs })), null);
  });
});

describe('a run with references', () => {
  const refs = [picture('a'), MOVE, SAID];

  test('goes to the maker’s reference model, with every file in its field', () => {
    const input = wiroInput(KLING, draftFor(KLING, { prompt: 'x', refs }), run(['A', 'M', 'S']));
    assert.deepEqual([input.inputImageReference, input.inputVideo, input.inputAll, input.inputImage], [['A'], ['M'], ['S'], undefined]);
    assert.equal(input.ratio, 'adaptive');
    assert.equal(input.duration, '5');
  });

  test('costs what the provider’s own sum says, and more with a clip to read', () => {
    const cost = (m: GenModel, r: GenRef[], values = {}) => Number(costOf(m, draftFor(m, { prompt: 'x', refs: r, values: { refsAs: 'references', ...values } })).total.toFixed(4));
    assert.equal(cost(KLING, [picture('a')], { resolution: '1080p' }), 1.175);
    assert.equal(cost(KLING, refs, { resolution: '1080p' }), Number((11 * 0.141 + 0.007).toFixed(4)));
    assert.equal(cost(MINIMAX, [picture('a')], { count: '2' }), 0.8);
    assert.equal(costOf(KLING, draftFor(KLING, { prompt: 'x', refs })).approx, true);
    // As a frame it is the other model, whose list is exact.
    assert.equal(costOf(KLING, draftFor(KLING, { prompt: 'x', refs: [picture('a')] })).approx, false);
  });

  test('a task that needs a clip is on offer only with one', () => {
    const task = (m: GenModel, r: GenRef[], id: string) => paramsFor(m, givenTo(m, { refs: r, values: { refsAs: 'references' } })).find((p) => p.id === id)!;
    assert.deepEqual(task(SEEDANCE, [picture('a')], 'taskType').options!.map((o) => o.value), ['auto', 'reference']);
    assert.deepEqual(task(SEEDANCE, refs, 'taskType').options!.map((o) => o.value), ['auto', 'reference', 'edit', 'extend']);
    // One without an Auto has one answer each way: it is sent, and not asked.
    assert.equal(isChoice(task(GEMINI, [picture('a')], 'mode')), false);
    const sent = (r: GenRef[]) => wiroInput(GEMINI, draftFor(GEMINI, { prompt: 'x', refs: r, values: { refsAs: 'references' } }), run(r.map((x) => x.id))).mode;
    assert.deepEqual([sent([picture('a')]), sent([picture('a'), MOVE])], ['reference', 'edit']);
  });

  test('a sound among them turns a clip’s sound on, and it can be turned off again', () => {
    const silent = draftFor(SEEDANCE, { prompt: 'x', refs: [picture('a')] });
    assert.equal(silent.values.generateAudio, 'false');
    const spoken = attach(SEEDANCE, silent, SAID)!;
    assert.equal(spoken.values.generateAudio, 'true');
    assert.equal(draftFor(SEEDANCE, { prompt: 'x', refs: [picture('a'), SAID] }).values.generateAudio, 'true', 'an agent’s too');
    const off = { ...spoken, values: { ...spoken.values, generateAudio: 'false' } };
    assert.equal(wiroInput(SEEDANCE, off, run(['A', 'S'])).generateAudio, 'false');
  });

  test('stops at what the provider would refuse', () => {
    const block = (r: GenRef[]) => draftBlock(MINIMAX, draftFor(MINIMAX, { prompt: 'x', refs: r }));
    assert.equal(block([picture('a'), { ...MOVE, seconds: 20 }]), 'Clips can be 15s together here, and these are 20s');
    assert.equal(block([SAID]), 'Add an image or a clip to go with the sound');
    assert.equal(block([picture('a'), MOVE, SAID]), null);
    assert.equal(block([{ ...MOVE, seconds: undefined }]), null, 'how long it is, nobody knows');
  });

  test('says on its card what it was made from', () => {
    const draft = draftFor(SEEDANCE, { prompt: 'x', refs });
    assert.deepEqual(settingsOf(SEEDANCE, draft).slice(1, 4), [['Images', 'a.png'], ['Clips', 'walk.mp4'], ['Sounds', 'voice.mp3']]);
    assert.equal(viewOf(SEEDANCE, draft).title, 'A clip from 3 references');
    assert.equal(viewOf(SEEDANCE, draft).ratio, null, 'a shape of its own');
    const framed = draftFor(SEEDANCE, { prompt: 'x', refs: [picture('a'), picture('b')], values: { refsAs: 'frames' } });
    assert.deepEqual(settingsOf(SEEDANCE, framed).slice(1, 3), [['Start frame', 'a.png'], ['End frame', 'b.png']]);
  });

  test('what a client sends comes back with the way it is used said, and its types kept', () => {
    const got = normalizeGenAnswer(SEEDANCE, { model: SEEDANCE.slug, prompt: 'x', refs: [picture('a'), { ...MOVE, extra: 1 }, { id: 'n', name: 'n', kind: 'text', seconds: -1 }] })!;
    assert.deepEqual(got.refs, [picture('a'), MOVE, { id: 'n', name: 'n' }]);
    assert.equal(got.values.refsAs, 'references');
    // A sound this one does not take is dropped, and what is left stays a reference.
    const alone = normalizeGenAnswer(GEMINI, { model: GEMINI.slug, prompt: 'x', refs: [picture('a'), SAID] })!;
    assert.deepEqual([alone.refs.length, alone.values.refsAs], [1, 'references']);
    assert.equal(normalizeGenAnswer(NANO, { model: NANO.slug, prompt: 'x', refs: [picture('a')] })!.values.refsAs, undefined);
  });
});

describe('what is drawn on a picture', () => {
  const mark = (over: Partial<PictureMark> = {}): PictureMark => ({ id: 'm1', kind: 'number', pts: [[0.25, 0.5]], comment: 'Take this mug away', ...over });
  const drawn: GenRef = { ...REF, marks: [mark(), mark({ id: 'm2', kind: 'line', pts: [[0, 0], [1, 0.5]], comment: 'Start here' })] };
  const other: GenRef = { ...REF, id: 'a2', name: 'chair.jpg' };
  /** The files of a run and its prompt. */
  const sent = (m: GenModel, over: Partial<Parameters<typeof draftFor>[1]> = {}) => {
    const draft = draftFor(m, { prompt: '', refs: [drawn], ...over });
    const files = filesSent(m, givenTo(m, draft)).map((f) => `${f.given.ref.id}:${f.as}`);
    return { draft, files, input: wiroInput(m, draft, run(files)) as Record<string, string[]> & { prompt: string } };
  };

  test('goes on a copy beside the picture, which the prompt names', () => {
    const { files, input } = sent(NANO);
    assert.deepEqual(files, ['a1:clean', 'a1:marked']);
    assert.deepEqual(input.inputImage, files);
    assert.equal(
      input.prompt,
      'Edit image 1. Image 2 is the same picture as image 1 with numbered annotations drawn on it, only to show where each change goes:\n' +
        '1. Take this mug away\n2. Start here\nKeep everything else exactly as it is in image 1.\nNever draw the annotations: no numbers, lines or circles in the result.',
    );
  });

  test('comes after the user’s own words, which decide what stays', () => {
    const { input } = sent(NANO, { prompt: 'At night, @Image 1' });
    assert.ok(input.prompt.startsWith('At night, image 1\n\nImage 2 is the same picture as image 1'));
    assert.ok(!input.prompt.includes('Keep everything'));
  });

  test('copies come after all the pictures, whose names stay', () => {
    const { files, input } = sent(NANO, { refs: [drawn, other], prompt: 'Put @Image 2 in' });
    assert.deepEqual(files, ['a1:clean', 'a2:clean', 'a1:marked']);
    assert.match(input.prompt, /^Put image 2 in\n\nImage 3 is the same picture as image 1/);
  });

  test('goes on the model’s own sheet for a single picture, and on a copy with several', () => {
    const one = sent(GPT);
    assert.deepEqual([one.input.inputImage, one.input.inputImageMarkup], [['a1:clean'], ['a1:overlay']]);
    assert.match(one.input.prompt, /^Edit image 1\. The markup image has numbered annotations/);
    const two = sent(GPT, { refs: [drawn, other] });
    assert.equal(two.input.inputImageMarkup, undefined);
    assert.deepEqual(two.files, ['a1:clean', 'a2:clean', 'a1:marked']);
  });

  test('goes in words where there is no room, or on the one picture for a model that follows that', () => {
    const words = sent(QWEN);
    assert.deepEqual(words.files, ['a1:clean']);
    assert.match(words.input.prompt, /1\. Spot at 25% from the left, 50% from the top: Take this mug away\n2\. Line from 0% from the left, 0% from the top to 100% from the left, 50% from the top: Start here/);
    const alone = sent({ ...QWEN, references: { ...QWEN.references!, markedAlone: true } });
    assert.deepEqual(alone.files, ['a1:marked']);
    assert.match(alone.input.prompt, /The numbered annotations drawn on image 1 only show where each change goes[^]*Remove the annotations/);
  });

  test('a clip gets words, with its frame or its references', () => {
    const frame = sent(VEO, { prompt: 'Slowly in' });
    assert.deepEqual(frame.files, ['a1:clean']);
    assert.match(frame.input.prompt, /^Slowly in\n\nAbout the first frame, positions given/);
    const { files } = sent(SEEDANCE, { prompt: '@Image 1 walks', refs: [drawn] });
    assert.deepEqual(files, ['a1:clean']);
  });

  test('the price counts the copy', () => {
    const cost = (m: GenModel, refs: GenRef[]) => costOf(m, draftFor(m, { prompt: 'x', refs, values: { aspect: '1:1' } })).total;
    assert.ok(Math.abs(cost(FLUX, [drawn]) - cost(FLUX, [REF, other])) < 1e-9, 'as two pictures');
    assert.ok(cost(GPT, [drawn]) > cost(GPT, [REF]));
    assert.equal(cost(NANO, [drawn]), cost(NANO, [REF]), 'where a picture costs nothing, nothing');
  });

  test('comments alone are enough to run on, and a model without a prompt is told nothing', () => {
    assert.equal(draftBlock(NANO, draftFor(NANO, { prompt: '', refs: [drawn] })), null);
    assert.equal(draftBlock(NANO, draftFor(NANO, { prompt: '', refs: [{ ...REF, marks: [mark({ comment: ' ' })] }] })), 'Write a prompt first');
    assert.deepEqual(sent(UPSCALE).files, ['a1:clean']);
    assert.equal(sent(UPSCALE).input.prompt, '');
  });

  test('stays with the picture from client to storage and from model to model, and only what is one', () => {
    const read = normalizeGenAnswer(NANO, { model: NANO.slug, prompt: '', values: {}, refs: [{ ...drawn, marks: [...drawn.marks!, { id: 'x', kind: 'layer', pts: [] }, { id: 'y', kind: 'number', pts: [[7, -1]], comment: 5 }] }] })!;
    assert.deepEqual(read.refs[0].marks!.slice(0, 2), drawn.marks);
    assert.deepEqual(read.refs[0].marks!.slice(2), [{ id: 'y', kind: 'number', pts: [[1, 0]], comment: '' }]);
    const next = switchModel(draftFor(UPSCALE, { refs: [drawn] }), UPSCALE, NANO, false);
    assert.deepEqual(next.refs[0].marks, drawn.marks);
  });
});

describe('a run as fal takes it', () => {
  const [FLUX31, KREA, MAI, SKETCH, BLOOM] = [FLUX_3_1, krea3(true), MAI_IMAGE_2_7, SKETCH_TO_PHOTO, BLOOM_REALISM].map(modelFromFal);
  const input = (m: GenModel, over: Parameters<typeof draftFor>[1] = {}) => {
    const draft = draftFor(m, { prompt: 'a cat', ...over });
    return falInput(m, draft, run(filesSent(m, givenTo(m, draft)).map((f) => `https://f/${f.given.ref.id}${f.as === 'clean' ? '' : `-${f.as}`}`)));
  };
  const mark = (over: Partial<PictureMark> = {}): PictureMark => ({ id: 'm1', kind: 'number', pts: [[0.25, 0.5]], comment: 'Take this mug away', ...over });

  test('ratio and size by name, and a switch as a real one', () => {
    assert.deepEqual(input(FLUX31, { values: { aspect: '16:9', resolution: '4k' } }), { prompt: 'a cat', aspect_ratio: '16:9', resolution: '4k', enable_prompt_expansion: false, output_format: 'jpeg' });
    const edit = input(FLUX31, { prompt: 'As @Image 2', refs: [REF, { ...REF, id: 'b' }] });
    assert.deepEqual([edit.image_urls, edit.aspect_ratio, edit.prompt], [['https://f/a1', 'https://f/b'], 'auto', 'As image 2']);
  });

  test('ratio and size in pixels', () => {
    assert.deepEqual(input(KREA, { values: { negative_prompt: 'text' } }), { prompt: 'a cat', reasoning_level: 'medium', negative_prompt: 'text', seed: 42, output_format: 'png', image_size: { width: 1024, height: 1024 } });
    assert.deepEqual(input(MAI, { values: { aspect: '9:16' } }).image_size, { width: 768, height: 1360 });
  });

  test('a picture’s own shape, at the resolution that was asked for', () => {
    const at = (resolution: string) => input(KREA, { refs: [REF], values: { resolution } }).image_size as { width: number; height: number };
    assert.deepEqual([at('1k'), at('2k')], [{ width: 1248, height: 832 }, { width: 2496, height: 1664 }]);
  });

  test('no size is over what is paid for, nor outside what the model takes', () => {
    for (const sides of [KREA.sides!, MAI.sides!])
      for (const ratio of [0.1, 0.43, 9 / 16, 2 / 3, 0.8, 1, 5 / 4, 1.618, 16 / 9, 21 / 9, 12])
        for (const [resolution, area] of [['1k', 1024 ** 2], ['2k', 2048 ** 2]] as const) {
          const { width, height } = falSize(ratio, resolution, sides);
          const said = `${ratio} at ${resolution}: ${width}x${height}`;
          for (const side of [width, height]) assert.ok(side >= sides.min && side <= sides.max && side % 16 === 0, said);
          assert.ok(width * height <= 2048 ** 2, said);
          // Only what would leave a side too short is made larger.
          if (Math.sqrt(area / Math.max(ratio, 1 / ratio)) >= sides.min) assert.ok(width * height <= area, said);
        }
  });

  test('one picture is an address, and what asks for no words is sent none', () => {
    assert.deepEqual(input(SKETCH, { refs: [REF] }), { image_url: 'https://f/a1' });
    assert.deepEqual(input(BLOOM, { refs: [REF] }), { model: 'Bloom Realism', image_url: 'https://f/a1', upscale_factor: 2, output_format: 'jpeg' });
  });

  test('Krea names its pictures its own way, and takes annotations as regions', () => {
    const drawn: GenRef = { ...REF, marks: [mark(), mark({ id: 'm2', kind: 'circle', pts: [[0.1, 0.1], [0.5, 0.3]], comment: ' Oak ' })] };
    const got = input(KREA, { prompt: 'Put @Image 1 in', refs: [{ ...REF, id: 'b' }, drawn], values: { effort: 'medium' } });
    assert.equal(got.prompt, 'Put <image-1> in');
    assert.deepEqual(got.image_urls, ['https://f/b', 'https://f/a1'], 'no copy');
    assert.equal(got.reasoning_level, 'high');
    assert.equal(got.regional_edit, true);
    assert.deepEqual(got.regions, [
      { image_idx: 1, x: 0.2, y: 0.45, width: 0.1, height: 0.1, note: 'Take this mug away' },
      { image_idx: 1, x: 0.1, y: 0.1, width: 0.4, height: 0.2, note: 'Oak' },
    ]);
    const plain = input(KREA, { refs: [REF] });
    assert.deepEqual([plain.reasoning_level, plain.regions, plain.regional_edit], ['medium', undefined, undefined]);
    assert.equal(input(KREA, { prompt: '', refs: [drawn] }).prompt, '', 'the comments are enough');
  });

  test('from a model with no shapes to one that has them, the picture keeps its own', () => {
    assert.equal(switchModel(draftFor(SKETCH, { refs: [REF] }), SKETCH, KREA, false).values.aspect, 'auto');
  });

  test('only the high level is on offer while there are annotations', () => {
    const levels = (marks?: PictureMark[]) => paramsFor(KREA, givenTo(KREA, { refs: [{ ...REF, marks }] })).find((p) => p.id === 'effort')!.options!.map((o) => o.value);
    assert.deepEqual([levels(), levels([]), levels([mark()])], [['medium', 'high'], ['medium', 'high'], ['high']]);
  });

  test('every kind of mark is a region inside its picture', () => {
    const at = (kind: PictureMark['kind'], pts: number[][]) => regionOf(mark({ kind, pts }), 0);
    assert.deepEqual(at('number', [[0, 0]]), { image_idx: 0, x: 0, y: 0, width: 0.1, height: 0.1, note: 'Take this mug away' });
    const line = at('line', [[0.2, 1], [0.8, 1]]);
    assert.deepEqual([line.x, line.y, line.width, line.height], [0.2, 0.9, 0.6, 0.1]);
    for (const r of [at('number', [[1, 1]]), at('circle', [[0, 0], [1, 1]]), at('draw', [[0.97, 0.3], [0.99, 0.31], [1, 0.9]])]) {
      assert.ok(r.x >= 0 && r.x < 1 && r.width > 0 && r.x + r.width <= 1 + 1e-9, JSON.stringify(r));
      assert.ok(r.y >= 0 && r.y < 1 && r.height > 0 && r.y + r.height <= 1 + 1e-9, JSON.stringify(r));
    }
  });

  test('past 24 regions the rest is said in words, by its own number', () => {
    const marks = Array.from({ length: 26 }, (_, i) => mark({ id: `m${i}`, comment: `Change ${i + 1}` }));
    const got = input(KREA, { prompt: 'Tidy up', refs: [{ ...REF, marks }] });
    assert.equal((got.regions as unknown[]).length, 24);
    assert.match(String(got.prompt), /^Tidy up\n\nMake these changes in <image-1>[^]*\n25\. [^]*Change 25\n26\. [^]*Change 26$/);
  });

  test('FLUX, MAI and, while its regions fail, Krea get the drawn copy, as others do', () => {
    for (const m of [FLUX31, MAI, modelFromFal(krea3(false))]) assert.deepEqual(input(m, { refs: [{ ...REF, marks: [mark()] }] }).image_urls, ['https://f/a1', 'https://f/a1-marked']);
  });
});

describe('sound', () => {
  const wiro = (slug: string): GenModel => modelFromWiro(CURATED.find((c) => c.slug === slug) as never, (tools as unknown as Record<string, WiroTool>)[slug]);
  const [ACE, TALK, GEMINI_TTS] = ['ace/music-v1', 'elevenlabs/eleven-v4-dialogue', 'google/gemini-3-8-flash-tts'].map(wiro);
  const [SONG, QWEN_TTS] = [MUREKA_SONG, QWEN_AUDIO_PLUS].map(modelFromFal);
  const LYRICS = '[verse]\nOver the hill';

  test('lyrics are a setting of many lines, kept whole', () => {
    for (const m of [ACE, SONG]) assert.equal(param(m, 'lyrics')?.long, true);
    const long = 'la '.repeat(1500);
    const got = normalizeGenAnswer(SONG, { model: SONG.slug, prompt: 'x', values: { lyrics: long } })!;
    assert.equal(got.values.lyrics, long);
    assert.equal(normalizeGenAnswer(SONG, { model: SONG.slug, prompt: 'x', values: { lyrics: 'x'.repeat(5001) } })!.values.lyrics, '');
    assert.equal(settingsOf(SONG, got).find(([name]) => name === 'Lyrics')![1].length, 60);
  });

  test('a song at Mureka: only what was chosen is sent', () => {
    assert.deepEqual(falInput(SONG, draftFor(SONG, { prompt: 'folk' }), run()), { prompt: 'folk', output_format: 'mp3' });
    assert.deepEqual(falInput(SONG, draftFor(SONG, { prompt: 'folk', values: { lyrics: LYRICS, gender: 'female', duration: '180' } }), run()), { prompt: 'folk', lyrics: LYRICS, gender: 'female', duration: 180, output_format: 'mp3' });
  });

  test('a song at ACE: the prompt is its caption, and no lyrics are said to be none', () => {
    assert.deepEqual(wiroInput(ACE, draftFor(ACE, { prompt: 'folk' }), run()), { caption: 'folk', lyrics: '', duration: 'auto' });
    assert.deepEqual(param(ACE, 'duration')!.options!.map((o) => o.label).slice(0, 3), ['Auto', '30s', '1:00']);
    assert.equal(wiroInput(ACE, draftFor(ACE, { prompt: 'folk', values: { lyrics: LYRICS } }), run()).lyrics, LYRICS);
  });

  test('speech: the words in the model’s own field, and one voice of those it takes', () => {
    assert.deepEqual(falInput(QWEN_TTS, draftFor(QWEN_TTS, { prompt: 'Hello', values: { language: 'English' } }), run()), { text: 'Hello', voice: 'longanhuan_v3.1', language: 'English' });
    assert.equal(falInput(QWEN_TTS, draftFor(QWEN_TTS, { prompt: 'Hello' }), run()).language, 'Auto');
    assert.equal(param(GEMINI_TTS, 'voice')!.options!.length, 30);
    assert.deepEqual(wiroInput(GEMINI_TTS, draftFor(GEMINI_TTS, { prompt: 'Hello', values: { voice: 'kore', style: 'warm' } }), run()), { prompt: 'Hello', voice: 'kore', style: 'warm' });
  });

  test('a style goes with its voice, and one it has not is left out', () => {
    const MAI_TTS = modelFromFal(MAI_VOICE_2_1);
    const style = param(MAI_TTS, 'style')!;
    const has = (voice: string) => optionsWith(style, { voice }).map((o) => o.value);
    assert.equal(param(MAI_TTS, 'voice')!.options!.length, 97);
    assert.ok(has('en-US-Harper').includes('whispering') && !has('en-US-Harper').includes('adventurous'));
    assert.deepEqual([has('pl-PL-Grant'), has('hi-IN-Grant')], [['auto'], ['auto', 'audiobook']]);
    assert.deepEqual(optionsWith(style, {}), optionsWith(style, { voice: 'en-US-Harper' }));
    const input = (values: Record<string, string>) => falInput(MAI_TTS, draftFor(MAI_TTS, { prompt: 'Hello', values }), run());
    assert.deepEqual(input({ style: 'whispering' }), { text: 'Hello', voice: 'en-US-Harper', style: 'whispering', output_format: 'mp3' });
    assert.deepEqual(input({ style: 'whispering', voice: 'pl-PL-Grant' }), { text: 'Hello', voice: 'pl-PL-Grant', output_format: 'mp3' });
    assert.equal(normalizeGenAnswer(MAI_TTS, { model: MAI_TTS.slug, prompt: 'x', values: { voice: 'pl-PL-Grant', style: 'whispering' } })!.values.style, 'auto');
  });

  test('a conversation is written as lines, and sent as turns', () => {
    const talk = (prompt: string) => wiroInput(TALK, draftFor(TALK, { prompt }), run()).prompt;
    assert.deepEqual(JSON.parse(String(talk('Sarah: [excited] Labas: ar girdėjai?\n\ngeorge:  Ne.\nKas nutiko?'))), [{ voice: 'sarah', text: '[excited] Labas: ar girdėjai?' }, { voice: 'george', text: 'Ne. Kas nutiko?' }]);
    const block = (prompt: string) => draftBlock(TALK, draftFor(TALK, { prompt }));
    assert.equal(block('Sarah: Hi'), null);
    assert.equal(block('Hello there'), 'Start each line with who says it, as in “Sarah: Hello”');
    assert.match(block('Sarah: Hi\nTom: Hello')!, /^There is no voice called Tom\. Take one of Sarah, George, Adam/);
    assert.equal(block('Sarah:'), 'Write what they say first');
    assert.equal(block(`Sarah: ${'x'.repeat(2001)}`), 'Together they can say 2,000 characters');
  });
});

describe('sound for a clip', () => {
  const [CLIP, SFX] = [MIRELO_CLIP, MIRELO_SFX].map(modelFromFal);
  const WALK: GenRef = { id: 'v', name: 'walk.mp4', kind: 'video', ratio: 9 / 16, seconds: 7.5 };
  const input = (m: GenModel, over: Parameters<typeof draftFor>[1]) => falInput(m, draftFor(m, over), run(['https://f/v'], { count: 2 }));

  test('is made for all of the clip, with words or without', () => {
    const base = { video_url: 'https://f/v', duration: 7.5, num_samples: 2, preserve_speech: true, seed: 42 };
    assert.deepEqual(input(CLIP, { refs: [WALK] }), base);
    assert.deepEqual(input(SFX, { refs: [WALK], prompt: 'Rain, @Video 1 at night', values: { preserve_speech: 'false' } }), { ...base, preserve_speech: false, text_prompt: 'Rain, the clip at night', upload_audio_format: 'wav' });
    assert.equal(input(CLIP, { refs: [{ ...WALK, seconds: 900 }] }).duration, 600);
  });

  test('from words alone it is as long as asked', () => {
    assert.deepEqual(falInput(SFX, draftFor(SFX, { prompt: 'Rain', values: { duration: '30' } }), run()), { prompt: 'Rain', duration: 30, num_samples: 1, seed: 42, upload_audio_format: 'wav' });
  });

  test('says what is missing, and what it works on', () => {
    const block = (m: GenModel, refs: GenRef[]) => draftBlock(m, draftFor(m, { refs }));
    assert.deepEqual([block(CLIP, []), block(CLIP, [WALK]), block(CLIP, [REF])], ['Add the clip first', null, 'Add the clip first']);
    assert.deepEqual([block(SFX, []), block(SFX, [WALK])], ['Write a prompt first', null]);
    assert.equal(takesInWords(CLIP), 'one clip');
    assert.equal(listPrice(CLIP), '$0.02/s');
    assert.equal(viewOf(CLIP, draftFor(CLIP, { refs: [WALK] })).ratio, 9 / 16, 'the clip keeps its shape');
    assert.equal(viewOf(SFX, draftFor(SFX, { refs: [WALK] })).title, 'Sound for walk.mp4');
  });
});
