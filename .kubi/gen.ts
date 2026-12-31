import type { AssetFolderInfo, AssetInfo, GenDraft, GenJobInfo, GenModel } from '@lines/shared';
import { costOf, draftFor, viewOf } from '../shared/genAi';
import { modelFromWiro, type WiroTool } from '../shared/genWiro';
import { CURATED } from '../storage/src/gen/curated';
import tools from '../storage/src/gen/fixtures/wiro-tools.json';
import type { GenRun } from '../web/src/lib/genCard';
import { useGenStore } from '../web/src/lib/gen';

// Gen AI for the canvas: the models as storage makes them, from wiro's own schemas (the
// test fixtures), and a small library of drawn pictures. Importing this seeds the Gen AI
// store every island reads.

const toolOf = (slug: string) => (tools as unknown as Record<string, WiroTool>)[slug];

export const GEN_MODELS: GenModel[] = CURATED.flatMap((c) => {
  const tool = c.provider === 'wiro' && toolOf(c.slug);
  return tool ? [modelFromWiro(c, tool, c.editSlug ? toolOf(c.editSlug) : undefined)] : [];
});
export const genModel = (slug: string): GenModel => GEN_MODELS.find((m) => m.slug === slug) ?? GEN_MODELS[0];

const PALETTES = {
  morning: ['#c9d3d6', '#e9dcc6', '#fff3d6', '#5d6a5f', '#7a5a3e'],
  sunset: ['#41345a', '#efb06a', '#ffdf9e', '#2f2231', '#5b3331'],
  night: ['#0b1220', '#2c4460', '#dfe8f2', '#0a111c', '#101a28'],
  mist: ['#8fa3a8', '#d8dcd6', '#f2f1e8', '#3d5150', '#5c6d69'],
} as const;

/** A drawn stand-in for a generated picture: a sky, a sun, three ridges. */
export function picture(palette: keyof typeof PALETTES, seed: number, width = 1600, height = 900): string {
  const [top, bottom, sun, far, near] = PALETTES[palette];
  const ridge = (y: number, amp: number, phase: number) => {
    const points = Array.from({ length: 21 }, (_, i) => `${i * 8},${(y - amp * Math.sin(i * 0.45 + phase) - amp * 0.5 * Math.sin(i * 1.1 + phase * 2)).toFixed(1)}`);
    return `M0,90 L${points.join(' L')} L160,90 Z`;
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="160" height="90" fill="url(#s)"/><circle cx="${30 + ((seed * 37) % 100)}" cy="${26 + (seed % 4) * 4}" r="6" fill="${sun}"/><path d="${ridge(56, 6, seed)}" fill="${far}" opacity=".55"/><path d="${ridge(66, 5, seed * 1.7)}" fill="${far}" opacity=".8"/><path d="${ridge(78, 4, seed * 2.3)}" fill="${near}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const HOUR = 3_600_000;
/** 2026-12-27, early afternoon: ages read against the canvas's own clock. */
const NOW = Date.now();
const peaks = Array.from({ length: 96 }, (_, i) => Math.round(28 + 60 * Math.abs(Math.sin(i * 0.31) * Math.sin(i * 0.083 + 1))));

export const GEN_FOLDERS: AssetFolderInfo[] = [
  { id: 'hero', name: 'Landing hero', parent: null },
  { id: 'ads', name: 'Motion ads', parent: null },
  { id: 'q1', name: 'Q1 variants', parent: 'ads' },
  { id: 'onb', name: 'Onboarding', parent: null },
];

export const genDraft = (slug: string, over: Parameters<typeof draftFor>[1] = {}): GenDraft => draftFor(genModel(slug), over);

function asset(id: string, name: string, slug: string | null, prompt: string, palette: keyof typeof PALETTES, seed: number, folder: string | null, hoursAgo: number, over: Partial<AssetInfo> = {}): AssetInfo {
  const m = slug ? genModel(slug) : null;
  const draft = m && genDraft(m.slug, { prompt, folder });
  const src = picture(palette, seed);
  return {
    id,
    name,
    kind: m?.kind ?? 'image',
    width: 1600,
    height: 900,
    folder,
    mime: 'image/webp',
    bytes: 240_000,
    starred: false,
    createdAt: NOW - hoursAgo * HOUR,
    url: src,
    thumb: src,
    ...(m && draft ? { made: { jobId: `job-${id}`, draft, view: viewOf(m, draft), costUsd: costOf(m, draft).total } } : {}),
    ...(m?.kind === 'audio' ? { width: undefined, height: undefined, thumb: undefined, peaks } : {}),
    ...over,
  };
}

const FLUX = 'black-forest-labs/flux-2-pro';
const VEO = 'google/veo3-1-fast';
const DESK = 'The Lines app on a desk, soft morning light, clear space on the left for the headline';

export const GEN_ASSETS: AssetInfo[] = [
  asset('hero-1', 'lines-app-desk-1', FLUX, DESK, 'morning', 3, 'hero', 0.05),
  asset('hero-2', 'lines-app-desk-2', FLUX, DESK, 'morning', 8, 'hero', 0.05, { starred: true }),
  asset('road', 'desert-road', FLUX, 'Wide shot of a desert road at sunset, one car with its lights on, 35mm film grain', 'sunset', 5, 'q1', 3, { starred: true }),
  asset('road-clip', 'desert-road-drive', VEO, 'The car drives towards us, dust lifting behind it', 'sunset', 5, 'q1', 3, { seconds: 4 }),
  asset('photo', 'desk-photo.jpg', null, '', 'mist', 11, 'hero', 22, { width: 1200, height: 900 }),
  asset('coast', 'coast-dusk', 'google/nano-banana-2', 'A small boat on a calm sea at dusk', 'sunset', 9, null, 26),
  asset('read', 'intro-read', 'elevenlabs/eleven-v4', 'Lines turns your workflows into a conversation.', 'night', 2, 'ads', 30, { seconds: 6 }),
  asset('ridge', 'ridge-in-mist', 'google/nano-banana-2', 'Layered hills in morning mist', 'mist', 4, 'onb', 49),
];

export const refTo = (id: string) => {
  const a = GEN_ASSETS.find((x) => x.id === id)!;
  return { id: a.id, name: a.name, ratio: (a.width ?? 1) / (a.height ?? 1) };
};

/** A run as a transcript holds it, and storage's word on it. */
export function genRun(jobId: string, draft: GenDraft, end?: { state: 'succeeded' | 'failed' | 'canceled'; assets?: string[]; safety?: boolean }, by: 'agent' | 'user' = 'agent'): { run: GenRun; job: GenJobInfo } {
  const m = genModel(draft.model);
  const view = viewOf(m, draft);
  const cost = costOf(m, draft).total;
  const startedTs = NOW - (end ? 180_000 : 4_000);
  const error = end?.safety ? { code: 'safety' as const, message: 'The prompt was flagged as unsafe' } : undefined;
  const assets = (end?.assets ?? []).map((id) => {
    const { name, kind, width, height, seconds } = GEN_ASSETS.find((a) => a.id === id)!;
    return { id, name, kind, width, height, seconds };
  });
  const actualUsd = !end ? null : end.state === 'succeeded' ? cost : 0;
  return {
    run: {
      start: { phase: 'start', jobId, by, draft, view, estimateUsd: cost, ...(by === 'agent' ? { requestId: `req-${jobId}` } : {}) },
      startedTs,
      ...(end ? { end: { phase: 'end', jobId, state: end.state, assets, costUsd: actualUsd, ...(error ? { error } : {}) }, endedTs: startedTs + 9_000 } : {}),
    },
    job: { id: jobId, state: end?.state ?? 'running', draft, view, estimateUsd: cost, actualUsd, createdAt: startedTs, assets, ...(error ? { error } : {}) },
  };
}

const running = genRun('job-running', genDraft('google/nano-banana-2', { prompt: 'The same desk in the evening, only the screen and a lamp for light', refs: [refTo('hero-2')], folder: 'hero', values: { count: '2' } }));

useGenStore.setState({
  access: { enabled: true, spentUsd: 18.46, capUsd: 50 },
  models: GEN_MODELS,
  assets: GEN_ASSETS,
  folders: GEN_FOLDERS,
  libraryLoaded: true,
  jobs: { [running.job.id]: running.job },
});

export const GEN_RUNNING = running;
