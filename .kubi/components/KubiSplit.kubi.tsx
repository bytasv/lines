import { useEffect, useId, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Divider, Text } from '@mantine/core';
import { IconFolder, IconShare } from '@tabler/icons-react';
import { Composer } from '../../web/src/components/Composer';
import { KubiSplit } from '../../web/src/components/KubiPane';
import { Transcript } from '../../web/src/components/Transcript';
import { publishKubiDesign, useKubiHost } from '../../web/src/lib/kubiHosts';
import { useStore } from '../../web/src/store';
import { withSessionStore } from '../decorators';
import { DesignCanvas, useFixtureDesign } from '../designPane';
import { CONVERSATION_EVENTS, SESSION_IDLE } from '../fixtures';

// The session card with its Design pane open: one header row, then the chat, the
// edge between them and the canvas. SessionView passes in its own header parts
// and the conversation; Kubi's frame is drawn over the pane by KubiHosts, so a
// picture of a document stands in for it here.

/** Args, not parameters: a canvas instance gets args only (see askState.tsx). */
interface Args {
  /** The chat hidden, as its edge leaves it (the rail's tab brings it back in the app). */
  chatHidden?: boolean;
  paneWidth?: number;
  paneHeight?: number;
}

function DesignCard({ chatHidden, paneWidth = 1192, paneHeight = 738 }: Args) {
  // The pane's state is kept per session id, so every instance needs its own.
  const id = `${SESSION_IDLE.id}-design-${useId()}`;
  const session = useMemo(() => ({ ...SESSION_IDLE, id }), [id]);
  const design = useFixtureDesign(id);
  const slot = useKubiHost(id)?.slot ?? null;
  useLayoutEffect(() => {
    if (slot) publishKubiDesign(id, design);
  }, [id, design, slot]);

  useEffect(() => {
    useStore.getState().setChatHidden(id, !!chatHidden);
    return () => useStore.getState().setChatHidden(id, false);
  }, [id, chatHidden]);

  return (
    <div
      style={{
        position: 'relative',
        width: paneWidth,
        height: paneHeight,
        overflow: 'hidden',
        borderRadius: '0 12px 12px 12px',
        background: 'var(--lines-card)',
      }}
    >
      <KubiSplit
        session={session}
        origin="https://kubi.design"
        headerLeft={
          <>
            <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Copy working directory">
              <IconFolder size={13} />
            </ActionIcon>
            <Text fw={600} size="sm" truncate style={{ minWidth: 0 }}>
              {SESSION_IDLE.name}
            </Text>
          </>
        }
        headerActions={
          <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Share this session">
            <IconShare size={14} />
          </ActionIcon>
        }
        conversation={
          <>
            <Divider />
            <Transcript sessionId={SESSION_IDLE.id} events={CONVERSATION_EVENTS} />
            <Composer session={SESSION_IDLE} />
          </>
        }
        onClose={() => {}}
      />
      {slot && createPortal(<DesignCanvas />, slot)}
    </div>
  );
}

export default {
  component: KubiSplit,
  render: (args: Args) => <DesignCard {...args} />,
  title: 'Design/KubiSplit',
  argTypes: {
    chatHidden: { type: 'boolean' },
    paneWidth: { type: 'number' },
    paneHeight: { type: 'number' },
  },
  decorators: [withSessionStore],
};

export const ChatOpen = {};
export const ChatHidden = { args: { chatHidden: true } };
