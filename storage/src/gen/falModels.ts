import type { GenOption, GenParam, GenPrice } from '../../../shared/genAi.ts';
import type { FalCurated, FalHalf } from '../../../shared/genFal.ts';

/**
 * fal's models, written by hand: fal gives its prices as text only. curated.ts places them
 * in the list. Schemas and list prices read on 2026-12-30.
 *
 * To add one, read `https://fal.ai/models/{endpoint}/llms.txt` and
 * `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id={endpoint}`. Left out on purpose:
 * sync mode, safety switches and versions. `server/scripts/spike-fal.ts --prices` compares
 * the prices here with fal's own.
 */

const USE: Record<string, string> = { '1:1': 'Square', '16:9': 'Wide', '9:16': 'Story', '4:3': 'Classic', '3:2': 'Photo', '4:5': 'Feed', '21:9': 'Cinema' };
const ratios = (...values: string[]): GenOption[] => values.map((value) => ({ value, label: value, ...(USE[value] ? { hint: USE[value] } : {}) }));
const SIZES: Record<string, string> = { '1k': '1K', '2k': '2K', '4k': '4K' };

/** The shape of a model that takes a width and a height (`sides`): it has no field of its own. */
const shape = (...values: string[]): GenParam => ({ id: 'aspect', label: 'Aspect ratio', concept: 'aspect', initial: '1:1', options: ratios(...values) });
const resolution = (values: string[], field?: string): GenParam => ({
  id: 'resolution', label: 'Resolution', concept: 'resolution', initial: values[0], options: values.map((value) => ({ value, label: SIZES[value] })), ...(field ? { field } : {}),
});
const FORMATS: Record<string, string> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', mp3: 'MP3', wav: 'WAV', flac: 'FLAC' };
const format = (initial: string, ...values: string[]): GenParam => ({
  id: 'output_format', label: 'Format', field: 'output_format', initial, options: values.map((value) => ({ value, label: FORMATS[value] })),
});
const SEED: GenParam = { id: 'seed', label: 'Seed', field: 'seed', numeric: true, text: 'Random', initial: '' };

/** One price for each resolution, whatever else is set. */
const byResolution = (prices: Record<string, number>, over: Partial<GenPrice> = {}): GenPrice[] =>
  Object.entries(prices).map(([size, usd]) => ({ when: { resolution: size }, usd, method: 'per-output-file', ...over }));

// --- FLUX 3.1

const fluxHalf = (endpoint: string, prices: Record<string, number>): FalHalf => ({
  endpoint,
  params: [
    {
      id: 'aspect', label: 'Aspect ratio', concept: 'aspect', field: 'aspect_ratio', initial: 'auto',
      options: [{ value: 'auto', label: 'Auto', hint: 'Model decides' }, ...ratios('1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '7:5', '5:7', '2:1', '1:2', '21:9')],
    },
    resolution(['1k', '2k', '4k'], 'resolution'),
    { id: 'enable_prompt_expansion', label: 'Enhance prompt', field: 'enable_prompt_expansion', initial: 'false', options: [{ value: 'false', label: 'Off' }, { value: 'true', label: 'On' }] },
    format('jpeg', 'jpeg', 'png'),
  ],
  prices: byResolution(prices),
});
const flux = (path: string, prices: Record<string, number>): Pick<FalCurated, 'text' | 'edit'> => ({
  text: fluxHalf(`${path}/text-to-image`, prices),
  edit: { ...fluxHalf(`${path}/edit-image`, prices), pictures: { field: 'image_urls', max: 10 } },
});

export const FLUX_3_1: FalCurated = {
  provider: 'fal', slug: 'black-forest-labs/flux-3-1-image', name: 'FLUX 3.1 Image', maker: 'Black Forest Labs', kind: 'image',
  blurb: 'Precise edits, and a photo out of a render', seconds: 30,
  ...flux('blackforestlabs/flux-3.1', { '1k': 0.03, '2k': 0.06, '4k': 0.28 }),
};
export const FLUX_3_1_FAST: FalCurated = {
  provider: 'fal', slug: 'black-forest-labs/flux-3-1-image-fast', name: 'FLUX 3.1 Image Fast', maker: 'Black Forest Labs', kind: 'image',
  blurb: 'FLUX 3.1 for half the price', seconds: 10,
  ...flux('blackforestlabs/flux-3.1/fast', { '1k': 0.015, '2k': 0.04, '4k': 0.11 }),
};

// --- Krea 3. Its `ultra` level costs $0.20 more and prices references its own way: not offered.

const HIGH_USD = 0.02;
const kreaPrices = (perImage?: Record<string, number>): GenPrice[] =>
  Object.entries({ medium: 0, high: HIGH_USD }).flatMap(([effort, more]) =>
    Object.entries({ '1k': 0.03, '2k': 0.06 }).map(
      ([size, usd]): GenPrice => ({ when: { resolution: size, effort }, usd: usd + more, method: 'per-output-file', ...(perImage ? { perImage: perImage[size] } : {}) }),
    ),
  );
const kreaHalf = (endpoint: string, prices: GenPrice[], byRegions: boolean): FalHalf => ({
  endpoint,
  params: [
    shape('1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '21:9'),
    resolution(['1k', '2k']),
    {
      id: 'effort', label: 'Effort', concept: 'effort', field: 'reasoning_level', initial: 'medium',
      // Regions want the high level.
      options: [{ value: 'medium', label: 'Medium', ...(byRegions ? { marks: false } : {}) }, { value: 'high', label: 'High' }],
    },
    { id: 'negative_prompt', label: 'Avoid', field: 'negative_prompt', text: 'blur, text, hands', initial: '' },
    SEED,
    format('png', 'png', 'jpeg'),
  ],
  prices,
});

/** `byRegions`: annotations go as regions of the picture, and not on a drawn copy beside it. */
export const krea3 = (byRegions: boolean): FalCurated => ({
  provider: 'fal', slug: 'krea/krea-3', name: 'Krea 3', maker: 'Krea', kind: 'image',
  blurb: 'Quick, precise edits that follow what you mark', seconds: 12, tags: ['<image-{n}>'], sides: { min: 256, max: 3200 },
  text: kreaHalf('krea/v3/text-to-image', kreaPrices(), false),
  edit: { ...kreaHalf('krea/v3/edit', kreaPrices({ '1k': 0.02, '2k': 0.07 }), byRegions), pictures: { field: 'image_urls', max: 8 }, ...(byRegions ? { regions: true as const } : {}) },
});
/**
 * Not by regions for now: on 2026-12-31 every run with one failed at the `high` level ("Internal
 * Server Error" within a second), whatever its fields; only `ultra`, at $0.33, took them.
 * Try again: `spike-fal.ts --run krea/krea-3 --regions --image … --mark …`.
 */
export const KREA_3 = krea3(false);

// --- MAI Image. Billed by tokens: $34 for a million out (1,024 of them at 1K), $8 in for pictures, $5 for text.

const maiHalf = (endpoint: string, perImage?: number): FalHalf => ({
  endpoint,
  // No side under 768 px: at 1K nothing is longer than 16:9.
  params: [shape('1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5'), resolution(['1k', '2k']), format('png', 'png', 'jpeg', 'webp')],
  prices: byResolution({ '1k': 0.035, '2k': 0.14 }, { approx: true, ...(perImage ? { perImage } : {}) }),
});

export const MAI_IMAGE_2_7: FalCurated = {
  provider: 'fal', slug: 'microsoft/mai-image-2-7', name: 'MAI Image 2.7', maker: 'Microsoft', kind: 'image',
  blurb: 'Natural light and skin, edits up to 5 pictures', seconds: 90, sides: { min: 768, max: 4096 },
  text: maiHalf('microsoft/mai-image-2.7/text-to-image'),
  edit: { ...maiHalf('microsoft/mai-image-2.7/edit', 0.01), pictures: { field: 'image_urls', max: 5 } },
};

// --- Into a photo: a sketch, a picture that looks made by AI. FLUX 3.1 does it for a render, by prompt.
// `fal-ai/z-image/turbo/controlnet` was tried for that on 2026-12-31 and left out: it paid no
// attention to the picture, at any strength, nor to the one of fal's own example.

export const SKETCH_TO_PHOTO: FalCurated = {
  provider: 'fal', slug: 'bria/sketch-to-photo', name: 'Sketch to Photo', maker: 'Bria', kind: 'image',
  blurb: 'Turns a line drawing into a photo, no prompt', seconds: 20, promptOptional: true, refLabel: 'Sketch', placeholder: 'No prompt needed.',
  edit: { endpoint: 'bria/fibo-edit/sketch_to_colored_image', pictures: { field: 'image_url', max: 1 }, params: [], prices: [{ when: {}, usd: 0.04, method: 'per-output-file' }] },
};

export const BLOOM_REALISM: FalCurated = {
  provider: 'fal', slug: 'topaz/bloom-realism', name: 'Bloom Realism', maker: 'Topaz Labs', kind: 'image',
  blurb: 'Makes an AI-looking picture natural, and larger', seconds: 60, promptOptional: true, refLabel: 'Image to make natural', placeholder: 'No prompt needed.',
  edit: {
    endpoint: 'topaz/upscale/image/creative',
    pictures: { field: 'image_url', max: 1 },
    fixed: { model: 'Bloom Realism' },
    params: [
      { id: 'quality', label: 'Scale', concept: 'quality', field: 'upscale_factor', numeric: true, initial: '2', options: ['1', '2', '4'].map((value) => ({ value, label: `${value}×` })) },
      format('jpeg', 'jpeg', 'png'),
    ],
    prices: [{ when: {}, usd: 0.08, method: 'per-enlarged-2-megapixels' }],
  },
};

// --- Music. Mureka asks $0.35 more to write the words itself.

const LENGTH: GenParam = {
  id: 'duration', label: 'Length', field: 'duration', numeric: true, initial: 'auto',
  options: [{ value: 'auto', label: 'Auto', hint: 'Model decides' }, ...['120', '180', '240', '300'].map((value) => ({ value, label: `${Number(value) / 60}:00` }))],
};

export const MUREKA_SONG: FalCurated = {
  provider: 'fal', slug: 'mureka/v9-6-song', name: 'Mureka 9.6 Song', maker: 'Mureka', kind: 'audio', makes: 'music',
  blurb: 'Best singing. Far cheaper with your own lyrics', seconds: 40, placeholder: 'Describe the song: genre, mood, instruments, voice…',
  text: {
    endpoint: 'mureka/v9.6/generate/song',
    params: [
      { id: 'lyrics', label: 'Lyrics', field: 'lyrics', long: true, text: '[verse]\nYour own words make it $0.15.\nEmpty: it writes them, for $0.50', initial: '' },
      { id: 'gender', label: 'Singer', field: 'gender', initial: 'auto', options: [{ value: 'auto', label: 'Any' }, { value: 'female', label: 'Woman' }, { value: 'male', label: 'Man' }] },
      LENGTH,
      format('mp3', 'mp3', 'wav', 'flac'),
    ],
    prices: [
      { when: { lyrics: '1' }, usd: 0.15, method: 'per-run' },
      { when: { lyrics: '0' }, usd: 0.5, method: 'per-run' },
    ],
  },
};
export const MUREKA_INSTRUMENTAL: FalCurated = {
  provider: 'fal', slug: 'mureka/v9-6-instrumental', name: 'Mureka 9.6 Instrumental', maker: 'Mureka', kind: 'audio', makes: 'music',
  blurb: 'Whole tracks without singing', seconds: 40,
  text: { endpoint: 'mureka/v9.6/generate/instrumental', params: [LENGTH, format('mp3', 'mp3', 'wav', 'flac')], prices: [{ when: {}, usd: 0.15, method: 'per-run' }] },
};

// --- Speech

const VOICES: GenOption[] = [['longanhuan', 'Long An Huan, woman'], ['longanlingxin', 'Long An Lingxin, woman'], ['longanfengyue', 'Long An Fengyue, woman'], ['xunanchuan', 'Xu Nanchuan, man']].map(
  ([id, label]) => ({ value: `${id}_v3.1`, label }),
);
const LANGUAGES = ['Chinese', 'English', 'Spanish', 'Russian', 'Italian', 'French', 'Korean', 'Japanese', 'German', 'Portuguese', 'Vietnamese', 'Indonesian', 'Arabic', 'Malay', 'Thai', 'Filipino', 'Other'];

export const QWEN_AUDIO_PLUS: FalCurated = {
  provider: 'fal', slug: 'alibaba/qwen-audio-3-1-plus', name: 'Qwen Audio 3.1 Plus', maker: 'Alibaba', kind: 'audio', makes: 'speech',
  blurb: 'Natural speech for less. Say the language', seconds: 15, promptField: 'text',
  text: {
    endpoint: 'alibaba/qwen-audio-3.1-tts/plus',
    params: [
      { id: 'voice', label: 'Voice', concept: 'voice', field: 'voice', initial: 'longanhuan_v3.1', options: VOICES },
      { id: 'language', label: 'Language', field: 'language', initial: 'Auto', options: [{ value: 'Auto', label: 'Auto', hint: 'English or Chinese' }, ...LANGUAGES.map((value) => ({ value, label: value }))] },
      { id: 'instruction', label: 'Delivery', field: 'instruction', text: 'gently, a little slower', initial: '' },
    ],
    prices: [{ when: {}, usd: 0.00003, method: 'per-input-character' }],
  },
};

/** MAI's styles, and the voices that have them: its schema says neither, only the refusal of a wrong pair does. Asked of every voice on 2026-12-31. */
const MAI_VOICES: [styles: string, voices: string][] = [
  ['agent audiobook customer_call_center educational narrator', 'cs-CZ-Grant cs-CZ-Harper da-DK-Harper de-DE-Grant de-DE-Harper en-US-Grant en-US-Sage es-MX-Harper fi-FI-Harper fr-FR-Harper hu-HU-Harper id-ID-Grant ko-KR-Grant ko-KR-Harper nl-NL-Harper pl-PL-Harper sv-SE-Harper th-TH-Grant th-TH-Harper zh-CN-Grant zh-CN-Harper'],
  ['', 'en-IN-Dhruv en-IN-Priya en-US-Iris en-US-Jasper es-MX-Grant fi-FI-Grant fr-FR-Grant hu-HU-Bence hu-HU-Grant hu-HU-Levente hu-HU-Lilla hu-HU-Reka id-ID-Harper pl-PL-Grant pt-PT-Grant pt-PT-Harper ro-RO-Andrei ro-RO-Elena ro-RO-Ioana ro-RO-Radu sv-SE-Grant'],
  ['angry confused determined disgusted embarrassed excited fearful happy hopeful jealous joyful regretful relieved sad shouting softvoice surprised whispering', 'de-DE-Klaus de-DE-Mia en-AU-Isla en-US-Ethan en-US-Olivia es-MX-Alejo es-MX-Valeria fr-FR-Marc fr-FR-Soleil hi-IN-Dhruv hi-IN-Kavya hi-IN-Priya it-IT-Luca it-IT-Rosa pt-BR-Caio pt-BR-Luana zh-CN-Bo zh-CN-Mei'],
  ['adventurous caringempathy curious encouraging excited friendlycheerful nostalgic reflective saddisappointed serious', 'es-ES-Marta nl-NL-Sander ru-RU-Lev ru-RU-Masha th-TH-Krit th-TH-Nattapong tr-TR-Aydin tr-TR-Elif'],
  ['agent customer_call_center educational narrator', 'da-DK-Grant hi-IN-Harper nl-NL-Grant ro-RO-Grant vi-VN-Grant'],
  ['audiobook', 'hi-IN-Grant ro-RO-Harper vi-VN-Harper'],
  ['angry confused determined embarrassed excited happy hopeful joyful regretful relieved sad softvoice surprised', 'ko-KR-Haena pt-BR-Rafael pt-PT-Rui'],
  ['angry confused disgusted embarrassed excited fearful happy hopeful jealous joyful regretful sad surprised', 'hi-IN-Arjun zh-CN-Wei'],
  ['agent angry audiobook confused customer_call_center disgusted educational embarrassed excited fearful happy jealous joyful narrator sad surprised', 'en-GB-Emily'],
  ['agent angry audiobook customer_call_center disgusted educational fearful joyful narrator sad surprised', 'en-GB-Harry'],
  ['agent angry audiobook confused customer_call_center determined educational embarrassed excited happy hopeful joyful narrator regretful relieved sad shouting softvoice whispering', 'en-US-Harper'],
  ['audiobook educational', 'it-IT-Grant'],
  ['agent customer_call_center narrator', 'it-IT-Harper'],
  ['angry confused determined embarrassed excited happy hopeful joyful relieved sad softvoice', 'ko-KR-Junho'],
  ['educational', 'nb-NO-Grant'],
  ['agent audiobook customer_call_center narrator', 'nb-NO-Harper'],
  ['audiobook narrator', 'pt-BR-Harper'],
  ['agent customer_call_center educational', 'pt-BR-Grant'],
  ['confused determined embarrassed excited happy hopeful joyful regretful relieved sad softvoice surprised', 'pt-BR-Pedro'],
  ['agent customer_call_center', 'ru-RU-Grant'],
  ['audiobook educational narrator', 'ru-RU-Harper'],
  ['educational narrator', 'tr-TR-Grant'],
  ['agent audiobook customer_call_center', 'tr-TR-Harper'],
  ['angry confused disgusted embarrassed excited fearful happy joyful sad surprised', 'zh-CN-Lan'],
];
const LOCALES: Record<string, string> = {
  'en-US': 'English, US', 'en-GB': 'English, UK', 'en-AU': 'English, Australia', 'en-IN': 'English, India', 'cs-CZ': 'Czech', 'da-DK': 'Danish', 'de-DE': 'German',
  'es-ES': 'Spanish', 'es-MX': 'Spanish, Mexico', 'fi-FI': 'Finnish', 'fr-FR': 'French', 'hi-IN': 'Hindi', 'hu-HU': 'Hungarian', 'id-ID': 'Indonesian', 'it-IT': 'Italian',
  'ko-KR': 'Korean', 'nb-NO': 'Norwegian', 'nl-NL': 'Dutch', 'pl-PL': 'Polish', 'pt-BR': 'Portuguese, Brazil', 'pt-PT': 'Portuguese', 'ro-RO': 'Romanian', 'ru-RU': 'Russian',
  'sv-SE': 'Swedish', 'th-TH': 'Thai', 'tr-TR': 'Turkish', 'vi-VN': 'Vietnamese', 'zh-CN': 'Chinese',
};
const STYLE_WORDS: Record<string, string> = {
  caringempathy: 'Caring', customer_call_center: 'Call center', friendlycheerful: 'Friendly', saddisappointed: 'Disappointed', softvoice: 'Soft voice', agent: 'Assistant',
};
const voicesOf = (row: string) => row.split(' ');
const FIRST_VOICE = 'en-US-Harper';

export const MAI_VOICE_2_1: FalCurated = {
  provider: 'fal', slug: 'microsoft/mai-voice-2-1', name: 'MAI-Voice 2.1', maker: 'Microsoft', kind: 'audio', makes: 'speech',
  blurb: 'Cheap, with a mood or a role to pick', seconds: 10, promptField: 'text',
  text: {
    endpoint: 'microsoft/mai-voice-2.1/text-to-speech',
    params: [
      {
        id: 'voice', label: 'Voice', concept: 'voice', field: 'voice', initial: FIRST_VOICE,
        // By language, in the order above.
        options: Object.entries(LOCALES).flatMap(([locale, language]) =>
          MAI_VOICES.flatMap(([, voices]) => voicesOf(voices)).filter((v) => v.startsWith(`${locale}-`)).sort().map((value) => ({ value, label: `${value.slice(6)}, ${language}` })),
        ),
      },
      {
        id: 'style', label: 'Style', field: 'style', initial: 'auto', by: { id: 'voice', initial: FIRST_VOICE },
        options: [
          { value: 'auto', label: 'Neutral' },
          ...[...new Set(MAI_VOICES.flatMap(([styles]) => voicesOf(styles)))].filter(Boolean).sort().map((value) => ({
            value,
            label: STYLE_WORDS[value] ?? value.charAt(0).toUpperCase() + value.slice(1),
            with: MAI_VOICES.flatMap(([styles, voices]) => (voicesOf(styles).includes(value) ? voicesOf(voices) : [])),
          })),
        ],
      },
      format('mp3', 'mp3', 'wav'),
    ],
    prices: [{ when: {}, usd: 0.000022, method: 'per-input-character' }],
  },
};

// --- Sound for a clip: the clip with it, or the sound alone. The same price, by the second.

const SOUND_USD = 0.02;
const AVOID: GenParam = { id: 'negative_prompt', label: 'Avoid', field: 'negative_prompt', text: 'music, voices', initial: '' };
const onClip = (endpoint: string, params: GenParam[]): FalCurated['edit'] => ({
  endpoint,
  clip: { field: 'video_url' },
  promptField: 'text_prompt',
  countField: 'num_samples',
  params: [
    { id: 'preserve_speech', label: 'Keep speech', field: 'preserve_speech', initial: 'true', options: [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }] },
    AVOID,
    SEED,
    ...params,
  ],
  prices: [{ when: {}, usd: SOUND_USD, method: 'per-clip-second' }],
});
const SOUND_FORMAT: GenParam = { ...format('wav', 'wav', 'mp3'), id: 'upload_audio_format', field: 'upload_audio_format' };

export const MIRELO_CLIP: FalCurated = {
  provider: 'fal', slug: 'mirelo/clip-sound-2-1', name: 'Mirelo Clip Sound', maker: 'Mirelo', kind: 'video', sound: true,
  blurb: 'Puts fitting sound on your clip', seconds: 20, placeholder: 'Add a clip. Nothing else needed…',
  edit: onClip('mirelo-ai/sfx2.1/video-to-video', []),
};
export const MIRELO_SFX: FalCurated = {
  provider: 'fal', slug: 'mirelo/sfx-2-1', name: 'Mirelo SFX 2.1', maker: 'Mirelo', kind: 'audio', makes: 'sound',
  blurb: 'Sounds and ambience, from words or for a clip', seconds: 20,
  text: {
    endpoint: 'mirelo-ai/sfx2.1/text-to-audio',
    countField: 'num_samples',
    params: [
      { id: 'duration', label: 'Duration', concept: 'duration', field: 'duration', numeric: true, initial: '10', range: { min: 5, max: 600, step: 5, unit: 'seconds', marks: [5, 10, 20, 30, 60, 120, 300, 600] } },
      AVOID,
      SEED,
      SOUND_FORMAT,
    ],
    prices: [{ when: {}, usd: SOUND_USD, method: 'per-output-video-second' }],
  },
  edit: onClip('mirelo-ai/sfx2.1/video-to-audio', [SOUND_FORMAT]),
};
