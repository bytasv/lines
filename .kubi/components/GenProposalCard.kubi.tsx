import { GEN_PROPOSE_TOOL, type PermissionRequestData } from '@lines/shared';
import { GenProposalCard } from '../../web/src/components/gen/GenProposalCard';
import { ASK_SURFACE_ARG_TYPES, withAskSurface } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { SESSION_WAITING } from '../fixtures';
import { genDraft } from '../gen';

const draft = genDraft('black-forest-labs/flux-2-pro', { prompt: 'The Lines app on a desk, soft morning light. 35mm photograph, shallow depth of field, clear space on the left for the headline', folder: 'hero', values: { aspect: '16:9', count: '2' } });
const request = (requestId: string): PermissionRequestData => ({
  requestId,
  toolName: GEN_PROPOSE_TOOL,
  input: {
    ...draft,
    alternatives: ['google/nano-banana-2', 'openai/gpt-image-2-6-flare'],
    summary: { title: 'Two pictures', estimateUsd: 0.06, model: 'FLUX.2 Pro' },
  },
});

/** The agent's card: the Gen AI card filled in, waiting for a yes; or how it was answered. */
function GenProposalStory({ answered, phone }: { answered?: 'dismissed' | 'question'; phone?: boolean }) {
  const data = request(`perm_fx_gen_${answered ?? 'open'}`);
  if (!answered) return <GenProposalCard sessionId={SESSION_WAITING.id} data={data} docked={phone ? { more: 0 } : undefined} />;
  return (
    <GenProposalCard
      sessionId={SESSION_WAITING.id}
      data={{ ...data, resolvedBy: 'user', ...(answered === 'question' ? { denyMessage: 'Why FLUX.2 Pro for this?' } : {}) }}
      resolution="deny"
      resolvedTs={Date.UTC(2026, 11, 27, 12, 4)}
    />
  );
}

export default {
  component: GenProposalCard,
  render: (args: Parameters<typeof GenProposalStory>[0]) => <GenProposalStory {...args} />,
  title: 'Gen AI/GenProposalCard',
  argTypes: { answered: { type: 'enum', options: ['dismissed', 'question'] }, ...ASK_SURFACE_ARG_TYPES },
  args: {},
  decorators: [withSessionStore, withAskSurface(16)],
};

export const Offered = {};
export const Dismissed = { args: { answered: 'dismissed' } };
export const AnsweredWithAQuestion = { args: { answered: 'question' } };
export const OnAPhone = { args: { phone: true } };
