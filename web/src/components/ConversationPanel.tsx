import { useEffect, useRef } from 'react';
import { Tooltip, UnstyledButton } from '@mantine/core';
import { IconMicrophone, IconMicrophoneOff, IconX } from '@tabler/icons-react';
import { isSessionInterruptible, type SessionMeta } from '@lines/shared';
import type { AskQuestion, ConversationAsk } from '../lib/conversationAsk';
import type { ConversationPhase } from '../lib/conversationMachine';
import { kubiChoice } from '../lib/kubiChoice';
import { useIsPhone } from '../lib/layout';
import {
  answerStopDialog,
  conversationLevel,
  exitConversation,
  setConversationMuted,
  stopAgentNow,
  useConversationPanelLifetime,
} from '../lib/useConversation';
import { useCan } from '../lib/can';
import { useStore, type ConversationUi } from '../store';
import { linesActivity } from '../lib/lines';
import { BackgroundTasks } from './BackgroundTasks';
import cs from './Composer.module.css';
import styles from './ConversationPanel.module.css';
import { LinesMark } from './LinesMark';

const voiceLevel = () => conversationLevel().level;

const PHASE_LABEL: Record<ConversationPhase, string> = {
  listening: 'Listening',
  hearing: 'Hearing you',
  transcribing: 'Transcribing…',
  thinking: 'Working…',
  speaking: 'Speaking',
  'confirm-stop': 'Stop the agent?',
};

/** How tall each voice bar may grow, outer to centre to outer. */
const BAR_WEIGHTS = [0.55, 0.8, 1, 0.8, 0.55];
/** Each bar's own wobble speed, so the bars never move in lockstep. */
const BAR_RATES = [5.1, 6.7, 4.3, 7.3, 5.9];

/** An option label as it is said: without its "(Recommended)" aside. */
function said(label: string): string {
  return label.replace(/\s*\([^)]*\)/g, '').trim();
}

/** The question on screen, when the ask is one. */
function questionOf(ask: ConversationAsk | null, index: number): AskQuestion | null {
  return ask?.kind === 'question' ? ask.questions[Math.min(index, ask.questions.length - 1)] : null;
}

/** The words that answer the ask by voice: the bar's caption while the agent waits on one. */
function askHint(ask: ConversationAsk, question: AskQuestion | null, off: boolean): string {
  if (off) return 'Only the host can answer this · what you say goes out as a message';
  if (ask.kind === 'permission') return 'Say “yes” or “no” — or what to do instead';
  if (ask.kind === 'plan') return 'Say “approve”, or what to change';
  // The Kubi choice always has Kubi on the left, as "one".
  const first = kubiChoice(ask.questions)?.kubi ?? question?.options[0];
  return first ? `Say “one” or “${said(first.label)}” — or answer in your own words` : 'Answer in your own words';
}

/** You are talking (or what you said is being transcribed): the dock shows what it captures. */
function capturing(ui: ConversationUi): boolean {
  return !ui.muted && (ui.phase === 'hearing' || ui.phase === 'transcribing');
}

/**
 * The bar's second line: how to talk. Your words go in the capture area above
 * it while you speak; what the agent reads is not repeated at all, the
 * transcript marks it where it already is (see ReadAloud).
 */
function captionOf(ui: ConversationUi, confirming: boolean, hint: string | null): { text: string; tone: 'live' | 'quiet' | 'error' } {
  if (ui.error) return { text: ui.error, tone: 'error' };
  if (confirming) return { text: 'Say “yes” to stop it and end the conversation, or keep talking', tone: 'quiet' };
  if (ui.muted) return { text: 'Unmute to talk', tone: 'quiet' };
  if (ui.phase === 'transcribing') return { text: 'One moment…', tone: 'quiet' };
  if (ui.phase === 'hearing') return { text: 'Pause when you’re done', tone: 'quiet' };
  if (hint) return { text: hint, tone: 'quiet' };
  if (ui.phase === 'speaking') return { text: 'Talk any time to interrupt', tone: 'quiet' };
  if (ui.phase === 'thinking') return { text: 'Say “stop” to interrupt', tone: 'quiet' };
  return { text: 'Talk any time · headphones recommended', tone: 'quiet' };
}

/**
 * Conversation mode's voice dock, in place of the composer while the mode is
 * on and built from its parts (card, palette, buttons): one bar
 * with voice bars that move with whoever is talking, what the loop is doing
 * over a line of caption, and the composer's Stop, then Mute and End. A
 * spoken "stop" turns the bar into the confirmation, answerable by voice or by
 * its buttons. Background tasks sit on top, as they do in the composer.
 *
 * When the agent asks something — a question, a permission, a plan — it is
 * answered on its card, by voice or by hand: the dock draws none of its own, and
 * its caption says what to say.
 *
 * In the panel of `lines`, the coordinator, its logo stands where the bars are and glows
 * with the voice instead of the dock's edge, and there is no transcript column to keep to.
 */
export function ConversationPanel({ session, lines = false }: { session: SessionMeta; lines?: boolean }) {
  useConversationPanelLifetime();
  const isPhone = useIsPhone();
  const ui = useStore((s) => s.conversation);
  const canInterrupt = useCan('interrupt');
  const dockRef = useRef<HTMLDivElement>(null);
  const barsRef = useRef<HTMLDivElement>(null);

  const confirming = ui?.phase === 'confirm-stop';
  const ask = ui?.ask && !confirming ? ui.ask : null;
  const question = questionOf(ask, ui?.askIndex ?? 0);
  const off = !ui?.canAnswer;

  // Loudness drives the bars and the dock's edge every frame, straight on the
  // elements: a React render per frame would be wasted work.
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let frame = 0;
    const draw = (now: number) => {
      const { level, source } = conversationLevel();
      const dock = dockRef.current;
      if (dock) {
        dock.style.setProperty('--level', still ? '0' : level.toFixed(3));
        // The glow around the dock: only a voice, not the room's hum.
        dock.style.setProperty('--glow', still ? '0' : Math.max(0, (level - 0.08) / 0.92).toFixed(3));
        if (source) dock.dataset.source = source;
      }
      const bars = barsRef.current?.children;
      if (bars && !still) {
        const loud = Math.min(1, level * 1.6);
        for (let i = 0; i < bars.length; i++) {
          const wobble = 0.75 + 0.25 * Math.sin((now / 1000) * BAR_RATES[i] + i);
          (bars[i] as HTMLElement).style.transform = `scaleY(${(0.2 + 0.8 * loud * BAR_WEIGHTS[i] * wobble).toFixed(3)})`;
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  if (!ui) return null;
  const interruptible = isSessionInterruptible(session.status) && canInterrupt;
  // While the agent waits on an answer the loop is not "working": it is listening.
  const label = ui.muted ? 'Muted' : ask && ui.phase === 'thinking' ? 'Listening' : PHASE_LABEL[ui.phase];
  const line = captionOf(ui, confirming, ask ? askHint(ask, question, off) : null);

  const dock = (
    <div
      ref={dockRef}
      className={styles.card}
      data-phase={ui.phase}
      data-muted={ui.muted || undefined}
      data-ask={ask?.kind}
      aria-live="polite"
    >
      <BackgroundTasks session={session} className={styles.tasks} />
      {capturing(ui) && <Captured text={ui.source === 'user' ? ui.caption : ''} />}
      <div className={styles.bar}>
        {lines ? (
          <LinesMark
            activity={linesActivity({ status: session.status, phase: ask && ui.phase === 'thinking' ? 'listening' : ui.phase, muted: ui.muted })}
            level={voiceLevel}
            phone={isPhone}
          />
        ) : (
          <div ref={barsRef} className={styles.bars} aria-hidden>
            {BAR_WEIGHTS.map((_, i) => (
              <span key={i} style={{ animationDelay: `${i * 110}ms` }} />
            ))}
          </div>
        )}
        <div className={styles.text}>
          <div className={styles.state}>
            {label}
            {ui.browserVoice && <span className={styles.badge}>Browser voice</span>}
          </div>
          <div className={styles.caption} data-tone={line.tone} title={line.text}>
            {line.text}
          </div>
        </div>
        {/* Mute and End never move: what comes and goes (the composer's Stop,
            the stop confirmation) sits to their left, and the caption gives way. */}
        <div className={styles.controls}>
          {confirming ? (
            <>
              <UnstyledButton className={cs.ghostButton} onClick={() => answerStopDialog(false)}>
                Keep going
              </UnstyledButton>
              <UnstyledButton className={`${cs.primaryButton} ${styles.danger}`} onClick={() => answerStopDialog(true)}>
                Yes, stop
              </UnstyledButton>
            </>
          ) : (
            interruptible && (
              <Tooltip label="Stop the agent and end the conversation">
                <UnstyledButton className={cs.stop} aria-label="Stop the agent and end the conversation" onClick={stopAgentNow}>
                  <span className={cs.stopSquare} />
                </UnstyledButton>
              </Tooltip>
            )
          )}
          <Tooltip label={ui.muted ? 'Unmute' : 'Mute'}>
            <UnstyledButton
              className={`${cs.iconButton} ${styles.mute}`}
              data-muted={ui.muted || undefined}
              aria-label={ui.muted ? 'Unmute' : 'Mute'}
              aria-pressed={ui.muted}
              onClick={() => setConversationMuted(!ui.muted)}
            >
              {ui.muted ? <IconMicrophoneOff size={17} /> : <IconMicrophone size={17} />}
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="End conversation">
            <UnstyledButton className={`${cs.iconButton} ${styles.end}`} aria-label="End conversation" onClick={exitConversation}>
              <IconX size={17} />
            </UnstyledButton>
          </Tooltip>
        </div>
      </div>
    </div>
  );

  if (lines) {
    return (
      <div className={`${cs.palette} ${styles.lines}`} data-phone={isPhone || undefined}>
        {dock}
      </div>
    );
  }
  // Where the composer's card sits, at its sizes. No running ring: the voice bars
  // say it's working, and the dock's glow follows whoever is talking.
  return (
    <div className={`${cs.palette} ${cs.root} lines-transcript-column`} data-phone={isPhone || undefined}>
      <div className={cs.wrap}>{dock}</div>
    </div>
  );
}

/**
 * What the dock is capturing while you speak, where the composer's prompt would
 * be: the words so far, newest at the bottom (the oldest lines give way once
 * there are more than fit), with a caret where the next ones land. Gone once
 * the turn is sent — it is in the transcript then.
 */
function Captured({ text }: { text: string }) {
  return (
    <div className={styles.capture}>
      <div className={styles.captureText} data-empty={!text || undefined}>
        {text || 'Listening…'}
      </div>
    </div>
  );
}
