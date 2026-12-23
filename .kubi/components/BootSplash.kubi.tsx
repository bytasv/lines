import { ConnectingMachine } from '../../web/src/components/ConnectingMachine';
import { withSessionStore } from '../decorators';
import { SplashPreview, type SplashPreviewProps } from '../proposals/splash/SplashPreview';

// Boot splash proposals (design only, .kubi/proposals/splash): the steps of
// connecting, drawn four ways, each with a player that runs a whole start of the
// app. The splash is markup in web/index.html rather than a component, so this
// definition names ConnectingMachine, the screen that holds it up while a machine
// answers; `render` draws the proposal. Canvas instances go through this default
// render with their args.
export default {
  component: ConnectingMachine,
  render: (args: SplashPreviewProps) => <SplashPreview {...args} />,
  title: 'Proposals/BootSplash',
  description:
    'Boot splash proposals. In Preview, press Play to run a start of the app, pick what happens on the way (slow, offline, switching machines), or click a chapter to stop at one state. "all" plays the four side by side.',
  argTypes: {
    direction: { control: 'select', options: ['checklist', 'segments', 'rolling', 'route', 'all'] },
    scenario: { control: 'select', options: ['normal', 'fast', 'slow', 'offline', 'switch'] },
    still: { control: 'select', options: ['signin', 'machines', 'connect', 'load', 'open', 'slow', 'offline'] },
  },
  args: { direction: 'checklist', scenario: 'normal', still: 'connect' },
  decorators: [withSessionStore],
};

export const Checklist = {};
export const Segments = { args: { direction: 'segments' } };
export const Rolling = { args: { direction: 'rolling' } };
export const Route = { args: { direction: 'route' } };
export const All = { args: { direction: 'all' } };
