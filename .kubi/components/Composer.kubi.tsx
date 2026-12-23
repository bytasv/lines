import { useSyncExternalStore, type ComponentType } from 'react';
import type { SessionMeta } from '@lines/shared';
import { Composer } from '../../web/src/components/Composer';
import { useStore } from '../../web/src/store';
import { ASK_ANSWERED_SESSION, ASK_PENDING_SESSION } from '../asks';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withComposerRoot, withSessionStore } from '../decorators';
import { Dictating } from '../mocks/useVoiceDictation';
import {
  SESSION_CODEX,
  SESSION_EMPTY,
  SESSION_IDLE,
  SESSION_RUNNING,
  SESSION_TASK_RUNNING,
  SESSION_TASKS,
  SESSION_WAITING,
} from '../fixtures';

/**
 * In the app the composer's session comes from the store, which the bridge
 * updates when a picker is used. Here it is a prop, so read the store's copy
 * when there is one: a model, effort or mode picked (mocks/ws) then shows.
 */
function ComposerFromStore({ session }: { session: SessionMeta }) {
  // The real store, under any scenario override (mocks/store): where mocks/ws writes.
  const stored = useSyncExternalStore(useStore.subscribe, () => useStore.getState().sessions[session.id]);
  return <Composer session={stored ? { ...session, ...stored } : session} />;
}

/** The `dictating` arg: a recording under way (mocks/useVoiceDictation). An arg, not a parameter: a canvas instance gets args only. */
const withDictation = (Story: ComponentType, context?: { args?: { dictating?: boolean } }) =>
  context?.args?.dictating ? (
    <Dictating>
      <Story />
    </Dictating>
  ) : (
    <Story />
  );

export default {
  component: Composer,
  render: (args: { session: SessionMeta }) => <ComposerFromStore {...args} />,
  title: 'Composer/Composer',
  argTypes: {
    session: { type: 'object' },
    composerColumn: { control: 'select', options: [undefined, 'session'] },
    dictating: { type: 'boolean' },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: {
    session: SESSION_IDLE,
  },
  decorators: [withDictation, withComposerRoot, withSessionStore, withAskSurface()],
};

export const Idle = {};
export const Running = { args: { session: SESSION_RUNNING } };
export const WaitingPermission = { args: { session: SESSION_WAITING } };
export const NewSession = { args: { session: SESSION_EMPTY } };
export const Codex = { args: { session: SESSION_CODEX } };
// The real speech-install session (see asks.ts): waiting on its two questions, then running again.
// Laid out as SessionView lays it out (the `composerColumn` arg), so it lines up with the
// Transcript stories beside it, on the canvas too.
export const AskPending = { args: { session: ASK_PENDING_SESSION, composerColumn: 'session' } };
export const AskAnswered = { args: { session: ASK_ANSWERED_SESSION, composerColumn: 'session' } };
/** Work still running after its turn: the card's top row. `press` opens the list. */
export const BackgroundTasks = { args: { session: SESSION_TASKS } };
export const BackgroundTasksOpen = { args: { session: SESSION_TASKS, press: ['background tasks'] } };
/** One task is the row itself; the ring is the turn's, and so is the round Stop. */
export const BackgroundTaskRunning = { args: { session: SESSION_TASK_RUNNING } };
export const Recording = { args: { dictating: true } };
export const RecordingWithTasks = { args: { session: SESSION_TASKS, dictating: true } };
