import fs from 'node:fs';
import type { GenModel } from '@lines/shared';
import { modelFromWiro, type WiroCurated, type WiroTool } from '../../shared/genWiro.ts';

/** wiro's own `/Tool/Detail` answers, read on 2026-12-27 and cut down to what Lines reads of them. */
export const WIRO = JSON.parse(fs.readFileSync(new URL('./genFixtures.json', import.meta.url), 'utf8')) as Record<string, WiroTool>;

const curated = (slug: string, over: Partial<WiroCurated> = {}): WiroCurated => ({
  provider: 'wiro',
  slug,
  name: slug.split('/')[1],
  maker: 'Maker',
  kind: 'image',
  blurb: 'Makes things',
  seconds: 10,
  ...over,
});
const model = (slug: string, over: Partial<WiroCurated> = {}): GenModel =>
  modelFromWiro(curated(slug, over), WIRO[slug], over.editSlug ? WIRO[over.editSlug] : undefined);

export const NANO = model('google/nano-banana-2', { name: 'Nano Banana 2', photoreal: 2 });
export const FLUX = model('black-forest-labs/flux-2-pro', { name: 'FLUX.2 Pro' });
export const GPT = model('openai/gpt-image-2-6-flare', { name: 'GPT Image 2.6 Flare' });
export const QWEN = model('qwen/qwen-image', { name: 'Qwen Image', editSlug: 'qwen/qwen-image-edit' });
export const VEO = model('google/veo3-1-fast', { name: 'Veo 3.1 Fast', kind: 'video', seconds: 70 });
export const VOICE = model('elevenlabs/eleven-v4', { name: 'Eleven V4', kind: 'audio', makes: 'speech' });
export const UPSCALE = model('topaz/image-upscale', {
  name: 'Topaz Upscale',
  promptOptional: true,
  refLabel: 'Image to upscale',
  concepts: { upscaleFactor: 'quality' },
  labels: { upscaleFactor: 'Scale' },
  estimateUsd: 0.25,
});
const clip = { kind: 'video' as const, initial: { duration: '5' } };
export const KLING = model('klingai/kling-v4', { ...clip, name: 'Kling V4', editSlug: 'klingai/kling-v4-reference', tags: ['@image_{n}', '@video_{n}', '@voice_{n}'], taggedFrames: true, hide: ['watermark'] });
export const SEEDANCE = model('bytedance/seedance-2-6', { ...clip, name: 'Seedance 2.6', editSlug: 'bytedance/seedance-2-6-advanced', tags: ['[Image {n}]', '[Video {n}]', '[Audio {n}]'] });
export const GEMINI = model('google/gemini-omni-flash', { ...clip, name: 'Gemini Omni Flash', editSlug: 'google/gemini-omni-flash-r2v', tags: ['reference image {n}', 'the input video'] });
export const MINIMAX = model('minimax/h3', { ...clip, name: 'MiniMax H3', editSlug: 'minimax/h3-r2v', tags: ['Image {n}', 'Video {n}', 'Audio {n}'], limits: { files: 12, clips: 15, sounds: 15, notSoundAlone: true } });
export const MODELS = [NANO, FLUX, GPT, QWEN, VEO, VOICE, UPSCALE, KLING, SEEDANCE, GEMINI, MINIMAX];
