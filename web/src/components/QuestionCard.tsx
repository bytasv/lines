import { useState } from 'react';
import type { Actor } from '@lines/shared';
import { matchAnswerToOptions } from '../lib/toolFields';
import { clockTime } from '../lib/askLog';
import type { DraftQuestion } from '../lib/askDraft';
import { useIsPhone } from '../lib/layout';
import {
  AnswerRows,
  AskCard,
  AskHeader,
  AskRow,
  ByWhom,
  Indicator,
  OptionLabel,
  askStyles as styles,
} from './AskCard';

/**
 * Tool inputs reach the web verbatim, so nothing in them may be assumed
 * well-formed. One entry per raw question, never dropped, so an index here is
 * the input's own (the draft and the voice path share it).
 */
export function questionsOf(input: Record<string, unknown> | undefined): DraftQuestion[] {
  const raw = Array.isArray(input?.questions) ? (input.questions as (Partial<DraftQuestion> | null)[]) : [];
  return raw.map((q) => ({
    question: typeof q?.question === 'string' ? q.question : '',
    header: typeof q?.header === 'string' ? q.header : undefined,
    multiSelect: q?.multiSelect === true,
    options: (Array.isArray(q?.options) ? q.options : []).filter((o) => o && typeof o.label === 'string'),
  }));
}

/**
 * The decision log of an `AskUserQuestion` card once it is over: one card, a
 * row per question with the whole question and its answer, never truncated.
 * A row opens to every option with its description, the pick marked —
 * read-only, its requestId is dead.
 */
export function QuestionLog({
  questions,
  answers,
  resolution,
  agent,
  actor,
  voice,
  resolvedTs,
  testId = 'question-log',
}: {
  questions: DraftQuestion[];
  /** Question text to answer. */
  answers: Record<string, string>;
  resolution: 'allow' | 'deny' | 'expired';
  agent: string;
  actor?: Actor;
  voice?: boolean;
  resolvedTs?: number;
  testId?: string;
}) {
  const phone = useIsPhone();
  const [opened, setOpened] = useState<number | null>(null);
  const n = questions.length;
  const label = `${agent} asked ${n === 1 ? 'a question' : `${n} questions`}`;
  const time = clockTime(resolvedTs);
  const answeredBy = resolution !== 'expired' && (
    <>
      <ByWhom actor={actor} voice={voice} verb={resolution === 'deny' ? 'Skipped' : 'Answered'} />
      {time ? ` · ${time}` : ''}
    </>
  );
  return (
    // The live card with every section folded, and across from the last answer
    // who gave them and when: one line for the card, not a footer. A section opens to all its options, the pick marked, read-only.
    <AskCard phone={phone} testId={testId} label={label}>
      {questions.map((q, qi) => {
        const answer = resolution === 'allow' ? (answers[q.question] ?? '') : '';
        const { picked, custom } = matchAnswerToOptions(
          answer,
          q.options.map((o) => o.label),
        );
        const isOpen = opened === qi;
        const by = qi === n - 1 && answeredBy;
        const none = resolution === 'deny' ? 'Skipped — no answer' : 'No answer';
        return (
          <div key={qi} className={styles.qSection} data-state="collapsed">
            <AskHeader
              mark="none"
              wrap
              dim
              title={q.question}
              aside={[q.header, n > 1 ? `${qi + 1} of ${n}` : ''].filter(Boolean).join(' · ') || undefined}
              chevron={isOpen ? 'open' : 'closed'}
              onToggle={() => setOpened(isOpen ? null : qi)}
            />
            {isOpen ? (
              <div className={styles.rows} role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
                {q.options.map((o) => (
                  <AskRow
                    key={o.label}
                    readOnly
                    picked={picked.includes(o.label)}
                    indicator={<Indicator kind={q.multiSelect ? 'checkbox' : 'radio'} on={picked.includes(o.label)} />}
                    label={<OptionLabel label={o.label} />}
                    aside={!custom.length && o.label === picked.at(-1) && by}
                    description={o.description}
                  />
                ))}
                {custom.map((text, i) => (
                  <AskRow
                    key={text}
                    readOnly
                    picked
                    indicator={<Indicator kind="glyph" glyph="✎" />}
                    label={`“${text}”`}
                    aside={i === custom.length - 1 && by}
                    description="Your own answer"
                  />
                ))}
                {!answer && <AskRow readOnly indicator={<Indicator kind="glyph" glyph="–" />} label={none} aside={by} />}
              </div>
            ) : (
              <AnswerRows
                picked={q.options.filter((o) => picked.includes(o.label))}
                typed={custom[0]}
                none={none}
                multi={q.multiSelect}
                aside={by}
              />
            )}
          </div>
        );
      })}
      {resolution === 'expired' && (
        <div className={styles.logFoot}>No longer active — re-send your prompt and {agent} will ask again.</div>
      )}
    </AskCard>
  );
}
