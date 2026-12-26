import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Textarea, UnstyledButton } from '@mantine/core';
import { IconSend } from '@tabler/icons-react';
import { providerForModel, type ClientMessage, type PermissionRequestData, type SessionMeta } from '@lines/shared';
import type { InboxKind } from '../lib/inbox';
import { useIsPhone } from '../lib/layout';
import { useInboxDraft } from '../lib/useInbox';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import { readPlanComments, useStore } from '../store';
import { send } from '../ws';
import cs from './Composer.module.css';
import { DictateButton, DictationError } from './DictateButton';
import styles from './Inbox.module.css';

/** What typing means here. Under a permission it is the reason for a no, elsewhere the next message. */
const PLACEHOLDER: Record<InboxKind, string> = {
  permission: 'Or say what to do instead',
  question: '',
  plan: 'Or say what to change',
  interrupted: 'Or say how to go on',
  failed: 'Or say how to go on',
  parked: 'Or reply to keep iterating',
  done: 'Reply',
};

/** The words as the session is to hear them. */
export function messagesFor(session: SessionMeta, ask: PermissionRequestData | null, words: string): ClientMessage[] {
  const sessionId = session.id;
  const prompt: ClientMessage = { type: 'prompt', sessionId, text: words, attachments: [] };
  if (!ask) return [prompt];
  const { requestId, toolName } = ask;
  if (toolName === 'ExitPlanMode') {
    // Typed under a plan, a message keeps the session planning, as in its composer.
    const comments = readPlanComments(sessionId, requestId);
    if (!comments.length) return [prompt];
    const planComments = [...comments, { id: crypto.randomUUID(), quote: '', note: words }];
    return [{ type: 'permissionResponse', sessionId, requestId, allow: false, planComments }];
  }
  const no: ClientMessage = { type: 'permissionResponse', sessionId, requestId, allow: false, denyMessage: words };
  // Codex hears a no and nothing else, so what the user said goes after it.
  return providerForModel(session.model) === 'openai' ? [no, prompt] : [no];
}

/** A few words to a session, typed or dictated, without going there. */
export function InboxReply({
  session,
  kind,
  ask,
  onSent,
}: {
  session: SessionMeta;
  kind: InboxKind;
  /** The request it answers, when it answers one. */
  ask: PermissionRequestData | null;
  /** A message went out; for a request, its answer says so itself. */
  onSent: (words: string) => void;
}) {
  const phone = useIsPhone();
  const [draft, setDraft] = useInboxDraft(session.id);
  const pinSessionTab = useStore((s) => s.pinSessionTab);
  const field = useRef<HTMLTextAreaElement>(null);
  const dictation = useVoiceDictation(session.id, (words) => {
    setDraft((text) => appendTranscript(text, words));
    // To be read over, and sent with Enter.
    field.current?.focus({ preventScroll: true });
  });
  const { voice, liveText } = dictation;
  const listening = voice !== 'idle';
  const heard = [liveText.committed, liveText.interim].filter(Boolean).join(' ');
  const ready = draft.trim().length > 0 && !listening;

  // Esc throws the recording away, before it closes anything.
  useEffect(() => {
    if (voice !== 'recording') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      dictation.cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // `cancel` touches only refs and setters: the one from the first render will do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice]);

  const submit = () => {
    if (!ready) return;
    const words = draft.trim();
    if (!messagesFor(session, ask, words).every((message) => send(message))) return;
    // As in the composer: a session written to stays open.
    pinSessionTab(session.id);
    // At once: words still in the field would hold its row open.
    flushSync(() => setDraft(''));
    if (!ask) onSent(words);
  };

  return (
    <div>
      <div className={styles.reply} data-phone={phone || undefined}>
        <Textarea
          ref={field}
          className={styles.replyText}
          classNames={{ input: styles.replyInput }}
          variant="unstyled"
          autosize
          minRows={1}
          maxRows={5}
          aria-label={`Message ${session.name}`}
          placeholder={listening ? 'Listening…' : PLACEHOLDER[kind]}
          value={listening ? appendTranscript(draft, heard) : draft}
          readOnly={listening}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            submit();
          }}
        />
        <div className={styles.replyTools}>
          <DictateButton dictation={dictation} iconSize={14} size="sm" showTimer keepFocus />
          <UnstyledButton
            className={`${cs.send} ${styles.send}`}
            data-ready={ready || undefined}
            disabled={!ready}
            aria-label="Send"
            onClick={submit}
          >
            <IconSend size={12} />
          </UnstyledButton>
        </div>
      </div>
      <DictationError dictation={dictation} />
    </div>
  );
}
