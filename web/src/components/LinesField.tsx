import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Textarea, Tooltip, UnstyledButton } from '@mantine/core';
import { IconArrowUp, IconSend } from '@tabler/icons-react';
import { isSessionInterruptible, type AskUserQuestionInput, type PermissionRequestData, type SessionMeta } from '@lines/shared';
import { holdsAsked } from '../lib/asked';
import { openRequest } from '../lib/inbox';
import { linesActivity } from '../lib/lines';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import { onScreenFor, readDraft, useStore, writeDraft } from '../store';
import { send } from '../ws';
import cs from './Composer.module.css';
import { ConversationButton } from './ConversationButton';
import { ConversationPanel } from './ConversationPanel';
import { DictateButton, DictationError } from './DictateButton';
import { messagesFor } from './InboxReply';
import { LinesMark } from './LinesMark';
import styles from './LinesField.module.css';

/** One line, before its words have wrapped. */
const LINE_PX = { desktop: 30, phone: 33 };
/** How many lines it grows to. Words that came with a link are all in sight, however many they need. */
const LINES_MAX = 6;
const ASKED_LINES_MAX = 18;

/** Words written while Lines has a card up answer that card, as they would in an inbox row. */
function sayTo(session: SessionMeta, ask: PermissionRequestData | null, words: string): boolean {
  const questions = ask?.toolName === 'AskUserQuestion' ? (ask.input as unknown as Partial<AskUserQuestionInput>).questions : undefined;
  if (ask && questions?.length === 1 && questions[0]?.question) {
    return send({
      type: 'permissionResponse',
      sessionId: session.id,
      requestId: ask.requestId,
      allow: true,
      answers: { [questions[0].question]: words },
    });
  }
  return messagesFor(session, ask, words).every((message) =>
    send(
      message.type === 'prompt'
        ? { ...message, onScreen: onScreenFor(session.id) }
        : message,
    ),
  );
}

/**
 * Where the user talks to Lines, in the panel the logo opens: the composer's card in one
 * line, with the logo in it for what Lines is doing, and the composer's own voice buttons.
 * In conversation it becomes the voice dock, at the same height.
 */
export function LinesField({
  session,
  phone = false,
  focus = false,
  onTalk,
}: {
  session: SessionMeta;
  phone?: boolean;
  /** Take the keyboard as it appears, and when this turns true. */
  focus?: boolean;
  /** Something was said: its conversation is what to look at now. */
  onTalk: () => void;
}) {
  const { id } = session;
  const [value, setValue] = useState(() => readDraft(id).text);
  const [focused, setFocused] = useState(false);
  const [tall, setTall] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const inConversation = useStore((s) => s.conversation?.sessionId === id);
  const events = useStore((s) => s.transcripts[id]);
  const loaded = useStore((s) => s.transcriptLoaded[id] === true);
  const ask = useMemo(() => openRequest(session, events, loaded), [session, events, loaded]);

  const write = (text: string) => {
    setValue(text);
    writeDraft(id, { text, ranges: [] });
  };
  const dictation = useVoiceDictation(id, (words) => {
    write(appendTranscript(readDraft(id).text, words));
    // To be read over, and sent with Enter.
    field.current?.focus({ preventScroll: true });
  });
  const { voice, liveText, voiceLevel } = dictation;
  const listening = voice !== 'idle';
  const shown = listening ? appendTranscript(value, [liveText.committed, liveText.interim].filter(Boolean).join(' ')) : value;
  const ready = value.trim() !== '' && !listening;
  const working = isSessionInterruptible(session.status);

  useEffect(() => {
    if (focus) field.current?.focus({ preventScroll: true });
  }, [focus]);

  // Words put into the draft from elsewhere while this is up, as the composer hears of them.
  useEffect(() => {
    const restored = (event: Event) => {
      if ((event as CustomEvent<{ sessionId: string }>).detail.sessionId === id) setValue(readDraft(id).text);
    };
    window.addEventListener('lines:prompt-restored', restored);
    return () => window.removeEventListener('lines:prompt-restored', restored);
  }, [id]);

  // Once it has wrapped it stays so until it is empty: wider, the same words would fit
  // on one line again, and the buttons would jump back and forth with each letter.
  useLayoutEffect(() => {
    if (!shown) setTall(false);
    else if (field.current && field.current.scrollHeight > LINE_PX[phone ? 'phone' : 'desktop']) setTall(true);
  }, [shown, phone]);

  // Esc throws the recording away, before it closes anything.
  useEffect(() => {
    if (voice !== 'recording') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      dictation.cancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // `cancel` touches only refs and setters: the one from the first render will do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice]);

  if (inConversation) return <ConversationPanel session={session} lines />;

  const submit = () => {
    if (!ready || !sayTo(session, ask, value.trim())) return;
    write('');
    onTalk();
  };
  const activity = linesActivity({ status: session.status, dictating: listening });
  // All of the card is the field, the logo and the room around the words included.
  const onMouseDown = (e: MouseEvent) => {
    if ((e.target as Element).closest('textarea, button')) return;
    e.preventDefault();
    field.current?.focus({ preventScroll: true });
  };
  const level = voiceLevel && (() => Math.min(1, Math.sqrt(voiceLevel()) * 1.8));
  return (
    <div data-lines-field>
      <div
        className={`${cs.palette} ${cs.card} ${styles.field}`}
        data-tall={tall || undefined}
        data-phone={phone || undefined}
        data-testid="lines-field"
        onMouseDown={onMouseDown}
      >
        <span className={styles.mark}>
          <LinesMark activity={activity === 'rest' && focused ? 'lit' : activity} level={level} phone={phone} />
        </span>
        <Textarea
          ref={field}
          className={styles.text}
          classNames={{ input: styles.input }}
          variant="unstyled"
          autosize
          minRows={1}
          maxRows={holdsAsked(shown) ? ASKED_LINES_MAX : LINES_MAX}
          aria-label="Ask Lines"
          placeholder={
            listening
              ? 'Listening…'
              : ask
                ? phone
                  ? 'Answer Lines'
                  : 'Answer, or say what to do instead'
                : working
                  ? 'Lines is on it'
                  : phone
                    ? 'Ask or tell Lines'
                    : 'Ask Lines, or tell it what to do'
          }
          value={shown}
          readOnly={listening}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => write(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
        />
        <div className={styles.tools}>
          {/* Gives way once there are words, as on the phone's composer. */}
          {!shown && !listening && (
            <ConversationButton
              sessionId={id}
              pinned
              className={`${cs.iconButton} ${styles.round}`}
              iconSize={phone ? 18 : 15}
              onStart={onTalk}
            />
          )}
          <DictateButton dictation={dictation} iconSize={phone ? 18 : 15} size={phone ? '32px' : '26px'} showTimer keepFocus />
          {working && !ready && !listening ? (
            <Tooltip label="Stop Lines">
              <UnstyledButton
                className={`${cs.stop} ${styles.go}`}
                aria-label="Stop Lines"
                onClick={() => send({ type: 'interrupt', sessionId: id })}
              >
                <span className={cs.stopSquare} />
              </UnstyledButton>
            </Tooltip>
          ) : (
            !listening && (
              <UnstyledButton
                className={`${cs.send} ${styles.go}`}
                data-ready={ready || undefined}
                disabled={!ready}
                aria-label="Send to Lines"
                onClick={submit}
              >
                {phone ? <IconArrowUp size={18} stroke={2.4} /> : <IconSend size={14} />}
              </UnstyledButton>
            )
          )}
        </div>
      </div>
      <DictationError dictation={dictation} />
    </div>
  );
}
