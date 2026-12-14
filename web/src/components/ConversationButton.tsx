import type { CSSProperties } from 'react';
import { ActionIcon, Tooltip, UnstyledButton } from '@mantine/core';
import { enterConversation, useConversationBlock } from '../lib/useConversation';
import { useStore } from '../store';
import styles from './ConversationButton.module.css';

/** The bars' heights at rest (of the icon's size): a still waveform. */
const BAR_REST = [0.35, 0.7, 1, 0.6, 0.3];
/** Where each bar starts in its ripple, so they never rise together. */
const BAR_PHASE = [-0.1, -0.55, -0.3, -0.75, -0.2];

/**
 * The conversation dock's voice bars, still: the mode's icon. On hover (or
 * keyboard focus) they ripple and take the agent's voice colour, a preview of
 * what the dock does while someone talks.
 */
function VoiceBarsIcon({ size }: { size: number }) {
  return (
    <span className={styles.bars} style={{ width: size, height: size }} aria-hidden>
      {BAR_REST.map((rest, i) => (
        <span key={i} className={styles.bar} style={{ '--rest': rest, animationDelay: `${BAR_PHASE[i]}s` } as CSSProperties} />
      ))}
    </span>
  );
}

/**
 * Turns conversation mode on: talk, and hear the answers. Just before the mic,
 * and shown only when the session's machine can transcribe your language — the
 * mode is nothing without it. The click itself is what may open the mic and
 * unlock audio, so it calls straight into the engine.
 */
export function ConversationButton({
  sessionId,
  className,
  iconSize = 16,
  phone,
}: {
  sessionId: string;
  className?: string;
  iconSize?: number;
  phone?: boolean;
}) {
  const block = useConversationBlock(sessionId);
  const active = useStore((s) => s.conversation !== null);
  if (block || active) return null;
  const label = 'Conversation mode: talk, and hear the answers';
  return (
    <Tooltip label={label} withArrow multiline maw={260}>
      {phone ? (
        <ActionIcon variant="subtle" className={styles.button} aria-label={label} onClick={enterConversation}>
          <VoiceBarsIcon size={iconSize} />
        </ActionIcon>
      ) : (
        <UnstyledButton
          className={className ? `${className} ${styles.button}` : styles.button}
          aria-label={label}
          onClick={enterConversation}
        >
          <VoiceBarsIcon size={iconSize} />
        </UnstyledButton>
      )}
    </Tooltip>
  );
}
