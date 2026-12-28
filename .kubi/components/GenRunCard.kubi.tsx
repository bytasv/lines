import { GenRunCard } from '../../web/src/components/gen/GenRunCard';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { SESSION_IDLE } from '../fixtures';
import { genDraft, genRun, GEN_RUNNING } from '../gen';

const FLUX = 'black-forest-labs/flux-2-pro';
const hero = genDraft(FLUX, { prompt: 'The Lines app on a desk, soft morning light, clear space on the left for the headline', folder: 'hero', values: { aspect: '16:9', count: '2' } });
const STATES = {
  running: GEN_RUNNING.run,
  pictures: genRun('job-hero', hero, { state: 'succeeded', assets: ['hero-1', 'hero-2'] }).run,
  picture: genRun('job-one', { ...hero, values: { ...hero.values, count: '1' } }, { state: 'succeeded', assets: ['hero-2'] }).run,
  clip: genRun('job-clip', genDraft('google/veo3-1-fast', { prompt: 'The car drives towards us, dust lifting behind it', folder: 'q1' }), { state: 'succeeded', assets: ['road-clip'] }).run,
  sound: genRun('job-read', genDraft('elevenlabs/eleven-v4', { prompt: 'Lines turns your workflows into a conversation.', folder: 'ads' }), { state: 'succeeded', assets: ['read'] }).run,
  blocked: genRun('job-blocked', hero, { state: 'failed', safety: true }, 'user').run,
  cancelled: genRun('job-cancelled', hero, { state: 'canceled' }).run,
};

/** One generation in the transcript, from Generate to its result. */
const GenRunStory = ({ state = 'pictures' }: { state?: keyof typeof STATES }) => <GenRunCard sessionId={SESSION_IDLE.id} run={STATES[state]} />;

export default {
  component: GenRunCard,
  render: (args: Parameters<typeof GenRunStory>[0]) => <GenRunStory {...args} />,
  title: 'Gen AI/GenRunCard',
  argTypes: { state: { type: 'enum', options: Object.keys(STATES) }, ...ASK_SURFACE_ARG_TYPES },
  args: { state: 'pictures' },
  decorators: [withSessionStore, withAskSurface(16)],
};

export const Running = { args: { state: 'running' } };
export const Pictures = {};
export const OnePicture = { args: { state: 'picture' } };
export const Clip = { args: { state: 'clip' } };
export const Sound = { args: { state: 'sound' } };
export const Blocked = { args: { state: 'blocked' } };
export const Cancelled = { args: { state: 'cancelled' } };
