import { useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconArrowUp, IconSend } from '@tabler/icons-react';
import { ASKED_MAX, signInHref } from '../../lib/asked';
import { AskedWords } from '../AskedWords';
import composer from '../Composer.module.css';
import { LinesMark } from '../LinesMark';
import field from '../LinesField.module.css';
import { GetStarted, GetTheApp, Site } from './buttons';
import { clockTime, hasHalfDays, hoursOf, untilNextMinute } from './clock';
import { CLOSING } from './content';
import css from './Closing.module.css';

/*
 * The end of the landing page. The story went by a clock and opened with someone saying "Hey Lines".
 * Here the clock is the reader's own, and the field is theirs to write in: what they send opens the
 * app, which signs them in first (lib/asked.ts).
 */

/** The time where the reader is, to the minute. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), untilNextMinute(now) + 20);
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}

/** What Lines says, and what comes next, as large as each other. */
export const Says = ({ next, phone, children }: { next: string; phone?: boolean; children: ReactNode }) => (
  <h2 className={css.says} data-phone={phone || undefined}>
    {children}
    <span>{next}</span>
  </h2>
);

const HEY = 'Hey Lines, ';
/** How long the app may take to open. */
const STUCK_MS = 12_000;

interface HeyFieldProps {
  words: string;
  onWords: (words: string) => void;
  /** What could follow the first words, and what is sent when nothing else does. */
  idea: string;
  phone?: boolean;
  onSend: (words: string) => void;
}

/**
 * The app's own field (LinesField), with nothing behind it: the first words are there, and it waits for the
 * rest. The app's voice buttons are left out, as they could do nothing here.
 */
function HeyField({ words, onWords, idea, phone, onSend }: HeyFieldProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  const waits = words === HEY;
  const ready = words.trim() !== '';
  const send = (e: SyntheticEvent) => {
    e.preventDefault();
    if (ready) onSend(waits ? HEY + idea : words.trim());
  };
  /** Wherever in the first words it is clicked, what is written next comes after them. */
  const toEnd = (el: HTMLTextAreaElement) => {
    if (waits && el.selectionStart === el.selectionEnd) el.setSelectionRange(HEY.length, HEY.length);
  };
  // All of the card is the field, as in the app.
  const onMouseDown = (e: MouseEvent) => {
    if ((e.target as Element).closest('textarea, button')) return;
    e.preventDefault();
    input.current?.focus({ preventScroll: true });
  };
  return (
    <form
      className={`${composer.palette} ${composer.card} ${field.field} ${css.hey}`}
      data-phone={phone || undefined}
      onSubmit={send}
      onMouseDown={onMouseDown}
    >
      <span className={`${field.mark} ${css.mark}`}>
        <LinesMark activity={focused ? 'lit' : 'rest'} phone={phone} />
      </span>
      <span className={`${field.text} ${css.words}`}>
        <textarea
          ref={input}
          rows={1}
          className={field.input}
          aria-label="Ask Lines"
          placeholder="Ask Lines, or tell it what to do"
          enterKeyHint="send"
          maxLength={ASKED_MAX}
          value={words}
          onFocus={(e) => {
            setFocused(true);
            toEnd(e.currentTarget);
          }}
          onBlur={() => setFocused(false)}
          onChange={(e) => onWords(e.currentTarget.value)}
          onClick={(e) => toEnd(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
          }}
        />
        {/* Over the field, as tall as what is in it: the idea from where the first words end, or else nothing to see. */}
        <span className={field.input} aria-hidden="true">
          <i>{waits ? HEY : `${words}\n`}</i>
          {waits && (
            <>
              <b />
              {idea}
            </>
          )}
        </span>
      </span>
      <UnstyledButton
        type="submit"
        className={`${composer.send} ${field.go}`}
        data-ready={ready || undefined}
        disabled={!ready}
        aria-label="Send to Lines"
      >
        {phone ? <IconArrowUp size={18} stroke={2.4} /> : <IconSend size={14} />}
      </UnstyledButton>
    </form>
  );
}

/** The question and the field, what becomes of both once something is sent, and the ways in that need no words. */
export function Closing({ phone }: { phone?: boolean }) {
  const { app } = useContext(Site);
  const now = useNow();
  const { asks, idea } = hoursOf(now);
  const [words, setWords] = useState(HEY);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    if (sent === null) return;
    window.location.assign(signInHref(app, sent));
    // Still here: it was stopped, or never got through. The words are back in the field to be sent again.
    const timer = setTimeout(() => setSent(null), STUCK_MS);
    return () => clearTimeout(timer);
  }, [sent, app]);
  // Come back to with the browser's Back, the page is as it was left: on its way out.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => e.persisted && setSent(null);
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  return (
    <div className={css.closing} data-phone={phone || undefined}>
      {sent === null ? (
        <>
          <Says next={CLOSING.turn} phone={phone}>{`It’s ${clockTime(now, hasHalfDays())}. ${asks}`}</Says>
          <HeyField words={words} onWords={setWords} idea={idea} phone={phone} onSend={setSent} />
        </>
      ) : (
        <>
          <Says next={CLOSING.sent[1]} phone={phone}>
            {CLOSING.sent[0]}
          </Says>
          <AskedWords className={css.hey} words={sent} phone={phone} working />
        </>
      )}
      {phone ? (
        <>
          <GetTheApp size="md" fullWidth />
          <GetStarted size="md" fullWidth variant="default" arrow={false} />
        </>
      ) : (
        <div>
          <GetTheApp size="sm" />
          <GetStarted size="sm" variant="default" />
        </div>
      )}
      <small>{CLOSING.price}</small>
    </div>
  );
}
