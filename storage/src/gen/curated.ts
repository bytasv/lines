import type { FalCurated } from '../../../shared/genFal.ts';
import type { WiroCurated } from '../../../shared/genWiro.ts';
import { BLOOM_REALISM, FLUX_3_1, FLUX_3_1_FAST, KREA_3, MAI_IMAGE_2_7, MAI_VOICE_2_1, MIRELO_CLIP, MIRELO_SFX, MUREKA_INSTRUMENTAL, MUREKA_SONG, QWEN_AUDIO_PLUS, SKETCH_TO_PHOTO } from './falModels.ts';

/**
 * The models Lines offers, in the order the picker lists them, each with who runs it:
 * wiro has thousands, and most are not for this. Its settings, values and prices come from
 * wiro (catalog.ts); here is what it does not say. fal's are whole in falModels.ts.
 *
 * To add one of wiro's, read `https://wiro.ai/models/{owner}/{model}/llms-full.txt` first: a field
 * that is a shared setting under another name goes into `concepts`, and one nobody should
 * see into `hide`. How its prompts name what is attached goes into `tags`.
 */

/** A model Lines offers. `provider` says who runs it, and so what else there is to say of it. */
export type CuratedModel = WiroCurated | FalCurated;

/** The ways prompts name an image, a clip and a sound, for the models that share one. */
const NUMBERED: WiroCurated['tags'] = ['Image {n}', 'Video {n}', 'Audio {n}'];
const AT_NUMBERED: WiroCurated['tags'] = ['@Image{n}', '@Video{n}', '@Audio{n}'];
const BRACKETED: WiroCurated['tags'] = ['[Image {n}]', '[Video {n}]', '[Audio {n}]'];
const KLING: WiroCurated['tags'] = ['@image_{n}', '@video_{n}', '@voice_{n}'];

export const CURATED: CuratedModel[] = [
  // --- images
  {
    provider: 'wiro', slug: 'google/nano-banana-3', name: 'Nano Banana 3', maker: 'Google', kind: 'image', photoreal: 2,
    blurb: 'Newest, and edits without losing the rest', seconds: 10,
  },
  FLUX_3_1,
  KREA_3,
  {
    provider: 'wiro', slug: 'openai/gpt-image-2-6-flare', name: 'GPT Image 2.6 Flare', maker: 'OpenAI', kind: 'image',
    blurb: 'Best at text inside images', seconds: 14, placeholder: 'Describe the image, with any text it should show…',
  },
  {
    provider: 'wiro', slug: 'bytedance/seedream-5-5', name: 'Seedream 5.5', maker: 'ByteDance', kind: 'image', photoreal: 1,
    blurb: 'Cheap drafts, natural light', seconds: 15, hide: ['watermark'], markedAlone: true,
  },
  {
    provider: 'wiro', slug: 'bytedance/seedream-5-5-uncensored', name: 'Seedream 5.5 Uncensored', maker: 'ByteDance', kind: 'image', restricted: true,
    blurb: 'Makes a picture, or edits one of yours', seconds: 15, hide: ['watermark'],
  },
  {
    provider: 'wiro', slug: 'bytedance/seedream-5-5-uncensored-advanced', name: 'Seedream 5.5 Uncensored Advanced', maker: 'ByteDance', kind: 'image', restricted: true,
    blurb: 'Edits or combines up to 10 pictures, any size', seconds: 15, hide: ['watermark'],
  },
  FLUX_3_1_FAST,
  MAI_IMAGE_2_7,
  {
    provider: 'wiro', slug: 'black-forest-labs/flux-2-pro', name: 'FLUX.2 Pro', maker: 'Black Forest Labs', kind: 'image',
    blurb: 'Photographic, true to light', seconds: 10,
  },
  {
    provider: 'wiro', slug: 'meta/muse-image-2', name: 'Muse Image 2', maker: 'Meta', kind: 'image',
    blurb: 'Clean lettering, one low price', seconds: 15, tags: AT_NUMBERED,
    concepts: { size: 'aspect' }, hide: ['width', 'height'],
  },
  {
    provider: 'wiro', slug: 'google/nano-banana-2', name: 'Nano Banana 2', maker: 'Google', kind: 'image',
    blurb: 'Fast, takes many references', seconds: 10,
  },
  {
    provider: 'wiro', slug: 'google/nano-banana-pro', name: 'Nano Banana Pro', maker: 'Google', kind: 'image',
    blurb: 'Thinks a picture through first', seconds: 20,
  },
  {
    provider: 'wiro', slug: 'openai/gpt-image-2-6-sunburst', name: 'GPT Image 2.6 Sunburst', maker: 'OpenAI', kind: 'image',
    blurb: 'Finest detail, layouts and type', seconds: 30, placeholder: 'Describe the image, with any text it should show…',
  },
  {
    provider: 'wiro', slug: 'ideogram/v4-6', name: 'Ideogram 4.6', maker: 'Ideogram', kind: 'image',
    blurb: 'Posters, logos and lettering', seconds: 10, placeholder: 'Describe the poster, with the words on it…',
    fixed: { route: 'generate' }, hide: ['imageWeight', 'enableCopyrightDetection'], labels: { size: 'Size', magicPrompt: 'Enhance prompt' },
    initial: { quality: 'medium' },
  },
  {
    provider: 'wiro', slug: 'xai/grok-imagine-image-v2', name: 'Grok Imagine 2', maker: 'xAI', kind: 'image',
    blurb: 'Loose, stylised, wide range of shapes', seconds: 10,
  },
  {
    provider: 'wiro', slug: 'alibaba/wan-2-7-image', name: 'Wan 2.7 Image', maker: 'Alibaba', kind: 'image',
    blurb: 'Flat price, takes many references', seconds: 30, concepts: { size: 'resolution' },
  },
  {
    provider: 'wiro', slug: 'klingai/kling-image-v4-advanced', name: 'Kling Image V4', maker: 'Kling AI', kind: 'image',
    blurb: 'Keeps a face from picture to picture, up to 8K', seconds: 10, tags: KLING,
    fixed: { resultType: 'single' }, hide: ['seriesAmount'],
  },
  {
    provider: 'wiro', slug: 'alibaba/qwen-image-3-0-pro', name: 'Qwen Image 3.0 Pro', maker: 'Alibaba', kind: 'image',
    blurb: 'Dense layouts and small text', seconds: 60, hide: ['n', 'promptExtendMode'],
  },
  {
    provider: 'wiro', slug: 'qwen/qwen-image', editSlug: 'qwen/qwen-image-edit', name: 'Qwen Image', maker: 'Alibaba', kind: 'image',
    blurb: 'Open model, long passages of text', seconds: 20,
  },
  {
    provider: 'wiro', slug: 'pruna/p-image-2', name: 'P-Image 2', maker: 'Pruna', kind: 'image',
    blurb: 'Cheap, and takes many references', seconds: 10,
    hide: ['creativity', 'outputQuality', 'enableSafetyFilter', 'enableCopyrightFilter'],
  },
  {
    provider: 'wiro', slug: 'pruna/p-image', editSlug: 'pruna/p-image-edit', name: 'P-Image', maker: 'Pruna', kind: 'image',
    blurb: 'Lowest price, good for volume', seconds: 4,
  },
  // Nothing to make from words alone: these start from an image.
  SKETCH_TO_PHOTO,
  BLOOM_REALISM,
  {
    provider: 'wiro', slug: 'topaz/image-upscale', name: 'Topaz Upscale', maker: 'Topaz Labs', kind: 'image',
    blurb: 'Makes your image larger and sharper', seconds: 15, promptOptional: true, refLabel: 'Image to upscale',
    placeholder: 'No prompt needed. Add a note if you like…',
    concepts: { upscaleFactor: 'quality' }, labels: { upscaleFactor: 'Scale', upscaleModel: 'Style' },
    hide: ['outputWidth', 'outputHeight', 'cropToFill', 'sharpen', 'fixCompression', 'denoise', 'subjectDetection', 'faceEnhancementStrength', 'faceEnhancementCreativity', 'autoprompt', 'creativity', 'colorPreservation'],
    estimateUsd: 0.25,
  },
  {
    provider: 'wiro', slug: 'ideogram/remove-background', name: 'Remove Background', maker: 'Ideogram', kind: 'image',
    blurb: 'Cuts your subject out, clean edges', seconds: 6, promptOptional: true, refLabel: 'Image to cut out',
    placeholder: 'No prompt needed.',
  },
  // --- video. An `editSlug` here is the maker's reference model: people, places, moves and
  // voices that a prompt names. In the order of the public arenas, the cheapest of the best first.
  {
    provider: 'wiro', slug: 'google/gemini-omni-flash', editSlug: 'google/gemini-omni-flash-r2v', name: 'Gemini Omni Flash', maker: 'Google', kind: 'video', sound: true,
    blurb: 'Quick and cheap for how good it is', seconds: 40, tags: ['reference image {n}', 'the input video'],
    initial: { duration: '5', resolution: '720p' }, labels: { mode: 'Task' }, placeholder: 'Describe the shot, the motion and the sound…',
  },
  {
    provider: 'wiro', slug: 'bytedance/seedance-2-6', editSlug: 'bytedance/seedance-2-6-advanced', name: 'Seedance 2.6', maker: 'ByteDance', kind: 'video', sound: true,
    blurb: 'Several shots in one clip', seconds: 120, tags: BRACKETED, initial: { duration: '5' }, hide: ['watermark'],
  },
  {
    provider: 'wiro', slug: 'meta/muse-video-2', editSlug: 'meta/muse-video-2-advanced', name: 'Muse Video 2', maker: 'Meta', kind: 'video', sound: true,
    blurb: 'Top of the arenas, with its own sound', seconds: 60, tags: AT_NUMBERED, initial: { duration: '5' },
  },
  {
    provider: 'wiro', slug: 'klingai/kling-v4', editSlug: 'klingai/kling-v4-reference', name: 'Kling V4', maker: 'Kling AI', kind: 'video',
    blurb: 'Strong, believable motion', seconds: 200, tags: KLING, taggedFrames: true, initial: { duration: '5' }, hide: ['watermark'],
  },
  {
    provider: 'wiro', slug: 'alibaba/happywan', editSlug: 'alibaba/happywan-r2v', name: 'HappyWan', maker: 'Alibaba', kind: 'video', sound: true,
    blurb: 'Wan 4.0: up to 45 seconds', seconds: 90, tags: NUMBERED, initial: { duration: '5', resolution: '720p' },
  },
  {
    provider: 'wiro', slug: 'klingai/kling-v4-5-preview', name: 'Kling V4.5 Preview', maker: 'Kling AI', kind: 'video',
    blurb: 'Newest, and up to 45 seconds', seconds: 200, tags: KLING, taggedFrames: true, initial: { duration: '5' },
  },
  {
    provider: 'wiro', slug: 'pixverse/v7-0', editSlug: 'pixverse/v7-0-reference', name: 'PixVerse V7', maker: 'PixVerse', kind: 'video', sound: true,
    blurb: 'Up to a minute, shot by shot', seconds: 200, tags: ['@image{n} ', '@video{n} ', '@audio{n} '], initial: { duration: '5', resolution: '720p' },
  },
  {
    provider: 'wiro', slug: 'minimax/h3', editSlug: 'minimax/h3-r2v', name: 'MiniMax H3', maker: 'MiniMax', kind: 'video', sound: true,
    blurb: 'Speech and sound in step with the picture', seconds: 90, tags: NUMBERED,
    limits: { files: 12, clips: 15, sounds: 15, notSoundAlone: true }, initial: { duration: '5' },
  },
  {
    provider: 'wiro', slug: 'alibaba/wan-3-0', editSlug: 'alibaba/wan-3-0-r2v', name: 'Wan 3.0', maker: 'Alibaba', kind: 'video', sound: true,
    blurb: 'Good value, optional sound', seconds: 90, tags: NUMBERED, limits: { clips: 15, sounds: 15 }, initial: { duration: '5', resolution: '720p' },
  },
  {
    provider: 'wiro', slug: 'google/veo3-1-fast', name: 'Veo 3.1 Fast', maker: 'Google', kind: 'video', sound: true,
    blurb: 'Film look, with sound', seconds: 70, placeholder: 'Describe the shot, the motion and the sound…',
  },
  {
    provider: 'wiro', slug: 'bytedance/seedance-2-6-flash', editSlug: 'bytedance/seedance-2-6-flash-advanced', name: 'Seedance 2.6 Flash', maker: 'ByteDance', kind: 'video', sound: true,
    blurb: 'Seedance for less than half the price', seconds: 60, tags: BRACKETED, initial: { duration: '5', resolution: '720p' }, hide: ['watermark'],
  },
  {
    provider: 'wiro', slug: 'klingai/kling-v4-flash', editSlug: 'klingai/kling-v4-flash-reference', name: 'Kling V4 Flash', maker: 'Kling AI', kind: 'video',
    blurb: 'Kling for less, up to 20 seconds', seconds: 120, tags: KLING, taggedFrames: true, limits: { clips: 20 }, initial: { duration: '5' }, hide: ['watermark'],
  },
  {
    provider: 'wiro', slug: 'alibaba/happywan-prime', editSlug: 'alibaba/happywan-prime-r2v', name: 'HappyWan Prime', maker: 'Alibaba', kind: 'video', sound: true,
    blurb: 'Alibaba’s best, up to 45 seconds', seconds: 90, tags: NUMBERED, initial: { duration: '5', resolution: '720p' },
  },
  {
    provider: 'wiro', slug: 'sandai/magi-2', name: 'MAGI-2', maker: 'Sand AI', kind: 'video', sound: true,
    blurb: '1080p with sound at one price a second', seconds: 60, tags: AT_NUMBERED, initial: { duration: '5' },
  },
  {
    provider: 'wiro', slug: 'heygen/video-1', editSlug: 'heygen/video-1-reference', name: 'HeyGen Video 1', maker: 'HeyGen', kind: 'video', sound: true,
    blurb: 'People who talk to the camera', seconds: 200, tags: ['<Picture {n}>', '<Video {n}>', '<Audio {n}>'], initial: { duration: '5', resolution: '768p' },
  },
  {
    provider: 'wiro', slug: 'xai/grok-imagine-video-1-5', editSlug: 'xai/grok-imagine-r2v', name: 'Grok Imagine Video 1.5', maker: 'xAI', kind: 'video', sound: true,
    blurb: 'Quick, and starts from your image', seconds: 40, tags: ['<IMAGE_{n}>'], initial: { duration: '5', resolution: '720p' },
  },
  {
    provider: 'wiro', slug: 'blackforestlabs/flux-3', name: 'FLUX 3', maker: 'Black Forest Labs', kind: 'video', sound: true,
    blurb: 'From one image to another, 5 to 20 seconds', seconds: 90, frames: ['inputImage', 'inputImage'], hide: ['imageFrame', 'safetyTolerance'],
  },
  {
    provider: 'wiro', slug: 'pruna/p-video-2-pro', editSlug: 'pruna/p-video-2-pro-reference', name: 'P-Video 2 Pro', maker: 'Pruna', kind: 'video', sound: true,
    blurb: 'Cheap, good for volume', seconds: 40, tags: NUMBERED, limits: { clips: 15, sounds: 15, notSoundAlone: true }, initial: { duration: '5', mode: 'speed' },
    hide: ['keepAudio'],
  },
  {
    provider: 'wiro', slug: 'runway/gen-4-5', name: 'Gen-4.5', maker: 'Runway', kind: 'video',
    blurb: 'Brings a still to life', seconds: 60,
  },
  // Nothing to make from words: it works on a clip.
  MIRELO_CLIP,
  // --- audio
  MUREKA_SONG,
  MUREKA_INSTRUMENTAL,
  {
    provider: 'wiro', slug: 'ace/music-v1', name: 'ACE Music v1', maker: 'ACE Studio', kind: 'audio', makes: 'music',
    blurb: 'Songs with your lyrics, or an instrumental', seconds: 35, promptField: 'caption',
    // It fits the length to the lyrics unless told: a shared duration has no such Auto.
    concepts: { duration: null }, labels: { duration: 'Length' }, hide: ['instrumental'],
  },
  {
    provider: 'wiro', slug: 'elevenlabs/text-to-music-v2-5', name: 'Text to Music v2.5', maker: 'ElevenLabs', kind: 'audio', makes: 'music',
    blurb: 'Full tracks in any genre', seconds: 30,
  },
  {
    provider: 'wiro', slug: 'google/lyria-4', name: 'Lyria 4', maker: 'Google', kind: 'audio', makes: 'music',
    blurb: 'Whole songs, sung or not. Say how long', seconds: 40, placeholder: 'Describe the song: genre, mood, voice, and how long…',
  },
  {
    provider: 'wiro', slug: 'elevenlabs/eleven-v4', name: 'Eleven V4', maker: 'ElevenLabs', kind: 'audio', makes: 'speech',
    blurb: 'Expressive speech in many languages', seconds: 10, hide: ['applyTextNormalization'],
  },
  QWEN_AUDIO_PLUS,
  MAI_VOICE_2_1,
  {
    provider: 'wiro', slug: 'elevenlabs/eleven-v4-dialogue', name: 'Eleven V4 Dialogue', maker: 'ElevenLabs', kind: 'audio', makes: 'speech',
    blurb: 'A conversation between several voices', seconds: 15, hide: ['applyTextNormalization'],
    dialogue: {
      voices: ['sarah', 'george', 'adam', 'alice', 'bella', 'bill', 'brian', 'callum', 'charlie', 'chris', 'daniel', 'eric', 'harry', 'jessica', 'laura', 'liam', 'lily', 'matilda', 'river', 'roger', 'will'],
      most: 2000,
    },
    placeholder: 'Sarah: [excited] Did you hear the news? George: No, what happened? Each on its own line…',
  },
  {
    provider: 'wiro', slug: 'google/gemini-3-8-flash-tts', name: 'Gemini 3.8 Flash TTS', maker: 'Google', kind: 'audio', makes: 'speech',
    blurb: 'Very cheap, and takes direction in words', seconds: 15, labels: { style: 'Delivery' },
  },
  {
    provider: 'wiro', slug: 'elevenlabs/sound-effects-v3', name: 'Sound Effects v3', maker: 'ElevenLabs', kind: 'audio', makes: 'sound',
    blurb: 'Sound effects from a sentence', seconds: 10,
  },
  MIRELO_SFX,
  {
    provider: 'wiro', slug: 'elevenlabs/eleven-v4-turbo', name: 'Eleven V4 Turbo', maker: 'ElevenLabs', kind: 'audio', makes: 'speech',
    blurb: 'Half the price, a little plainer', seconds: 6, hide: ['applyTextNormalization'],
  },
  {
    provider: 'wiro', slug: 'stabilityai/stable-audio-3-medium', name: 'Stable Audio 3', maker: 'Stability AI', kind: 'audio', makes: 'music',
    blurb: 'Loops and background beds, up to 10 minutes', seconds: 50, initial: { duration: '30' }, hide: ['steps', 'scale'],
  },
];

const RESTRICTED = new Set(CURATED.filter((c) => c.restricted).map((c) => c.slug));

/** Whether a user granted these `restricted` models may use this one. */
export const mayUse = (slug: string, granted: string[]): boolean => !RESTRICTED.has(slug) || granted.includes(slug);
