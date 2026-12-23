import { DesignEdge } from '../../web/src/components/KubiPane';
import { withSessionStore } from '../decorators';
import { OneHandle, type OneHandleProps } from '../proposals/handle/OneHandle';

// One-handle proposal (design only, .kubi/proposals/handle): a session with
// Design open, where whatever is hidden waits in one handle on the edge.
//
// A definition has to name one of the app's own components, so this one names
// DesignEdge, the chat's edge it would replace; `render` draws the proposal.
// Canvas instances go through this default render with their args.
export default {
  component: DesignEdge,
  render: (args: OneHandleProps) => <OneHandle {...args} />,
  title: 'Proposals/OneHandle',
  description:
    'One handle for the hidden side panels while designing, in nine versions (`handle`). `view: "window"` is a whole window to try them in: click the handle to bring a panel back, a panel’s edge to hide it, or hide both with ⌘\\. `view: "version"` is one version’s card: at rest, with the pointer on it, and when Claude asks. `view: "one-button"` is the rail tab with one panel open, `view: "corner"` its corner close up, measured.',
  argTypes: {
    view: { control: 'select', options: ['window', 'version', 'one-button', 'corner'] },
    handle: { control: 'select', options: ['tab', 'menu', 'edges', 'dashes', 'halves', 'names', 'pill', 'corner', 'rail'] },
    start: { control: 'select', options: ['hidden', 'shown'] },
    claude: { control: 'select', options: ['working', 'asks', 'done'] },
    width: { type: 'number' },
    height: { type: 'number' },
  },
  args: { view: 'window', handle: 'rail', start: 'hidden', claude: 'working' },
  decorators: [withSessionStore],
};

export const BothHidden = {};
export const BothShown = { args: { start: 'shown' } };
export const ClaudeAsks = { args: { claude: 'asks' } };
/** One version's card; `handle` picks which. */
export const Version = { args: { view: 'version', handle: 'tab' } };
