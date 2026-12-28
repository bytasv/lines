import type { SessionMeta } from '@lines/shared';
import { Composer } from '../../web/src/components/Composer';
import { GenComposer } from '../../web/src/components/gen/GenComposer';
import { composerKey, holdDraft, setComposerTab } from '../../web/src/lib/gen';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withComposerRoot, withSessionStore } from '../decorators';
import { SESSION_IDLE } from '../fixtures';
import { genDraft, GEN_MODELS, refTo } from '../gen';

const PROMPTS = { image: 'The Lines app on a desk, soft morning light', video: 'Slow dolly-in on the desk as the screen lights up', audio: 'Lines turns your workflows into a conversation.' };

/**
 * The composer with its Chat / Gen AI tabs, as a user with Gen AI has it. `model` is the
 * draft's, `image` attaches a picture to change or work from. One draft per model and
 * image, so several can stand side by side.
 */
function GenComposerStory({ model = 'black-forest-labs/flux-2-pro', image, tab = 'gen' }: { model?: string; image?: boolean; tab?: 'chat' | 'gen' }) {
  const m = GEN_MODELS.find((x) => x.slug === model) ?? GEN_MODELS[0];
  const session: SessionMeta = { ...SESSION_IDLE, id: `${SESSION_IDLE.id}-gen-${m.slug}-${image ? 'image' : 'text'}-${tab}` };
  // Seeded once, before the first paint: the draft is then the story's own to edit.
  if (!seeded.has(session.id)) {
    seeded.add(session.id);
    holdDraft(composerKey(session.id), {
      draft: genDraft(m.slug, { prompt: image ? 'Make it evening, with only the screen lighting the desk' : PROMPTS[m.kind], folder: 'hero', refs: image ? [refTo('hero-1')] : [] }),
      ratioPicked: false,
    });
    setComposerTab(session.id, tab);
  }
  return <Composer session={session} />;
}
const seeded = new Set<string>();

export default {
  component: GenComposer,
  render: (args: Parameters<typeof GenComposerStory>[0]) => <GenComposerStory {...args} />,
  title: 'Gen AI/GenComposer',
  argTypes: {
    model: { type: 'enum', options: GEN_MODELS.map((m) => m.slug) },
    image: { type: 'boolean' },
    tab: { type: 'enum', options: ['chat', 'gen'] },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: { model: 'black-forest-labs/flux-2-pro' },
  decorators: [withComposerRoot, withSessionStore, withAskSurface()],
};

export const Picture = {};
export const FromAPicture = { args: { model: 'google/nano-banana-2', image: true } };
export const Clip = { args: { model: 'google/veo3-1-fast' } };
export const Speech = { args: { model: 'elevenlabs/eleven-v4' } };
export const NeedsAnImage = { args: { model: 'topaz/image-upscale' } };
export const ChatTab = { args: { tab: 'chat' } };
export const OnAPhone = { args: { phone: true } };
