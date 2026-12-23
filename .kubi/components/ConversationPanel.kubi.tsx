import type { ComponentType } from 'react';
import { ConversationPanel } from '../../web/src/components/ConversationPanel';
import type { ConversationAsk } from '../../web/src/lib/conversationAsk';
import type { ConversationUi } from '../../web/src/store';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withComposerRoot, withSessionStore } from '../decorators';
import { StoreOverrides } from '../mocks/store';
import { SESSION_TASKS, SESSION_WAITING } from '../fixtures';

const QUESTION: ConversationAsk = {
  kind: 'question',
  requestId: 'perm_fx_question',
  input: {},
  questions: [
    {
      header: 'Backoff cap',
      question: 'How long should the reconnect delay be allowed to grow?',
      multiSelect: false,
      options: [
        { label: '30 seconds', description: 'Recovers quickly after a laptop wakes' },
        { label: '60 seconds', description: 'What it does today' },
        { label: '5 minutes', description: 'Gentlest on the relay during an outage' },
      ],
    },
    {
      header: 'Scope',
      question: 'Which close codes should reset the attempt counter?',
      multiSelect: true,
      options: [{ label: '1000 normal' }, { label: '1001 going away' }, { label: '1008 policy violation' }],
    },
  ],
};

const PERMISSION: ConversationAsk = {
  kind: 'permission',
  requestId: 'perm_fx_migrate',
  title: 'Run a command',
  detail: 'npx prisma migrate deploy',
};

const PLAN: ConversationAsk = { kind: 'plan', requestId: 'perm_fx_plan', headline: 'Cap relay reconnect backoff' };

/** The voice loop as the store holds it, waiting on `ask` (or on nothing). */
function dock(ask: ConversationAsk | null, askIndex = 0): { conversation: ConversationUi } {
  return {
    conversation: {
      sessionId: SESSION_WAITING.id,
      since: 0,
      phase: 'thinking',
      caption: '',
      source: null,
      muted: false,
      browserVoice: false,
      reading: null,
      ask,
      askIndex,
      canAnswer: true,
      error: null,
    },
  };
}

type DockAsk = 'question' | 'multiSelect' | 'permission' | 'plan';

const DOCKS: Record<DockAsk, { conversation: ConversationUi }> = {
  question: dock(QUESTION),
  multiSelect: dock(QUESTION, 1),
  permission: dock(PERMISSION),
  plan: dock(PLAN),
};

/**
 * The dock reads the voice loop's state from the app store, patched for this
 * instance only (mocks/store) so docks can sit side by side. By the `ask` arg,
 * not a parameter: a canvas instance gets args only (see askState.tsx). No arg
 * is the bare voice bar.
 */
const IDLE = dock(null);
const withDock = (Story: ComponentType, context?: { args?: { ask?: DockAsk } }) => {
  const ask = context?.args?.ask;
  return (
    <StoreOverrides value={ask ? DOCKS[ask] : IDLE}>
      <Story />
    </StoreOverrides>
  );
};

export default {
  component: ConversationPanel,
  title: 'Composer/ConversationPanel',
  argTypes: {
    session: { type: 'object' },
    // A plain string, not a select: a select's first option would become every instance's default.
    ask: { type: 'string', description: "'question' | 'multiSelect' | 'permission' | 'plan'; none is the bare bar" },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: {
    session: SESSION_WAITING,
  },
  decorators: [withDock, withComposerRoot, withSessionStore, withAskSurface()],
};

export const Question = { args: { ask: 'question' } };
export const MultiSelectQuestion = { args: { ask: 'multiSelect' } };
export const Permission = { args: { ask: 'permission' } };
export const Plan = { args: { ask: 'plan' } };
export const Idle = {};
export const BackgroundTasks = { args: { session: SESSION_TASKS } };
