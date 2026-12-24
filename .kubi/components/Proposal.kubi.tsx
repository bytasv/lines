import type { ReactNode } from 'react';
import { HtmlFrame } from '../../web/src/components/HtmlFrame';
import { withSessionStore } from '../decorators';

// The design proposals on this machine, one at a time. They live in
// .kubi/proposals, which git ignores, and are registered in its index.tsx; this
// is the only tracked file that may import them (.ai/CONVENTIONS.md).
//
// `require`, because a missing module fails the build of an `import` but not of a
// `require` in a `try`: a fresh clone has no proposals and still builds.
//
// A definition has to name one of the app's own components, and Kubi tells islands
// apart by it, so it must be one no other definition names or named before: this
// one names HtmlFrame and never draws it.

type Draw = (props: Record<string, unknown>) => ReactNode;

interface Args {
  /** A name in .kubi/proposals/index.tsx, e.g. 'phone/session'. */
  proposal?: string;
  /** Props for that proposal, over its own. */
  props?: Record<string, unknown>;
  scheme?: 'light';
}

let local: Record<string, Draw> = {};
let problem = '';
try {
  local = require('../proposals').proposals;
} catch (error) {
  // No such folder is fine; proposals that are there but break while loading say why.
  const message = String(error);
  if (!/Dynamic require/.test(message)) problem = message;
}
const names = Object.keys(local);

function Proposal({ proposal = names[0], props }: Args) {
  const Drawn = proposal === undefined ? undefined : local[proposal];
  if (Drawn) return <Drawn key={proposal} {...props} />;
  return (
    <p style={{ margin: 0, padding: 16, fontSize: 14 }}>
      {problem
        ? `The local proposals did not load. ${problem}`
        : names.length
          ? `No local proposal is called "${proposal}".`
          : 'No local proposals. They live in .kubi/proposals, which is not in git.'}
    </p>
  );
}

export default {
  component: HtmlFrame,
  render: (args: Args) => <Proposal {...args} />,
  name: 'Proposal',
  title: 'Proposals/Proposal',
  description:
    'Design proposals kept on this machine only. `proposal` picks one; the list here can be cut short, .kubi/proposals/index.tsx has every name. `props` is an object passed on to it, `scheme: "light"` draws it in the light theme.',
  argTypes: {
    proposal: { control: 'select', options: names },
    props: { type: 'object' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { proposal: names[0], props: {} },
  decorators: [withSessionStore],
};

export const Local = {};
