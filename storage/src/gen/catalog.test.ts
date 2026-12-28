import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { draftFor, givenTo, paramsFor, pixelsFor } from '../../../shared/genAi.ts';
import { wiroInput } from '../../../shared/genWiro.ts';
import { createCatalog } from './catalog.ts';
import { CURATED, mayUse } from './curated.ts';
import { CURATED_FIXTURES, TOOLS, fixtureCatalog } from './testKit.ts';

const QWEN = CURATED.filter((c) => c.slug === 'qwen/qwen-image');

/** `gen_models`, in memory. */
function table() {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    rows,
    prisma: {
      genModel: {
        findMany: async () => [...rows.values()],
        upsert: async ({ create }: { create: { slug: string } }) => void rows.set(create.slug, JSON.parse(JSON.stringify(create), (k, v) => (/At$/.test(k) && v ? new Date(v) : v))),
      },
    } as never,
  };
}

describe('the catalogue', () => {
  test('lists each model once, in the curated order', async () => {
    const list = await fixtureCatalog().list();
    assert.deepEqual(list.map((m) => m.slug), CURATED_FIXTURES.map((c) => c.slug));
    assert.equal(new Set(CURATED.map((c) => c.slug)).size, CURATED.length);
    assert.ok(!list.some((m) => m.slug === 'qwen/qwen-image-edit'), 'the other half is not a model of its own');
  });

  test('a split model takes an image, and the run then goes to its other half', async () => {
    const m = (await fixtureCatalog().get('qwen/qwen-image'))!;
    assert.equal(m.needsRef, undefined);
    assert.equal(m.references?.half?.slug, 'qwen/qwen-image-edit');
    const draft = draftFor(m, { prompt: 'x', refs: [{ id: '1', name: 'a' }] });
    assert.equal(givenTo(m, draft).refs.length, 1);
    const input = wiroInput(m, draft, { files: ['https://f/1.webp'], count: 1, seed: 5 });
    assert.deepEqual(input.inputImage, ['https://f/1.webp']);
    assert.equal(input.width, undefined, 'and keeps the picture’s own shape');
  });

  test('a clip model’s references go to the maker’s reference model', async () => {
    const m = (await fixtureCatalog().get('klingai/kling-v4'))!;
    assert.equal(m.references?.half?.slug, 'klingai/kling-v4-reference');
    assert.deepEqual([m.references!.takes.image?.max, m.references!.takes.video?.max, m.references!.takes.audio?.max], [10, 5, 3]);
    assert.deepEqual([m.frames?.first, m.frames?.last], ['inputImage', 'inputImageLast']);
  });

  test('every tag has a place for its number, unless there is only ever one', () => {
    for (const c of CURATED) for (const tag of c.tags ?? []) assert.ok(tag!.includes('{n}') || c.slug === 'google/gemini-omni-flash', `${c.slug}: ${tag}`);
  });

  test('keeps what it read, and serves it when wiro is away', async () => {
    const db = table();
    let up = true;
    let calls = 0;
    let at = 1_000_000_000_000;
    const make = () =>
      createCatalog({
        prisma: db.prisma,
        curated: QWEN,
        now: () => at,
        wiro: {
          detail: async (slug) => {
            calls++;
            if (!up) throw new Error('wiro is away');
            return TOOLS[slug];
          },
        },
      });
    const [first] = await make().list();
    assert.equal(calls, 2, 'one call per half');
    assert.deepEqual((await make().list())[0], first, 'a new server reads the table');
    assert.equal(calls, 2);
    up = false;
    at += 2 * 60 * 60_000;
    assert.deepEqual((await make().list())[0], first, 'stale is better than none');
    assert.equal(calls, 4);
  });

  test('a retired model leaves the list and can still be named', async () => {
    const retiretime = Math.floor(Date.now() / 1000) - 10;
    const catalog = createCatalog({ prisma: table().prisma, curated: QWEN, wiro: { detail: async (slug) => ({ ...TOOLS[slug], retiretime }) } });
    assert.deepEqual(await catalog.list(), []);
    assert.ok((await catalog.get('qwen/qwen-image'))!.retiredAt! <= Date.now());
  });
});

describe('a restricted model', () => {
  const SEEDREAM = 'bytedance/seedream-5-5-uncensored-advanced';

  test('is for those granted it by name, and the others are for everyone', () => {
    assert.equal(mayUse(SEEDREAM, []), false);
    assert.equal(mayUse(SEEDREAM, ['bytedance/seedream-5-5']), false);
    assert.equal(mayUse(SEEDREAM, [SEEDREAM]), true);
    assert.equal(mayUse('bytedance/seedream-5-5', []), true);
  });

  test('one granted does not bring the other', () => {
    const PLAIN = 'bytedance/seedream-5-5-uncensored';
    assert.equal(mayUse(PLAIN, []), false);
    assert.equal(mayUse(PLAIN, [SEEDREAM]), false);
    assert.equal(mayUse(PLAIN, [PLAIN]), true);
    assert.equal(mayUse(SEEDREAM, [PLAIN]), false);
  });

  test('the plain one takes a single image, and its own resolutions and aspects', async () => {
    const m = (await fixtureCatalog().get('bytedance/seedream-5-5-uncensored'))!;
    const params = paramsFor(m);
    assert.deepEqual(params.find((p) => p.id === 'resolution')!.options!.map((o) => o.value), ['1k', '1.5k', '2k']);
    assert.ok(params.some((p) => p.id === 'aspect'));
    assert.ok(!params.some((p) => p.id === 'watermark'));
    assert.equal(m.references?.takes.image?.max, 1);
  });

  test('takes width and height, offers the picker aspects, and drops the watermark', async () => {
    const m = (await fixtureCatalog().get(SEEDREAM))!;
    assert.equal(m.kind, 'image');
    const ids = paramsFor(m).map((p) => p.id);
    assert.ok(ids.includes('aspect'));
    assert.ok(!ids.includes('width') && !ids.includes('height') && !ids.includes('watermark'));
  });

  test('every picker aspect at every resolution stays inside what wiro takes', async () => {
    const m = (await fixtureCatalog().get(SEEDREAM))!;
    const aspects = paramsFor(m).find((p) => p.id === 'aspect')!.options!.map((o) => String(o.value));
    assert.ok(aspects.length > 0);
    for (const aspect of aspects) {
      for (const resolution of ['1mp', '2mp', '4mp']) {
        const { width, height } = pixelsFor(aspect, resolution)!;
        const pixels = width * height;
        const ratio = width / height;
        assert.ok(pixels >= 921_600 && pixels <= 4_624_220, `${aspect} ${resolution}: ${width}x${height}`);
        assert.ok(ratio >= 1 / 16 && ratio <= 16, `${aspect} ${resolution}: ${width}x${height}`);
      }
    }
  });
});
