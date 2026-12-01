import { useSyncExternalStore } from 'react';
import type { SessionMeta } from '@lines/shared';
import { Composer } from '../../web/src/components/Composer';
import { useStore } from '../../web/src/store';
import { withComposerRoot, withSessionStore } from '../decorators';
import {
  SESSION_CODEX,
  SESSION_EMPTY,
  SESSION_IDLE,
  SESSION_RUNNING,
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

export default {
  component: Composer,
  render: (args: { session: SessionMeta }) => <ComposerFromStore {...args} />,
  title: 'Composer/Composer',
  argTypes: {
    session: { type: 'object' },
  },
  args: {
    session: SESSION_IDLE,
  },
  decorators: [withComposerRoot, withSessionStore],
};

export const Idle = {};
export const Running = { args: { session: SESSION_RUNNING } };
export const WaitingPermission = { args: { session: SESSION_WAITING } };
export const NewSession = { args: { session: SESSION_EMPTY } };
export const Codex = { args: { session: SESSION_CODEX } };
