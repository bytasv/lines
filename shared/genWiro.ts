/**
 * wiro.ai's models in Lines' own shape (`./genAi.ts`), and a draft back in wiro's.
 * Pure: the storage server does the calling (storage/src/gen/). Its fields differ from
 * model to model for the same thing (`aspectRatio` and `ratio`, `1K` and `1k`, a width
 * and height), so a curated entry says what the names do not.
 */
import {
  givenTo,
  halfOf,
  nearestRatio,
  paramsFor,
  pixelsFor,
  settingOf,
  filesSent,
  wholePrompt,
  type GenConcept,
  type GenDraft,
  type GenFrames,
  type GenHalf,
  type GenKind,
  type GenMakes,
  type GenModel,
  type GenOption,
  type GenParam,
  type GenPrice,
  type GenPriceMethod,
  type GenReferences,
  type GenTake,
} from './genAi.ts';
import type { GenEstimate } from './genEstimate.ts';

/** One input of `/Tool/Detail`'s `parameters[].items`. */
export interface WiroItem {
  id: string;
  type: string;
  label?: string;
  required?: boolean;
  defaultvalue?: unknown;
  minvalue?: unknown;
  maxvalue?: unknown;
  incrementby?: unknown;
  maxinputlength?: unknown;
  options?: { value?: unknown; text?: unknown; label?: unknown }[];
}

/** What Lines reads of a `/Tool/Detail` entry. */
export interface WiroTool {
  slugowner: string;
  slugproject: string;
  cleanslugowner?: string;
  cleanslugproject?: string;
  parameters?: { items?: WiroItem[] }[];
  dynamicprice?: WiroPrice[] | null;
  retiretime?: unknown;
}

export interface WiroPrice {
  inputs?: Record<string, unknown>;
  price?: unknown;
  priceMethod?: string;
  priceExtra?: unknown;
  priceInput?: unknown;
  /** How to work it out beforehand, on a model that is billed by what a run took. */
  estimate?: GenEstimate;
}

/** What Lines adds to a model it offers. */
export interface CuratedModel {
  slug: string;
  /** Its other half, on the ones wiro runs as two models: where a run with references goes. */
  editSlug?: string;
  name: string;
  maker: string;
  kind: GenKind;
  makes?: GenMakes;
  blurb: string;
  /** Typical wait, in seconds. */
  seconds: number;
  featured?: boolean;
  /** Offered only to a user whose Clerk `publicMetadata.genAiModels` lists its slug. */
  restricted?: true;
  sound?: boolean;
  /** What its one image is to it, where "Image" is not the word. */
  refLabel?: string;
  /** How its prompts name an image, a clip and a sound, with `{n}` for the number. Left out, in plain words: "image 1". */
  tags?: [image: string, clip?: string, sound?: string];
  /** It takes one picture, and was seen to follow what is drawn on that (filesSent). */
  markedAlone?: true;
  /** Its references together, where wiro's fields only say how many of each: files, and seconds of clips and of sounds. */
  limits?: { files?: number; clips?: number; sounds?: number; notSoundAlone?: true };
  /** The fields of its first and last frame, where their names do not say. */
  frames?: [first: string, last?: string];
  /** Its prompts name those two frames by `tags` as well. */
  taggedFrames?: true;
  promptOptional?: boolean;
  placeholder?: string;
  /** Fields that are a shared setting under a name that does not say so. */
  concepts?: Record<string, GenConcept>;
  labels?: Record<string, string>;
  /** Not shown, and not sent: wiro's own default holds. */
  hide?: string[];
  /** Not shown, and always sent. */
  fixed?: Record<string, string>;
  /** Setting id to the value Lines starts it at. */
  initial?: Record<string, string>;
  /** The price of a result, for a model that only reports it after the run. */
  estimateUsd?: number;
}

const CONCEPT_OF: Record<string, GenConcept> = {
  aspectratio: 'aspect',
  aspect_ratio: 'aspect',
  ratio: 'aspect',
  duration: 'duration',
  durationseconds: 'duration',
  resolution: 'resolution',
  quality: 'quality',
  voice: 'voice',
  voiceid: 'voice',
  complexity: 'effort',
  effort: 'effort',
  reasoningeffort: 'effort',
};
const CONCEPT_LABEL: Record<GenConcept, string> = {
  aspect: 'Aspect ratio',
  duration: 'Duration',
  resolution: 'Resolution',
  quality: 'Quality',
  voice: 'Voice',
  effort: 'Effort',
};
/** A field's name, where its own reads badly. */
const LABELS: Record<string, string> = {
  safetySetting: 'Safety filter',
  outputFormat: 'Format',
  negativePrompt: 'Avoid',
  languageCode: 'Language',
  generateAudio: 'Sound',
  audioEnabled: 'Sound',
  audio: 'Sound',
  promptEnhancement: 'Enhance prompt',
  promptExtend: 'Enhance prompt',
  promptExpansion: 'Enhance prompt',
  promptInfluence: 'Prompt influence',
  similarityBoost: 'Similarity',
  dynamicRange: 'Dynamic range',
  safetyTolerance: 'Safety tolerance',
  contentModeration: 'Moderation',
  thinkingMode: 'Thinking',
  enableThinking: 'Thinking',
  taskType: 'Task',
  promptExpansionMode: 'Enhance prompt',
  promptUpsampler: 'Enhance prompt',
  promptUpsampling: 'Enhance prompt',
  audioSwitch: 'Sound',
  keepAudio: 'Keep the sound',
};
/** Whether a clip has sound, by any name. */
const SOUND_FIELDS = new Set(['generateAudio', 'audioEnabled', 'audioSwitch']);
const COUNT_FIELDS = ['samples', 'numOutputs', 'num_outputs', 'numberOfImages'];
/** Files besides the picture a model works from, and switches nobody needs to see. */
const HIDDEN = new Set(['disableSafetyChecker', 'returnLastFrame', 'timestamps', 'outputCompression', 'enableSequential']);
const AUTO_VALUES = new Set(['', 'auto', 'adaptive', 'match_input_image']);
/** What a ratio is for, where it has a common use. */
const RATIO_USE: Record<string, string> = {
  '1:1': 'Square',
  '16:9': 'Wide',
  '9:16': 'Story',
  '4:3': 'Classic',
  '3:2': 'Photo',
  '4:5': 'Feed',
  '21:9': 'Cinema',
  '4:1': 'Banner',
};
/** The shapes offered for a model that takes a width and height. */
const SIZED_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '21:9'];
const WORDS: Record<string, string> = {
  true: 'On',
  false: 'Off',
  True: 'On',
  False: 'Off',
  OFF: 'Off',
  BLOCK_NONE: 'Block nothing',
  BLOCK_ONLY_HIGH: 'Block only high',
  BLOCK_MEDIUM_AND_ABOVE: 'Block medium and up',
  BLOCK_LOW_AND_ABOVE: 'Block low and up',
  very_low: 'Very low',
  xhigh: 'Extra high',
  transparent: 'Clear',
  opaque: 'Solid',
  native: 'New',
  original: 'From the clip',
};
/** What a model does with its references, where it is a setting. The first three need a clip to do it to. */
const TASKS: Record<string, { label: string; clip?: boolean }> = {
  edit: { label: 'Change the clip', clip: true },
  extend: { label: 'Go on from the clip', clip: true },
  original: { label: 'From the clip', clip: true },
  reference: { label: 'New clip' },
};

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const num = (v: unknown): number | undefined => (str(v).trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function wordFor(value: string, given: string): string {
  if (WORDS[value]) return WORDS[value];
  const audio = /^(mp3|pcm|wav|opus)_(\d+)_?(\d+)?$/.exec(value);
  if (audio) {
    const rate = Math.round(Number(audio[2]) / 1000);
    return `${audio[1].toUpperCase()}${audio[3] ? ` ${audio[3]}` : ''}${rate < 44 ? `, ${rate} kHz` : ''}`;
  }
  if (value === 'auto_4k') return 'Auto 4K';
  if (/^(jpe?g|png|webp|tiff|mp3|mp4|mov|wav|sdr|hdr)$/i.test(value)) return value.toLowerCase() === 'webp' ? 'WebP' : value.toUpperCase();
  const label = given && given.length <= 24 ? given : value;
  return sentence(label);
}

/** "1K (Standard)" and "1080p Wiro" as they are said: 1K, 1080p by wiro. */
function resolutionWord(value: string): string {
  const plain = value.toLowerCase().replace(/-wiro$/, '');
  const word = /^(\d+(\.\d+)?k|hd)$/.test(plain) ? plain.toUpperCase() : plain === 'fhd' ? 'Full HD' : plain.replace(/^(\d+)mp$/, '$1 MP');
  return /-wiro$/i.test(value) ? `${word} by wiro` : word;
}

/** "2048x1152" as 16:9; a ratio as it is. */
function asRatio(value: string): string {
  const size = /^(\d+)x(\d+)$/.exec(value);
  if (!size) return value;
  const [w, h] = [Number(size[1]), Number(size[2])];
  let [a, b] = [w, h];
  while (b) [a, b] = [b, a % b];
  return `${w / a}:${h / a}`;
}

function toOption(concept: GenConcept | undefined, raw: { value?: unknown; text?: unknown; label?: unknown }): GenOption {
  const sent = str(raw.value);
  const given = str(raw.text ?? raw.label).trim();
  const as = (value: string, label: string, hint?: string): GenOption => ({
    value,
    label,
    ...(hint ? { hint } : {}),
    ...(value !== sent ? { send: sent } : {}),
  });
  if (concept === 'aspect') {
    if (AUTO_VALUES.has(sent)) return as('auto', 'Auto', 'Model decides');
    const ratio = asRatio(sent);
    return as(ratio, ratio, RATIO_USE[ratio]);
  }
  // One spelling, so 1K on one model is 1k on the next.
  if (concept === 'resolution') return as(sent.toLowerCase(), resolutionWord(sent));
  if (concept === 'voice') return as(sent, sentence(given || sent));
  return as(sent, wordFor(sent, given));
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** One wiro input as a setting; null for one that is not shown. */
function toParam(item: WiroItem, c: CuratedModel): GenParam | null {
  const concept = c.concepts?.[item.id] ?? CONCEPT_OF[item.id.toLowerCase()];
  const label = c.labels?.[item.id] ?? (concept ? CONCEPT_LABEL[concept] : (LABELS[item.id] ?? sentence(str(item.label) || item.id)));
  const base = { id: concept ?? item.id, label, field: item.id, ...(concept ? { concept } : {}) };
  const start = str(item.defaultvalue);
  const initial = (value: string) => c.initial?.[base.id] ?? value;

  if (item.type === 'select') {
    const raw = item.options ?? [];
    if (concept === 'duration') {
      const stops = raw.map((o) => num(o.value)).filter((n): n is number => n !== undefined);
      if (!stops.length) return null;
      stops.sort((a, b) => a - b);
      const step = stops.length > 1 ? stops[1] - stops[0] : 1;
      const even = stops.every((n, i) => i === 0 || n - stops[i - 1] === step);
      return {
        ...base,
        initial: initial(String(num(start) ?? stops[0])),
        // A few stops are shown as such; many even ones are a plain slider.
        range: { min: stops[0], max: stops.at(-1)!, step: even ? step : 1, unit: 'seconds', ...(even && stops.length > 8 ? {} : { marks: stops }) },
      };
    }
    if (concept === 'effort') {
      // Auto is ours: the setting is left out, and the model decides.
      const levels = raw.map((o) => str(o.value)).filter((v) => EFFORTS.includes(v));
      return {
        ...base,
        initial: 'auto',
        options: [{ value: 'auto', label: 'Auto' }, ...levels.map((v) => ({ value: v, label: wordFor(v, '') }))],
      };
    }
    // Two sizes of one shape: the first.
    const options = raw.map((o) => toOption(concept, o)).filter((o, i, all) => all.findIndex((x) => x.value === o.value) === i);
    if (options.length < 2) return null;
    if (/^(taskType|mode|audio)$/.test(item.id) && options.some((o) => TASKS[o.value]?.clip)) {
      // With no Auto, a new clip is all there is until one is attached, and then no longer on offer.
      const auto = options.some((o) => o.value === 'auto' || o.value === 'native');
      for (const o of options) Object.assign(o, TASKS[o.value], o.value === 'reference' && !auto ? { clip: false } : {});
    }
    // Auto first, wherever the model lists it.
    if (concept === 'aspect') options.sort((a, b) => Number(b.value === 'auto') - Number(a.value === 'auto'));
    else if (options.length === 2 && options[1].label === 'On') options.reverse();
    if (/scale/i.test(label)) for (const o of options) if (/^\d+$/.test(o.value)) o.label = `${o.value}×`;
    const has = (value: string) => options.find((o) => o.value === value);
    // A clip has the shape of what it is made from, else of a screen, whatever the maker starts it at.
    const first = (concept === 'aspect' && c.kind === 'video' && (has('auto') ?? has('16:9'))) || options.find((o) => (o.send ?? o.value) === start) || options[0];
    return { ...base, initial: (has(initial(first.value)) ?? first).value, options, ...(SOUND_FIELDS.has(item.id) ? { sound: true as const } : {}) };
  }

  if (item.type === 'number' || item.type === 'float' || item.type === 'range') {
    const [min, max, step] = [num(item.minvalue), num(item.maxvalue), num(item.incrementby)];
    const at = num(start);
    // Unbounded, or so wide a slider could not pick anything (a seed): typed instead.
    if (min === undefined || max === undefined || max - min > 1000 || at === undefined)
      return { ...base, numeric: true, text: /seed/i.test(item.id) ? 'Random' : 'Default', initial: '' };
    return {
      ...base,
      numeric: true,
      initial: initial(String(at)),
      range: { min, max, step: step || (item.type === 'float' ? 0.05 : 1), ...(concept === 'duration' ? { unit: 'seconds' as const } : {}) },
    };
  }

  if (item.type === 'text' || item.type === 'textarea') {
    if (concept) return null;
    return { ...base, text: /seed/i.test(item.id) ? 'Random' : /negative/i.test(item.id) ? 'blur, text, hands' : 'None', initial: '' };
  }
  return null;
}

const METHODS = new Set<string>([
  'per-run',
  'per-output-file',
  'per-output-megapixel',
  'per-input-character',
  'per-run-second',
  'per-output-video-second',
  'reported-price',
]);

/** wiro's price list by our setting ids, for one result. */
function toPrices(tool: WiroTool, c: CuratedModel, params: GenParam[], refField: string | undefined): GenPrice[] {
  const out: GenPrice[] = [];
  for (const line of tool.dynamicprice ?? []) {
    const method = str(line.priceMethod);
    if (!METHODS.has(method)) continue;
    const when: Record<string, string> = {};
    let ours = true;
    for (const [field, raw] of Object.entries(line.inputs ?? {})) {
      const value = str(raw);
      if (COUNT_FIELDS.includes(field)) {
        if (value !== '1') ours = false;
        continue;
      }
      const quantity = /^QUANTITY:(\d+)$/.exec(value);
      if (quantity) {
        if (field === refField) when.images = Number(quantity[1]) > 0 ? '1' : '0';
        else if (Number(quantity[1]) > 0) ours = false;
        continue;
      }
      if (c.fixed?.[field] !== undefined) {
        if (c.fixed[field] !== value) ours = false;
        continue;
      }
      const p = params.find((x) => x.field === field);
      when[p?.id ?? field] = p?.options?.find((o) => (o.send ?? o.value) === value)?.value ?? value;
    }
    if (!ours) continue;
    out.push({
      when,
      usd: method === 'reported-price' ? (c.estimateUsd ?? num(line.price) ?? 0) : (num(line.price) ?? 0),
      method: method as GenPriceMethod,
      ...(num(line.priceExtra) ? { extra: num(line.priceExtra) } : {}),
      ...(num(line.priceInput) ? { perImage: num(line.priceInput) } : {}),
    });
  }
  return out;
}

const itemsOf = (tool: WiroTool): WiroItem[] => (tool.parameters ?? []).flatMap((g) => g.items ?? []);
const isFile = (item: WiroItem) => /fileinput$/.test(item.type);
const slugOf = (tool: WiroTool) => `${tool.cleanslugowner ?? tool.slugowner}/${tool.cleanslugproject ?? tool.slugproject}`;
/** How many files a field takes. */
const roomOf = (item: WiroItem) => Math.max(1, num(item.maxinputlength) ?? 1);

/** The files a model takes as references, by what they are. Masks, documents and clips to go on from are not offered. */
function filesOf(items: WiroItem[], c: CuratedModel): Partial<Record<GenKind, WiroItem>> {
  const find = (of: RegExp) => items.find((i) => isFile(i) && of.test(i.id));
  const image = (c.kind === 'video' ? find(/image.*reference/i) : undefined) ?? find(/image/i);
  if (c.kind !== 'video') return image ? { image } : {};
  const [video, audio] = [find(/^inputVideos?$/i), find(/^inputAudios?$|^inputAll$/i)];
  return { ...(image ? { image } : {}), ...(video ? { video } : {}), ...(audio ? { audio } : {}) };
}

function toHalf(tool: WiroTool, c: CuratedModel): { half: GenHalf; items: WiroItem[]; sized: boolean } {
  const items = itemsOf(tool);
  const hidden = new Set([...HIDDEN, ...COUNT_FIELDS, ...(c.hide ?? []), ...Object.keys(c.fixed ?? {}), 'prompt', 'text']);
  const sized = !items.some((i) => (c.concepts?.[i.id] ?? CONCEPT_OF[i.id.toLowerCase()]) === 'aspect') && items.some((i) => i.id === 'width') && items.some((i) => i.id === 'height');
  if (sized) for (const id of ['width', 'height']) hidden.add(id);
  const params = items.flatMap((item) => (isFile(item) || hidden.has(item.id) ? [] : (toParam(item, c) ?? [])));
  const estimate = tool.dynamicprice?.find((p) => Array.isArray(p.estimate?.parts))?.estimate;
  if (sized) {
    params.unshift({
      id: 'aspect',
      label: CONCEPT_LABEL.aspect,
      concept: 'aspect',
      initial: '1:1',
      options: SIZED_RATIOS.map((r) => ({ value: r, label: r, ...(RATIO_USE[r] ? { hint: RATIO_USE[r] } : {}) })),
    });
    if (tool.dynamicprice?.some((p) => p.priceMethod === 'per-output-megapixel'))
      params.push({
        id: 'resolution',
        label: CONCEPT_LABEL.resolution,
        concept: 'resolution',
        initial: '1mp',
        options: [1, 2, 4].map((n) => ({ value: `${n}mp`, label: `${n} MP` })),
      });
  }
  const countField = items.find((i) => COUNT_FIELDS.includes(i.id))?.id;
  const shown = new Set(params.map((p) => p.field));
  const unseen = items.filter((i) => i.type === 'select' && !shown.has(i.id)).map((i) => [i.id, str(i.defaultvalue)]);
  return {
    sized,
    items,
    half: {
      slug: slugOf(tool),
      params,
      prices: toPrices(tool, c, params, filesOf(items, c).image?.id),
      ...(estimate ? { estimate: { values: estimate.values, parts: estimate.parts, typical: estimate.typical } } : {}),
      ...(estimate && unseen.length ? { unseen: Object.fromEntries(unseen) } : {}),
      fixed: c.fixed ?? {},
      ...(countField ? { countField } : {}),
    },
  };
}

/** A clip's first frame, and the last where there is one. */
function toFrames(items: WiroItem[], c: CuratedModel): GenFrames | undefined {
  if (c.kind !== 'video') return undefined;
  const files = items.filter((i) => isFile(i) && /image/i.test(i.id));
  const lastly = (i: WiroItem) => /last/i.test(i.id) || /last frame/i.test(str(i.label));
  const first = c.frames?.[0] ?? files.find((i) => (i.id === 'inputImage' || /first/i.test(i.id)) && roomOf(i) === 1 && !lastly(i))?.id;
  if (!first) return undefined;
  const last = c.frames ? c.frames[1] : files.find(lastly)?.id;
  const tag = (n: string) => c.tags![0].replace('{n}', n);
  return { first, ...(last ? { last } : {}), tags: c.taggedFrames && c.tags ? [tag('1'), tag('2')] : ['the first frame', 'the last frame'] };
}

const PLAIN_TAGS: Record<GenKind, string> = { image: 'image {n}', video: 'video {n}', audio: 'audio {n}' };

function toReferences(items: WiroItem[], c: CuratedModel, frames: GenFrames | undefined, half: GenHalf | undefined): GenReferences | undefined {
  const files = filesOf(items, c);
  // The model's own first frame is none of them.
  if (!half && files.image && [frames?.first, frames?.last].includes(files.image.id)) delete files.image;
  const kinds = (['image', 'video', 'audio'] as const).filter((k) => files[k]);
  if (!kinds.some((k) => k !== 'audio')) return undefined;
  const tags: Record<GenKind, string | undefined> = { image: c.tags?.[0], video: c.tags?.[1], audio: c.tags?.[2] };
  const takes = Object.fromEntries(
    kinds.map((k): [GenKind, GenTake] => [k, { max: roomOf(files[k]!), field: files[k]!.id, tag: tags[k] ?? PLAIN_TAGS[k] }]),
  );
  const markup = c.kind === 'image' ? items.find((i) => isFile(i) && /markup/i.test(i.id)) : undefined;
  const seconds = { ...(c.limits?.clips ? { video: c.limits.clips } : {}), ...(c.limits?.sounds ? { audio: c.limits.sounds } : {}) };
  return {
    takes,
    ...(c.refLabel ? { label: c.refLabel } : kinds.length === 1 && takes.image?.max === 1 ? { label: 'Image' } : {}),
    ...(c.limits?.files ? { max: c.limits.files } : {}),
    ...(Object.keys(seconds).length ? { seconds } : {}),
    ...(c.limits?.notSoundAlone ? { notSoundAlone: true } : {}),
    ...(markup ? { markup: markup.id } : {}),
    ...(c.markedAlone ? { markedAlone: true } : {}),
    ...(half ? { half } : {}),
  };
}

const PLACEHOLDER: Record<GenMakes, string> = {
  image: 'Describe the image…',
  video: 'Describe the shot and the motion…',
  speech: 'Text to speak…',
  sound: 'Describe the sound…',
  music: 'Describe the music: genre, mood, instruments…',
};

/** One entry of Lines' catalogue, from what wiro says of the model and what Lines adds. */
export function modelFromWiro(c: CuratedModel, tool: WiroTool, editTool?: WiroTool): GenModel {
  const main = toHalf(tool, c);
  const other = editTool && toHalf(editTool, c);
  const makes = c.makes ?? (c.kind === 'audio' ? 'music' : c.kind);
  const frames = toFrames(main.items, c);
  const references = c.kind === 'audio' ? undefined : toReferences((other ?? main).items, c, frames, other && { ...other.half, slug: c.editSlug ?? other.half.slug });
  // Its own picture has to be there, and nothing else can take its place.
  const needed = !other && main.items.some((i) => isFile(i) && i.required && /image/i.test(i.id));
  const retire = num(tool.retiretime);
  return {
    ...main.half,
    // Its own name for it, which is what drafts and stars keep.
    slug: c.slug,
    name: c.name,
    maker: c.maker,
    makerId: c.slug.split('/')[0].toLowerCase(),
    kind: c.kind,
    makes,
    blurb: c.blurb,
    seconds: c.seconds,
    ...(c.featured ? { featured: true } : {}),
    ...(c.sound ? { sound: true } : {}),
    ...(frames ? { frames } : {}),
    ...(references ? { references } : {}),
    ...(needed ? { needsRef: true } : {}),
    ...(c.promptOptional ? { promptOptional: true } : {}),
    placeholder: c.placeholder ?? PLACEHOLDER[makes],
    ...(main.sized ? { sized: true } : {}),
    ...(retire ? { retiredAt: retire * 1000 } : {}),
  };
}

/** How many runs a job takes, and how many results each is asked for. */
export function genTaskCounts(m: GenModel, draft: GenDraft): number[] {
  const count = Math.max(1, Number(draft.values.count ?? 1) || 1);
  return halfOf(m, givenTo(m, draft).way).countField ? [count] : Array.from({ length: count }, () => 1);
}

/**
 * A run of a draft as wiro takes it. `files` are addresses it can read, one for each file
 * the run sends (`filesSent`), in that order. A setting left on Auto is
 * sent as the model's own auto, left out, or — on a model with no such value — as the
 * ratio nearest the image's.
 */
export function wiroInput(m: GenModel, draft: GenDraft, run: { files: string[]; count: number; seed: number }): Record<string, unknown> {
  const given = givenTo(m, draft);
  const half = halfOf(m, given.way);
  const out: Record<string, unknown> = { ...half.fixed, prompt: wholePrompt(m, draft.prompt, given) };
  filesSent(m, given).forEach((f, i) => ((out[f.field] ??= []) as string[]).push(run.files[i]));
  if (half.countField) out[half.countField] = run.count;
  for (const p of paramsFor(m, given)) {
    const value = settingOf(p, draft.values);
    if (!p.field) continue;
    // A fixed default would make the same picture every time.
    if (/^seed$/i.test(p.field)) {
      const typed = value.trim() === '' ? run.seed : Number(value);
      out[p.field] = p.numeric ? typed : String(typed);
      continue;
    }
    if (p.text !== undefined && value.trim() === '') continue;
    if (p.concept === 'effort' && value === 'auto') continue;
    if (p.concept === 'aspect' && value === 'auto') {
      const own = half.params.find((x) => x.id === p.id)?.options ?? [];
      const auto = own.find((o) => o.value === 'auto');
      const ratio = given.refs.find((r) => r.kind === 'image')?.ref.ratio;
      if (auto) out[p.field] = auto.send ?? auto.value;
      else {
        const near = ratio ? nearestRatio(ratio, own) : undefined;
        if (near) out[p.field] = near;
      }
      continue;
    }
    const option = p.options?.find((o) => o.value === value);
    const sent = option ? (option.send ?? option.value) : value;
    out[p.field] = p.numeric ? Number(sent) : sent;
  }
  if (m.sized) {
    const size = pixelsFor(draft.values.aspect ?? '1:1', draft.values.resolution);
    if (size) Object.assign(out, size);
  }
  return out;
}
