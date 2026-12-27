import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  IconArrowUp,
  IconArrowUpRight,
  IconCheck,
  IconChevronLeft,
  IconMicrophone,
  IconSend,
  IconX,
} from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { linesActivity } from '../../lib/lines';
import type { ConversationPhase } from '../../lib/conversationMachine';
import ask from '../AskCard.module.css';
import composer from '../Composer.module.css';
import voice from '../ConversationPanel.module.css';
import inbox from '../Inbox.module.css';
import field from '../LinesField.module.css';
import { LinesMark } from '../LinesMark';
import talk from '../LinesTalk.module.css';
import chip from '../SessionChip.module.css';
import { SessionStatusIcon } from '../SessionStatusIcon';
import { JOBS, TALK, doing, linesWorks, since, talkKey, type Crewman, type Row, type Step, type Words } from './crew';
import css from './Talk.module.css';

/*
 * The conversation with Lines, as the panel its logo opens shows it (LinesTalk.tsx) and as a
 * phone does. The app's own component reads the store, and with it comes all of the app, which
 * the marketing page's host must not serve (landing.tsx). So this one is drawn from the story
 * (crew.ts) with the app's stylesheets and its parts that are free of the store.
 */

/** Its live mark, on a session or in a sentence that names one. */
export const JobMark = ({ who, step }: { who: Crewman; step: Step }) => (
  <SessionStatusIcon session={{ status: doing(who, step).status, pendingPermissionTool: 'Bash' } as SessionMeta} />
);

const Chip = ({ who, step }: { who: Crewman; step: Step }) => (
  <span className={chip.chip}>
    <span className={chip.mark}>
      <JobMark who={who} step={step} />
    </span>
    <span className={chip.name}>{JOBS[who].name}</span>
  </span>
);

const Sentence = ({ words, step }: { words: Words; step: Step }) =>
  words.map((word, i) =>
    typeof word === 'string' ? word : 'code' in word ? <code key={i}>{word.code}</code> : <Chip key={i} who={word.who} step={step} />,
  );

/** The app's permission card, docked as it is on a phone, for what one session wants to do. */
const Asks = () => (
  <div className={`${composer.palette} ${composer.card} ${ask.card} ${css.asks}`}>
    <div className={ask.head} data-wrap>
      <span className={ask.title}>Apply the migration to staging</span>
    </div>
    <div className={css.command}>
      <i>$</i> npx prisma migrate deploy
    </div>
    <div className={css.reason}>The AI judge wasn’t sure: a migration changes the data on staging.</div>
    <div className={css.answers}>
      <span className={composer.ghostButton}>Deny</span>
      <span className={composer.primaryButton}>Run command</span>
    </div>
  </div>
);

function Said({ row, step }: { row: Row; step: Step }) {
  if ('you' in row) {
    return (
      <div className={css.you}>
        <div className="md-body">
          <Sentence words={row.you} step={step} />
        </div>
        <span>SO</span>
      </div>
    );
  }
  if ('did' in row) {
    const over = since(step, row.by);
    return (
      <div className={css.did}>
        <span className="tx-step-slot">
          <span className={`tx-step-icon ${over ? 'tx-step-icon-done' : 'tx-step-icon-active'}`}>{over && <IconCheck size={12} stroke={1.6} />}</span>
        </span>
        <span>{row.did}</span>
        {over && <small>{row.took}</small>}
      </div>
    );
  }
  if ('says' in row) {
    return (
      <div className={`${css.says} md-body`} data-aloud={row.aloud}>
        {row.list && (
          <ol>
            {row.list.map((words, i) => (
              <li key={i}>
                <Sentence words={words} step={step} />
              </li>
            ))}
          </ol>
        )}
        {row.says.map((words, i) => (
          <p key={i}>
            <Sentence words={words} step={step} />
          </p>
        ))}
      </div>
    );
  }
  if ('thinks' in row) {
    return since(step, row.by) ? null : (
      <div className={css.did}>
        <span className="tx-step-slot">
          <span className="tx-step-icon tx-step-icon-active" />
        </span>
        <span>Thinking…</span>
      </div>
    );
  }
  if ('card' in row) {
    const over = since(step, row.by);
    return (
      <div className={css.request}>
        <div className={`${css.small} md-body`}>
          <Chip who={row.card} step={step} />
          {over ? 'Allowed' : 'waits for you'}
        </div>
        {!over && <Asks />}
      </div>
    );
  }
  if ('woken' in row) {
    return (
      <div className={`${css.small} ${css.woken} md-body`}>
        Done waiting for
        <Chip who={row.woken} step={step} />
      </div>
    );
  }
  return <small className={css.price}>{row.took}</small>;
}

const Rows = ({ step }: { step: Step }) => (
  <div className={css.rows}>
    <div>{TALK.map((row, i) => since(step, row.from) && <Said key={i} row={row} step={step} />)}</div>
  </div>
);

// --- the field ------------------------------------------------------------------------

/** The words fit one line of the field, or need its width and leave the buttons a row of their own. */
function useTall(words: string): [ref: React.RefObject<HTMLSpanElement | null>, tall: boolean] {
  const line = useRef<HTMLSpanElement>(null);
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const el = line.current;
    // As wide as they are on one line, beside the room there is for one.
    if (el) setTall(el.scrollWidth > el.clientWidth);
  }, [words]);
  return [line, tall];
}

/** Lines' field, with words in it: a picture of LinesField.tsx, with nothing behind it. */
export const Field = memo(function Field({ words, working = false, phone = false }: { words: string; working?: boolean; phone?: boolean }) {
  const [line, tall] = useTall(words);
  const ready = words.trim() !== '' && !working;
  const empty = working ? 'Lines is on it' : phone ? 'Ask or tell Lines' : 'Ask Lines, or tell it what to do';
  return (
    <div
      className={`${composer.palette} ${composer.card} ${field.field} ${css.field}`}
      data-tall={tall || undefined}
      data-phone={phone || undefined}
    >
      <span className={field.mark}>
        <LinesMark activity={working ? 'working' : 'rest'} phone={phone} />
      </span>
      <span className={`${field.text} ${field.input} ${css.words}`} data-empty={!words || undefined}>
        {words || empty}
      </span>
      <span className={css.line} ref={line}>
        {words}
      </span>
      <span className={field.tools}>
        <span className={`${composer.iconButton} ${field.round}`}>
          <IconMicrophone size={phone ? 18 : 15} />
        </span>
        {working ? (
          <span className={`${composer.stop} ${field.go}`}>
            <span className={composer.stopSquare} />
          </span>
        ) : (
          <span className={`${composer.send} ${field.go}`} data-ready={ready || undefined}>
            {phone ? <IconArrowUp size={18} stroke={2.4} /> : <IconSend size={14} />}
          </span>
        )}
      </span>
    </div>
  );
});

/** What a conversation out loud is at. */
export type Voice = Extract<ConversationPhase, 'hearing' | 'thinking' | 'speaking' | 'listening'>;
const VOICE: Record<Voice, [label: string, caption: string]> = {
  hearing: ['Hearing you', 'Pause when you’re done'],
  thinking: ['Working…', 'Say “stop” to interrupt'],
  speaking: ['Speaking', 'Talk any time to interrupt'],
  listening: ['Listening', 'Talk any time · headphones recommended'],
};

/** The field's place while you talk instead: ConversationPanel.tsx in Lines' panel. */
const VoiceBar = ({ phase }: { phase: Voice }) => (
  <div className={`${composer.palette} ${voice.lines}`} data-phone>
    <div className={voice.card}>
      {phase === 'hearing' && (
        <div className={voice.capture}>
          <div className={voice.captureText}>What needs me?</div>
        </div>
      )}
      <div className={voice.bar}>
        <LinesMark activity={linesActivity({ status: phase === 'thinking' ? 'running' : 'idle', phase })} phone />
        <div className={voice.text}>
          <div className={voice.state}>{VOICE[phase][0]}</div>
          <div className={voice.caption}>{VOICE[phase][1]}</div>
        </div>
        <div className={voice.controls}>
          {phase === 'thinking' && (
            <span className={composer.stop}>
              <span className={composer.stopSquare} />
            </span>
          )}
          <span className={composer.iconButton}>
            <IconMicrophone size={17} />
          </span>
          <span className={`${composer.iconButton} ${voice.end}`}>
            <IconX size={17} />
          </span>
        </div>
      </div>
    </div>
  </div>
);

// --- all of it --------------------------------------------------------------------------

interface TalkProps {
  step: Step;
  /** On a phone: as wide and tall as what it is in. Otherwise the panel, a size of its own. */
  phone?: boolean;
  /** What is said out loud, in the place of the field. */
  aloud?: Voice | null;
  /** Without the way back to the inbox, where only the conversation is shown. */
  bare?: boolean;
}

/** Drawn again only when what it shows changes, not on every step of the scroll. */
export const Talk = memo(
  function Talk({ step, phone = false, aloud, bare = false }: TalkProps) {
    const waits = doing('postgres', step).status === 'waiting-permission';
    // The app draws how far the conversation has been read once there is more than fits.
    const long = since(step, phone ? 'ordered' : 'sorted');
    const back: ReactNode = waits ? (
      <>
        <span className={talk.count}>1</span> needs you
      </>
    ) : (
      'Inbox'
    );
    const parts = (
      <>
        <div className={`${composer.palette} ${talk.talk} ${css.talk}`} data-phone={phone || undefined}>
          {!bare && (
            <div className={`${talk.head} ${css.head}`}>
              <span>
                <IconChevronLeft size={14} />
                {back}
              </span>
              <span>
                <IconArrowUpRight size={15} />
              </span>
            </div>
          )}
          <div className={talk.body}>
            {long && !bare && <i className={css.read} />}
            <Rows step={step} />
          </div>
        </div>
        <div className={talk.foot} data-phone={phone || undefined}>
          {aloud ? <VoiceBar phase={aloud} /> : <Field words="" working={linesWorks(step)} phone={phone} />}
        </div>
      </>
    );
    return (
      <div className={phone ? css.phone : `${inbox.popover} ${css.panel}`} data-bare={bare || undefined}>
        {parts}
      </div>
    );
  },
  (a, b) => talkKey(a.step) === talkKey(b.step) && a.aloud === b.aloud && a.phone === b.phone && a.bare === b.bare,
);

/** The panel's size, and how it reads as a column of the page. */
export const PANEL = { w: 434, h: 560 };
