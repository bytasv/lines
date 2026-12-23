import { QuestionPrompt } from '../../web/src/components/QuestionPrompt';
import { QUESTION_CASES, askProps, withAskCase, type AskCase } from '../askCases';
import { ASK_SURFACE_ARG_TYPES, withAskSurface, type AskSurfaceArgs } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { SESSION_WAITING } from '../fixtures';

const question = {
  requestId: 'perm_fx_question',
  toolName: 'AskUserQuestion',
  input: {
    questions: [
      {
        header: 'Backoff cap',
        question: 'How long should the reconnect delay be allowed to grow?',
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
        options: [
          { label: '1000 normal' },
          { label: '1001 going away' },
          { label: '1008 policy violation' },
        ],
      },
    ],
  },
};

const CASES: Record<string, AskCase> = QUESTION_CASES;
type Props = React.ComponentProps<typeof QuestionPrompt>;

export default {
  component: QuestionPrompt,
  // `ask` names a state in askCases.tsx; without one the props below stand as they are.
  render: ({ ask, ...props }: Props & AskSurfaceArgs & { ask?: string }) => (
    <QuestionPrompt {...props} {...(ask && CASES[ask] ? askProps(CASES[ask]) : {})} />
  ),
  title: 'Transcript/QuestionPrompt',
  argTypes: {
    sessionId: { type: 'string' },
    data: { type: 'object' },
    resolution: { control: 'select', options: [undefined, 'allow', 'deny', 'expired'] },
    ask: { type: 'string', description: `A state from askCases.tsx: ${Object.keys(CASES).join(', ')}` },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: {
    sessionId: SESSION_WAITING.id,
    data: question,
  },
  decorators: [
    withSessionStore,
    (Story: React.ComponentType, context?: { args?: { ask?: string } }) => (
      <div style={{ maxWidth: context?.args?.ask ? undefined : 720 }}><Story /></div>
    ),
    withAskCase(CASES),
    withAskSurface(16),
  ],
};

export const Pending = {};
export const Answered = {
  args: {
    resolution: 'allow',
    data: {
      ...question,
      answers: {
        'How long should the reconnect delay be allowed to grow?': '30 seconds',
        'Which close codes should reset the attempt counter?': '1000 normal, 1001 going away',
      },
    },
  },
};
export const Expired = { args: { resolution: 'expired' } };

// The states of the real card, one word each (askCases.tsx). `phone: true` and `scheme: 'light'` go
// with any of them.
export const OneQuestion = { args: { ask: 'one' } };
export const ThreeQuestions = { args: { ask: 'three' } };
export const MultipleChoice = { args: { ask: 'multi' } };
export const TypingAnAnswer = { args: { ask: 'typing' } };
export const Guest = { args: { ask: 'guest' } };
export const LogThree = { args: { ask: 'answered' } };
export const LogOpened = { args: { ask: 'answeredOne', press: ['The model download fix'] } };
export const LogByVoice = { args: { ask: 'byVoice' } };
export const LogBySomeone = { args: { ask: 'bySomeone' } };
export const LogSkipped = { args: { ask: 'skipped' } };
export const LogExpired = { args: { ask: 'expired' } };

// "Design it in Kubi first?", which draws as a card of its own.
export const KubiChoice = { args: { ask: 'kubi' } };
export const KubiPicked = { args: { ask: 'kubiPicked' } };
export const KubiOneDesign = { args: { ask: 'kubiOne' } };
export const KubiDesigned = { args: { ask: 'kubiDesigned' } };
export const KubiSkipped = { args: { ask: 'kubiSkipped' } };
export const KubiGuest = { args: { ask: 'kubiGuest' } };
