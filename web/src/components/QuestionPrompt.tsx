import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconSend } from '@tabler/icons-react';
import type { PermissionRequestData } from '@lines/shared';
import { send } from '../ws';
import { useStore } from '../store';
import { agentLabel } from '../lib/capabilities';
import { useCanOnSession, useSessionOwner } from '../lib/can';
import { useIsPhone } from '../lib/layout';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import {
  OTHER,
  advance,
  allAnswered,
  isAnswered,
  openCard,
  openIndex,
  pickAnswer,
  setOwnText,
  type AskDraft,
  type DraftQuestion,
} from '../lib/askDraft';
import { claimFocus } from '../lib/askFocus';
import { draftState, kubiChoice, recordedState } from '../lib/kubiChoice';
import { askKeyAction, isTyping } from '../lib/askKeys';
import { markAskSent, sendAskAnswers, useAskDraft, useAskSentBy } from '../lib/askDraftStore';
import { answersFromResult } from '../lib/askLog';
import { DictateButton, DictationError } from './DictateButton';
import { KubiChoice } from './KubiChoice';
import { QuestionLog, questionsOf } from './QuestionCard';
import {
  AnswerRows,
  AskCard,
  AskFooter,
  AskHeader,
  AskRow,
  Indicator,
  KeyHints,
  OptionLabel,
  askStyles as styles,
} from './AskCard';
import cs from './Composer.module.css';

/**
 * A settled `AskUserQuestion` call with no card of its own (a codex session, or
 * one whose request was never seen): the decision log, from the tool's result.
 */
export function QuestionReview({
  input,
  result,
  agent = 'The agent',
}: {
  input: Record<string, unknown>;
  result?: string;
  agent?: string;
}) {
  const questions = questionsOf(input);
  if (questions.length === 0) return null;
  return (
    <QuestionLog
      questions={questions}
      answers={answersFromResult(input, result)}
      resolution="allow"
      agent={agent}
      testId="question-review"
    />
  );
}

export function QuestionPrompt({
  sessionId,
  data,
  resolution,
  resolvedTs,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: 'allow' | 'deny' | 'expired';
  resolvedTs?: number;
  /** Inside something Esc closes (the inbox): the key is left to it when there is no question to go back to. */
  docked?: boolean;
}) {
  const agent = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? agentLabel(meta) : 'The agent';
  });
  const sentBy = useAskSentBy(data.requestId);
  const questions = questionsOf(data.input);
  const [draft] = useAskDraft(data.requestId, questions.length);
  // "Design it in Kubi first?" has a card of its own. Live and answered come from this one place,
  // so it stays the same element and shrinks into the line it leaves.
  const choice = kubiChoice(questions);
  const state =
    choice &&
    (resolution === 'allow'
      ? recordedState(choice, data.answers?.[choice.question])
      : resolution
        ? null
        : draftState(choice, draft));
  if (choice && state) {
    return (
      <KubiChoice
        sessionId={sessionId}
        data={data}
        choice={choice}
        state={state}
        voice={sentBy === 'voice'}
        resolvedTs={resolvedTs}
        docked={docked}
      />
    );
  }
  if (resolution) {
    return (
      <QuestionLog
        questions={questions}
        answers={data.answers ?? {}}
        resolution={resolution}
        agent={agent}
        actor={data.resolvedActor}
        voice={sentBy === 'voice'}
        resolvedTs={resolvedTs}
      />
    );
  }
  if (questions.length === 0) return null;
  return <LiveQuestions sessionId={sessionId} data={data} questions={questions} agent={agent} docked={docked} />;
}

type RowKey = `${number}:${number}`;

/**
 * The live questions: one card for the request, a section per question, in
 * order. The open one takes keys; answered ones fold to the question and its
 * answer (click, ↑ or esc opens one again, the pick still marked); later ones
 * show in full but quiet. Send goes out once every question has an answer.
 * The decision log after Send is the same card with every section folded.
 */
function LiveQuestions({
  sessionId,
  data,
  questions,
  agent,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  questions: DraftQuestion[];
  agent: string;
  docked?: boolean;
}) {
  const n = questions.length;
  const [draft, setDraft] = useAskDraft(data.requestId, n);
  const canApprove = useCanOnSession(sessionId, 'approvePermissions');
  const owner = useSessionOwner(sessionId);
  const phone = useIsPhone();
  const open = draft.sent ? null : openIndex(draft);

  const rowRefs = useRef(new Map<RowKey, HTMLElement | null>());
  // One section per question, for scrolling a newly opened one into view.
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const ownRefs = useRef<(HTMLInputElement | null)[]>([]);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const [focused, setFocused] = useState<{ qi: number; ri: number } | null>(null);
  // Which question's own-answer field is showing (it also shows once picked).
  const [editing, setEditing] = useState<number | null>(null);

  // Focus is pushed after the render that made its target exist, and only for a
  // gesture on this card: never an effect on state alone, which would steal focus
  // on every unrelated transcript re-render.
  const pendingFocus = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const run = pendingFocus.current;
    pendingFocus.current = null;
    run?.();
  });

  const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const focusRow = (qi: number, ri: number, scrollCard = false) => {
    const el = rowRefs.current.get(`${qi}:${ri}`);
    if (!el) return;
    el.focus({ preventScroll: true });
    if (scrollCard) cardRefs.current[qi]?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    else el.scrollIntoView({ block: 'nearest' });
  };
  /** Where focus lands when a card opens: its pick, else the first row. */
  const entryRow = (d: AskDraft, qi: number): number => {
    const picked = d.questions[qi]?.selected[0];
    if (!picked) return 0;
    if (picked === OTHER) return questions[qi].options.length;
    const at = questions[qi].options.findIndex((o) => o.label === picked);
    return at >= 0 ? at : 0;
  };
  const focusEntry = (d: AskDraft) => {
    const qi = openIndex(d);
    pendingFocus.current = () => {
      if (qi === null) sendRef.current?.focus({ preventScroll: true });
      else focusRow(qi, entryRow(d, qi), true);
    };
  };

  // One mic: the own answer being typed. Dictation only appends to it.
  const canDictate = useCanOnSession(sessionId, 'prompt');
  const dictation = useVoiceDictation(sessionId, (text) => {
    const qi = editing;
    if (qi === null) return;
    const s = draft.questions[qi];
    setDraft(setOwnText(draft, qi, appendTranscript(s?.otherText ?? '', text), !!questions[qi].multiSelect));
    ownRefs.current[qi]?.focus();
  });
  const dictating = dictation.voice !== 'idle';
  useEffect(() => {
    if (dictating && editing === null) dictation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, dictating]);

  /**
   * After an answer: open the next unanswered question, or — when that answer
   * was the last one missing — send them all. Answering the last question is
   * the send; there is no separate confirm step.
   */
  const moveOn = ({ draft: next, ready }: { draft: AskDraft; ready: boolean }) => {
    if (ready && sendAskAnswers(sessionId, data.requestId, data.input, questions, next, 'you')) return;
    setDraft(next);
    focusEntry(next);
  };

  /** Answer question `qi` with option `oi`: a single pick moves on, a multiSelect pick toggles. */
  const choose = (qi: number, oi: number) => {
    const q = questions[qi];
    const label = q.options[oi]?.label;
    if (!label || draft.sent) return;
    const picked = pickAnswer(draft, qi, label, !!q.multiSelect);
    if (q.multiSelect) {
      setDraft(openCard(picked, qi));
      setEditing((e) => (e === qi && !picked.questions[qi].selected.includes(OTHER) ? null : e));
      pendingFocus.current = () => focusRow(qi, oi);
      return;
    }
    if (editing === qi) setEditing(null);
    moveOn(advance(picked, qi));
  };

  const startOwn = (qi: number) => {
    if (draft.sent) return;
    setEditing(qi);
    if (draft.open !== qi) setDraft(openCard(draft, qi));
    pendingFocus.current = () => ownRefs.current[qi]?.focus();
  };

  const finishOwn = (qi: number) => {
    if (!isAnswered(draft, qi)) return;
    setEditing(null);
    moveOn(advance(draft, qi));
  };

  /** Move on from a multiSelect question (or a revisited one) without a new pick. */
  const done = (qi: number) => {
    if (!isAnswered(draft, qi)) return;
    moveOn(advance(draft, qi));
  };

  const reopen = (qi: number) => {
    const next = openCard(draft, qi);
    setDraft(next);
    focusEntry(next);
  };

  /** Fold a card opened by hand back; focus returns to the first unanswered one. */
  const fold = () => {
    const next = openCard(draft, null);
    setEditing(null);
    setDraft(next);
    focusEntry(next);
  };

  const submit = () => {
    sendAskAnswers(sessionId, data.requestId, data.input, questions, draft, 'you');
  };
  const skip = () => {
    if (draft.sent) return;
    markAskSent(data.requestId, n, 'you');
    send({ type: 'permissionResponse', sessionId, requestId: data.requestId, allow: false });
  };

  const onCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, qi: number) => {
    if (qi !== open || !canApprove) return;
    const q = questions[qi];
    const multi = !!q.multiSelect;
    const action = askKeyAction(e.key, {
      count: q.options.length,
      multi,
      own: true,
      typing: isTyping(e.target as HTMLElement),
      modifiers: e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing,
    });
    if (!action) return;
    const ownRow = q.options.length;
    const at = focused?.qi === qi ? focused.ri : -1;
    switch (action.type) {
      case 'pick':
        e.preventDefault();
        choose(qi, action.index);
        return;
      case 'own':
        e.preventDefault();
        startOwn(qi);
        return;
      case 'move': {
        e.preventDefault();
        const to = at + action.delta;
        if (to < 0) {
          // Up off the first row: the answered card above opens again.
          if (action.delta < 0 && qi > 0 && isAnswered(draft, qi - 1)) reopen(qi - 1);
          return;
        }
        // Down off the last row: a multiSelect answer has no other "done" key.
        if (to > ownRow) {
          if (multi) done(qi);
          return;
        }
        focusRow(qi, to);
        return;
      }
      case 'toggle':
        if (at < 0) return;
        e.preventDefault();
        if (at === ownRow) startOwn(qi);
        else choose(qi, at);
        return;
      case 'enter':
        // Enter on Skip or Send is theirs.
        if (at < 0 || rowRefs.current.get(`${qi}:${at}`) !== e.target) return;
        e.preventDefault();
        if (at === ownRow) startOwn(qi);
        else if (multi && isAnswered(draft, qi)) done(qi);
        else choose(qi, at);
        return;
      case 'back': {
        const before = qi > 0 && isAnswered(draft, qi - 1);
        if (!docked || before || isAnswered(draft, qi)) e.preventDefault();
        if (isAnswered(draft, qi)) fold();
        else if (before) reopen(qi - 1);
        return;
      }
    }
  };

  // Claim focus once per request, so a keyboard answer needs no click to start.
  useEffect(() => {
    const qi = openIndex(draft);
    if (canApprove && qi !== null) claimFocus(data.requestId, () => rowRefs.current.get(`${qi}:${entryRow(draft, qi)}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const keys = canApprove && !phone;
  const ready = allAnswered(draft);
  const openQ = open !== null ? questions[open] : null;

  return (
    <AskCard phone={phone} testId="question-card" label={`${agent} asks`}>
      {questions.map((q, qi) => {
        const multi = !!q.multiSelect;
        const s = draft.questions[qi];
        const answered = isAnswered(draft, qi);
        const state = qi === open ? 'open' : answered ? 'collapsed' : 'queued';
        const ownRow = q.options.length;
        const ownText = s.otherText;
        const ownActive = editing === qi || ownText.trim().length > 0;
        const elsewhere = dictating && editing !== qi;
        const fieldDictation = elsewhere ? { ...dictation, voice: 'idle' as const, voiceBlock: null } : dictation;
        const rowKey = (ri: number) => (keys && state === 'open' ? ri + 1 : undefined);
        const tabbable = (ri: number) =>
          state === 'open' && (focused?.qi === qi ? focused.ri === ri : entryRow(draft, qi) === ri) ? 0 : -1;
        const rowFocus = (ri: number) => ({
          onFocus: () => setFocused({ qi, ri }),
          onBlur: () => setFocused((f) => (f?.qi === qi && f.ri === ri ? null : f)),
        });
        return (
          <div
            key={qi}
            className={styles.qSection}
            data-state={state}
            ref={(el) => {
              cardRefs.current[qi] = el;
            }}
            onKeyDown={(e) => onCardKeyDown(e, qi)}
          >
            {/* The question is the header: who asks is implied. */}
            <AskHeader
              mark="none"
              wrap
              dim={state !== 'open'}
              titleId={`${data.requestId}-q${qi}`}
              title={q.question}
              aside={[q.header, n > 1 ? `${qi + 1} of ${n}` : ''].filter(Boolean).join(' · ') || undefined}
              chevron={answered && !draft.sent ? (state === 'open' ? 'open' : 'closed') : undefined}
              onToggle={answered && !draft.sent && canApprove ? () => (state === 'open' ? fold() : reopen(qi)) : undefined}
            />
            {state === 'collapsed' ? (
              <AnswerRows
                picked={q.options.filter((o) => s.selected.includes(o.label))}
                typed={s.selected.includes(OTHER) ? ownText.trim() : undefined}
                multi={multi}
              />
            ) : (
              <>
                <div
                  className={styles.rows}
                  role={multi ? 'group' : 'radiogroup'}
                  aria-labelledby={`${data.requestId}-q${qi}`}
                >
                  {q.options.map((o, oi) => {
                    const on = s.selected.includes(o.label);
                    return (
                      <AskRow
                        key={o.label}
                        rowRef={(el) => {
                          rowRefs.current.set(`${qi}:${oi}`, el);
                        }}
                        readOnly={!canApprove}
                        disabled={!!draft.sent}
                        picked={on}
                        focused={focused?.qi === qi && focused.ri === oi}
                        role={multi ? 'checkbox' : 'radio'}
                        ariaChecked={on}
                        tabIndex={tabbable(oi)}
                        indicator={<Indicator kind={multi ? 'checkbox' : 'radio'} on={on} />}
                        label={<OptionLabel label={o.label} />}
                        description={o.description}
                        keyLabel={rowKey(oi)}
                        onClick={() => choose(qi, oi)}
                        {...rowFocus(oi)}
                        testId="ask-option"
                      />
                    );
                  })}
                  {canApprove && (
                    // The own answer is a field from the start, drawn as a row:
                    // one click puts the caret in it.
                    <label
                      className={styles.row}
                      data-own
                      data-picked={(s.selected.includes(OTHER) && ownText.trim()) || undefined}
                      data-focused={(focused?.qi === qi && focused.ri === ownRow) || undefined}
                      // While typing, the mic and send take the keycap's place.
                      data-nokey={rowKey(ownRow) === undefined || ownActive || undefined}
                    >
                      <Indicator kind="glyph" glyph="✎" />
                      <span className={styles.own}>
                        <input
                          ref={(el) => {
                            ownRefs.current[qi] = el;
                            rowRefs.current.set(`${qi}:${ownRow}`, el);
                          }}
                          className={styles.ownInput}
                          placeholder="Something else — type your own answer…"
                          aria-label="Your own answer"
                          value={ownText}
                          disabled={!!draft.sent}
                          tabIndex={state === 'open' ? 0 : -1}
                          onFocus={() => {
                            setFocused({ qi, ri: ownRow });
                            setEditing(qi);
                            if (state !== 'open') setDraft(openCard(draft, qi));
                          }}
                          onBlur={() => {
                            setFocused((f) => (f?.qi === qi && f.ri === ownRow ? null : f));
                            if (!dictating) setEditing((e) => (e === qi ? null : e));
                          }}
                          onChange={(e) => setDraft(setOwnText(draft, qi, e.currentTarget.value, multi))}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (ownText.trim()) finishOwn(qi);
                            } else if (e.key === 'ArrowUp' && ownRow > 0) {
                              e.preventDefault();
                              focusRow(qi, ownRow - 1);
                            } else if (e.key === 'ArrowDown' && multi) {
                              e.preventDefault();
                              done(qi);
                            } else if (e.key === 'Escape') {
                              // Out of the field, back to the options.
                              e.preventDefault();
                              e.stopPropagation();
                              focusRow(qi, 0);
                            }
                          }}
                        />
                        {ownActive && canDictate && (
                          <DictateButton
                            dictation={fieldDictation}
                            iconSize={14}
                            size="sm"
                            showTimer
                            keepFocus
                            disabledReason={elsewhere ? 'Recording in another answer' : undefined}
                            onPress={() => setEditing(qi)}
                          />
                        )}
                        {ownActive && (
                          <UnstyledButton
                            className={`${cs.send} ${styles.ownSend}`}
                            data-ready={ownText.trim() ? true : undefined}
                            disabled={!ownText.trim() || !!draft.sent}
                            aria-label="Use this answer"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => finishOwn(qi)}
                          >
                            <IconSend size={12} />
                          </UnstyledButton>
                        )}
                      </span>
                      {rowKey(ownRow) !== undefined && !ownActive && (
                        <span className={styles.rowKey}>
                          <kbd className={styles.keycap}>{rowKey(ownRow)}</kbd>
                        </span>
                      )}
                    </label>
                  )}
                  {editing === qi && <DictationError dictation={dictation} />}
                </div>
              </>
            )}
          </div>
        );
      })}
      {canApprove ? (
        <AskFooter hints={keys && openQ ? <KeyHints count={openQ.options.length} multi={!!openQ.multiSelect} own /> : undefined}>
          <UnstyledButton className={cs.ghostButton} disabled={!!draft.sent} onClick={skip}>
            Skip questions
          </UnstyledButton>
          <UnstyledButton ref={sendRef} className={cs.primaryButton} disabled={!ready || !!draft.sent} onClick={submit}>
            {n === 1 ? 'Send answer' : 'Send answers'}
          </UnstyledButton>
        </AskFooter>
      ) : (
        <div className={styles.note}>Waiting for {owner?.name ?? owner?.email ?? 'the owner'} to answer.</div>
      )}
    </AskCard>
  );
}
