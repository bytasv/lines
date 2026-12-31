/**
 * Gen AI: pictures, clips and sound made by a model Lines pays for. What every side
 * shares — a model's settings in one provider-neutral shape, a draft and what it
 * would cost, a job, an asset — and the words they are described in.
 *
 * The provider's own field names stay in `field` and `send`; nothing outside a provider's
 * translator (`./genWiro.ts`, `./genFal.ts`) and the storage server reads them. See docs/codebase/features/gen-ai.md.
 */
import { estimateUsd, type GenEstimate } from './genEstimate.ts';
import { markPlace, readMarks, type PictureMark } from './annotations.ts';
import type { KubiScene } from './kubiDesign.ts';
import type { PermissionRequestData, TranscriptEvent } from './types.ts';

export type GenKind = 'image' | 'video' | 'audio';
/** Who runs a model for us. Each has a translator here and a client in storage/src/gen/. */
export type GenProviderId = 'wiro' | 'fal';
export const GEN_KINDS: GenKind[] = ['image', 'video', 'audio'];
export const GEN_KIND_LABEL: Record<GenKind, string> = { image: 'Image', video: 'Video', audio: 'Audio' };
/** What the library holds: what models make, and 3D, which is built in Kubi or brought in as a `.glb`. */
export type AssetKind = GenKind | '3d';
export const ASSET_KINDS: AssetKind[] = [...GEN_KINDS, '3d'];
export const ASSET_KIND_LABEL: Record<AssetKind, string> = { ...GEN_KIND_LABEL, '3d': '3D' };

/** What comes out, in more detail than the type: audio is three different things. */
export type GenMakes = 'image' | 'video' | 'speech' | 'sound' | 'music';

/**
 * Settings models share. Every model names them its own way; under a concept they are
 * the same setting, drawn in the same place and carried over from model to model. A
 * setting with no concept belongs to its model alone.
 */
export type GenConcept = 'aspect' | 'duration' | 'resolution' | 'quality' | 'voice' | 'effort';
/** The settings row's order. Effort stands beside the model instead, as in chat. */
export const GEN_ROW_ORDER: GenConcept[] = ['aspect', 'duration', 'resolution', 'quality', 'voice'];

export interface GenOption {
  value: string;
  label: string;
  hint?: string;
  /** What the provider calls it, where that is not `value`. */
  send?: string;
  /** Offered only with a clip among the references (true), or only without one (false). */
  clip?: boolean;
  /** The same with annotations on a picture, on a model that takes those as regions. */
  marks?: boolean;
  /** Offered only with these values of the setting its own goes by (`GenParam.by`). */
  with?: string[];
}

export interface GenParam {
  /** The concept, for a setting that has one; else the provider's own name. */
  id: string;
  label: string;
  concept?: GenConcept;
  options?: GenOption[];
  /** Another setting that decides which options there are, and where that one starts: a voice, for its styles. */
  by?: { id: string; initial: string };
  /** A slider. `marks` restricts it to those stops. */
  range?: { min: number; max: number; step: number; marks?: number[]; unit?: 'seconds' };
  /** Free text, with its placeholder. */
  text?: string;
  /** Text of many lines, such as lyrics. A price goes by whether there is any: '1' or '0'. */
  long?: true;
  initial: string;
  /** The provider's field. None on a setting of ours that turns into other fields (`sized`). */
  field?: string;
  /** Sent as a number rather than a string. */
  numeric?: boolean;
  /** Whether a clip has sound. With a sound among the references it starts on. */
  sound?: true;
}

export type GenPriceMethod =
  | 'per-run'
  | 'per-output-file'
  | 'per-output-megapixel'
  | 'per-input-character'
  | 'per-run-second'
  | 'per-output-video-second'
  /** Each two megapixels begun of the one picture, enlarged by the `quality` setting. */
  | 'per-enlarged-2-megapixels'
  /** Each second of the clip it is given. */
  | 'per-clip-second'
  | 'reported-price';

/** One line of a model's price list, for the settings it names. Prices are for one result. */
export interface GenPrice {
  /** Setting id to value; `images` is '0' or '1' for without and with one attached. */
  when: Record<string, string>;
  usd: number;
  method: GenPriceMethod;
  /** Each megapixel after the first. */
  extra?: number;
  /** Each image attached. */
  perImage?: number;
  /** Close, and not more: the provider bills by something that is only known after the run. */
  approx?: true;
}

/** What a run is made with: one half of a model the provider runs as two. */
export interface GenHalf {
  slug: string;
  /** Where its runs go, for a provider that has it under another name. */
  endpoint?: string;
  params: GenParam[];
  prices: GenPrice[];
  /** The provider's sum, on a model that only says what a run cost once it has run. */
  estimate?: GenEstimate;
  /** Where the settings that are not shown stand, by the provider's names: the sum counts with them. */
  unseen?: Record<string, string>;
  /** The provider's "how many", when it has one. Without it the model runs once per result. */
  countField?: string;
  /** Sent on every run, and never shown. */
  fixed: Record<string, string>;
  /** The provider's field for the prompt here, where that is not `prompt`. */
  promptField?: string;
  /** It does its work on the clip it is given: words are welcome, and not needed. */
  onClip?: true;
}

/** The picture a clip starts on and, on some models, the one it ends on. */
export interface GenFrames {
  first: string;
  last?: string;
  /** What the provider's prompts call the two of them. */
  tags: [first: string, last: string];
}

/** What a model takes of one type as references. */
export interface GenTake {
  max: number;
  field: string;
  /** What the provider's prompts call the nth of them, with `{n}` for the number. */
  tag: string;
}

/**
 * What a model works from: the picture it changes, or the people, places, moves and voices
 * of a clip. Each is numbered by its type, and a prompt names them by it (`@Image 1`).
 */
export interface GenReferences {
  takes: Partial<Record<GenKind, GenTake>>;
  /** What the one picture is to a model that takes no more: "Image to upscale". */
  label?: string;
  /** Of all types together. */
  max?: number;
  /** How long the clips may be together, and the sounds. */
  seconds?: Partial<Record<GenKind, number>>;
  /** A sound alone is not enough: a picture or a clip has to come with it. */
  notSoundAlone?: true;
  /** The field for a transparent sheet with what the user drew on the one picture it changes. */
  markup?: string;
  /** Room for one picture only, and it follows what is drawn on that itself. */
  markedAlone?: true;
  /** It is told of annotations as regions of its pictures, each with its comment: no copy is drawn. */
  regions?: true;
  /** Where these runs go, for a model the provider runs as two. */
  half?: GenHalf;
}

export interface GenModel extends GenHalf {
  /** Who runs it. A job keeps it, and is followed there. */
  provider: GenProviderId;
  name: string;
  maker: string;
  /** The provider's id for the maker: what its mark is looked up by. */
  makerId: string;
  kind: GenKind;
  makes: GenMakes;
  blurb: string;
  /** Typical wait, in seconds. */
  seconds: number;
  /** Lines' own order, from 1, of the models an agent takes first for a photorealistic picture made from another. */
  photoreal?: number;
  /** A video model that makes its own sound. */
  sound?: boolean;
  frames?: GenFrames;
  references?: GenReferences;
  /** It makes nothing from words alone. */
  needsRef?: true;
  promptOptional?: boolean;
  /** Its prompt is a conversation, a line for each turn: `Sarah: Hello`. These are the voices, and the most characters they may say. */
  dialogue?: { voices: string[]; most: number };
  placeholder: string;
  /** Takes a width and height: the ratio and resolution above are ours, worked out to pixels. */
  sized?: boolean;
  /** The fewest and the most pixels a side may have, where it is `sized`. */
  sides?: { min: number; max: number };
  /** When the provider stopped, or stops, offering it (ms epoch). */
  retiredAt?: number;
}

/** What Lines says of a model it offers, whoever runs it. Each provider adds what it needs to. */
export interface CuratedBase {
  provider: GenProviderId;
  slug: string;
  /** Its other half, on the ones the provider runs as two models: where a run with references goes. */
  editSlug?: string;
  name: string;
  maker: string;
  kind: GenKind;
  makes?: GenMakes;
  blurb: string;
  /** Typical wait, in seconds. */
  seconds: number;
  /** Lines' own order, from 1, of the models an agent takes first for a photorealistic picture made from another. */
  photoreal?: number;
  /** Offered only to a user whose Clerk `publicMetadata.genAiModels` lists its slug. */
  restricted?: true;
  sound?: boolean;
  /** What its one image is to it, where "Image" is not the word. */
  refLabel?: string;
  /** How its prompts name an image, a clip and a sound, with `{n}` for the number. Left out, in plain words: "image 1". */
  tags?: [image: string, clip?: string, sound?: string];
  promptOptional?: boolean;
  /** The provider's field for the prompt, where that is not `prompt`. */
  promptField?: string;
  /** As `GenModel.dialogue`. */
  dialogue?: { voices: string[]; most: number };
  placeholder?: string;
}

const PLACEHOLDER: Record<GenMakes, string> = {
  image: 'Describe the image…',
  video: 'Describe the shot and the motion…',
  speech: 'Text to speak…',
  sound: 'Describe the sound…',
  music: 'Describe the music: genre, mood, instruments…',
};

/** The part of a model that is Lines' own words, the same for every provider. */
export function curatedPart(c: CuratedBase) {
  const makes = c.makes ?? (c.kind === 'audio' ? 'music' : c.kind);
  return {
    provider: c.provider,
    // Its own name for it, which is what drafts and stars keep.
    slug: c.slug,
    name: c.name,
    maker: c.maker,
    makerId: c.slug.split('/')[0].toLowerCase(),
    kind: c.kind,
    makes,
    blurb: c.blurb,
    seconds: c.seconds,
    ...(c.photoreal ? { photoreal: c.photoreal } : {}),
    ...(c.sound ? { sound: true } : {}),
    ...(c.promptOptional ? { promptOptional: true } : {}),
    ...(c.promptField ? { promptField: c.promptField } : {}),
    ...(c.dialogue ? { dialogue: c.dialogue } : {}),
    placeholder: c.placeholder ?? PLACEHOLDER[makes],
  };
}

/** The models Lines takes first for a photorealistic picture made from another, of those the user has. */
export const photorealFirst = <M extends Pick<GenModel, 'photoreal'>>(models: readonly M[]): M[] =>
  models.filter((m) => m.photoreal).sort((a, b) => a.photoreal! - b.photoreal!);

export type GenValues = Record<string, string>;

/** An asset attached to a draft. What it is to the model is worked out from the rest (`givenTo`). */
export interface GenRef {
  id: string;
  name: string;
  /** What it is, unless it is a picture. */
  kind?: 'video' | 'audio';
  /** Width over height, when known. */
  ratio?: number;
  /** Its size in megapixels, when known: some models are paid by it. */
  mp?: number;
  /** How long a clip or a sound is, when known. */
  seconds?: number;
  /** What the user drew on the picture, each with its comment. Kept with it from model to model; `annotates` says who takes it. */
  marks?: PictureMark[];
}

/** Everything one run needs: what an agent proposes, what a composer holds, what a finished run loads back. */
export interface GenDraft {
  model: string;
  values: GenValues;
  prompt: string;
  refs: GenRef[];
  folder: string | null;
}

export const GEN_COUNTS = ['1', '2', '4'];
/** How many to make. Lines' own: a model with no such setting runs that many times. */
export const GEN_COUNT_PARAM: GenParam = {
  id: 'count',
  label: 'How many',
  initial: '1',
  options: GEN_COUNTS.map((value) => ({ value, label: `×${value}` })),
};
/**
 * What the attached pictures of a clip are, on a model that takes them as either. Lines'
 * own, as the count is. Left out, it follows from what is attached (`givenTo`).
 */
export const GEN_WAY_PARAM: GenParam = {
  id: 'refsAs',
  label: 'Use them as',
  initial: '',
  options: [
    { value: 'frames', label: 'Frames' },
    { value: 'references', label: 'References' },
  ],
};
export const GEN_PROMPT_MAX = 20_000;

/** The tool behind the agent's card. */
export const GEN_PROPOSE_TOOL = 'mcp__lines__gen_propose';

/**
 * The proposals whose cards stood open together with this one, itself included: the agent
 * made them side by side, so none of them takes another's place. Empty when there is no such card.
 */
export function proposedTogether(events: readonly TranscriptEvent[], requestId: string): Set<string> {
  const open = new Set<string>();
  let group = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'permission') continue;
    const data = event.data as PermissionRequestData;
    if (data.resolution) {
      open.delete(data.requestId);
      continue;
    }
    if (data.toolName !== GEN_PROPOSE_TOOL) continue;
    if (!open.size) {
      if (group.has(requestId)) return group;
      group = new Set();
    }
    open.add(data.requestId);
    group.add(data.requestId);
  }
  return group.has(requestId) ? group : new Set();
}

/** Whether one of those has been run already: the agent is at work on it, and another can join. */
export const siblingRan = (events: readonly TranscriptEvent[], together: ReadonlySet<string>, requestId: string): boolean =>
  events.some((e) => {
    if (e.kind !== 'gen') return false;
    const data = e.data as GenEventData;
    return data.phase === 'start' && !!data.requestId && data.requestId !== requestId && together.has(data.requestId);
  });
/** The one asset tool with a card of its own. */
export const ASSET_DELETE_TOOL = 'mcp__lines__asset_delete';
/** What that card is about, as the bridge completed the call. */
export const assetsToDelete = (input: Record<string, unknown> | undefined): Pick<AssetInfo, 'id' | 'name' | 'kind'>[] =>
  (Array.isArray(input?.assets) ? (input.assets as Partial<AssetInfo>[]) : []).flatMap((a) =>
    typeof a?.id === 'string' && typeof a.name === 'string' ? [{ id: a.id, name: a.name, kind: a.kind ?? 'image' }] : [],
  );

// ---------------------------------------------------------------------------
// What a model is given

/** How the attached ones are used: a clip's first and last picture, or references. */
export type GenWay = 'none' | 'frames' | 'references';

/** An attached asset that the model takes, and what it is to it. */
export interface GivenRef {
  ref: GenRef;
  /** What it is taken as. A clip is the picture it starts with, where no clips are taken. */
  kind: GenKind;
  field: string;
  /** What its card calls it: "Image 2", "Start frame". */
  label: string;
  /** What the prompt calls it after an @: "Image 2". */
  name: string;
  /** The same in the provider's own way. */
  tag: string;
}

export interface GenGiven {
  way: GenWay;
  refs: GivenRef[];
}
export const NOTHING_GIVEN: GenGiven = { way: 'none', refs: [] };

const kindOf = (ref: GenRef): GenKind => ref.kind ?? 'image';
/** What an asset is to a model: 3D goes as a picture of it. */
export const refKind = (kind: AssetKind): GenKind => (kind === '3d' ? 'image' : kind);
/** A size as `GenRef.mp` has it. */
export const megapixels = (width: number, height: number): number => Number(((width * height) / 1e6).toFixed(4));
/** An asset as a draft keeps it. */
export const refOf = (a: Pick<GenResult, 'id' | 'name' | 'width' | 'height' | 'seconds'> & { kind: AssetKind }): GenRef => ({
  id: a.id,
  name: a.name,
  ...(a.kind === 'video' || a.kind === 'audio' ? { kind: a.kind } : {}),
  ...(a.width && a.height ? { ratio: a.width / a.height, mp: megapixels(a.width, a.height) } : {}),
  ...(a.seconds ? { seconds: a.seconds } : {}),
});
/** `@Image 1` in a prompt, however it was typed, with the space before it. */
const TAG = /( ?)(?<![\w@])@(image|video|audio) ?(\d{1,2})(?!\d)/gi;

function framesOf(frames: GenFrames, refs: readonly GenRef[]): GivenRef[] {
  return refs
    .filter((r) => r.kind !== 'audio')
    .slice(0, frames.last ? 2 : 1)
    .map((ref, i): GivenRef => ({
      ref,
      kind: 'image',
      field: i ? frames.last! : frames.first,
      label: i ? 'End frame' : 'Start frame',
      name: `${GEN_KIND_LABEL.image} ${i + 1}`,
      tag: frames.tags[i],
    }));
}

function referencesOf({ takes, max = Infinity, label }: GenReferences, refs: readonly GenRef[]): GivenRef[] {
  const count: Record<GenKind, number> = { image: 0, video: 0, audio: 0 };
  const out: GivenRef[] = [];
  for (const ref of refs) {
    const kind = takes[kindOf(ref)] ? kindOf(ref) : ref.kind === 'video' ? 'image' : null;
    const take = kind && takes[kind];
    if (!kind || !take || out.length >= max || count[kind] >= take.max) continue;
    const n = ++count[kind];
    const name = `${GEN_KIND_LABEL[kind]} ${n}`;
    out.push({ ref, kind, field: take.field, label: label ?? name, name, tag: take.tag.replace('{n}', String(n)) });
  }
  return out;
}

/** Whether a model takes a picture as a frame and as a reference: the one choice there is. */
export const takesBoth = (m: GenModel): boolean => !!m.frames && !!m.references;

/**
 * What a draft's model is given of what is attached, and as what. Where a picture can be
 * either and nobody has said, one alone is the start frame, unless the prompt names it.
 * Together with anything else, it is a reference.
 */
export function givenTo(m: GenModel, draft: Pick<GenDraft, 'refs'> & Partial<Pick<GenDraft, 'values' | 'prompt'>>): GenGiven {
  if (!draft.refs.length) return NOTHING_GIVEN;
  const frames = m.frames ? framesOf(m.frames, draft.refs) : [];
  const references = m.references ? referencesOf(m.references, draft.refs) : [];
  if (!frames.length && !references.length) return NOTHING_GIVEN;
  const said = draft.values?.[GEN_WAY_PARAM.id];
  const alone = draft.refs.length === 1 && references[0]?.kind === 'image' && !(draft.prompt ?? '').match(TAG);
  const asFrames = !references.length || (frames.length > 0 && (said ? said === 'frames' : alone));
  return asFrames ? { way: 'frames', refs: frames } : { way: 'references', refs: references };
}

// ---------------------------------------------------------------------------
// What is drawn on the pictures

/** Whether a model can be told of what is drawn on its pictures: one without a prompt cannot. */
export const annotates = (m: GenModel): boolean => m.kind !== 'audio' && !m.promptOptional && (!!m.frames || !!m.references);

const marksOf = (m: GenModel, r: GivenRef): PictureMark[] => (r.kind === 'image' && annotates(m) ? (r.ref.marks ?? []) : []);

/** What there is to do by the annotations, when nothing is typed. */
const hasComment = (m: GenModel, given: GenGiven): boolean => given.refs.some((r) => marksOf(m, r).some((k) => k.comment.trim()));

/**
 * What a file is to the model: the picture as it is, a copy with the annotations drawn on it,
 * or the annotations alone on a transparent sheet.
 */
export type GenFileAs = 'clean' | 'marked' | 'overlay';

export interface GenFile {
  given: GivenRef;
  /** Where the asset is among the ones given. */
  at: number;
  as: GenFileAs;
  field: string;
  /** What the prompt calls it. A sheet has no name: there is one, for the one picture. */
  tag: string;
}

/**
 * Every file a run sends, in order, and so what it costs and what its prompt may say. How the
 * annotations of a picture go: on the model's own markup sheet, else on a copy beside the picture
 * where there is room for one more (none is drawn for a model that takes regions, `regionsOf`), else on the picture itself for a model known to follow that
 * (`markedAlone`), else only in words. A clip gets words: a marked picture would be in it.
 */
export function filesSent(m: GenModel, given: GenGiven): GenFile[] {
  const files = given.refs.map((r, at): GenFile => ({ given: r, at, as: 'clean', field: r.field, tag: r.tag }));
  const take = m.references?.takes.image;
  if (m.kind !== 'image' || given.way !== 'references' || !take) return files;
  const drawn = files.filter((f) => marksOf(m, f.given).length);
  if (!drawn.length) return files;
  const { markup, markedAlone, regions, max = Infinity } = m.references!;
  if (regions) return files;
  if (markup && files.length === 1) return [...files, { ...files[0], as: 'overlay', field: markup, tag: '' }];
  let images = files.filter((f) => f.given.kind === 'image').length;
  const out = [...files];
  for (const f of drawn) {
    if (images < take.max && out.length < max) {
      images++;
      out.push({ ...f, as: 'marked', field: take.field, tag: take.tag.replace('{n}', String(images)) });
    } else if (markedAlone && files.length === 1) out[0] = { ...f, as: 'marked' };
  }
  return out;
}

/** More than these are said in words. */
const REGIONS_MAX = 24;

export interface GenRegion {
  /** Which of the pictures it is on, from 0. */
  picture: number;
  mark: PictureMark;
}

/** The annotations a model is given as regions of its pictures; none on one that takes them drawn. */
export function regionsOf(m: GenModel, given: GenGiven): GenRegion[] {
  if (!m.references?.regions || given.way !== 'references') return [];
  const pictures = given.refs.filter((r) => r.kind === 'image');
  return pictures.flatMap((r, picture) => marksOf(m, r).map((mark) => ({ picture, mark }))).slice(0, REGIONS_MAX);
}

const NEVER_DRAW = 'Never draw the annotations: no numbers, lines or circles in the result.';
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a model is told of the annotations, picture by picture; empty when there are none. */
function marksInWords(m: GenModel, given: GenGiven, alone: boolean): string {
  const files = filesSent(m, given);
  const regions = new Set(regionsOf(m, given).map((g) => g.mark));
  const parts = given.refs.flatMap((r, at) => {
    const all = marksOf(m, r);
    const marks = all.filter((k) => !regions.has(k));
    if (!marks.length) return [];
    const own = files.find((f) => f.at === at && f.as !== 'clean');
    const it = r.tag.trimEnd();
    const list = (line: (k: PictureMark) => string) => marks.map((k) => `${all.indexOf(k) + 1}. ${line(k)}`).join('\n');
    const comment = (k: PictureMark) => k.comment.trim().replace(/\s*\n\s*/g, ' / ') || 'As the prompt says';
    const lead = alone && m.kind === 'image' ? `Edit ${it}. ` : '';
    const rest = alone && m.kind === 'image' ? `\nKeep everything else exactly as it is in ${it}.` : '';
    if (own?.as === 'overlay') return [`${lead}The markup image has numbered annotations that only show where each change goes in ${it}:\n${list(comment)}${rest}\n${NEVER_DRAW}`];
    if (own && own.tag === r.tag)
      return [`${lead}The numbered annotations drawn on ${it} only show where each change goes:\n${list(comment)}${alone ? '\nKeep everything else exactly as it is.' : ''}\nRemove the annotations: no numbers, lines or circles in the result.`];
    if (own) return [`${lead}${upper(own.tag.trimEnd())} is the same picture as ${it} with numbered annotations drawn on it, only to show where each change goes:\n${list(comment)}${rest}\n${NEVER_DRAW}`];
    const about = m.kind === 'image' ? `Make these changes in ${it}` : `About ${it}`;
    return [`${about}, positions given from the left and top edge of the picture:\n${list((k) => `${markPlace(k)}: ${comment(k)}`)}${rest}`];
  });
  return parts.join('\n\n');
}

/** The whole prompt as the provider reads it: the words, then what is drawn on the pictures. */
export function wholePrompt(m: GenModel, prompt: string, given: GenGiven): string {
  const words = promptFor(prompt, given);
  const marks = marksInWords(m, given, !prompt.trim());
  return words.trim() && marks ? `${words}\n\n${marks}` : marks || words;
}

const named = (given: GenGiven, kind: string, n: string): GivenRef | undefined =>
  given.refs.find((r) => r.name.toLowerCase() === `${kind} ${Number(n)}`.toLowerCase());

/** Where a prompt names what the model is given. */
export function tagsIn(prompt: string, given: GenGiven): { start: number; end: number; given: GivenRef }[] {
  return [...prompt.matchAll(TAG)].flatMap((m) => {
    const ref = named(given, m[2], m[3]);
    return ref ? [{ start: m.index + m[1].length, end: m.index + m[0].length, given: ref }] : [];
  });
}

/** The prompt as the provider reads it, each `@Image 1` in its own words. */
export function promptFor(prompt: string, given: GenGiven): string {
  return prompt.replace(TAG, (whole, space: string, kind: string, n: string, at: number) => {
    const tag = named(given, kind, n)?.tag ?? `${kind} ${n}`;
    // Some want a space after it: one that is there will do.
    return space + (/^\s/.test(prompt.slice(at + whole.length)) ? tag.trimEnd() : tag);
  });
}

/** A prompt whose names still say the same things now that others are attached, or as something else. `gone`: taken out. */
function renamed(prompt: string, had: GenGiven, has: GenGiven, gone?: string): string {
  const out = prompt.replace(TAG, (whole, space: string, kind: string, n: string) => {
    const was = named(had, kind, n);
    const now = was && has.refs.find((r) => r.ref.id === was.ref.id);
    if (now) return `${space}@${now.name}`;
    // Only what is taken out loses its name: a model that takes less may be left again.
    return was && was.ref.id === gone ? '' : whole;
  });
  return out.startsWith(' ') && !prompt.startsWith(' ') ? out.slice(1) : out;
}

/** A draft with one more attached; null when its model has no use for it, or no room. */
export function attach(m: GenModel, draft: GenDraft, ref: GenRef): GenDraft | null {
  const had = givenTo(m, draft);
  if (had.refs.some((r) => r.ref.id === ref.id)) return draft;
  const own = had.refs.map((r) => r.ref);
  const { [GEN_WAY_PARAM.id]: _said, ...unsaid } = draft.values;
  const full = own.length > 0 && (had.way === 'frames' || own.length === 1);
  const next = [
    { ...draft, refs: [...own, ref] },
    // No frame, or one too many: then they are references, all of them.
    { ...draft, refs: [...own, ref], values: unsaid },
    // One that takes no more swaps the last one.
    ...(full ? [{ ...draft, refs: [...own.slice(0, -1), ref] }] : []),
  ].find((d) => givenTo(m, d).refs.length === d.refs.length);
  if (!next) return null;
  const has = givenTo(m, next);
  // A voice to speak with is not meant for a silent clip.
  const heard = ref.kind === 'audio' ? paramsFor(m, has).find((p) => p.sound) : undefined;
  return { ...next, prompt: renamed(draft.prompt, had, has), ...(heard ? { values: { ...next.values, [heard.id]: heard.initial } } : {}) };
}

export function detach(m: GenModel, draft: GenDraft, id: string): GenDraft {
  const next = { ...draft, refs: draft.refs.filter((r) => r.id !== id) };
  return { ...next, prompt: renamed(draft.prompt, givenTo(m, draft), givenTo(m, next), id) };
}

const KIND_WORDS: Record<GenKind, [one: string, many: string]> = { image: ['image', 'images'], video: ['clip', 'clips'], audio: ['sound', 'sounds'] };

/** What a model takes as references, in words: "up to 30 images, 10 clips and 10 sounds". */
export function referencesInWords({ takes }: GenReferences): string {
  const parts = GEN_KINDS.flatMap((k) => {
    const max = takes[k]?.max;
    return max ? [`${max} ${KIND_WORDS[k][max > 1 ? 1 : 0]}`] : [];
  });
  const all = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return all.startsWith('1 ') && parts.length === 1 ? all.replace('1', 'one') : `up to ${all}`;
}

/** Everything a model can be given, in words; null when it takes nothing but words. */
export function takesInWords(m: GenModel): string | null {
  const frames = m.frames && (m.frames.last ? 'a start and an end frame' : 'a start frame');
  const references = m.references && referencesInWords(m.references);
  return frames && references ? `${frames}, or ${references} as references` : (frames ?? references ?? null);
}

// ---------------------------------------------------------------------------
// A model's settings

const AUTO: GenOption = { value: 'auto', label: 'Auto', hint: 'Model decides' };

/** The half that runs, by what it is given. */
export const halfOf = (m: GenModel, way: GenWay): GenHalf => (way === 'references' && m.references?.half) || m;

/**
 * A model's settings as they stand. With an image attached the result can keep its
 * shape on every image model, whether it has an Auto of its own or not (`genShape`).
 */
export function paramsFor(m: GenModel, given: GenGiven = NOTHING_GIVEN): GenParam[] {
  const [clip, sound] = [given.refs.some((r) => r.kind === 'video'), given.refs.some((r) => r.kind === 'audio')];
  const marked = regionsOf(m, given).length > 0;
  return halfOf(m, given.way).params.map((p) => {
    if (p.sound && sound) return { ...p, initial: p.options?.find((o) => o.label === 'On')?.value ?? p.initial };
    const own = p.options?.some((o) => o.clip !== undefined || o.marks !== undefined)
      ? p.options.filter((o) => (o.clip ?? clip) === clip && (o.marks ?? marked) === marked)
      : p.options;
    if (p.concept !== 'aspect' || given.way === 'none') return own === p.options ? p : { ...p, options: own };
    const auto = own?.find((o) => o.value === 'auto');
    if (m.kind !== 'image' && !auto) return p;
    const rest = (own ?? []).filter((o) => o.value !== 'auto');
    const hint = m.kind === 'image' ? 'As your image' : given.way === 'frames' ? 'As the start frame' : 'From the references';
    return { ...p, options: [{ ...AUTO, ...auto, hint }, ...rest] };
  });
}

/** Whether a setting has more than one answer. One that has not is sent, and not shown. */
export const isChoice = (p: GenParam): boolean => p.options === undefined || p.options.length > 1;

export const defaultValues = (m: GenModel, given: GenGiven = NOTHING_GIVEN): GenValues =>
  Object.fromEntries([GEN_COUNT_PARAM, ...paramsFor(m, given)].map((p) => [p.id, settingOf(p, {})]));

/** "16:9" as width over height; null for anything that is not a ratio. */
export function ratioOf(aspect: string | undefined): number | null {
  const [w, h] = (aspect ?? '').split(':').map(Number);
  return w > 0 && h > 0 ? w / h : null;
}

/** The ratio nearest to a shape, of those on offer. */
export function nearestRatio(ratio: number, options: GenOption[] = []): string | undefined {
  const away = (o: GenOption) => Math.abs(Math.log(ratioOf(o.value)! / ratio));
  return options.filter((o) => ratioOf(o.value)).sort((a, b) => away(a) - away(b))[0]?.value;
}

const nearestStop = (n: number, range: NonNullable<GenParam['range']>): number =>
  range.marks?.length
    ? range.marks.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a))
    : Math.min(range.max, Math.max(range.min, n));

/** The options of a setting as the others stand. */
export const optionsWith = (p: GenParam, values: GenValues): GenOption[] => {
  const at = p.by && (values[p.by.id] ?? p.by.initial);
  return (p.options ?? []).filter((o) => at === undefined || !o.with || o.with.includes(at));
};

/** Whether a value goes with what the setting depends on. */
const fits = (p: GenParam, value: string, values: GenValues): boolean => !p.by || optionsWith(p, values).some((o) => o.value === value);

/** Where a setting stands: what the draft says, where the model offers it here, else the nearest it does, or its own start. */
export function settingOf(p: GenParam, values: GenValues): string {
  const value: string | undefined = values[p.id];
  const near = p.range && value?.trim() ? Number(value) : NaN;
  if (validValue(p, value) && fits(p, value, values)) return value;
  if (p.range && Number.isFinite(near)) return String(nearestStop(near, p.range));
  return validValue(p, p.initial) ? p.initial : (p.options?.[0]?.value ?? p.initial);
}

/** The shared settings a model takes over from the last one, where it offers them. */
export function carryOver(from: GenValues, fromParams: GenParam[], to: GenParam[]): GenValues {
  const kept: GenValues = {};
  for (const p of to) {
    if (!p.concept) continue;
    const before = fromParams.find((x) => x.concept === p.concept);
    const value = before && from[before.id];
    if (!before || value === undefined) continue;
    if (p.range && before.range) kept[p.id] = String(nearestStop(Number(value), p.range));
    else if (p.options?.some((o) => o.value === value)) kept[p.id] = value;
    else if (p.concept === 'aspect') {
      // Not offered here: the nearest shape, rather than this model's own default.
      const ratio = ratioOf(value);
      const near = ratio && nearestRatio(ratio, p.options);
      if (near) kept[p.id] = near;
    }
  }
  return kept;
}

/** Another model for the same draft, with what it can keep of it. `ratioPicked`: the shape was chosen, not left to an image. */
export function switchModel(draft: GenDraft, before: GenModel, next: GenModel, ratioPicked: boolean): GenDraft {
  const [had, has] = [givenTo(before, draft), givenTo(next, draft)];
  const defaults = defaultValues(next, has);
  const way = draft.values[GEN_WAY_PARAM.id];
  return {
    ...draft,
    model: next.slug,
    prompt: renamed(draft.prompt, had, has),
    values: {
      ...defaults,
      ...carryOver(draft.values, paramsFor(before, had), paramsFor(next, has)),
      // Back to a model that takes the image, or from one with no shapes to pick from: its own counts again.
      ...(has.refs.length && (!had.refs.length || !paramsFor(before, had).some((p) => p.concept === 'aspect')) && !ratioPicked ? keepShape(next) : {}),
      ...(way && takesBoth(next) ? { [GEN_WAY_PARAM.id]: way } : {}),
      // How many and how long start again with the type: four clips cost far more than
      // four pictures, and five seconds is a clip but not a track.
      ...(next.kind === before.kind
        ? { count: draft.values.count ?? '1' }
        : defaults.duration !== undefined
          ? { duration: defaults.duration }
          : {}),
    },
  };
}

/** With its first image, an image model starts from that image's shape. */
export const keepShape = (m: GenModel): GenValues =>
  m.kind === 'image' && m.params.some((p) => p.concept === 'aspect') ? { aspect: 'auto' } : {};

/** A complete draft for a model, from the parts someone gave. */
export function draftFor(m: GenModel, over: Partial<Omit<GenDraft, 'model'>> = {}): GenDraft {
  const refs = over.refs ?? [];
  const given = givenTo(m, { refs, values: over.values, prompt: over.prompt });
  return {
    model: m.slug,
    prompt: over.prompt ?? '',
    refs,
    folder: over.folder ?? null,
    values: { ...defaultValues(m, given), ...(given.refs.length ? keepShape(m) : {}), ...over.values },
  };
}

/** Seconds of what is given of a type; undefined when one of them does not say. */
function secondsOf(given: GenGiven, kind: GenKind): number | undefined {
  let sum = 0;
  for (const r of given.refs) {
    if (r.kind !== kind) continue;
    if (r.ref.seconds === undefined) return undefined;
    sum += r.ref.seconds;
  }
  return sum;
}

/** Why a draft cannot run yet; null when it can. */
export function draftBlock(m: GenModel, draft: GenDraft): string | null {
  if (m.retiredAt && m.retiredAt <= Date.now()) return `${m.name} is no longer offered. Pick another model`;
  const given = givenTo(m, draft);
  if (m.needsRef && !given.refs.length) return `Add the ${needsWhat(m)} first`;
  if (!draft.prompt.trim() && !m.promptOptional && !halfOf(m, given.way).onClip && !hasComment(m, given)) return 'Write a prompt first';
  const lost = [...draft.prompt.matchAll(TAG)].find((t) => !named(given, t[2], t[3]));
  if (lost) {
    const kind = lost[2].toLowerCase() as GenKind;
    const name = `@${GEN_KIND_LABEL[kind]} ${lost[3]}`;
    const takes = m.references?.takes[kind] || (kind === 'image' && m.frames);
    return takes ? `There is no ${name}: attach it, or take it out of the prompt` : `${m.name} takes no ${KIND_WORDS[kind][1]}: take ${name} out of the prompt`;
  }
  if (m.dialogue) {
    const { error } = dialogueOf(m.dialogue, draft.prompt);
    if (error) return error;
  }
  const limits = given.way === 'references' ? m.references! : undefined;
  for (const kind of ['video', 'audio'] as const) {
    const [most, has] = [limits?.seconds?.[kind], secondsOf(given, kind)];
    if (most && has !== undefined && has > most + 0.5) return `${kind === 'video' ? 'Clips' : 'Sounds'} can be ${most}s together here, and these are ${Math.round(has)}s`;
  }
  if (limits?.notSoundAlone && given.refs.every((r) => r.kind === 'audio')) return 'Add an image or a clip to go with the sound';
  return null;
}

export interface DialogueTurn {
  voice: string;
  text: string;
}

/** Most voices in one conversation. */
const DIALOGUE_VOICES = 10;

/**
 * A prompt as the turns of a conversation: `Sarah: Hello`, each on a line of its own. A line with
 * no name goes on from the one above. `error`: why it cannot be read as one, in words.
 */
export function dialogueOf({ voices, most }: NonNullable<GenModel['dialogue']>, prompt: string): { turns: DialogueTurn[]; error?: string } {
  const turns: DialogueTurn[] = [];
  const fail = (error: string) => ({ turns: [], error });
  for (const line of prompt.split('\n').map((l) => l.trim())) {
    if (!line) continue;
    const [, name, said] = /^([\p{L}\d_-]+)\s*:\s*(.*)$/u.exec(line) ?? [];
    const voice = name && voices.find((v) => v.toLowerCase() === name.toLowerCase());
    if (voice) turns.push({ voice, text: said });
    else if (name) return fail(`There is no voice called ${name}. Take one of ${voices.map(upper).join(', ')}`);
    else if (turns.length) turns.at(-1)!.text = `${turns.at(-1)!.text} ${line}`.trim();
    else return fail(`Start each line with who says it, as in “${upper(voices[0])}: Hello”`);
  }
  const spoken = turns.filter((t) => t.text);
  if (!spoken.length) return fail('Write what they say first');
  if (new Set(spoken.map((t) => t.voice)).size > DIALOGUE_VOICES) return fail(`At most ${DIALOGUE_VOICES} voices can talk`);
  if (spoken.reduce((n, t) => n + t.text.length, 0) > most) return fail(`Together they can say ${most.toLocaleString('en-US')} characters`);
  return { turns: spoken };
}

/** What a model that needs one cannot do without: "start frame", "image to upscale". */
export const needsWhat = (m: GenModel): string => (m.references ? (m.references.label ?? 'Image') : 'Start frame').toLowerCase();

/** More than any model takes. */
const REFS_MAX = 100;

/** Of one setting's text, where it is `long`. */
const LONG_TEXT_MAX = 5000;

/** Whether a value is one the setting offers. */
function validValue(p: GenParam, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (p.options) return p.options.some((o) => o.value === value);
  if (p.range) {
    const n = Number(value);
    if (value.trim() === '' || !Number.isFinite(n)) return false;
    return p.range.marks ? p.range.marks.includes(n) : n >= p.range.min && n <= p.range.max;
  }
  if (value.length > (p.long ? LONG_TEXT_MAX : 2000)) return false;
  return !p.numeric || value === '' || Number.isFinite(Number(value));
}

/**
 * What a client or an agent sent, as a draft its model can run: settings the model does
 * not have, and values it does not offer, are dropped for the model's own. Null when it
 * is not a draft for this model at all.
 */
export function normalizeGenAnswer(m: GenModel, raw: unknown): GenDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { model, values, prompt, refs, folder } = raw as Record<string, unknown>;
  if (model !== m.slug) return null;
  const attached = (Array.isArray(refs) ? refs.slice(0, REFS_MAX) : []).flatMap((r): GenRef[] => {
    const { id, name, kind, ratio, mp, seconds, marks } = (r ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 100) return [];
    const some = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
    return [
      {
        id,
        name: typeof name === 'string' ? name.slice(0, 200) : 'image',
        ...(kind === 'video' || kind === 'audio' ? { kind } : {}),
        ...(some(ratio) ? { ratio } : {}),
        ...(some(mp) ? { mp } : {}),
        ...(some(seconds) ? { seconds } : {}),
        ...(readMarks(marks).length ? { marks: readMarks(marks) } : {}),
      },
    ];
  });
  // An agent writes numbers and booleans as such.
  const sent = Object.fromEntries(
    Object.entries(values && typeof values === 'object' && !Array.isArray(values) ? values : {}).map(([id, v]) => [id, typeof v === 'number' || typeof v === 'boolean' ? String(v) : v]),
  ) as GenValues;
  const said = typeof prompt === 'string' ? prompt.slice(0, GEN_PROMPT_MAX) : '';
  const given = givenTo(m, { refs: attached, values: sent, prompt: said });
  const kept: GenValues = {};
  for (const p of [GEN_COUNT_PARAM, ...paramsFor(m, given)]) if (validValue(p, sent[p.id]) && fits(p, sent[p.id], sent)) kept[p.id] = sent[p.id];
  // Said from here on: what is not given is dropped, and it may have followed from that.
  if (takesBoth(m) && given.way !== 'none') kept[GEN_WAY_PARAM.id] = given.way;
  return draftFor(m, {
    prompt: said,
    refs: given.refs.map((r) => r.ref),
    folder: typeof folder === 'string' && folder ? folder : null,
    values: kept,
  });
}

// ---------------------------------------------------------------------------
// What it costs

export const genUsd = (n: number): string => `$${n < 0.1 && Math.round(n * 1000) % 10 !== 0 ? n.toFixed(3) : n.toFixed(2)}`;

export function formatSeconds(seconds: number): string {
  const s = Math.round(seconds);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const MEGAPIXELS: Record<string, number> = { '1mp': 1, '2mp': 2, '4mp': 4 };

/** The pixels a `sized` model is asked for: the ratio at the resolution's area, within what it takes. */
export function pixelsFor(aspect: string, resolution: string | undefined, max = 2048, step = 16): { width: number; height: number } | null {
  const ratio = ratioOf(aspect);
  if (!ratio) return null;
  const area = (MEGAPIXELS[resolution ?? '1mp'] ?? 1) * 1024 * 1024;
  const shrink = Math.min(1, max / Math.sqrt(area * Math.max(ratio, 1 / ratio)));
  const side = (n: number) => Math.min(max, Math.max(step, Math.round((n * shrink) / step) * step));
  return { width: side(Math.sqrt(area * ratio)), height: side(Math.sqrt(area / ratio)) };
}

export interface GenCost {
  total: number;
  /** One result. */
  each: number;
  /** How the total adds up. */
  sum: string;
  /** The provider only says what it cost once it has run, or the price depends on something left to it. */
  approx: boolean;
}

/** A draft's settings as they stand on this half of its model. */
const asSet = (m: GenModel, values: GenValues, given: GenGiven): GenValues => ({
  ...values,
  ...Object.fromEntries(paramsFor(m, given).map((p) => [p.id, p.long ? (settingOf(p, values).trim() ? '1' : '0') : settingOf(p, values)])),
});

/** The price line that fits: of those naming nothing the draft contradicts, the dearest. */
function priceLine(prices: GenPrice[], values: GenValues, images: number): { line?: GenPrice; exact: boolean } {
  const holds = (line: GenPrice, loose: boolean) =>
    Object.entries(line.when).every(([id, want]) => {
      if (id === 'images') return (images > 0 ? '1' : '0') === want;
      const has = values[id];
      return has === want || (loose && (has === undefined || has === 'auto'));
    });
  const exact = prices.find((line) => holds(line, false));
  if (exact) return { line: exact, exact: true };
  const near = prices.filter((line) => holds(line, true));
  return { line: (near.length ? near : prices).reduce<GenPrice | undefined>((a, b) => (!a || b.usd > a.usd ? b : a), undefined), exact: false };
}

/** The longest clip that sound is made for, and what one is taken for that does not say. */
export const CLIP_SECONDS = { most: 600, unknown: 10 };

const PLURAL: Record<GenKind, [string, string]> = { image: ['image', 'images'], video: ['clip', 'clips'], audio: ['take', 'takes'] };

/** The provider's own sum for one result; null on a model that has none. */
function estimated(m: GenModel, values: GenValues, given: GenGiven, chars: number): number | null {
  const half = halfOf(m, given.way);
  if (!half.estimate) return null;
  const fields: Record<string, unknown> = { ...half.unseen, ...half.fixed, 'chars.prompt': chars };
  for (const p of paramsFor(m, given)) {
    if (!p.field) continue;
    const value = settingOf(p, values);
    fields[p.field] = p.options?.find((o) => o.value === value)?.send ?? value;
    if (p.text !== undefined) fields[`chars.${p.field}`] = value.length;
  }
  if (m.sized) Object.assign(fields, pixelsFor(values.aspect ?? '1:1', values.resolution));
  const files: Record<string, number> = {};
  for (const f of filesSent(m, given)) files[f.field] = (files[f.field] ?? 0) + 1;
  return estimateUsd(half.estimate, { fields, files, seconds: { video: secondsOf(given, 'video'), audio: secondsOf(given, 'audio') } });
}

/** What a run would cost with these settings, and how that adds up. */
export function priceOf(m: GenModel, values: GenValues, chars: number, given: GenGiven = NOTHING_GIVEN): GenCost {
  // Every picture sent is paid for, the marked copies and sheets too.
  const images = filesSent(m, given).filter((f) => f.given.kind === 'image').length;
  const count = Math.max(1, Number(values.count ?? 1) || 1);
  const own = estimated(m, values, given, chars);
  const { line, exact }: { line?: GenPrice; exact: boolean } =
    own === null ? priceLine(halfOf(m, given.way).prices, asSet(m, values, given), images) : { line: { when: {}, usd: own, method: 'reported-price' }, exact: true };
  if (!line) return { total: 0, each: 0, sum: 'Price known after the run', approx: true };
  let each = line.usd;
  let approx = !exact || !!line.approx;
  let why = '';
  switch (line.method) {
    case 'per-output-file':
      each += images * (line.perImage ?? 0);
      break;
    case 'per-output-megapixel': {
      const size = pixelsFor(values.aspect ?? '1:1', values.resolution);
      const mp = size ? Math.max(1, (size.width * size.height) / (1024 * 1024)) : (MEGAPIXELS[values.resolution ?? ''] ?? 1);
      each += Math.max(0, Math.ceil(mp - 0.05) - 1) * (line.extra ?? 0) + images * (line.perImage ?? 0) * Math.ceil(mp - 0.05);
      approx ||= !size;
      break;
    }
    case 'per-input-character':
      each *= chars;
      why = `${chars} character${chars === 1 ? '' : 's'} × ${genUsd(line.usd * 1000)}/1K`;
      break;
    case 'per-run-second':
      each *= m.seconds;
      approx = true;
      break;
    case 'per-output-video-second':
      each *= Number(asSet(m, values, given).duration ?? 5);
      break;
    case 'per-clip-second': {
      const seconds = secondsOf(given, 'video');
      each *= seconds ? Math.min(CLIP_SECONDS.most, Math.max(1, seconds)) : CLIP_SECONDS.unknown;
      approx ||= !seconds;
      break;
    }
    case 'per-enlarged-2-megapixels': {
      const mp = given.refs[0]?.ref.mp;
      each *= Math.ceil(((mp ?? 1) * Number(asSet(m, values, given).quality ?? 1) ** 2) / 2);
      approx ||= !mp;
      break;
    }
    case 'reported-price':
      approx = true;
      break;
  }
  const said = describeGen(m, values, given, false);
  const sum = why
    ? `${count > 1 ? `${count} × ` : ''}${why}`
    : `${count} ${PLURAL[m.kind][count > 1 ? 1 : 0]} × ${genUsd(each)}${said ? ` (${said})` : ''}`;
  return { total: each * count, each, sum, approx };
}

/** How long a prompt is where that is the price. wiro counts a line break and a straight quote as two, going by what it charged. */
const lengthOf = (prompt: string): number => prompt.length + (prompt.match(/[\n"']/g)?.length ?? 0);

/** A conversation as it is sent, and as it is paid for: names, brackets and quotes too, by what wiro charged. */
export const dialogueText = (turns: DialogueTurn[]): string => JSON.stringify(turns);
const paidFor = (m: GenModel, prompt: string): string => {
  const turns = m.dialogue && dialogueOf(m.dialogue, prompt).turns;
  return turns?.length ? dialogueText(turns) : prompt;
};

export const costOf = (m: GenModel, draft: GenDraft): GenCost => priceOf(m, draft.values, lengthOf(paidFor(m, draft.prompt)), givenTo(m, draft));

/** What one choice of a setting makes a result cost; null where the price does not depend on it. */
export function optionPrice(m: GenModel, values: GenValues, p: GenParam, value: string, given: GenGiven = NOTHING_GIVEN): number | null {
  const at = (v: string) => priceOf(m, { ...values, [p.id]: v }, 1000, given).each;
  const options = p.options ?? [];
  if (options.length < 2 || !options.some((o) => Math.abs(at(o.value) - at(options[0].value)) > 1e-6)) return null;
  return at(value);
}

/** The picker's price: per result, or by the length where that decides it; a range over the quality tiers. */
export function listPrice(m: GenModel, given: GenGiven = NOTHING_GIVEN): string {
  const [first] = halfOf(m, given.way).prices;
  if (first?.method === 'per-clip-second') return `${genUsd(first.usd)}/s`;
  const values = defaultValues(m, given);
  const { each, approx } = priceOf(m, values, 1000, given);
  const params = paramsFor(m, given);
  const quality = params.find((p) => p.concept === 'quality');
  const tiers = (quality?.options ?? []).flatMap((o) => optionPrice(m, values, quality!, o.value, given) ?? []);
  if (tiers.length) return `${genUsd(Math.min(...tiers))}–${Math.max(...tiers).toFixed(2)}`;
  if (m.makes === 'speech') return `${genUsd(each)}/1K chars`;
  const duration = params.find((p) => p.concept === 'duration');
  const length = Number(values.duration);
  if (duration && length > 0) {
    // Only where the length is priced at all: some tracks cost the same at any length.
    const other = String(duration.range?.marks?.at(-1) ?? duration.range?.max ?? length);
    if (Math.abs(priceOf(m, { ...values, duration: other }, 1000, given).each - each) > 1e-6)
      return m.makes === 'music' ? `${genUsd((each / length) * 60)}/min` : `${genUsd(each / length)}/s`;
  }
  return `${approx ? '≈' : ''}${genUsd(each)}`;
}

// ---------------------------------------------------------------------------
// A run

/** One run of a draft. `files` are addresses the provider can read, one for each file it sends (`filesSent`), in that order. */
export interface ProviderRun {
  files: string[];
  count: number;
  seed: number;
}

/** How many runs a job takes, and how many results each is asked for. */
export function genTaskCounts(m: GenModel, draft: GenDraft): number[] {
  const count = Math.max(1, Number(draft.values.count ?? 1) || 1);
  return halfOf(m, givenTo(m, draft).way).countField ? [count] : Array.from({ length: count }, () => 1);
}

/**
 * A run by the provider's own field names: what every provider's input starts from. A setting
 * left on Auto is sent as the model's own auto, left out, or — on a model with no such value —
 * as the ratio nearest the image's.
 */
export function runFields(m: GenModel, draft: GenDraft, run: ProviderRun): Record<string, unknown> {
  const given = givenTo(m, draft);
  const half = halfOf(m, given.way);
  const out: Record<string, unknown> = { ...half.fixed, [half.promptField ?? m.promptField ?? 'prompt']: wholePrompt(m, draft.prompt, given) };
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
  return out;
}

// ---------------------------------------------------------------------------
// In words

/** The settings that change the result: "2 images · 16:9 · 2K". */
export function describeGen(m: GenModel, values: GenValues, given: GenGiven = NOTHING_GIVEN, withCount = true): string {
  const count = Number(values.count ?? 1);
  const parts: string[] = withCount && count > 1 ? [`${count} ${PLURAL[m.kind][1]}`] : [];
  const params = paramsFor(m, given);
  for (const concept of [...GEN_ROW_ORDER, 'effort'] as GenConcept[]) {
    const p = params.find((x) => x.concept === concept);
    if (!p || values[p.id] === undefined) continue;
    const value = settingOf(p, values);
    if (p.range) {
      parts.push(formatSeconds(Number(value)));
      continue;
    }
    const o = p.options?.find((x) => x.value === value);
    if (!o || o.value === 'auto') continue;
    parts.push(concept === 'effort' ? `${o.label} effort` : concept === 'quality' ? `${o.label} ${p.label.toLowerCase()}` : o.label);
  }
  return parts.join(' · ');
}

const WORDS: Record<GenMakes, [one: string, many: string]> = {
  image: ['picture', 'pictures'],
  video: ['clip', 'clips'],
  speech: ['voiceover', 'voiceovers'],
  sound: ['sound effect', 'sound effects'],
  music: ['track', 'tracks'],
};
const NUMBER: Record<number, string> = { 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four' };

/** What a run makes, in a word: "Wait for the pictures". */
export const genNoun = (makes: GenMakes, count: number): string => WORDS[makes][count > 1 ? 1 : 0];

/** A card's heading: what it would make, or made. It stays the same from proposal to result. */
export function genTitle(makes: GenMakes, count: number, refs: { name: string; kind?: GenRef['kind'] }[]): string {
  const source = refs.length > 1 ? `${refs.length} ${refs.some((r) => r.kind) ? 'references' : 'images'}` : refs[0]?.name;
  const several = `${NUMBER[count] ?? count} ${WORDS[makes][1]}`;
  const from = source ? ` from ${source}` : '';
  if (count > 1) return `${several}${makes === 'image' || makes === 'video' ? from : ''}`;
  switch (makes) {
    case 'video':
      return source ? `A clip${from}` : 'A short clip';
    case 'speech':
      return 'A voiceover';
    case 'sound':
      return source ? `Sound for ${source}` : 'A sound effect';
    case 'music':
      return 'A piece of music';
    default:
      // Changed or only worked from: the prompt decides, so the heading claims neither.
      return source ? `A picture${from}` : 'One picture';
  }
}

export const titleOf = (m: GenModel, draft: GenDraft): string =>
  genTitle(m.makes, Number(draft.values.count ?? 1), givenTo(m, draft).refs.map((r) => r.ref));

const GIVEN_AS: Record<GenKind, string> = { image: 'Images', video: 'Clips', audio: 'Sounds' };

/** Every setting of a run, by name: what a card opens to. */
export function settingsOf(m: GenModel, draft: GenDraft): [string, string][] {
  const given = givenTo(m, draft);
  const rows: [string, string][] = [['Model', `${m.name}, ${m.maker}`]];
  if (given.refs.length === 1 || given.way === 'frames') for (const r of given.refs) rows.push([r.label.replace(/ 1$/, ''), r.ref.name]);
  else
    for (const kind of GEN_KINDS) {
      const names = given.refs.flatMap((r) => (r.kind === kind ? [r.ref.name] : []));
      if (names.length) rows.push([GIVEN_AS[kind], names.join(', ')]);
    }
  for (const p of paramsFor(m, given)) {
    if (draft.values[p.id] === undefined || !isChoice(p)) continue;
    const value = settingOf(p, draft.values);
    // Nothing typed, nothing sent.
    if (p.text !== undefined && !value) continue;
    const o = p.options?.find((x) => x.value === value);
    const picked = p.long && value.length > 60 ? `${value.replace(/\s+/g, ' ').slice(0, 59)}…` : o?.value === 'auto' && o.hint ? `${o.label}, ${o.hint.toLowerCase()}` : (o?.label ?? value);
    rows.push([p.label, p.range?.unit === 'seconds' ? formatSeconds(Number(value)) : picked]);
  }
  return rows;
}

export function placeholderFor(m: GenModel, given: GenGiven = NOTHING_GIVEN): string {
  if (!given.refs.length || m.promptOptional) return m.placeholder;
  if (halfOf(m, given.way).onClip) return 'Nothing needed. Name sounds the clip does not show, if you like…';
  if (m.kind === 'image') return `Describe the change, or what to make from ${given.refs.length > 1 ? 'them' : 'it'}…`;
  return given.way === 'references' ? 'Describe the shot. Type @ to say who or what goes where…' : m.placeholder;
}

/**
 * A run as its card draws it, worked out when it starts: the card reads the same once
 * its model has changed or gone.
 */
export interface GenView {
  title: string;
  kind: GenKind;
  makes: GenMakes;
  model: string;
  makerId: string;
  maker: string;
  /** Beside the model, across from the heading. */
  brief: string;
  settings: [string, string][];
  count: number;
  /** Width over height of what comes out; null when the model decides. */
  ratio: number | null;
  /** Typical wait, in seconds. */
  seconds: number;
  /** What storage was last told the run's session is called (storage/src/gen/folders.ts). */
  session?: string;
}

export function viewOf(m: GenModel, draft: GenDraft): GenView {
  const given = givenTo(m, draft);
  return {
    title: titleOf(m, draft),
    kind: m.kind,
    makes: m.makes,
    model: m.name,
    makerId: m.makerId,
    maker: m.maker,
    brief: describeGen(m, draft.values, given, false),
    settings: settingsOf(m, draft),
    count: Number(draft.values.count ?? 1),
    // A clip made from references has a shape of its own.
    ratio: ratioOf(draft.values.aspect) ?? (m.kind === 'video' && given.way === 'references' && !halfOf(m, given.way).onClip ? null : (given.refs[0]?.ref.ratio ?? null)),
    seconds: m.seconds,
  };
}

// ---------------------------------------------------------------------------
// Jobs and assets, as storage sends them

export type GenJobState = 'queued' | 'submitting' | 'running' | 'succeeded' | 'failed' | 'canceled' | 'lost';
export const GEN_ENDED: ReadonlySet<GenJobState> = new Set(['succeeded', 'failed', 'canceled', 'lost']);
export const genEnded = (state: GenJobState): boolean => GEN_ENDED.has(state);

export type GenErrorCode = 'safety' | 'input' | 'busy' | 'provider' | 'timeout' | 'lost';
export interface GenError {
  code: GenErrorCode;
  /** The provider's own words, shortened. */
  message: string;
}

/** An asset as a transcript keeps it: what it was, without an address that runs out. */
export interface GenResult {
  id: string;
  name: string;
  kind: GenKind;
  width?: number;
  height?: number;
  seconds?: number;
  /** A sound's shape: 96 levels, 0 to 100. */
  peaks?: number[];
}

export interface AssetInfo extends Omit<GenResult, 'kind'> {
  kind: AssetKind;
  folder: string | null;
  mime: string;
  bytes: number;
  starred: boolean;
  createdAt: number;
  /** Signed, and good for a while: read it again rather than keeping it. */
  url: string;
  /** A picture, a clip's first frame or 3D seen from one side, small. */
  thumb?: string;
  /**
   * A clip small and silent, to go through on its thumbnail: of 3D, once round it. A clip from before there were any
   * has it made on asking (POST /assets/:id/scrub), 3D is drawn by a browser (POST /assets/:id/pictures).
   */
  scrub?: string;
  /** Words on it, in alphabetical order. */
  tags?: string[];
  /** What made it, and in which session; none on an upload. */
  made?: { jobId: string; session?: string; draft: GenDraft; view: GenView; costUsd: number };
}

/** Tags on one asset, at most, how many a library has, and how long each may be. */
export const TAGS_MAX = 20;
export const LIBRARY_TAGS_MAX = 1000;
export const TAG_LENGTH = 32;
/** A tag as it is kept: small letters, so that "Night" and "night" are one. Empty when nothing is left of it. */
export const cleanTag = (raw: unknown): string =>
  typeof raw === 'string'
    ? raw.normalize('NFC').toLowerCase().replace(/[#,\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, TAG_LENGTH).trim()
    : '';
export const cleanTags = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.map(cleanTag).filter(Boolean))].slice(0, TAGS_MAX) : []);

/** The `modelSlug` of a 3D scene's row among the runs: it was built in Kubi, and no model made it. */
export const KUBI_SCENE_MODEL = 'kubi/3d';

/** The same of a file an agent made some other way, with code say, and that was put in the library from the machine. */
export const AGENT_FILE_MODEL = 'agent/file';
/** Whether a model made it: anything else has no settings to reuse, and cost nothing here. */
export const isModelRun = (slug: string): boolean => slug !== KUBI_SCENE_MODEL && slug !== AGENT_FILE_MODEL;

const FILE_KINDS: [AssetKind, RegExp][] = [
  ['image', /\.(png|jpe?g|webp|gif|avif)$/i],
  ['video', /\.(mp4|m4v|mov|webm)$/i],
  ['audio', /\.(mp3|wav|m4a|ogg|flac)$/i],
  ['3d', /\.glb$/i],
];
/** What a file would be in the library, by its name; null for one it does not take. */
export const assetFileKind = (path: string): AssetKind | null => FILE_KINDS.find(([, ext]) => ext.test(path))?.[0] ?? null;
/** Where the file of such an asset was on the machine. */
export const fileOfAsset = (a: Pick<AssetInfo, 'made'>): string | undefined => a.made?.view.settings.find(([name]) => name === 'File')?.[1];

/** A 3D asset taken apart, for Kubi to take up again. */
export interface AssetScene {
  name: string;
  /** As it was, the `src` of a model being a key of `models`. Null on a `.glb` that was brought in: it is one model, "whole". */
  scene: KubiScene | null;
  /** Each model file's address, by its key. */
  models: Record<string, string>;
}

/** Of a longer recording its beginning alone is listened to, for an agent (`asset_transcribe`). */
export const SPEECH_MAX_S = 15 * 60;

export interface AssetFolderInfo {
  id: string;
  name: string;
  parent: string | null;
  /** Where generations go when nobody says: it holds a folder for each session. */
  generations?: true;
  /** The session it is for, by the name storage last heard. */
  session?: { id: string; name: string };
}

export interface GenJobInfo {
  id: string;
  state: GenJobState;
  draft: GenDraft;
  view: GenView;
  sessionId?: string;
  /** The agent's card it came from. */
  requestId?: string;
  /** The workflow step it started in, which is the one it is charged to. */
  workflowStep?: number;
  estimateUsd: number;
  /** What the provider charged. Null until it says. */
  actualUsd: number | null;
  error?: GenError;
  createdAt: number;
  /** When the model got it: until then it was queued. */
  startedAt?: number;
  finishedAt?: number;
  assets: GenResult[];
}

export interface GenAccess {
  /** They may generate: an account it was switched on for. */
  enabled: boolean;
  /** They have the asset library, as everyone signed in does where the server keeps files. A server from before that leaves it out: then it goes with `enabled` (`hasAssets`). */
  assets?: boolean;
  /** This calendar month, what is running included. */
  spentUsd: number;
  capUsd: number;
  /** Storage draws and sends what a `GenRef` has as `marks`. Absent from one older than them, which drops them. */
  marks?: boolean;
}

export const hasAssets = (access: Partial<GenAccess> | null | undefined): boolean => access?.assets ?? access?.enabled === true;

/** A tag of the library's, there before anything has it. */
export interface TagInfo {
  id: string;
  /** As `cleanTag` writes it. An asset names its tags by it. */
  name: string;
  /** The user chose it for the sidebar. */
  shown: boolean;
}

export interface GenLibrary {
  assets: AssetInfo[];
  folders: AssetFolderInfo[];
  /** By name. None from a storage server older than them. */
  tags?: TagInfo[];
}

/** Under each result's error in words, for a card and for the agent. */
export function genErrorText(error: GenError | undefined): string {
  switch (error?.code) {
    case 'safety':
      return 'Blocked by the model’s safety filter';
    case 'timeout':
      return 'Took too long';
    case 'lost':
      return 'Lost on the way';
    case 'busy':
      return 'The model is busy';
    case 'input':
      return 'The model refused these settings';
    default:
      return 'The model failed';
  }
}

// ---------------------------------------------------------------------------
// In a transcript

/** A run in a session: once when it starts, and once more when it has ended. Never a turn of its own. */
export type GenEventData =
  | {
      phase: 'start';
      jobId: string;
      /** The agent's card it takes the place of; none on one from the Gen AI tab. */
      requestId?: string;
      /** The press it came from: the card drawn at that press goes on as this one. */
      clientKey?: string;
      by: 'agent' | 'user';
      draft: GenDraft;
      view: GenView;
      estimateUsd: number;
    }
  | {
      phase: 'end';
      jobId: string;
      requestId?: string;
      state: 'succeeded' | 'failed' | 'canceled' | 'lost';
      assets: GenResult[];
      /** Null when the provider has not said: a card then promises nothing about it. */
      costUsd: number | null;
      error?: GenError;
    };

/** What the agent's `gen_propose` card holds: its input, as the bridge completed it. */
export interface GenProposal extends GenDraft {
  /** Other models worth trying, by slug. */
  alternatives: string[];
}

/** A `gen_propose` input as a card can draw it, or null for one that was never completed. */
export function readGenProposal(input: Record<string, unknown> | undefined): GenProposal | null {
  const { model, values, prompt, refs, folder, alternatives } = input ?? {};
  if (typeof model !== 'string' || !values || typeof values !== 'object' || Array.isArray(values)) return null;
  return {
    model,
    values: values as GenValues,
    prompt: typeof prompt === 'string' ? prompt : '',
    refs: Array.isArray(refs) ? (refs as GenRef[]) : [],
    folder: typeof folder === 'string' ? folder : null,
    alternatives: Array.isArray(alternatives) ? alternatives.filter((x): x is string => typeof x === 'string') : [],
  };
}

/** What the words for a request need, when no catalogue is at hand (the inbox, a spoken ask). */
export interface GenAskSummary {
  title: string;
  estimateUsd: number;
  model: string;
}
export function readGenSummary(input: Record<string, unknown> | undefined): GenAskSummary | null {
  const s = input?.summary as Partial<GenAskSummary> | undefined;
  return s && typeof s.title === 'string' && typeof s.estimateUsd === 'number' && typeof s.model === 'string'
    ? { title: s.title, estimateUsd: s.estimateUsd, model: s.model }
    : null;
}
