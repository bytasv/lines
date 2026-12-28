import { SettledReply } from '../../web/src/components/FileChip';
import { FileStrip } from '../../web/src/components/FileStrip';
import { withSessionStore } from '../decorators';

export default {
  component: FileStrip,
  title: 'Transcript/FileStrip',
  argTypes: { files: { type: 'object' } },
  // The files under /kubi-files are the canvas's own (mocks/ws).
  args: { files: ['/kubi-files/cut.mp4', '/kubi-files/sunset.png', '/kubi-files/morning.png', '/kubi-files/voice.wav'] },
  decorators: [
    withSessionStore,
    (Story: React.ComponentType) => (
      <SettledReply value="kubi">
        <div className="md-body" style={{ maxWidth: 720, fontSize: 14 }}>
          <Story />
        </div>
      </SettledReply>
    ),
  ],
};

export const FourFiles = {};
export const OneFile = { args: { files: ['/kubi-files/sunset.png'] } };
/** The missing one leaves it. */
export const OneMissing = { args: { files: ['/kubi-files/sunset.png', '/kubi-files/old.png', '/kubi-files/morning.png'] } };
