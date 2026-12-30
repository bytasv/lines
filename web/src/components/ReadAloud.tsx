import { useEffect, useRef, type ReactNode } from 'react';
import { spokenLine } from '@lines/shared';
import type { ConversationUi } from '../store';
import type { TranscriptItem } from '../lib/transcript';
import { conversationLevel } from '../lib/useConversation';
import styles from './ReadAloud.module.css';

/**
 * The speaker on a line being read aloud, in the checklist's icon column (16px,
 * like a step's status icon). Its two sound waves follow the voice itself —
 * the near one with any sound, the far one only with the louder syllables — so
 * the motion is the speech, not a loop beside it.
 */
function Speaker() {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const draw = () => {
      const el = ref.current;
      if (el) {
        const { level, source } = conversationLevel();
        const loud = source === 'agent' ? Math.min(1, level * 1.8) : 0;
        el.style.setProperty('--near', (0.3 + 0.7 * Math.min(1, loud * 1.6)).toFixed(2));
        el.style.setProperty('--far', (0.15 + 0.85 * Math.max(0, loud * 1.6 - 0.6)).toFixed(2));
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <svg
      ref={ref}
      className={styles.speaker}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Being read aloud"
    >
      <path d="M6 15h-2a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h2l3.5 -4.5a.8 .8 0 0 1 1.5 .5v14a.8 .8 0 0 1 -1.5 .5l-3.5 -4.5" />
      <path className={styles.near} d="M15 8a5 5 0 0 1 0 8" />
      <path className={styles.far} d="M17.7 5a9 9 0 0 1 0 14" />
    </svg>
  );
}

/**
 * Conversation mode: a line the agent read aloud, laid out like a checklist
 * row — an icon column, then the text where step labels start — so spoken
 * replies line up with the steps around them. The speaker shows only while the
 * line is playing; the column stays, so nothing moves when it comes and goes.
 */
export function VoiceLine({ reading, children }: { reading: boolean; children: ReactNode }) {
  return (
    <div className={styles.line}>
      <span className={styles.slot}>{reading && <Speaker />}</span>
      <div className={styles.body}>{children}</div>
    </div>
  );
}

/**
 * A checklist step's icon slot while its line is read aloud: the speaker takes
 * the status icon's place, which fades back once it is done.
 */
export function ReadingSlot({ reading, children }: { reading: boolean; children: ReactNode }) {
  return (
    <span className={styles.stepSlot} data-reading={reading || undefined}>
      {children}
      {reading && (
        <span className={styles.stepSpeaker}>
          <Speaker />
        </span>
      )}
    </span>
  );
}

/**
 * Which of this item's text blocks is being read aloud in `sessionId`: an
 * assistant reply's block index (spokenView gives each line read its own
 * block), 0 for a streaming reply that contains it, else -1.
 */
export function readingBlock(c: ConversationUi | null, sessionId: string, item: TranscriptItem): number {
  const piece = c && c.sessionId === sessionId ? c.reading?.piece : undefined;
  if (!piece) return -1;
  if (item.kind === 'assistant') return item.blocks.findIndex((b) => b.type === 'text' && b.text === piece);
  if (item.kind === 'streaming') return item.text.includes(piece) ? 0 : -1;
  if (item.kind === 'quick-turn') return spokenLine(item.quick) === piece ? 0 : -1;
  return -1;
}
