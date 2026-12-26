import type { ComponentType } from 'react';
import { MachineRail } from '../../web/src/components/MachineRail';
import { RailTab } from '../../web/src/components/RailTab';
import { withAskState } from '../askState';
import { withSessionStore } from '../decorators';
import {
  DEVICE_ID,
  DEVICE_MINI,
  FIXTURE_DEVICES,
  MACHINE_SLICE,
  SESSION_OTHER_PROJECT,
  SESSION_RUNNING,
  SESSION_WAITING,
} from '../fixtures';
import { StoreOverrides, useStore } from '../mocks/store';

// The desktop shell's machine rail: the brand mark, which opens the inbox, one
// button per paired machine (a count when sessions there wait on you), and the
// machine actions at the foot. App.tsx puts it at the left of the navbar, full
// height, before the projects panel; it sizes its own 68px width and fills the
// height it is given.

/**
 * The rail's column: the window's height, since the rail runs the full height on
 * a desktop. 800px, or the `shellHeight` arg for a taller mock window. An arg,
 * not a parameter: a canvas instance gets args only (see askState.tsx).
 */
const withRailColumn = (Story: ComponentType, context?: { args?: { shellHeight?: number; marks?: boolean } }) => (
  <div style={{ position: 'relative', width: 68, height: context?.args?.shellHeight ?? 800, display: 'flex' }}>
    <Story />
    {context?.args?.marks && <RailTab projects />}
  </div>
);

/**
 * All it can flag at once, with the `marks` arg: sessions waiting on two machines, a third out of
 * reach, no cloud, an allowlist to look at, and Claude at work in a chat hidden behind its tab.
 */
const everyMark = (): Partial<ReturnType<typeof useStore.getState>> => {
  const { sessionMachine } = useStore.getState();
  const shared = FIXTURE_DEVICES[2].id;
  return {
    sessionMachine: { ...sessionMachine, [SESSION_WAITING.id]: DEVICE_MINI, [SESSION_OTHER_PROJECT.id]: DEVICE_MINI },
    machines: {
      [DEVICE_ID]: MACHINE_SLICE,
      [DEVICE_MINI]: { ...MACHINE_SLICE, deviceId: DEVICE_MINI, local: false },
      [shared]: { ...MACHINE_SLICE, deviceId: shared, local: false, machineOffline: true },
    },
    storageStatus: { available: false },
    guardReview: { entries: [], added: [], removed: [], detectedAt: 1 },
    designSession: SESSION_RUNNING.id,
    chatHidden: { [SESSION_RUNNING.id]: true },
  } as unknown as Partial<ReturnType<typeof useStore.getState>>;
};
let marked: ReturnType<typeof everyMark> | undefined;
/** Kept, so an override's identity never changes under a rendered island. */
const withMarks = (Story: ComponentType, context?: { args?: { marks?: boolean } }) =>
  context?.args?.marks ? (
    <StoreOverrides value={(marked ??= everyMark())}>
      <Story />
    </StoreOverrides>
  ) : (
    <Story />
  );

export default {
  component: MachineRail,
  title: 'Shell/MachineRail',
  argTypes: {
    askState: { control: 'select', options: [undefined, 'pending', 'answered', 'release', 'plan'] },
    shellHeight: { type: 'number' },
    marks: { type: 'boolean' },
  },
  decorators: [withRailColumn, withMarks, withAskState, withSessionStore],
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
/** Every mark there is, each on the lower right of its icon. */
export const EveryMark = { args: { marks: true, shellHeight: 680 } };
