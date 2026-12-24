import { DesignToggle } from '../../web/src/components/KubiPane';

// The session header's Design button: opens the pane, and closes it while open.
export default {
  component: DesignToggle,
  title: 'Design/DesignToggle',
  argTypes: {
    open: { type: 'boolean' },
    closing: { type: 'boolean' },
    onClick: { action: 'clicked' },
  },
  args: { open: true },
};

export const Open = {};
export const Closed = { args: { open: false } };
export const Closing = { args: { open: true, closing: true } };
