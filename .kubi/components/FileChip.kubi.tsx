import { FileChip, SettledReply } from '../../web/src/components/FileChip';
import { withSessionStore } from '../decorators';

export default {
  component: FileChip,
  title: 'Transcript/FileChip',
  argTypes: {
    file: { type: 'string' },
    children: { type: 'string' },
  },
  // The files under /kubi-files are the canvas's own (mocks/ws).
  args: { file: '/kubi-files/sunset.png', children: 'the new hero' },
  decorators: [
    withSessionStore,
    (Story: React.ComponentType) => (
      <SettledReply value="kubi">
        <div className="md-body" style={{ maxWidth: 720, fontSize: 14 }}>
          Drawn again: <Story /> is the one to look at.
        </div>
      </SettledReply>
    ),
  ],
};

export const Picture = {};
export const Clip = { args: { file: '/kubi-files/cut.mp4', children: 'cut.mp4' } };
export const Sound = { args: { file: '/kubi-files/voice.wav', children: 'the voice' } };
export const Code = { args: { file: '/kubi-files/mix.sh:3', children: '/kubi-files/mix.sh:3' } };
export const Folder = { args: { file: '/kubi-files/', children: 'everything' } };
export const Missing = { args: { file: '/kubi-files/old.png', children: 'the first try' } };
