import { BackgroundTasks } from '../../web/src/components/BackgroundTasks';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withComposerColumn, withSessionStore } from '../decorators';
import { SESSION_TASK_RUNNING, SESSION_TASKS } from '../fixtures';

// The row on its own. In the app it is the first line of the composer's card
// (Composer › Background Tasks) and of the voice dock's.
export default {
  component: BackgroundTasks,
  title: 'Composer/BackgroundTasks',
  argTypes: {
    session: { type: 'object' },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: {
    session: SESSION_TASKS,
  },
  decorators: [withComposerColumn, withSessionStore, withAskSurface()],
};

export const Several = {};
export const Open = { args: { press: ['background tasks'] } };
export const One = { args: { session: SESSION_TASK_RUNNING } };
/** Nothing in the transcript about them yet: kinds only, no times. */
export const StartNotLoaded = {
  args: { session: { ...SESSION_TASKS, id: 'kubi-session-tasks-unloaded' }, press: ['background tasks'] },
};
