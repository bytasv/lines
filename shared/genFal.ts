/**
 * fal.ai's models in Lines' own shape (`./genAi.ts`), and a draft back in fal's. Pure: the
 * storage server does the calling (storage/src/gen/fal.ts). fal gives its prices as text and
 * its schemas per endpoint, so its models are written by hand (storage/src/gen/falModels.ts).
 */
import { boxOf, type PictureMark } from './annotations.ts';
import {
  CLIP_SECONDS,
  curatedPart,
  givenTo,
  halfOf,
  ratioOf,
  regionsOf,
  runFields,
  settingOf,
  type CuratedBase,
  type GenDraft,
  type GenGiven,
  type GenHalf,
  type GenModel,
  type GenParam,
  type GenPrice,
  type GenReferences,
  type ProviderRun,
} from './genAi.ts';

/** One endpoint of fal's, as Lines offers it. */
export interface FalHalf {
  /** Its id at fal, such as `krea/v3/edit`. */
  endpoint: string;
  params: GenParam[];
  prices: GenPrice[];
  /** Sent on every run, and never shown. */
  fixed?: Record<string, string>;
  /** The field for how many results, when it has one. */
  countField?: string;
  /** The field for the prompt here, where that is not `prompt`. */
  promptField?: string;
}

export interface FalCurated extends CuratedBase {
  provider: 'fal';
  /** From words alone. Without it the model needs a picture. */
  text?: FalHalf;
  /** From pictures, or on a clip. */
  edit?: FalHalf & {
    /** The field its pictures go in, and how many it takes. One that ends in `_url` takes a single address. */
    pictures?: { field: string; max: number };
    /** It works on one clip: the field for that. */
    clip?: { field: string };
    /** It takes annotations as regions. */
    regions?: true;
  };
  /** It takes a width and a height, each within these. */
  sides?: { min: number; max: number };
}

const toHalf = (slug: string, { endpoint, params, prices, fixed, countField, promptField }: FalHalf, onClip = false): GenHalf => ({
  slug,
  endpoint,
  params,
  prices,
  fixed: fixed ?? {},
  ...(countField ? { countField } : {}),
  ...(promptField ? { promptField } : {}),
  ...(onClip ? { onClip: true as const } : {}),
});

/** One entry of Lines' catalogue, from what is written of it. */
export function modelFromFal(c: FalCurated): GenModel {
  const main = c.text ?? c.edit;
  if (!main) throw new Error(`${c.slug} has no endpoint`);
  const { edit } = c;
  const references: GenReferences | undefined = edit && {
    takes: {
      ...(edit.pictures ? { image: { max: edit.pictures.max, field: edit.pictures.field, tag: c.tags?.[0] ?? 'image {n}' } } : {}),
      ...(edit.clip ? { video: { max: 1, field: edit.clip.field, tag: c.tags?.[1] ?? 'the clip' } } : {}),
    },
    ...(c.refLabel ? { label: c.refLabel } : edit.clip ? { label: 'Clip' } : edit.pictures?.max === 1 ? { label: 'Image' } : {}),
    ...(edit.regions ? { regions: true } : {}),
    ...(c.text ? { half: toHalf(c.slug, edit, !!edit.clip) } : {}),
  };
  return {
    ...toHalf(c.slug, main, main === edit && !!edit.clip),
    ...curatedPart(c),
    ...(references ? { references } : {}),
    ...(c.text ? {} : { needsRef: true }),
    ...(c.sides ? { sized: true, sides: c.sides } : {}),
  };
}

/** A resolution as the area it stands for, in pixels. */
const AREA: Record<string, number> = { '1k': 1024 ** 2, '2k': 2048 ** 2 };
const MOST = 2048 ** 2;
const STEP = 16;

/**
 * Width and height for a shape at a resolution, within the sides a model takes. Rounded down:
 * a few pixels over 1K are billed at the next price.
 */
export function falSize(ratio: number, resolution: string | undefined, sides: { min: number; max: number }): { width: number; height: number } {
  const area = AREA[resolution ?? '1k'] ?? AREA['1k'];
  const r = Math.max(ratio, 1 / ratio);
  // Its shape is kept while both sides can be had, and a very long one is cut to what fits.
  const short = Math.max(sides.min, Math.min(Math.sqrt(area / r), sides.max / r));
  const long = Math.min(short * r, sides.max, MOST / short);
  // The hair a square root is off by must not cost a whole step.
  const down = (n: number) => Math.max(sides.min, Math.floor((n + 1e-6) / STEP) * STEP);
  const [a, b] = [down(long), down(short)];
  return ratio >= 1 ? { width: a, height: b } : { width: b, height: a };
}

/** How many seconds of a clip to work on. */
const CLIP_FIELD = 'duration';

/** A region of a picture as fal takes it: fractions of its width and height. */
interface EditRegion {
  image_idx: number;
  x: number;
  y: number;
  width: number;
  height: number;
  note: string;
}

/** A spot or a thin line is no region: this much of the picture around it is. */
const REGION_MIN = 0.1;

export function regionOf(mark: PictureMark, picture: number): EditRegion {
  const box = boxOf(mark.pts);
  const side = (at: number, size: number): [at: number, size: number] => {
    const long = Math.min(1, Math.max(REGION_MIN, size));
    const from = Math.min(1 - long, Math.max(0, at + size / 2 - long / 2));
    // Rounded so that the two never add up to more than the whole.
    return [Math.floor(from * 1e4 + 1e-6) / 1e4, Math.floor(long * 1e4 + 1e-6) / 1e4];
  };
  const [x, width] = side(box.x, box.w);
  const [y, height] = side(box.y, box.h);
  return { image_idx: picture, x, y, width, height, note: mark.comment.trim() };
}

/** The shape a run is to have: the one picked, or its first picture's own. */
function shapeOf(m: GenModel, draft: GenDraft, given: GenGiven): number {
  return ratioOf(draft.values.aspect) ?? given.refs.find((r) => r.kind === 'image')?.ref.ratio ?? 1;
}

/** A run of a draft as fal takes it. */
export function falInput(m: GenModel, draft: GenDraft, run: ProviderRun): Record<string, unknown> {
  const given = givenTo(m, draft);
  const half = halfOf(m, given.way);
  const out = runFields(m, draft, run);
  // Those that ask for no words have no field for them.
  if (m.promptOptional) delete out.prompt;
  for (const [field, value] of Object.entries(out)) if (field.endsWith('_url') && Array.isArray(value)) out[field] = value[0];
  if (half.onClip) {
    const words = half.promptField ?? 'prompt';
    if (!String(out[words]).trim()) delete out[words];
    // All of it: what is left out is made for its first ten seconds only.
    const seconds = given.refs.find((r) => r.kind === 'video')?.ref.seconds;
    if (seconds) out[CLIP_FIELD] = Math.min(CLIP_SECONDS.most, Math.max(1, seconds));
  }
  // Left to the model.
  for (const p of half.params) if (p.field && p.options && !p.concept && settingOf(p, draft.values) === 'auto') delete out[p.field];
  // A switch is a real one here.
  for (const p of half.params) if (p.field && p.options && /^(true|false)$/.test(String(out[p.field]))) out[p.field] = out[p.field] === 'true';
  if (m.sides) {
    const resolution = half.params.find((p) => p.concept === 'resolution');
    out.image_size = falSize(shapeOf(m, draft, given), resolution && settingOf(resolution, draft.values), m.sides);
  }
  const regions = regionsOf(m, given);
  // What is outside them stays as it is.
  if (regions.length) Object.assign(out, { regions: regions.map((r) => regionOf(r.mark, r.picture)), regional_edit: true });
  return out;
}
