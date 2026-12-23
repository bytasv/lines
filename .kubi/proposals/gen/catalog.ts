/*
 * Gen AI proposal (design only): a sample model catalogue in the shape the real
 * one would have once wiro's `/Tool/Detail` schema is normalised. Names, prices
 * and timings are sample data.
 */

export type Kind = 'image' | 'edit' | 'video' | 'audio';
export const KINDS: Kind[] = ['image', 'edit', 'video', 'audio'];
export const KIND_LABEL: Record<Kind, string> = { image: 'Image', edit: 'Edit', video: 'Video', audio: 'Audio' };

/**
 * Settings most models of a kind share. They sit in the settings row above the
 * toolbar, always in this order and always drawn the same way: aspect and count
 * as pills, duration as a slider, quality and voice as dropdowns. A setting
 * with no concept belongs to its model alone and sits behind the settings button.
 */
export type Concept = 'aspect' | 'duration' | 'count' | 'quality' | 'voice';
export const ROW_ORDER: Concept[] = ['aspect', 'duration', 'count', 'quality', 'voice'];

export interface Option {
  value: string;
  label: string;
  hint?: string;
  /** Multiplies the price. */
  factor?: number;
  /** Replaces the unit price. */
  unit?: number;
}

export interface ParamDef {
  id: string;
  label: string;
  concept?: Concept;
  options?: Option[];
  /** Duration, in seconds. `marks` restricts the slider to those stops. */
  range?: { min: number; max: number; step: number; marks?: number[] };
  initial: string;
}

export interface ModelDef {
  id: string;
  name: string;
  maker: string;
  kind: Kind;
  blurb: string;
  /** Typical wait, for the picker. */
  time: string;
  featured?: boolean;
  /** What it can take or make beyond the obvious, for the picker's small marks. */
  sound?: boolean;
  price: { unit: number; per: 'image' | 'second' | 'minute' | 'chars' | 'run' };
  /** Whether the model takes images, and what an image is to it. */
  refs: { mode: 'none' | 'optional' | 'required'; label: string; max: number };
  promptOptional?: boolean;
  placeholder: string;
  params: ParamDef[];
}

export type Values = Record<string, string>;

const plain = (...values: string[]): Option[] => values.map((v) => ({ value: v, label: v }));

const aspect = (initial: string, ...ratios: string[]): ParamDef => ({
  id: 'aspect',
  label: 'Aspect ratio',
  concept: 'aspect',
  initial,
  options: ratios.map((r) => ({ value: r, label: r === 'match' ? 'Match' : r })),
});

const count = (initial = '1'): ParamDef => ({
  id: 'count',
  label: 'Images',
  concept: 'count',
  initial,
  options: [
    { value: '1', label: '×1' },
    { value: '2', label: '×2' },
    { value: '4', label: '×4' },
  ],
});

const quality = (label: string, initial: string, options: Option[]): ParamDef => ({
  id: 'quality',
  label,
  concept: 'quality',
  initial,
  options,
});

const duration = (initial: number, min: number, max: number, step: number, marks?: number[]): ParamDef => ({
  id: 'duration',
  label: 'Duration',
  concept: 'duration',
  initial: String(initial),
  range: { min, max, step, marks },
});

const pick = (id: string, label: string, initial: string, ...options: Option[]): ParamDef => ({ id, label, initial, options });

const SAFETY = pick(
  'safety',
  'Safety filter',
  'high',
  { value: 'high', label: 'Block only high' },
  { value: 'medium', label: 'Block medium and up' },
  { value: 'low', label: 'Block low and up' },
);
const FORMAT = pick('format', 'Format', 'MP3', ...plain('MP3', 'WAV'));
const VOICE: ParamDef = {
  id: 'voice',
  label: 'Voice',
  concept: 'voice',
  initial: 'rachel',
  options: [
    { value: 'rachel', label: 'Rachel', hint: 'calm' },
    { value: 'adam', label: 'Adam', hint: 'deep' },
    { value: 'bella', label: 'Bella', hint: 'warm' },
    { value: 'antoni', label: 'Antoni', hint: 'crisp' },
  ],
};

const NO_REFS = { mode: 'none', label: '', max: 0 } as const;
const refs = (max: number, label = 'Reference') => ({ mode: 'optional', label, max }) as const;
const needs = (label: string, max = 1) => ({ mode: 'required', label, max }) as const;

const IMAGE = 'Describe the image…';
const EDIT = 'Describe the change…';
const SHOT = 'Describe the shot and the motion…';

export const MODELS: ModelDef[] = [
  // Image
  {
    id: 'nano-banana-2', name: 'Nano Banana 2', maker: 'Google', kind: 'image', featured: true,
    blurb: 'Fast, follows references closely', time: '6s', price: { unit: 0.04, per: 'image' },
    refs: refs(3), placeholder: IMAGE,
    params: [
      aspect('16:9', '1:1', '16:9', '9:16', '4:3'),
      count('2'),
      quality('Resolution', '1k', [{ value: '1k', label: '1K' }, { value: '2k', label: '2K', factor: 1.5 }]),
      SAFETY,
    ],
  },
  {
    id: 'flux-2-pro', name: 'Flux 2 Pro', maker: 'Black Forest Labs', kind: 'image', featured: true,
    blurb: 'Photographic, true to light', time: '8s', price: { unit: 0.05, per: 'image' },
    refs: NO_REFS, placeholder: IMAGE,
    params: [
      aspect('16:9', '1:1', '16:9', '9:16', '3:2'),
      count(),
      quality('Resolution', '1mp', [{ value: '1mp', label: '1 MP' }, { value: '2mp', label: '2 MP', factor: 2 }]),
      pick('steps', 'Steps', '28', ...plain('28', '40', '50')),
      SAFETY,
    ],
  },
  {
    id: 'gpt-image-1-5', name: 'GPT Image 1.5', maker: 'OpenAI', kind: 'image', featured: true,
    blurb: 'Best at text inside images', time: '14s', price: { unit: 0.07, per: 'image' },
    refs: refs(4), placeholder: 'Describe the image, with any text it should show…',
    params: [
      aspect('3:2', '1:1', '3:2', '2:3'),
      count(),
      quality('Quality', 'medium', [
        { value: 'low', label: 'Low', unit: 0.02 },
        { value: 'medium', label: 'Medium', unit: 0.07 },
        { value: 'high', label: 'High', unit: 0.19 },
      ]),
      pick('background', 'Background', 'auto', { value: 'auto', label: 'Auto' }, { value: 'clear', label: 'Clear' }, { value: 'solid', label: 'Solid' }),
    ],
  },
  {
    id: 'seedream-4-5', name: 'Seedream 4.5', maker: 'ByteDance', kind: 'image', featured: true,
    blurb: 'Cheap drafts, up to 4K', time: '5s', price: { unit: 0.03, per: 'image' },
    refs: refs(4), placeholder: IMAGE,
    params: [
      aspect('16:9', '1:1', '16:9', '9:16', '4:3'),
      count('4'),
      quality('Resolution', '2k', [{ value: '2k', label: '2K' }, { value: '4k', label: '4K', factor: 2 }]),
    ],
  },
  {
    id: 'imagen-4-ultra', name: 'Imagen 4 Ultra', maker: 'Google', kind: 'image',
    blurb: 'Fine detail, natural skin', time: '10s', price: { unit: 0.06, per: 'image' },
    refs: NO_REFS, placeholder: IMAGE,
    params: [aspect('16:9', '1:1', '16:9', '9:16', '4:3'), count(), quality('Resolution', '1k', [{ value: '1k', label: '1K' }, { value: '2k', label: '2K' }]), SAFETY],
  },
  {
    id: 'ideogram-3', name: 'Ideogram 3', maker: 'Ideogram', kind: 'image',
    blurb: 'Posters, logos and lettering', time: '9s', price: { unit: 0.06, per: 'image' },
    refs: refs(1, 'Style reference'), placeholder: 'Describe the poster, with the words on it…',
    params: [
      aspect('1:1', '1:1', '16:9', '9:16', '3:2'),
      count(),
      quality('Quality', 'balanced', [
        { value: 'turbo', label: 'Turbo', unit: 0.03 },
        { value: 'balanced', label: 'Balanced', unit: 0.06 },
        { value: 'best', label: 'Best', unit: 0.09 },
      ]),
      pick('style', 'Style', 'auto', { value: 'auto', label: 'Auto' }, { value: 'photo', label: 'Photo' }, { value: 'design', label: 'Design' }),
    ],
  },
  {
    id: 'recraft-3', name: 'Recraft 3', maker: 'Recraft', kind: 'image',
    blurb: 'Vector art and brand styles', time: '9s', price: { unit: 0.04, per: 'image' },
    refs: NO_REFS, placeholder: IMAGE,
    params: [aspect('1:1', '1:1', '16:9', '9:16'), count(), pick('style', 'Style', 'vector', { value: 'vector', label: 'Vector' }, { value: 'icon', label: 'Icon' }, { value: 'photo', label: 'Photo' })],
  },
  {
    id: 'qwen-image', name: 'Qwen Image', maker: 'Alibaba', kind: 'image',
    blurb: 'Open model, long passages of text', time: '7s', price: { unit: 0.02, per: 'image' },
    refs: NO_REFS, placeholder: IMAGE,
    params: [aspect('16:9', '1:1', '16:9', '9:16', '4:3'), count()],
  },
  {
    id: 'flux-2-dev', name: 'Flux 2 Dev', maker: 'Black Forest Labs', kind: 'image',
    blurb: 'Lowest price, good for volume', time: '4s', price: { unit: 0.012, per: 'image' },
    refs: NO_REFS, placeholder: IMAGE,
    params: [aspect('16:9', '1:1', '16:9', '9:16', '3:2'), count('4'), pick('steps', 'Steps', '28', ...plain('20', '28', '40'))],
  },
  {
    id: 'sd-3-5', name: 'Stable Diffusion 3.5', maker: 'Stability AI', kind: 'image',
    blurb: 'Open model, easy to steer', time: '7s', price: { unit: 0.04, per: 'image' },
    refs: refs(1), placeholder: IMAGE,
    params: [aspect('16:9', '1:1', '16:9', '9:16', '3:2'), count(), pick('steps', 'Steps', '35', ...plain('28', '35', '50'))],
  },
  // Edit
  {
    id: 'nano-banana-edit', name: 'Nano Banana Edit', maker: 'Google', kind: 'edit', featured: true,
    blurb: 'Changes one thing, keeps the rest', time: '7s', price: { unit: 0.04, per: 'image' },
    refs: needs('Image to edit', 3), placeholder: EDIT,
    params: [aspect('match', 'match', '1:1', '16:9', '9:16'), count(), SAFETY],
  },
  {
    id: 'flux-kontext-pro', name: 'Flux Kontext Pro', maker: 'Black Forest Labs', kind: 'edit', featured: true,
    blurb: 'Precise edits, same character', time: '8s', price: { unit: 0.04, per: 'image' },
    refs: needs('Image to edit'), placeholder: EDIT,
    params: [aspect('match', 'match', '1:1', '16:9', '9:16'), count(), pick('strength', 'Strength', 'medium', { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' })],
  },
  {
    id: 'qwen-image-edit', name: 'Qwen Image Edit', maker: 'Alibaba', kind: 'edit',
    blurb: 'Swaps text in place', time: '8s', price: { unit: 0.03, per: 'image' },
    refs: needs('Image to edit'), placeholder: EDIT, params: [count()],
  },
  {
    id: 'topaz-upscale', name: 'Topaz Upscale', maker: 'Topaz Labs', kind: 'edit',
    blurb: 'Sharper and larger, no prompt', time: '12s', price: { unit: 0.05, per: 'run' }, promptOptional: true,
    refs: needs('Image to upscale'), placeholder: 'No prompt needed. Add a note if you like…',
    params: [quality('Scale', '2x', [{ value: '2x', label: '2×' }, { value: '4x', label: '4×', factor: 2 }, { value: '8x', label: '8×', factor: 4 }])],
  },
  {
    id: 'birefnet', name: 'Remove Background', maker: 'BiRefNet', kind: 'edit',
    blurb: 'Clean cut-out, no prompt', time: '3s', price: { unit: 0.01, per: 'run' }, promptOptional: true,
    refs: needs('Image to cut out'), placeholder: 'No prompt needed.', params: [],
  },
  // Video
  {
    id: 'veo-3-1-fast', name: 'Veo 3.1 Fast', maker: 'Google', kind: 'video', featured: true, sound: true,
    blurb: 'Film look, with sound', time: '1m', price: { unit: 0.15, per: 'second' },
    refs: refs(1, 'Start frame'), placeholder: 'Describe the shot, the motion and the sound…',
    params: [
      aspect('16:9', '16:9', '9:16'),
      duration(8, 4, 8, 2, [4, 6, 8]),
      quality('Resolution', '720p', plain('720p', '1080p')),
      pick('sound', 'Sound', 'on', { value: 'on', label: 'On' }, { value: 'off', label: 'Off', unit: 0.1 }),
    ],
  },
  {
    id: 'kling-2-6', name: 'Kling 2.6', maker: 'Kuaishou', kind: 'video', featured: true,
    blurb: 'Strong, believable motion', time: '2m', price: { unit: 0.07, per: 'second' },
    refs: refs(1, 'Start frame'), placeholder: SHOT,
    params: [
      aspect('16:9', '16:9', '9:16', '1:1'),
      duration(5, 5, 10, 5, [5, 10]),
      quality('Quality', 'std', [{ value: 'std', label: 'Standard' }, { value: 'pro', label: 'Pro', factor: 1.6 }]),
      pick('camera', 'Camera', 'free', { value: 'free', label: 'Free' }, { value: 'fixed', label: 'Fixed' }),
    ],
  },
  {
    id: 'veo-3-1', name: 'Veo 3.1', maker: 'Google', kind: 'video', sound: true,
    blurb: 'Highest quality, with sound', time: '3m', price: { unit: 0.4, per: 'second' },
    refs: refs(1, 'Start frame'), placeholder: 'Describe the shot, the motion and the sound…',
    params: [
      aspect('16:9', '16:9', '9:16'),
      duration(8, 4, 8, 2, [4, 6, 8]),
      quality('Resolution', '1080p', plain('720p', '1080p')),
      pick('sound', 'Sound', 'on', { value: 'on', label: 'On' }, { value: 'off', label: 'Off', unit: 0.2 }),
    ],
  },
  {
    id: 'seedance-1-pro', name: 'Seedance 1 Pro', maker: 'ByteDance', kind: 'video',
    blurb: 'Several shots in one clip', time: '1m', price: { unit: 0.06, per: 'second' },
    refs: refs(1, 'Start frame'), placeholder: SHOT,
    params: [
      aspect('16:9', '16:9', '9:16', '1:1'),
      duration(5, 3, 12, 1),
      quality('Resolution', '720p', [{ value: '480p', label: '480p', factor: 0.5 }, { value: '720p', label: '720p' }, { value: '1080p', label: '1080p', factor: 2 }]),
    ],
  },
  {
    id: 'hailuo-02', name: 'Hailuo 02', maker: 'MiniMax', kind: 'video',
    blurb: 'Physics and fast action', time: '2m', price: { unit: 0.05, per: 'second' },
    refs: refs(1, 'Start frame'), placeholder: SHOT,
    params: [duration(6, 6, 10, 4, [6, 10]), quality('Resolution', '768p', [{ value: '768p', label: '768p' }, { value: '1080p', label: '1080p', factor: 1.7 }])],
  },
  {
    id: 'wan-2-5', name: 'Wan 2.5', maker: 'Alibaba', kind: 'video', sound: true,
    blurb: 'Open model, with sound', time: '2m', price: { unit: 0.05, per: 'second' },
    refs: refs(1, 'Start frame'), placeholder: SHOT,
    params: [
      aspect('16:9', '16:9', '9:16', '1:1'),
      duration(5, 5, 10, 5, [5, 10]),
      quality('Resolution', '720p', [{ value: '480p', label: '480p', factor: 0.6 }, { value: '720p', label: '720p' }, { value: '1080p', label: '1080p', factor: 1.8 }]),
    ],
  },
  {
    id: 'gen-4-turbo', name: 'Gen-4 Turbo', maker: 'Runway', kind: 'video',
    blurb: 'Brings a still to life, quickly', time: '40s', price: { unit: 0.05, per: 'second' },
    refs: needs('Start frame'), placeholder: 'Describe how the picture should move…',
    params: [aspect('16:9', '16:9', '9:16', '1:1'), duration(5, 5, 10, 5, [5, 10])],
  },
  // Audio
  {
    id: 'elevenlabs-music', name: 'ElevenLabs Music', maker: 'ElevenLabs', kind: 'audio', featured: true,
    blurb: 'Full tracks in any genre', time: '30s', price: { unit: 0.5, per: 'minute' },
    refs: NO_REFS, placeholder: 'Describe the music: genre, mood, instruments…',
    params: [duration(30, 10, 180, 10), pick('vocals', 'Vocals', 'none', { value: 'none', label: 'None' }, { value: 'sung', label: 'Sung' }), FORMAT],
  },
  {
    id: 'elevenlabs-v3', name: 'ElevenLabs v3', maker: 'ElevenLabs', kind: 'audio', featured: true,
    blurb: 'Expressive speech', time: '5s', price: { unit: 0.1, per: 'chars' },
    refs: NO_REFS, placeholder: 'Text to speak…',
    params: [VOICE, pick('stability', 'Stability', 'natural', { value: 'creative', label: 'Creative' }, { value: 'natural', label: 'Natural' }, { value: 'robust', label: 'Robust' }), FORMAT],
  },
  {
    id: 'elevenlabs-sfx', name: 'ElevenLabs SFX', maker: 'ElevenLabs', kind: 'audio',
    blurb: 'Sound effects from a sentence', time: '4s', price: { unit: 0.02, per: 'second' },
    refs: NO_REFS, placeholder: 'Describe the sound…',
    params: [duration(5, 1, 22, 1), pick('influence', 'Prompt influence', 'medium', { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }), FORMAT],
  },
  {
    id: 'stable-audio-2-5', name: 'Stable Audio 2.5', maker: 'Stability AI', kind: 'audio',
    blurb: 'Loops and background beds', time: '8s', price: { unit: 0.2, per: 'run' },
    refs: NO_REFS, placeholder: 'Describe the loop…', params: [duration(30, 5, 190, 5), FORMAT],
  },
  {
    id: 'minimax-speech', name: 'MiniMax Speech 2.5', maker: 'MiniMax', kind: 'audio',
    blurb: 'Speech in 40 languages', time: '4s', price: { unit: 0.06, per: 'chars' },
    refs: NO_REFS, placeholder: 'Text to speak…',
    params: [VOICE, pick('speed', 'Speed', '1x', { value: '0.8x', label: '0.8×' }, { value: '1x', label: '1×' }, { value: '1.2x', label: '1.2×' }), FORMAT],
  },
];

export const modelById = (id: string): ModelDef => MODELS.find((m) => m.id === id) ?? MODELS[0];
export const defaults = (m: ModelDef): Values => Object.fromEntries(m.params.map((p) => [p.id, p.initial]));

export const usd = (n: number) => `$${n < 0.1 && Math.round(n * 1000) % 10 !== 0 ? n.toFixed(3) : n.toFixed(2)}`;

export function formatDuration(seconds: number) {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const PER: Record<ModelDef['price']['per'], string> = { image: '', second: '/s', minute: '/min', chars: '/1K chars', run: '' };

/** The picker's price: per image or per run as is, otherwise with its unit; a range when a setting replaces it. */
export function listPrice(m: ModelDef): string {
  const units = m.params.flatMap((p) => (p.concept === 'quality' ? (p.options ?? []).flatMap((o) => o.unit ?? []) : []));
  if (units.length) return `${usd(Math.min(...units))}–${Math.max(...units).toFixed(2)}`;
  return `${usd(m.price.unit)}${PER[m.price.per]}`;
}

/** What a run would cost with these settings, and how that adds up. */
export function priceOf(m: ModelDef, values: Values, chars: number): { total: number; sum: string } {
  let unit = m.price.unit;
  let factor = 1;
  const notes: string[] = [];
  for (const p of m.params) {
    const o = p.options?.find((x) => x.value === values[p.id]);
    if (o?.unit !== undefined) unit = o.unit;
    if (o?.factor !== undefined && o.factor !== 1) {
      factor *= o.factor;
      notes.push(`× ${o.factor} for ${o.label}`);
    }
  }
  const seconds = Number(values.duration ?? 0);
  const images = Number(values.count ?? 1);
  const [quantity, what] = {
    image: [images, `${images} ${images === 1 ? 'image' : 'images'}`],
    second: [seconds, `${seconds}s`],
    minute: [seconds / 60, formatDuration(seconds)],
    chars: [chars / 1000, `${chars} characters`],
    run: [1, 'One run'],
  }[m.price.per] as [number, string];
  const sum = [`${what} × ${usd(unit)}${PER[m.price.per]}`, ...notes].join(' ');
  return { total: Math.max(0.01, unit * quantity * factor), sum };
}

/** The settings that change the picture, in words: "2 images · 16:9 · 2K". */
export function describe(m: ModelDef, values: Values): string {
  const parts: string[] = [];
  for (const concept of ['count', 'duration', 'aspect', 'quality', 'voice'] as Concept[]) {
    const p = m.params.find((x) => x.concept === concept);
    if (!p) continue;
    if (concept === 'duration') parts.push(formatDuration(Number(values[p.id])));
    else if (concept === 'count') parts.push(`${values[p.id]} ${values[p.id] === '1' ? 'image' : 'images'}`);
    else {
      const o = p.options?.find((x) => x.value === values[p.id]);
      if (o && o.value !== 'match') parts.push(o.label);
    }
  }
  return parts.join(' · ');
}

export interface Folder {
  id: string;
  name: string;
  parent?: string;
}

export const FOLDERS: Folder[] = [
  { id: 'hero', name: 'Landing hero' },
  { id: 'ads', name: 'Motion ads' },
  { id: 'q1', name: 'Q1 variants', parent: 'ads' },
  { id: 'vo', name: 'Voiceovers', parent: 'ads' },
  { id: 'onb', name: 'Onboarding' },
];

export const folderPath = (folders: Folder[], id: string | null): string => {
  const f = folders.find((x) => x.id === id);
  if (!f) return 'All assets';
  const parent = folders.find((x) => x.id === f.parent);
  return parent ? `${parent.name} › ${f.name}` : f.name;
};
