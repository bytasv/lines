import type { ComponentType } from 'react';
import { MachineRail } from '../../web/src/components/MachineRail';
import { withAskState } from '../askState';
import { withSessionStore } from '../decorators';

// The desktop shell's machine rail: the brand mark, one button per paired
// machine (a dot when a session there waits on you), and the machine actions at
// the foot. App.tsx puts it at the left of the navbar, full height, before the
// projects panel; it sizes its own 68px width and fills the height it is given.

/**
 * The rail's column: the window's height, since the rail runs the full height on
 * a desktop. 800px, or the `shellHeight` arg for a taller mock window. An arg,
 * not a parameter: a canvas instance gets args only (see askState.tsx).
 */
const withRailColumn = (Story: ComponentType, context?: { args?: { shellHeight?: number } }) => (
  <div style={{ width: 68, height: context?.args?.shellHeight ?? 800, display: 'flex' }}>
    <Story />
  </div>
);

export default {
  component: MachineRail,
  title: 'Shell/MachineRail',
  argTypes: {
    askState: { control: 'select', options: [undefined, 'pending', 'answered', 'release', 'plan'] },
    shellHeight: { type: 'number' },
  },
  decorators: [withRailColumn, withAskState, withSessionStore],
};

/** The seeded machines: this one linked and healthy, the mini paired. */
export const Machines = {};
/** The real speech-install session (see asks.ts) waiting on its questions, in a 1530px window. */
export const AskPending = { args: { askState: 'pending', shellHeight: 1530 } };
/** The same session after the answers, running again. */
export const AskAnswered = { args: { askState: 'answered', shellHeight: 1530 } };
/** The same session stopped on its release permission. */
export const Release = { args: { askState: 'release', shellHeight: 1100 } };
/** The Q&A design session waiting on its plan. */
export const Plan = { args: { askState: 'plan', shellHeight: 1100 } };
