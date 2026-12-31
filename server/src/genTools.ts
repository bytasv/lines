/**
 * The agent's Gen AI tools: looking at models and assets, listening to one, proposing a
 * generation, and waiting for it. The library's (`asset_…`) are offered to everyone who has
 * one, the rest where the user may generate (genAi.ts);
 * `gen_propose` spends the user's budget at Lines, so it only ever runs from its card.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ASSET_KINDS,
  cleanTags,
  GEN_COUNT_PARAM,
  GEN_WAY_PARAM,
  NOTHING_GIVEN,
  SPEECH_MAX_S,
  describeGen,
  genUsd,
  givenTo,
  halfOf,
  isChoice,
  listPrice,
  paramsFor,
  priceOf,
  defaultValues,
  isModelRun,
  KUBI_SCENE_MODEL,
  rootsForCwd,
  takesBoth,
  takesInWords,
  type AssetInfo,
  type GenGiven,
  type GenKind,
  type GenModel,
  type GenParam,
  type GenWay,
} from '@lines/shared';
import { openAsset, saveBody, writeWhole } from './assetFiles.ts';
import { ASSET_DELETE, ASSET_ORGANIZE, deleteAssets, DELETE_SPEC, organize, ORGANIZE_SPEC } from './assetOrganize.ts';
import { AGENT_ASSETS, isRealInside, persistentFileReason, realPathOf } from './autoGuard.ts';
import { NO_ASSETS, type GenJobStatus } from './genAi.ts';
import { knownTags } from './genTags.ts';
import { hear } from './speechTimes.ts';
import type { UserContext } from './userContext.ts';
import type { McpToolResult, McpToolSpec } from './workerProtocol.ts';

export const GEN_PROPOSE = 'gen_propose';
export const ASSET_GET = 'asset_get';

/** Longest `gen_job_status` holds the agent's turn before it says "still running". */
export const GEN_WAIT_MS = 5 * 60_000;
const ASSET_LIST_MAX = 200;
const ADD_MAX = 20;

const KINDS: GenKind[] = ['image', 'video', 'audio'];

const ASSET_GET_SPEC: McpToolSpec = {
  name: ASSET_GET,
  description:
    "Opens one asset of the user's library for you: what it is, the prompt, model and settings that made it, and copies on this machine. " +
    '`look` is a picture of it to open with your Read tool: the picture itself, frames of a clip, or 3D from several sides. `file` is the file itself, for any command. ' +
    'With `saveTo` it is saved into the project instead, which asks the user first.',
  // Judged by its input (see isGenWrite): a read until it is told to save.
  readOnly: true,
  inputSchema: {
    type: 'object',
    required: ['assetId'],
    properties: {
      assetId: { type: 'string' },
      saveTo: {
        type: 'string',
        description: "Where to save the file: a path inside this session's project, with its file name, e.g. `public/hero.webp`. A file already there is replaced.",
      },
    },
  },
};

const ASSET_ADD = 'asset_add';
const ADD_SPEC: McpToolSpec = {
  name: ASSET_ADD,
  description:
    "Puts files you made on this machine into the user's asset library, in this session's folder: pictures, clips, sounds and .glb models, up to 100 MB each. " +
    'Call it once a result the user asked for is finished, such as a clip you cut together or a picture you rendered with code. ' +
    'Not for drafts, frames, screenshots of your own checks or files the project had already, and not for what a generation made: that is there by itself. ' +
    'The same file added again is still one asset.',
  noCard: true,
  inputSchema: {
    type: 'object',
    required: ['paths'],
    properties: { paths: { type: 'array', items: { type: 'string' }, description: `Up to ${ADD_MAX} files, in the session's folders or the temporary folder.` } },
  },
};

export const GEN_READ_TOOLS: McpToolSpec[] = [
  {
    name: 'gen_list_models',
    description:
      'The models that make pictures, video and audio in Lines, with what each costs, how long it takes and what it can be given to work from. ' +
      'A model is listed once: the same one makes a picture and changes one it is given. ' +
      'For a photorealistic picture made from another one, such as a 3D view, a render or a sketch, propose the model with `photorealisticChoice` 1 and give the next ones as `alternatives`: they were chosen by trying them. ' +
      'Take another only when the user names one, or when these cannot do what is asked.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: { type: { type: 'string', enum: KINDS, description: 'Only models of this type.' } },
    },
  },
  {
    name: 'gen_get_model',
    description: "One model's settings, with every value each takes, where it starts and what it adds to the price. Read it before gen_propose.",
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['modelSlug'],
      properties: {
        modelSlug: { type: 'string', description: 'A `slug` from gen_list_models.' },
        with: {
          type: 'string',
          enum: ['references', 'frames'],
          description: 'The settings and prices for a run that is given something: `references` it works from, or the `frames` a clip starts and ends on.',
        },
      },
    },
  },
  {
    name: 'gen_job_status',
    parallel: true,
    description:
      'How a generation stands. With `wait: true` it returns once the generation has ended, or as still running after five minutes or when the user writes: answer them, then call it again. ' +
      'Returns the assets that came out, what it cost, and why it failed if it did. After a failed run, propose a reworded one.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['jobId'],
      properties: { jobId: { type: 'string' }, wait: { type: 'boolean' } },
    },
  },
  {
    name: 'asset_list',
    description: "The user's asset library: every picture, clip, sound and 3D scene made or uploaded in Lines, newest first, and its folders. Generations has a folder for each session (`session.name`).",
    readOnly: true,
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ASSET_KINDS },
        thisSession: { type: 'boolean', description: 'Only what was made in this session, by you or by the user.' },
        folderId: { type: 'string', description: 'Only what is in this folder, or in one inside it.' },
        query: { type: 'string', description: 'Words in the name, the prompt, the model or a tag.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Only what has all of these tags. `tagsInUse` in the answer lists the ones there are.' },
        starred: { type: 'boolean' },
        limit: { type: 'integer', description: `At most ${ASSET_LIST_MAX}; 30 when left out.` },
        offset: { type: 'integer', description: 'How many to pass over: for the rest of a long list.' },
      },
    },
  },
  ASSET_GET_SPEC,
  {
    name: 'asset_transcribe',
    description:
      'What is said in a sound or a clip, and when, to a tenth of a second: every stretch of it between two pauses, in seconds from its start. ' +
      'For the length of clips that go with a voice, for cuts and for captions. With `words: true` also when each word starts. ' +
      'The words are as heard: for speech made in Lines, its prompt has the exact ones, in the same order.',
    readOnly: true,
    inputSchema: {
      type: 'object',
      required: ['assetId'],
      properties: { assetId: { type: 'string' }, words: { type: 'boolean' } },
    },
  },
];

/** Without the saving: for a caller with no project of its own, or no card in front of it. */
const lookingOnly = (t: McpToolSpec): McpToolSpec => {
  if (t !== ASSET_GET_SPEC) return t;
  const { saveTo: _save, ...properties } = t.inputSchema.properties ?? {};
  return { ...t, description: t.description.replace(/ With `saveTo`.*$/, ''), inputSchema: { ...t.inputSchema, properties } };
};

const PROPOSE_SPEC: McpToolSpec = {
  name: GEN_PROPOSE,
  parallel: true,
  description:
    'Propose a generation: a picture, a clip or a sound. The user gets a card filled in with your model, prompt and settings, changes what they like, ' +
    'sees the price and runs it or not, so call this instead of asking whether to. Say in your message before it, in a sentence or two, why this model and these settings. ' +
    'It returns the job id and what will really run, which may differ from what you proposed; then call gen_job_status with wait: true. ' +
    'For several, make all the calls in one message: the user gets all the cards at once and runs the ones they want. ' +
    'To change a picture, propose the model that made it (asset_get says which) with that picture in `referenceAssetIds`; to animate one, a video model with it. ' +
    'For the same people, places or products across clips, or the move of one clip and the voice of a sound, use a video model that takes references, and say in the prompt what each is for.',
  inputSchema: {
    type: 'object',
    required: ['modelSlug', 'prompt'],
    properties: {
      modelSlug: { type: 'string', description: 'A `slug` from gen_list_models.' },
      prompt: {
        type: 'string',
        description:
          'The complete prompt. For speech, the words to say. Empty only for a model that needs none. ' +
          'Name what is in `referenceAssetIds` as @Image 1, @Image 2, @Video 1, @Audio 1, each type counted by itself in the order given, on every model: Lines puts it the way the model reads it.',
      },
      settings: {
        description:
          'An object of setting id to value, as gen_get_model lists them, e.g. {"aspect": "16:9", "count": "2"}. ' +
          '`count` is how many to make (1, 2 or 4), on every model. ' +
          '`refsAs` says what the pictures are to a video model that takes either: `frames` (the first, and the last) or `references`; left out, one picture is the first frame unless the prompt names it. ' +
          'Leave out what you have no reason to change.',
      },
      referenceAssetIds: { type: 'array', items: { type: 'string' }, description: 'What to change or work from, by asset id: pictures, and clips and sounds where the model takes them (gen_list_models says what), or the start frame of a clip.' },
      annotations: {
        type: 'array',
        description:
          'What the user drew on a picture that you attach here: the numbers of their annotations that this generation is to follow. Lines knows where each one is and shows the model, so do not describe the places in the prompt. Leave out ones already dealt with.',
        items: {
          type: 'object',
          required: ['assetId', 'number'],
          properties: {
            assetId: { type: 'string', description: 'The picture, one of `referenceAssetIds`.' },
            attachment: { type: 'string', description: 'The file name they drew on, when that was an attachment and no asset of the library.' },
            number: { type: 'integer', description: 'The number of the annotation on that picture.' },
            comment: { type: 'string', description: "What to change there, when the user's own comment does not say it well enough." },
          },
        },
      },
      folderId: { type: 'string', description: "A folder for the results, from asset_list, when the user wants them in one. Left out, they go to this session's own, in Generations." },
      tags: { type: 'array', items: { type: 'string' }, description: 'Two to five tags for the results, one or two plain words each: who or what is in it, the place, the style. Take ones from `tagsInUse` (asset_list) where they fit.' },
      alternatives: { type: 'array', items: { type: 'string' }, description: 'Up to two other models worth trying for this, by slug. The user can switch to one on the card.' },
      jobId: { type: 'string', description: 'Set by Lines once the user has run it. Leave it out.' },
    },
  },
};

/** For a codex session, whose calls come with no card: nothing here saves, and the two that need one, to run a generation and to delete, have it raised for them (createMcpDispatcher). */
export const GEN_CODEX_TOOLS: McpToolSpec[] = [...GEN_READ_TOOLS.map(lookingOnly), ADD_SPEC, ORGANIZE_SPEC, DELETE_SPEC, PROPOSE_SPEC];

/** What Lines, the coordinator, has of these: the library to look through and to tidy. What is new is made in a session. */
export const LIBRARY_TOOLS: McpToolSpec[] = GEN_CODEX_TOOLS.filter((t) => t.name.startsWith('asset_') && t !== ADD_SPEC);
export const isLibraryTool = (name: string): boolean => LIBRARY_TOOLS.some((t) => t.name === name);

export const GEN_WRITE_TOOLS: McpToolSpec[] = [ADD_SPEC, ORGANIZE_SPEC, DELETE_SPEC, PROPOSE_SPEC];

/** What works on the library alone, and makes nothing. */
const isAssetTool = (t: { name: string }): boolean => t.name.startsWith('asset_');
/** Those of a list that a user has: all of them where they may generate, else the library's. */
export const toolsFor = (tools: McpToolSpec[], genAi: boolean): McpToolSpec[] => (genAi ? tools : tools.filter(isAssetTool));
/** Why this user cannot have a tool called; null when they can. */
export const genToolOff = (gen: { enabled: boolean; assets: boolean } | undefined, name: string): string | null =>
  isAssetTool({ name }) ? (gen?.assets ? null : NO_ASSETS) : gen?.enabled ? null : 'Gen AI is not switched on for this account.';

const NAMES = new Set([...GEN_READ_TOOLS, ...GEN_WRITE_TOOLS].map((t) => t.name));
export const isGenTool = (name: string): boolean => NAMES.has(name);

/** A call that saves an asset into the project: the one Gen AI read that can write. */
export const savesAsset = (name: string, input: Record<string, unknown>): boolean => name === ASSET_GET && str(input.saveTo) !== '';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const ok = (data: unknown): McpToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (message: string): McpToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

const NO_SESSION = 'Lines could not tell which session this call came from.';

/** `signal`: the turn was stopped. */
export async function runGenTool(
  ctx: UserContext,
  sessionId: string | undefined,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<McpToolResult> {
  const gen = ctx.genAi;
  const off = genToolOff(gen, name);
  if (off) return fail(off);
  try {
    switch (name) {
      case 'gen_list_models':
        return ok((await gen.models()).filter((m) => !args.type || m.kind === args.type).map(modelRow));
      case 'gen_get_model': {
        const slug = str(args.modelSlug);
        const m = (await gen.models(slug)).find((x) => x.slug === slug);
        return m ? ok(modelView(m, args.with === 'references' || args.with === 'frames' ? args.with : 'none')) : fail(`There is no model "${slug}". Take a \`slug\` from gen_list_models.`);
      }
      case 'gen_job_status': {
        if (!sessionId) return fail(NO_SESSION);
        const jobId = str(args.jobId);
        const status = args.wait === true ? await gen.waitForJob(sessionId, jobId, GEN_WAIT_MS, signal) : gen.jobStatus(sessionId, jobId);
        return status ? ok(statusView(status)) : fail(`This session has no generation "${jobId}".`);
      }
      case GEN_PROPOSE: {
        // Run by the user on its card, before this call was let through.
        const jobId = str(args.jobId);
        const run = sessionId && jobId ? gen.started(sessionId, jobId) : null;
        if (!run) return fail('This generation was not run: it needs the user to run it on its card.');
        return ok({
          jobId,
          modelSlug: run.draft.model,
          prompt: run.draft.prompt,
          settings: run.draft.values,
          ...(run.draft.refs.length ? { referenceAssetIds: run.draft.refs.map((r) => r.id) } : {}),
          estimateUsd: run.estimateUsd,
          note: 'The user ran it, as shown here. Call gen_job_status with this jobId and wait: true for the result.',
        });
      }
      case 'asset_list': {
        if (args.thisSession === true && !sessionId) return fail(NO_SESSION);
        const { assets, folders, tags: own } = await gen.library();
        const words = str(args.query).toLowerCase().split(/\s+/).filter(Boolean);
        const tags = cleanTags(args.tags);
        const folder = str(args.folderId);
        const jobs = args.thisSession === true ? gen.jobsOf(sessionId!) : null;
        const within = new Set(folders.flatMap((f) => (f.id === folder || f.parent === folder ? [f.id] : [])));
        const found = assets.filter((a) => {
          const said = `${a.name} ${a.made?.draft.prompt ?? ''} ${a.made?.view.model ?? 'upload'} ${(a.tags ?? []).join(' ')}`.toLowerCase();
          return (!args.type || a.kind === args.type) && (args.starred === undefined || a.starred === (args.starred === true)) && (!jobs || jobs.has(a.made?.jobId ?? '') || a.made?.session === sessionId) && (!folder || within.has(a.folder ?? '')) && words.every((w) => said.includes(w)) && tags.every((t) => a.tags?.includes(t));
        });
        const number = (v: unknown, or: number) => (typeof v === 'number' ? Math.floor(v) : or);
        const limit = Math.min(ASSET_LIST_MAX, Math.max(1, number(args.limit, 30)));
        const offset = Math.max(0, number(args.offset, 0));
        return ok({ total: found.length, ...(offset ? { offset } : {}), assets: found.slice(offset, offset + limit).map(assetRow), folders, tagsInUse: knownTags({ assets, tags: own }).slice(0, 60) });
      }
      case ASSET_ADD: {
        const cwd = sessionId && ctx.sessions.get(sessionId)?.cwd;
        if (!sessionId || !cwd) return fail(NO_SESSION);
        const paths = Array.isArray(args.paths) ? args.paths.map(str).filter(Boolean) : [];
        if (!paths.length || paths.length > ADD_MAX) return fail(`\`paths\` must list 1 to ${ADD_MAX} files.`);
        const roots = [...rootsForCwd(ctx.store.loadProjects(), cwd), '/tmp', os.tmpdir()];
        const added: Record<string, unknown>[] = [];
        for (const each of paths) {
          const file = path.resolve(cwd, each);
          try {
            // Where its links lead, too.
            if (!isRealInside(roots, file)) throw new Error("It is outside this session's folders and the temporary folder.");
            const asset = await gen.addFile(realPathOf(file) ?? file, sessionId);
            added.push({ path: each, id: asset.id, name: asset.name });
          } catch (err) {
            added.push({ path: each, error: err instanceof Error ? err.message : String(err) });
          }
        }
        const some = added.some((a) => a.id);
        if (some) ctx.broadcast({ type: 'genLibraryChanged' });
        return { ...ok({ assets: added }), ...(some ? {} : { isError: true }) };
      }
      case ASSET_ORGANIZE: {
        const result = await organize(gen, args.steps);
        if (result.done.length) ctx.broadcast({ type: 'genLibraryChanged' });
        return { ...ok(result), ...(result.stopped && !result.done.length ? { isError: true } : {}) };
      }
      case ASSET_DELETE: {
        const said = await deleteAssets(gen, args);
        ctx.broadcast({ type: 'genLibraryChanged' });
        return { content: [{ type: 'text', text: said }] };
      }
      case ASSET_GET: {
        const asset = await gen.asset(str(args.assetId));
        const view = {
          ...assetRow(asset),
          ...(asset.made && isModelRun(asset.made.draft.model) ? { prompt: asset.made.draft.prompt, modelSlug: asset.made.draft.model, settings: asset.made.draft.values } : {}),
          mime: asset.mime,
          bytes: asset.bytes,
          ...(asset.kind === '3d' ? { note: "edit_3d with this id as `asset` makes it anew in this session's design. To stand it in a scene as one object, give `file` as that object's `file`." } : {}),
        };
        const saveTo = str(args.saveTo);
        if (!saveTo) return ok({ ...view, ...(await openAsset(gen, asset, AGENT_ASSETS)) });
        const cwd = sessionId && ctx.sessions.get(sessionId)?.cwd;
        if (!cwd) return fail('Lines could not tell which session this call came from, so nothing was saved.');
        const target = saveTarget(saveTo, cwd, rootsForCwd(ctx.store.loadProjects(), cwd));
        if ('error' in target) return fail(target.error);
        const { body } = await gen.read(asset.url);
        return ok({ ...view, ...(await saveFile(body, target.path, cwd, signal)) });
      }
      case 'asset_transcribe': {
        const asset = await gen.asset(str(args.assetId));
        if (asset.kind === 'image' || asset.kind === '3d') return fail(`${asset.name} is ${asset.kind === '3d' ? '3D' : 'a picture'}. asset_get opens it.`);
        const { data } = await gen.derived<{ data: string }>(asset.id, 'speech');
        const { stretches, missing } = await hear(Buffer.from(data, 'base64'), signal);
        const notes = [stretches.length ? missing : 'Nothing is said in it.', (asset.seconds ?? 0) > SPEECH_MAX_S ? `Only its first ${SPEECH_MAX_S / 60} minutes were listened to.` : ''].filter(Boolean);
        return ok({
          id: asset.id,
          name: asset.name,
          ...(asset.seconds ? { seconds: asset.seconds } : {}),
          stretches: stretches.map((s) => ({
            from: s.from,
            to: s.to,
            ...(s.text ? { says: s.text } : {}),
            ...(args.words === true && s.words ? { words: s.words.map(([at, word]) => `${at} ${word}`).join(' | ') } : {}),
          })),
          ...(notes.length ? { note: notes.join(' ') } : {}),
        });
      }
      default:
        return fail(`Unknown tool "${name}".`);
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

/** A model given one picture, or one clip where it takes no picture, as `way` where it takes it as either. */
const withOne = (m: GenModel, way?: GenWay): GenGiven =>
  givenTo(m, { refs: [{ id: '-', name: '-', ...(m.references && !m.references.takes.image && !m.frames ? { kind: 'video' as const } : {}) }], ...(way ? { values: { [GEN_WAY_PARAM.id]: way } } : {}) });

function modelRow(m: GenModel) {
  return {
    slug: m.slug,
    name: m.name,
    maker: m.maker,
    type: m.kind,
    makes: m.makes,
    about: m.blurb,
    price: listPrice(m),
    ...(m.kind === 'image' && m.references ? { priceWithImage: listPrice(m, withOne(m)) } : {}),
    ...(m.kind !== 'image' && m.references ? { priceWithReferences: listPrice(m, withOne(m, 'references')) } : {}),
    typicalSeconds: m.seconds,
    takes: `${takesInWords(m) ?? 'only words'}${m.needsRef ? ', and needs one' : ''}`,
    ...(m.sound ? { ownSound: true } : {}),
    ...(m.photoreal ? { photorealisticChoice: m.photoreal } : {}),
  };
}

/** Which of a setting's values each value of another has: the ones that have the same together. */
function valuesBy(p: GenParam) {
  const has = new Map<string, string[]>();
  for (const o of p.options ?? []) for (const at of o.with ?? []) has.set(at, [...(has.get(at) ?? []), o.value]);
  const same = new Map<string, string[]>();
  for (const [at, values] of has) same.set(values.join(', '), [...(same.get(values.join(', ')) ?? []), at]);
  return { setting: p.by!.id, note: 'One not named here has only the default.', groups: [...same].map(([values, at]) => ({ [p.by!.id]: at.join(', '), values })) };
}

function modelView(m: GenModel, way: GenWay) {
  const given = way === 'none' && !m.needsRef ? NOTHING_GIVEN : withOne(m, way);
  const start = defaultValues(m, given);
  const each = (id: string, value: string) => genUsd(priceOf(m, { ...start, [id]: value }, 1000, given).each);
  return {
    ...modelRow(m),
    promptNeeded: !m.promptOptional && !halfOf(m, given.way).onClip,
    ...(m.dialogue ? { promptFormat: `One line for each turn, "Sarah: Hello", ${m.dialogue.most} characters together. Voices: ${m.dialogue.voices.join(', ')}` } : {}),
    settings: [GEN_COUNT_PARAM, ...(given.refs.length && takesBoth(m) ? [{ ...GEN_WAY_PARAM, initial: given.way }] : []), ...paramsFor(m, given).filter(isChoice)].map((p) => {
      // Prices only where the choice changes them.
      const priced = p.id !== 'count' && p.id !== GEN_WAY_PARAM.id && p.options && new Set(p.options.map((o) => each(p.id, o.value))).size > 1;
      return {
        id: p.id,
        label: p.label,
        default: p.initial,
        ...(p.options ? { values: p.options.map((o) => (priced ? `${o.value} (${each(p.id, o.value)})` : o.value)) } : {}),
        ...(p.by ? { onlyWith: valuesBy(p) } : {}),
        ...(p.range ? { range: p.range.marks ?? `${p.range.min} to ${p.range.max}, step ${p.range.step}${p.range.unit ? ` ${p.range.unit}` : ''}` } : {}),
        ...(p.text !== undefined ? { text: true } : {}),
        ...(p.long && each(p.id, 'x') !== each(p.id, '') ? { price: `${each(p.id, 'x')} with it, ${each(p.id, '')} without` } : {}),
      };
    }),
    pricePerResult: `${genUsd(priceOf(m, start, 1000, given).each)}${m.makes === 'speech' ? ' per 1000 characters' : ''} with the defaults (${describeGen(m, start, given, false) || 'none'})`,
    runs: halfOf(m, given.way).countField ? 'one run makes all of them' : 'one run per result',
  };
}

function statusView(s: GenJobStatus) {
  if (s.state === 'running') return { jobId: s.jobId, state: 'running', note: 'Still being made. If the user has written meanwhile, answer them first. Then call gen_job_status again with wait: true.' };
  return {
    ...s,
    ...(s.state === 'succeeded' ? { note: 'The user sees what came out. asset_get opens one for you too, and asset_transcribe says what is said in it, and when.' } : {}),
    ...(s.state === 'canceled' ? { note: 'The user cancelled it. Ask what to change rather than proposing the same again.' } : {}),
    ...(s.state === 'failed' ? { note: 'Propose it again with a reworded prompt or other settings, and say what you changed.' } : {}),
  };
}

/** Built in Kubi by an agent: no model, no prompt and no price. */
const isScene = (a: AssetInfo): boolean => a.made?.draft.model === KUBI_SCENE_MODEL;

function assetRow(a: AssetInfo) {
  return {
    id: a.id,
    name: a.name,
    type: a.kind,
    folder: a.folder,
    ...(a.width && a.height && a.kind !== '3d' ? { size: `${a.width}x${a.height}` } : {}),
    ...(a.seconds ? { seconds: a.seconds } : {}),
    ...(a.starred ? { starred: true } : {}),
    ...(a.tags?.length ? { tags: a.tags } : {}),
    ...(isScene(a) ? { builtWith: 'edit_3d' } : a.made && !isModelRun(a.made.draft.model) ? { madeBy: 'an agent, as a file' } : a.made ? { model: a.made.view.model, costUsd: a.made.costUsd } : { upload: true }),
    added: new Date(a.createdAt).toISOString(),
  };
}

/** Where a file may be saved: inside the session's project, wherever its links lead, and never something that runs by itself. */
export function saveTarget(saveTo: string, cwd: string, roots: string[]): { path: string } | { error: string } {
  const target = path.resolve(cwd, saveTo);
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(saveTo) || !isRealInside(roots, target)) {
    return { error: `\`${saveTo}\` is outside this session's project. Give a path inside it.` };
  }
  if (/[\\/]$/.test(saveTo) || roots.some((r) => path.resolve(r) === target)) return { error: '`saveTo` needs a file name, e.g. `public/hero.webp`.' };
  const runs = persistentFileReason(target);
  if (runs || /(?:^|[\\/])\.git(?:[\\/]|$)/.test(target)) return { error: `An asset cannot be saved to \`${saveTo}\`.` };
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(target);
  } catch {
    // New.
  }
  if (stat && !stat.isFile()) return { error: `\`${saveTo}\` is a folder. Give a file name inside it.` };
  // Through a link, the file it names is the one replaced; isRealInside has checked where that is.
  return { path: realPathOf(target) ?? target };
}

async function saveFile(body: Response['body'], target: string, cwd: string, signal?: AbortSignal) {
  const dir = path.dirname(target);
  await fs.promises.mkdir(dir, { recursive: true });
  // A link put there since it was checked would lead somewhere else.
  if (realPathOf(dir) !== dir) throw new Error('The folder changed while saving, so nothing was saved.');
  const replaced = fs.existsSync(target);
  await writeWhole(target, (part) => saveBody(body, part, { signal }));
  return { savedTo: path.relative(realPathOf(cwd) ?? cwd, target), ...(replaced ? { replaced: true } : {}) };
}
