import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { SESSION_IDLE } from '../../fixtures';
import { artFor, ratioOf, type Art } from './art';
import { FOLDERS, MODELS, defaults, folderPath, formatDuration, modelById, priceOf, usd, type Folder, type ModelDef } from './catalog';
import { carryOver, configFor, type Config } from './GenComposer';
import type { Asset, Run } from './RunCard';

/*
 * Gen AI proposal (design only): what stands behind the prototype. A scripted
 * agent that reads a chat message, picks a model, writes the prompt and
 * proposes a generation; a job runner on a fast clock; and the assets they
 * leave behind. It writes real transcript events, so the app's own transcript
 * draws the conversation.
 */

/** A proposal or a run; `row` is the key of the transcript row it is drawn at. */
export type Entry =
  | { type: 'proposal'; id: string; row: string; title: string; config: Config; also: string[]; state: 'open' | 'dismissed' | 'replaced' }
  | { type: 'run'; id: string; row: string; run: Run };

export interface EngineState {
  events: TranscriptEvent[];
  /** Between turns the session is parked on its step (`waiting-approval`): approve, or keep talking. */
  status: SessionMeta['status'];
  /** The workflow step it is on, and what each step has cost so far. */
  step: number;
  stepCosts: number[];
  turnStartedAt?: number;
  /** In transcript order. */
  entries: Entry[];
  assets: Asset[];
  folders: Folder[];
  /** What the agent's turns and the generations have cost in this session. */
  agentCost: number;
  genCost: number;
  failNext: boolean;
}

export const GEN_SESSION_ID = 'kubi-session-gen';

const MINUTE = 60_000;

const STEPS = [
  { name: 'Brief', prompt: 'Write the brief for the landing page.' },
  { name: 'Visuals', prompt: 'Make the visuals the brief asks for.' },
  { name: 'Build', prompt: 'Build the page from the brief and the visuals.' },
  { name: 'Review', prompt: 'Review the page against the brief.' },
];

/** The session's workflow at a step: at work on it, or parked there for the user's approval. */
export function workflowAt(step: number, parked: boolean, costs: number[]): SessionMeta['workflow'] {
  return {
    workflowId: 'wf_fixture_landing',
    stepIndex: step,
    stepStatuses: STEPS.map((_, i) => (i < step ? 'done' : i > step ? 'pending' : parked ? 'waiting-approval' : 'running')),
    started: true,
    task: 'Refresh the landing page',
    stepCostsUsd: costs,
    stepDurationsMs: [96_000],
    def: {
      id: 'wf_fixture_landing',
      name: 'Landing page',
      steps: STEPS.map((s) => ({
        name: s.name,
        promptTemplate: s.prompt,
        model: 'claude-opus-5-5',
        permissionMode: 'default' as const,
        autoAdvance: false,
        freshStart: false,
      })),
    },
  } as SessionMeta['workflow'];
}

export const GEN_SESSION: SessionMeta = {
  ...SESSION_IDLE,
  id: GEN_SESSION_ID,
  name: 'Refresh the landing page',
  createdAt: Date.now() - 12 * MINUTE,
  workflow: workflowAt(1, true, [0.21]),
};

const sample = (
  id: string,
  name: string,
  modelId: string | null,
  prompt: string,
  art: Art,
  folder: string | null,
  hoursAgo: number,
  more: Partial<Asset> = {},
): Asset => {
  const m = modelId ? modelById(modelId) : null;
  const config = m ? configFor(m.id, { prompt, folder, values: m.params.some((p) => p.concept === 'count') ? { count: '1' } : {} }) : undefined;
  return {
    id,
    name,
    kind: m?.kind === 'video' ? 'video' : m?.kind === 'audio' ? 'audio' : 'image',
    art,
    ratio: ratioOf(config?.values.aspect),
    config,
    cost: m && config ? priceOf(m, config.values, prompt.length).total : undefined,
    createdAt: Date.now() - hoursAgo * 60 * MINUTE,
    folder,
    ...more,
  };
};

const seedAssets = (): Asset[] => [
  sample('as-road', 'desert-road', 'flux-2-pro', 'Wide shot of a desert road at sunset, one car with its lights on, 35mm film grain', { scene: 'road', palette: 'sunset', seed: 5 }, 'q1', 3, { starred: true }),
  sample('as-road-clip', 'desert-road-drive', 'kling-2-6', 'The car drives towards us, dust lifting behind it', { scene: 'road', palette: 'sunset', seed: 5 }, 'q1', 3, { seconds: 5 }),
  sample('as-brand', 'brand-sphere', 'nano-banana-2', 'A jade sphere on a round plinth, soft studio light', { scene: 'studio', palette: 'mist', seed: 4 }, null, 20),
  sample('as-photo', 'desk-photo.jpg', null, '', { scene: 'desk', palette: 'morning', seed: 11 }, 'hero', 22),
  sample('as-coast', 'coast-dusk', 'seedream-4-5', 'A small boat on a calm sea at dusk', { scene: 'sea', palette: 'sunset', seed: 6 }, null, 26),
  sample('as-score', 'ad-score', 'elevenlabs-music', 'Slow synth pulse with a warm bass, hopeful, no vocals', { scene: 'hills', palette: 'night', seed: 21 }, 'ads', 27, { seconds: 30 }),
  sample('as-ridge', 'ridge-in-mist', 'imagen-4-ultra', 'Layered hills in morning mist', { scene: 'hills', palette: 'mist', seed: 9 }, 'onb', 49),
  sample('as-city', 'city-at-night', 'flux-2-pro', 'City skyline at night, warm windows', { scene: 'city', palette: 'night', seed: 14 }, 'q1', 51),
  sample('as-vo', 'intro-read', 'elevenlabs-v3', 'Lines turns your workflows into a conversation.', { scene: 'hills', palette: 'night', seed: 33 }, 'vo', 52, { seconds: 6 }),
];

let seq = 500_000;
const event = (kind: TranscriptEvent['kind'], data: unknown, ts = Date.now()) => ({ seq: ++seq, ts, kind, data }) as TranscriptEvent;
const says = (text: string, ts?: number) => event('sdk', { type: 'assistant', message: { content: [{ type: 'text', text }] } }, ts);
const calls = (tools: { id: string; name: string; input: Record<string, unknown> }[], text?: string) =>
  event('sdk', {
    type: 'assistant',
    message: { content: [...(text ? [{ type: 'text', text }] : []), ...tools.map((t) => ({ type: 'tool_use', ...t }))] },
  });
const returns = (id: string, content: string) =>
  event('sdk', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
/**
 * The row an entry is drawn at. An interjection is always a row of its own, so
 * what the agent said before the card stays above it and what follows comes
 * below, as a real `gen_propose` card would sit; the row itself is hidden.
 */
const anchor = () => {
  const e = event('interject', { text: '' });
  return { row: `i${e.seq}`, event: e };
};

function initial(): EngineState {
  const t = Date.now() - 2 * MINUTE;
  return {
    events: [
      event('user', { text: 'The brief is approved. Let’s make the visuals for the new landing page.' }, t),
      says(
        'The brief asks for one wide hero picture of the app at work, and a short clip of it for the top of the page.\n\nTell me what you have in mind and I’ll set it up for you to check, or do it yourself in the **Gen AI** tab.',
        t + 9_000,
      ),
      event('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: 9_000, total_cost_usd: 0.04 }, t + 9_200),
    ],
    status: 'waiting-approval',
    step: 1,
    stepCosts: [0.21, 0.04],
    entries: [],
    assets: seedAssets(),
    folders: FOLDERS,
    agentCost: 0.04,
    genCost: 0,
    failNext: false,
  };
}

// ---------------------------------------------------------------------------
// Reading a message

const COUNTS: [RegExp, string][] = [
  [/\b(four|4)\b/i, '4'],
  [/\b(two|2|couple|pair|options|versions|variants|takes)\b/i, '2'],
  [/\b(one|single|just an?)\b/i, '1'],
];
const RATIOS: [RegExp, string][] = [
  [/vertical|portrait|\bstory\b|stories|reels?\b|phone|9:16/i, '9:16'],
  [/square|1:1|avatar/i, '1:1'],
  [/wide|landscape|banner|hero|16:9/i, '16:9'],
];
const ORDINALS: [RegExp, number][] = [
  [/\b(first|1st|left)\b/i, 0],
  [/\b(second|2nd|right|other)\b/i, 1],
  [/\b(third|3rd)\b/i, 2],
  [/\b(fourth|4th|last)\b/i, 3],
];
const find = <T,>(text: string, table: [RegExp, T][]) => table.find(([re]) => re.test(text))?.[1];
const seconds = (text: string) => {
  const m = /(\d+)[\s-]*(s|seconds?|secs?|minutes?|mins?)\b/i.exec(text);
  if (m) return Number(m[1]) * (/^m/i.test(m[2]) ? 60 : 1);
  const spelled = /\b(half )?(an?|one) minute\b/i.exec(text);
  return spelled ? (spelled[1] ? 30 : 60) : undefined;
};
const named = (text: string) => {
  const t = text.toLowerCase();
  return [...MODELS].sort((a, b) => b.name.length - a.name.length).find((m) => t.includes(m.name.toLowerCase())) ??
    MODELS.find((m) => m.featured && m.name.toLowerCase().split(' ')[0].length > 2 && new RegExp(`\\b${m.name.toLowerCase().split(' ')[0]}\\b`).test(t));
};

/** The settings a message asks for, as far as the model has them. */
function asked(message: string, m: ModelDef) {
  // "Nano Banana 2" and "Kling 2.6" do not ask for two of anything.
  const text = MODELS.reduce((t, x) => t.replace(x.name, ''), message);
  const values: Record<string, string> = {};
  const set = (concept: string, value: string | undefined) => {
    const p = m.params.find((x) => x.concept === concept);
    if (p && value !== undefined && (p.range || p.options?.some((o) => o.value === value))) values[p.id] = value;
  };
  set('count', find(text, COUNTS));
  set('aspect', find(text, RATIOS));
  const s = seconds(text);
  const range = m.params.find((p) => p.concept === 'duration')?.range;
  if (s !== undefined && range) {
    const stops = range.marks ?? [Math.min(range.max, Math.max(range.min, s))];
    set('duration', String(stops.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a))));
  }
  return values;
}

/** What to draw, from how it was asked for: the part after a colon, or the sentence without its opening. */
function subject(text: string) {
  const after = /:\s*(.+)$/s.exec(text)?.[1];
  const bare =
    after ??
    text
      .replace(/^\s*(hey|hi|ok(ay)?|please|now|also|and|then)[,\s]+/i, '')
      .replace(/^(can|could|would) you\s+/i, '')
      .replace(/^(please\s+)?(generate|create|make|draw|render|design|give|get|do|add|put|write|record|produce|i want|i need|i'd like)\s+(me\s+|us\s+)?/i, '')
      .replace(/^(an?|the|some|one|two|three|four|\d+)\s+/i, '')
      .replace(/^(wide|quick|cheap|square|vertical|short|new|different|\d+[\s-]?s(econds?)?)\s+/gi, '')
      .replace(/^(hero\s+)?(images?|pictures?|photos?|shots?|options|drafts?|visuals?|videos?|clips?|tracks?|music|songs?|sound effects?|voice-?overs?)\s*(of|for|about|showing|with|that|where)?\s+/i, '');
  const s = bare.trim().replace(/[.\s]+$/, '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'The Lines app on a desk in morning light';
}

interface Plan {
  lead: string;
  config: Config;
  also: string[];
}

const picture = (a: Asset) => ({ id: a.id, name: a.name, art: a.art });

function planFor(text: string, state: EngineState): Plan | null {
  const open = [...state.entries].reverse().find((e) => e.type === 'proposal' && e.state === 'open') as Extract<Entry, { type: 'proposal' }> | undefined;
  const wanted = named(text);
  if (open) {
    const revised = revise(text, open.config, wanted);
    if (revised) return revised;
  }
  const lastRun = [...state.entries].reverse().find((e) => e.type === 'run' && e.run.state === 'done') as Extract<Entry, { type: 'run' }> | undefined;
  const latest = (lastRun?.run.assetIds ?? []).map((id) => state.assets.find((a) => a.id === id)).filter((a): a is Asset => a?.kind === 'image');
  const newest = state.assets.filter((a) => a.kind === 'image' && a.config).sort((a, b) => b.createdAt - a.createdAt);
  const pool = latest.length ? latest : newest;
  const target = pool[Math.min(find(text, ORDINALS) ?? 0, pool.length - 1)];
  const make = (id: string, over: Partial<Config>, lead: (total: string, m: ModelDef) => string, also: string[]): Plan => {
    const m = wanted && wanted.kind === modelById(id).kind ? wanted : modelById(id);
    const config = configFor(m.id, { ...over, values: { ...asked(text, m), ...over.values } });
    return { config, lead: lead(usd(priceOf(m, config.values, config.prompt.length).total), m), also: also.filter((x) => x !== m.id) };
  };

  if (/sound effects?|\bsfx\b|whoosh|chime/i.test(text))
    return make('elevenlabs-sfx', { prompt: subject(text) }, () => 'A short effect is enough here. It costs cents, so it’s cheap to try a few.', ['stable-audio-2-5']);
  if (/music|\btracks?\b|soundtrack|\bsong\b|\bbeat\b|jingle|score/i.test(text)) {
    const vague = subject(text).length < 24;
    return make(
      'elevenlabs-music',
      { prompt: vague ? 'Warm lo-fi beat with soft keys and light vinyl crackle, calm and focused, loops cleanly' : `${subject(text)}. Loops cleanly` },
      () => 'Thirty seconds of instrumental is enough to loop under the hero clip. I kept it calm so it doesn’t fight the headline.',
      ['stable-audio-2-5'],
    );
  }
  if (/voice-?\s?over|narrat|\bvoice\b|\bread\b|\bspeech\b/i.test(text))
    return make('elevenlabs-v3', { prompt: /:/.test(text) ? subject(text) : 'Lines turns your workflows into a conversation. Say what you need, and watch it get built.' }, () => 'I wrote a line from the brief. Change the words or the voice before you run it.', ['minimax-speech']);
  if (/video|\bclips?\b|animat|motion|\bmove|film|footage/i.test(text)) {
    const fromPicture = !!target && !/:/.test(text);
    return make(
      'veo-3-1-fast',
      fromPicture
        ? { prompt: 'Slow push-in on the scene, light drifting across it, dust in the air, quiet room sound', refs: [picture(target)] }
        : { prompt: `${subject(text)}. Slow camera move, natural light` },
      (total) =>
        fromPicture
          ? `I’ll start from **${target.name}**, so the clip keeps that exact picture. Veo adds quiet room sound; switch it off in the model’s settings if you plan to score it. ${total} for the clip.`
          : `Veo 3.1 Fast gives this a film look and adds its own sound. ${total} for the clip.`,
      ['kling-2-6', 'seedance-1-pro'],
    );
  }
  const change = /\b(make|change|replace|swap|remove|edit|turn|without|instead|warmer|colder|brighter|darker|evening|night)\b/i.test(text);
  const fresh =
    /\b(images?|pictures?|photos?|posters?|logos?|options)\b.*(of|for|:)/i.test(text) ||
    /\b(make|create|draw|design|generate|give)\s+(me\s+|us\s+)?(an?|some|two|three|four|\d+)\s+(\S+\s+){0,3}(images?|pictures?|photos?|posters?|logos?|banners?|icons?|illustrations?|shots?)\b/i.test(text);
  if (target && change && !fresh) {
    // For the model, "the second one" is just the picture it is given.
    const wish = text
      .replace(/^\s*(ok(ay)?|now|please|can you|could you)[,\s]+/i, '')
      .replace(/\b(the\s+)?(first|second|third|fourth|last|other|left|right|1st|2nd|3rd|4th)(\s+(one|picture|image|photo|option|shot))?\b/i, 'the scene')
      .trim()
      .replace(/[.\s]+$/, '');
    return make(
      'nano-banana-edit',
      { prompt: `${wish.charAt(0).toUpperCase()}${wish.slice(1)}. Keep the composition exactly as it is`, refs: [picture(target)] },
      () => `This is an edit rather than a new picture: **${target.name}** stays as it is and only what you asked for changes.`,
      ['flux-kontext-pro'],
    );
  }
  if (/images?|pictures?|photos?|\bshots?\b|\bhero\b|illustration|poster|banner|logo|\bicon\b|visuals?|render|draw|generate|drafts?/i.test(text) || wanted) {
    const s = subject(text);
    if (/poster|lettering|headline|\btext\b|typograph|\bsign\b/i.test(text))
      return make('gpt-image-1-5', { prompt: `${s}. Bold editorial layout, generous margins` }, () => 'There’s lettering in this one, so I picked GPT Image 1.5: it spells reliably.', ['ideogram-3', 'nano-banana-2']);
    if (/draft|quick|cheap|rough|ideas|explor/i.test(text))
      return make('seedream-4-5', { prompt: `${s}. Natural light` , values: { count: find(text, COUNTS) ?? '4' } }, (total) => `Quick drafts first: ${total} for the lot, so we can settle on a direction before spending more.`, ['flux-2-dev', 'nano-banana-2']);
    return make(
      'flux-2-pro',
      { prompt: `${s}. 35mm photograph, shallow depth of field, clear space on the left for the headline` },
      () => 'Flux 2 Pro is the one for this: it handles window light best. I left clear space on the left for the headline. Change anything you like, then run it.',
      ['nano-banana-2', 'gpt-image-1-5'],
    );
  }
  return null;
}

/** What an audio model makes; the other kinds need no telling apart. */
const makes = (m: ModelDef) =>
  m.kind !== 'audio' ? m.kind : m.params.some((p) => p.concept === 'voice') ? 'speech' : m.id.includes('sfx') ? 'sound' : 'music';

/** An open proposal, changed the way the message asks; null when it asks for something else. */
function revise(text: string, config: Config, wanted?: ModelDef): Plan | null {
  const now = modelById(config.modelId);
  const wants = (m: ModelDef) => ({ ...defaults(m), ...carryOver(config.values, now.params, m.params), ...asked(text, m) });
  const costs = (m: ModelDef) => priceOf(m, m.id === now.id ? { ...config.values, ...asked(text, m) } : wants(m), config.prompt.length).total;
  const cheaper = /cheap|less|lower price|draft/i.test(text);
  let next = now;
  if (wanted && wanted.id !== now.id) next = wanted;
  else if (cheaper)
    next = MODELS.filter((m) => makes(m) === makes(now) && !m.promptOptional && (config.refs.length ? m.refs.mode !== 'none' : m.refs.mode !== 'required')).reduce(
      (a, b) => (costs(b) < costs(a) ? b : a),
      now,
    );
  else if (/better|best|higher quality|premium/i.test(text)) next = { image: modelById('imagen-4-ultra'), edit: now, video: modelById('veo-3-1'), audio: now }[now.kind];
  if (next.id === now.id) {
    const changes = Object.entries(asked(text, now)).filter(([k, v]) => config.values[k] !== v);
    if (!changes.length && !cheaper) return null;
    const values = { ...config.values, ...Object.fromEntries(changes) };
    const total = usd(priceOf(now, values, config.prompt.length).total);
    return {
      config: { ...config, values },
      lead: changes.length ? `Changed. It comes to ${total} now.` : `${now.name} is already the cheapest that does this well. Fewer, shorter or smaller would bring the ${total} down.`,
      also: [],
    };
  }
  const values = wants(next);
  const total = usd(priceOf(next, values, config.prompt.length).total);
  return {
    config: { ...config, modelId: next.id, values },
    lead: `Switched it to ${next.name}: ${next.blurb.charAt(0).toLowerCase()}${next.blurb.slice(1)}. ${total} now.`,
    also: [now.id],
  };
}

/** What a run makes, in a word: "Wait for the pictures". */
function noun(config: Config): string {
  const m = modelById(config.modelId);
  return {
    image: config.values.count === '1' ? 'picture' : 'pictures',
    edit: 'new version',
    video: 'clip',
    speech: 'voiceover',
    sound: 'sound effect',
    music: 'track',
    audio: 'track',
  }[makes(m)];
}

function wrapUp(run: Run, folders: Folder[], names: string[]): string {
  const m = modelById(run.config.modelId);
  const where = `**${folderPath(folders, run.config.folder)}**`;
  if (m.kind === 'video') return `The clip is in ${where}, ${formatDuration(Number(run.config.values.duration ?? 5))} long. Want music under it?`;
  if (m.kind === 'audio') return `It’s in ${where}, ready to use.`;
  if (m.kind === 'edit') return `Done. The new version sits next to the original in ${where}.`;
  if (names.length === 1) return `It’s in ${where}. I can take another pass, or turn it into a clip.`;
  return `${names.length === 2 ? 'Both are' : `All ${names.length === 4 ? 'four' : names.length} are`} in ${where}. The second leaves the most room for the headline, so I’d go with that one. Want it as a short clip for the top of the page?`;
}

/** The card's heading: what would be made, in a few words. */
export function titleFor(config: Config): string {
  const m = modelById(config.modelId);
  const n = Number(config.values.count ?? 1);
  if (m.kind === 'video') return config.refs[0] ? `A clip from ${config.refs[0].name}` : 'A short clip';
  if (m.kind === 'edit') return `A change to ${config.refs[0]?.name ?? 'the picture'}`;
  if (m.kind === 'audio') return { speech: 'A voiceover', sound: 'A sound effect', music: 'Music for the page' }[makes(m) as 'speech' | 'sound' | 'music'];
  return n === 1 ? 'One picture' : `${{ 2: 'Two', 4: 'Four' }[n] ?? n} pictures`;
}

const STOP = new Set('a an the of in on at with and for to its it is from by as into over under very just some this that slow wide keep make'.split(' '));
const slug = (prompt: string, m: ModelDef) =>
  prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .slice(0, 3)
    .join('-') || m.id;

// ---------------------------------------------------------------------------

export function createEngine() {
  let state = initial();
  const listeners = new Set<() => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let ids = 0;
  const id = (what: string) => `gx_${what}_${++ids}`;
  const set = (patch: Partial<EngineState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const later = (ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  };
  const push = (...events: TranscriptEvent[]) => set({ events: [...state.events, ...events] });
  const entry = (entryId: string, next: (e: Entry) => Entry) => set({ entries: state.entries.map((e) => (e.id === entryId ? next(e) : e)) });
  /** A generation is charged to the step it was made in, like the agent's own turns. */
  const charge = (usdSpent: number) => state.stepCosts.map((c, i) => (i === state.step ? c + usdSpent : c));
  const settle = () => {
    const cost = 0.02;
    const total = state.agentCost + cost;
    const ms = Date.now() - (state.turnStartedAt ?? Date.now());
    set({
      status: 'waiting-approval',
      turnStartedAt: undefined,
      agentCost: total,
      stepCosts: charge(cost),
      events: [...state.events, event('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: ms, total_cost_usd: total })],
    });
  };
  /** The agent's open wait on a job, closed before it says anything more. */
  let waiting: string | null = null;
  const stopWaiting = (result: string) => {
    if (waiting) push(returns(waiting, result));
    waiting = null;
  };
  const answer = (text: string) => {
    push(says(text));
    settle();
  };

  /** The agent's side of a turn: a look at the models, its reasons, then the card. */
  const propose = (plan: Plan, looked: boolean) => {
    const m = modelById(plan.config.modelId);
    const show = () => {
      const lead = says(plan.lead);
      const at = anchor();
      push(lead, at.event);
      set({
        status: 'waiting-permission',
        entries: [...state.entries, { type: 'proposal', id: id('proposal'), row: at.row, title: titleFor(plan.config), config: plan.config, also: plan.also, state: 'open' }],
      });
    };
    if (looked) return void later(900, show);
    later(650, () => {
      const a = id('tool');
      const b = id('tool');
      push(
        calls(
          [
            { id: a, name: 'mcp__lines__gen_list_models', input: { type: m.kind } },
            { id: b, name: 'mcp__lines__gen_get_model', input: { model: m.id } },
          ],
          `Compare ${m.kind === 'edit' ? 'editing' : m.kind} models and prices`,
        ),
      );
      later(900, () => {
        push(
          returns(a, MODELS.filter((x) => x.kind === m.kind).map((x) => `${x.name} · ${x.blurb}`).join('\n')),
          returns(b, m.params.map((p) => p.label).join(', ')),
        );
        later(700, show);
      });
    });
  };

  /** Starts a run, at a new row or in the place of the proposal it came from. */
  const start = (config: Config, by: Run['by'], proposal?: Entry) => {
    const entryId = proposal?.id ?? id('run');
    const m = modelById(config.modelId);
    const source = config.refs[0]?.art;
    const n = m.kind === 'image' || m.kind === 'edit' ? Number(config.values.count ?? 1) : 1;
    // A multiple of four, so a set steps through the framings (see art's desk).
    const seed = (Math.floor(Math.random() * 220) + 5) * 4;
    const keeps = (m.kind === 'edit' || m.kind === 'video') && source;
    const arts = Array.from({ length: n }, (_, i) => {
      const art = artFor(config.prompt, seed + i, keeps ? source : undefined);
      return keeps && i > 0 ? { ...art, seed: art.seed + i } : art;
    });
    const sourceAsset = state.assets.find((a) => a.id === config.refs[0]?.id);
    const aspect = config.values.aspect;
    const run: Run = {
      id: entryId,
      config,
      by,
      state: 'running',
      startedAt: Date.now(),
      takes: { image: 4.6, edit: 4.2, video: 8, audio: 5 }[m.kind],
      estimate: priceOf(m, config.values, config.prompt.length).total,
      arts,
      assetIds: [],
      ratio: aspect && aspect !== 'match' ? ratioOf(aspect) : (sourceAsset?.ratio ?? ratioOf(undefined)),
    };
    const fails = state.failNext;
    if (proposal) set({ failNext: false, entries: state.entries.map((e) => (e.id === entryId ? { type: 'run', id: entryId, row: proposal.row, run } : e)) });
    else {
      const at = anchor();
      push(at.event);
      set({ failNext: false, entries: [...state.entries, { type: 'run', id: entryId, row: at.row, run }] });
    }
    later(run.takes * 1000 * (fails ? 0.55 : 1), () => finish(run, fails));
  };

  const finish = (run: Run, failed: boolean) => {
    const now = state.entries.find((e) => e.id === run.id);
    if (now?.type !== 'run' || now.run.state !== 'running') return;
    const m = modelById(run.config.modelId);
    if (failed) {
      entry(run.id, (e) => ({ ...e, run: { ...run, state: 'failed' } }) as Entry);
      if (run.by === 'agent') {
        stopWaiting('Blocked by the safety filter. Not charged.');
        later(900, () => reword(run));
      }
      return;
    }
    const base = slug(run.config.prompt, m);
    const taken = state.assets.filter((a) => a.name.startsWith(base)).length;
    const made: Asset[] = run.arts.map((art, i) => ({
      id: `${run.id}-${i}`,
      name: run.arts.length > 1 || taken ? `${base}-${taken + i + 1}` : base,
      kind: m.kind === 'video' ? 'video' : m.kind === 'audio' ? 'audio' : 'image',
      art,
      ratio: run.ratio,
      seconds: m.kind === 'video' || m.kind === 'audio' ? Number(run.config.values.duration ?? Math.max(3, Math.round(run.config.prompt.length / 14))) : undefined,
      config: run.config,
      cost: run.estimate / run.arts.length,
      createdAt: Date.now() + i,
      folder: run.config.folder,
    }));
    set({
      assets: [...made, ...state.assets],
      genCost: state.genCost + run.estimate,
      stepCosts: charge(run.estimate),
      entries: state.entries.map((e) => (e.id === run.id ? ({ ...e, run: { ...run, state: 'done', assetIds: made.map((a) => a.id) } } as Entry) : e)),
    });
    if (run.by === 'agent' && state.status === 'running') {
      stopWaiting(`Done: ${made.map((a) => a.name).join(', ')}`);
      later(900, () => answer(wrapUp(run, state.folders, made.map((a) => a.name))));
    }
  };

  /** After a blocked run: the same generation with its prompt reworded, proposed again. */
  const reword = (run: Run) => {
    const prompt = `${run.config.prompt.replace(/[.\s]+$/, '')}. No people, no brand names`;
    propose(
      {
        config: { ...run.config, prompt },
        also: [],
        lead: 'The filter read the prompt the wrong way; nothing was charged. I’ve said outright that there are no people or brands in it, which usually clears it.',
      },
      true,
    );
  };

  return {
    get: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    dispose: () => timers.forEach(clearTimeout),

    /** A chat message, typed in the real composer or sent from the guide. */
    ask: (text: string) => {
      push(event('user', { text }));
      const open = state.entries.find((e) => e.type === 'proposal' && e.state === 'open');
      const plan = planFor(text, state);
      if (open) entry(open.id, (e) => ({ ...e, state: 'replaced' }) as Entry);
      set({ status: 'running', turnStartedAt: Date.now() });
      if (plan) propose(plan, !!open);
      else
        later(1100, () =>
          answer(
            'In this prototype I only play the generation part. Ask me for a picture, a clip of one you have, a change to it, some music or a voiceover.',
          ),
        );
    },
    /** Generate on the agent's card: it becomes the run, and the agent waits for it. */
    approve: (entryId: string, config: Config) => {
      set({ status: 'running', turnStartedAt: state.turnStartedAt ?? Date.now() });
      start(config, 'agent', state.entries.find((e) => e.id === entryId));
      // The agent's turn stays open on the job, as it would on `gen_job_status`.
      waiting = id('tool');
      push(calls([{ id: waiting, name: 'mcp__lines__gen_job_status', input: { job: entryId } }], `Wait for the ${noun(config)}`));
    },
    dismiss: (entryId: string) => {
      entry(entryId, (e) => ({ ...e, state: 'dismissed' }) as Entry);
      set({ status: 'running' });
      later(700, () => answer('No problem. Tell me what to change, or set it up yourself in the **Gen AI** tab.'));
    },
    /** Generate in the Gen AI tab, or Run again: no agent turn, only the card. */
    generate: (config: Config) => {
      start(config, 'you');
    },
    cancel: (run: Run) => {
      entry(run.id, (e) => (e.type === 'run' ? { ...e, run: { ...e.run, state: 'stopped' } } : e));
      if (run.by === 'agent' && state.status === 'running') {
        stopWaiting('Cancelled by the user.');
        later(600, () => answer('Cancelled, and nothing was charged. What should I change?'));
      }
    },
    askToFix: (run: Run) => {
      push(event('user', { text: 'The last generation was blocked by the safety filter. Can you reword the prompt?' }));
      set({ status: 'running', turnStartedAt: Date.now() });
      reword(run);
    },
    /** Approve on the stepper: the next step starts, and Build takes what Visuals made. */
    nextStep: () => {
      const step = state.step + 1;
      const next = STEPS[step];
      if (!next || state.status !== 'waiting-approval') return;
      push(
        event('workflow', { event: 'started', stepIndex: step, stepName: next.name }),
        event('user', { text: next.prompt, source: 'workflow', step: { index: step, name: next.name } }),
      );
      set({ step, stepCosts: [...state.stepCosts, 0], status: 'running', turnStartedAt: Date.now() });
      if (next.name !== 'Build') return void later(1100, () => answer('This is as far as the prototype goes. **Start over** brings back the first step.'));
      const made = state.entries.flatMap((e) => (e.type === 'run' && e.run.state === 'done' ? e.run.assetIds : [])).map((x) => state.assets.find((a) => a.id === x));
      const latest = (of: (a: Asset) => boolean) => made.filter((a): a is Asset => !!a && of(a)).at(-1);
      const hero = latest((a) => a.kind === 'image' && !!a.starred) ?? latest((a) => a.kind === 'image');
      const clip = latest((a) => a.kind === 'video');
      if (!hero && !clip) return void later(1100, () => answer('Nothing was made in Visuals, so the page keeps the picture it has.'));
      later(800, () => {
        const used = [hero && ([hero, 'public/hero.webp'] as const), clip && ([clip, 'public/hero.mp4'] as const)].filter((u) => !!u);
        const tools = used.map(([a, path]) => ({ id: id('tool'), name: 'mcp__lines__asset_get', input: { asset: a.name, saveTo: path } }));
        push(calls(tools, 'Save the visuals into the site'));
        later(1300, () => {
          push(...tools.map((t, i) => returns(t.id, `Saved ${used[i][1]}`)));
          later(700, () =>
            answer(
              `The page now uses ${used.map(([a, path]) => `**${a.name}** (\`${path}\`)`).join(' and ')}.${hero && clip ? ' The picture shows while the clip loads, and stays for anyone who has motion turned off.' : ''}`,
            ),
          );
        });
      });
    },
    /** Stop in the chat composer. */
    stop: () => {
      timers.forEach(clearTimeout);
      timers.clear();
      set({
        entries: state.entries.map((e) => (e.type === 'run' && e.run.state === 'running' ? { ...e, run: { ...e.run, state: 'stopped' } } : e)),
      });
      stopWaiting('Stopped.');
      if (state.status !== 'waiting-approval') settle();
    },
    star: (assetId: string) => set({ assets: state.assets.map((a) => (a.id === assetId ? { ...a, starred: !a.starred } : a)) }),
    move: (assetId: string, folder: string | null) => set({ assets: state.assets.map((a) => (a.id === assetId ? { ...a, folder } : a)) }),
    rename: (assetId: string, name: string) => set({ assets: state.assets.map((a) => (a.id === assetId ? { ...a, name } : a)) }),
    remove: (assetId: string) => set({ assets: state.assets.filter((a) => a.id !== assetId) }),
    addFolder: (name: string) => {
      const folderId = `folder-${Date.now()}`;
      set({ folders: [...state.folders, { id: folderId, name }] });
      return folderId;
    },
    upload: () => {
      const seed = Math.floor(Math.random() * 90);
      set({
        assets: [
          { id: `upload-${Date.now()}`, name: `photo-${seed}.jpg`, kind: 'image', art: artFor('', seed), ratio: 4 / 3, createdAt: Date.now(), folder: null },
          ...state.assets,
        ],
      });
    },
    setFailNext: (failNext: boolean) => set({ failNext }),
    reset: () => {
      timers.forEach(clearTimeout);
      timers.clear();
      set(initial());
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
