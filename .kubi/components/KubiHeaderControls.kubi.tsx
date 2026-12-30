import { useEffect, useId, useRef } from 'react';
import type { KubiRunnerStatus } from '@lines/shared';
import { DesignToggle, KubiHeaderControls, type KubiDesign } from '../../web/src/components/KubiPane';
import pane from '../../web/src/components/KubiPane.module.css';
import { withSessionStore } from '../decorators';
import { useFixtureDesign } from '../designPane';

// The Design pane's row over the canvas: the Design switch (KubiSplit puts it
// there), one short line only when there is something to say, Preview, and the ⋮
// menu with everything else. It fills the width it is given.

/** Args, not parameters: a canvas instance gets args only (see askState.tsx). */
interface Args {
  /** What the document says instead of "all is well". */
  over?: Partial<KubiDesign>;
  runner?: Partial<KubiRunnerStatus>;
  /** Open the ⋮ menu. */
  menu?: boolean;
}

function Row({ over, runner, menu }: Args) {
  const design = useFixtureDesign(`kubi-header-${useId()}`, over, runner);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const button = root.current?.querySelector<HTMLElement>('[data-testid="kubi-menu"]');
    if (button?.getAttribute('aria-expanded') !== 'true') button?.click();
  }, [menu]);
  return (
    <div ref={root} className={pane.controls}>
      <span className={pane.switch}>
        <DesignToggle open onClick={() => {}} />
      </span>
      <KubiHeaderControls design={design} />
    </div>
  );
}

export default {
  component: KubiHeaderControls,
  render: (args: Args) => <Row {...args} />,
  title: 'Design/KubiHeaderControls',
  argTypes: {
    over: { type: 'object' },
    runner: { type: 'object' },
    menu: { type: 'boolean' },
  },
  decorators: [withSessionStore],
};

export const AllGood = {};
export const Drawing = { args: { over: { activity: 'Drawing “Pair a machine”…' } } };
export const NotSaved = { args: { over: { saveState: 'error' } } };
export const SignedOut = { args: { over: { problem: 'signedOut', ready: false, saveState: null } } };
export const MenuOpen = { args: { menu: true } };
export const LiveComponentsElsewhere = {
  args: {
    menu: true,
    over: { elsewhere: true, editorRunner: { linked: true, online: true, serving: false, trusted: true, components: 72, elsewhere: true } },
  },
};
export const LiveComponentsStopped = {
  args: {
    menu: true,
    over: { editorRunner: null, liveComponents: null },
    runner: {
      state: 'failed',
      message: 'kubi-connect stopped: port 4417 is in use.',
      log: ['kubi-connect starting', 'Error: listen EADDRINUSE: address already in use 127.0.0.1:4417'],
    },
  },
};
