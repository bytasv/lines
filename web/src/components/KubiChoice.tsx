import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type TransitionEvent,
} from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconCode } from '@tabler/icons-react';
import type { PermissionRequestData } from '@lines/shared';
import { splitRecommended, type AskDraft } from '../lib/askDraft';
import { getAskDraft, sendAskAnswers, setAskDraft } from '../lib/askDraftStore';
import { claimFocus } from '../lib/askFocus';
import { askKeyAction, isTyping } from '../lib/askKeys';
import { clockTime } from '../lib/askLog';
import { useCanOnSession, useSessionOwner } from '../lib/can';
import {
  KUBI_FOLLOW_UP,
  KUBI_LOOKS,
  backToChoice,
  pickKubi,
  pickLook,
  pickSkip,
  typeOwn,
  type KubiChoiceQuestion,
  type KubiChoiceState,
  type KubiLook,
} from '../lib/kubiChoice';
import { useIsPhone } from '../lib/layout';
import { tabOutline } from '../lib/tabOutline';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import {
  AnswerRows,
  AskCard,
  AskFooter,
  AskHeader,
  AskRow,
  ByWhom,
  Indicator,
  KeyHints,
  Keycap,
  OptionLabel,
  askStyles,
} from './AskCard';
import cs from './Composer.module.css';
import { DictateButton, DictationError } from './DictateButton';
import { KubiChoicePicture, KubiMark } from './KubiChoicePicture';
import styles from './KubiChoice.module.css';

type Side = 'kubi' | 'skip';

/** How far the seam leans away from the pointer, edge to edge, in percent of the picture. */
const LEAN = 44;
/** The joined shape's outline, in px. */
const RING = 1.5;
/** The own-answer row, after the ready answers. */
const OWN_ROW = KUBI_LOOKS.length;

const rowOf = (look: KubiLook | null): number =>
  look === 'own' ? OWN_ROW : Math.max(0, KUBI_LOOKS.findIndex((l) => l.look === look));

/** Opens and closes the height of what it holds; closed, nothing in it can be reached. */
function Fold({ open, onOpened, children }: { open: boolean; onOpened?: () => void; children: ReactNode }) {
  const onTransitionEnd = (e: TransitionEvent<HTMLSpanElement>) => {
    if (open && e.target === e.currentTarget && e.propertyName === 'grid-template-rows') onOpened?.();
  };
  return (
    <span className={styles.fold} data-open={open || undefined} inert={!open} onTransitionEnd={onTransitionEnd}>
      <span className={styles.foldIn}>{children}</span>
    </span>
  );
}

/** The card's measures the joined shape is drawn from, in layout px. */
interface Box {
  width: number;
  height: number;
  top: number;
  tab: number;
}

/**
 * The picture and the Kubi button as one shape, behind both: the picture's
 * ground, reaching down around the button once it is picked. `still` follows a
 * new size at once, where a pick moves there.
 */
function JoinedShape({ box, joined, still }: { box: Box; joined: boolean; still: boolean }) {
  const at = { ...box, height: joined ? box.height : box.top };
  const outer = tabOutline(at);
  const inner = tabOutline({ ...at, inset: RING });
  return (
    <span className={styles.shape} data-still={still || undefined} aria-hidden>
      <span className={styles.fill} style={{ clipPath: `path("${outer}")` }} />
      <span className={styles.ring} style={{ clipPath: `path(evenodd, "${outer} ${inner}")` }} />
    </span>
  );
}

/**
 * The agent's opening question, "Design it in Kubi first" or "Skip, implement":
 * one picture with the two options as buttons under it, half drawn and half
 * code. Skip answers at once; Kubi's button joins the picture and unfolds what
 * to show first, and the picture previews the answer. Then it shrinks into the line it leaves in the chat.
 *
 * One piece of DOM through every step, so each one moves into the next. Where it
 * stands is the draft's or the recorded answer's to say (`state`); only what is
 * pointed at, focused or opened is its own.
 */
export function KubiChoice({
  sessionId,
  data,
  choice,
  state,
  voice,
  resolvedTs,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  choice: KubiChoiceQuestion;
  state: KubiChoiceState;
  voice?: boolean;
  resolvedTs?: number;
  /** See QuestionPrompt: Esc is left to what the card is in when it has nothing to go back to. */
  docked?: boolean;
}) {
  const { step, look, own } = state;
  const { requestId } = data;
  const phone = useIsPhone();
  const canApprove = useCanOnSession(sessionId, 'approvePermissions');
  const owner = useSessionOwner(sessionId);
  const asking = step === 'choice' || step === 'kubi';
  const skipped = step === 'skipped';
  // The follow-up stays through its own closing, but a card that was over from the start has none.
  const [live] = useState(asking);
  const [opened, setOpened] = useState(false);
  const [pointed, setPointed] = useState<KubiLook | null>(null);
  const [focused, setFocused] = useState<KubiLook | null>(null);

  const root = useRef<HTMLDivElement>(null);
  const tiles = useRef<HTMLDivElement>(null);
  const sides = useRef<Partial<Record<Side, HTMLElement | null>>>({});
  const rows = useRef<(HTMLElement | null)[]>([]);
  const note = useRef<HTMLButtonElement>(null);

  // Focus moves after the render that made its target reachable, and only for a gesture on this
  // card: an effect on the step alone would steal it when the answer comes by voice or elsewhere.
  const pendingFocus = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    target?.()?.focus({ preventScroll: true });
  });
  // Claimed once per request, so a keyboard answer needs no click to start.
  useEffect(() => {
    if (!canApprove || !asking) return;
    claimFocus(requestId, () => (step === 'kubi' ? rows.current[rowOf(look)] : sides.current.kubi));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The pointer's seam is an inline style: gone before the next step's own place is painted.
  useLayoutEffect(() => {
    tiles.current?.style.removeProperty('--kc-at');
  }, [step]);

  // Offsets, not client rects: those are scaled on Kubi's canvas. Not measured once answered, so
  // nothing chases the shrinking card.
  const [box, setBox] = useState<Box | null>(null);
  const [still, setStill] = useState(true);
  const [shapeStep, setShapeStep] = useState(step);
  if (step !== shapeStep) {
    setShapeStep(step);
    setStill(false);
  }
  useLayoutEffect(() => {
    const grid = tiles.current;
    if (!grid || !asking || !canApprove) return;
    let last = '';
    const measure = () => {
      const next = {
        width: grid.offsetWidth,
        height: grid.offsetHeight,
        top: grid.querySelector<HTMLElement>(`.${styles.stage}`)?.offsetHeight ?? 0,
        tab: sides.current.kubi?.offsetWidth ?? 0,
      };
      const key = Object.values(next).join();
      if (key === last) return;
      last = key;
      setBox(next);
      setStill(true);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [asking, canApprove]);

  // --- answering ---

  /** The latest draft, not this render's: dictation comes back later. */
  const change = (next: (d: AskDraft) => AskDraft) => setAskDraft(requestId, next(getAskDraft(requestId, 1)));
  /** Not sent (no connection): the card stays as it is, to try again. */
  const submit = (draft: AskDraft) => {
    const questions = [{ question: choice.question, options: [] }];
    if (sendAskAnswers(sessionId, requestId, data.input, questions, draft, 'you')) {
      pendingFocus.current = () => note.current;
    }
  };
  const kubi = () => {
    change((d) => pickKubi(d, choice));
    pendingFocus.current = () => rows.current[0];
  };
  const skip = () => submit(pickSkip(getAskDraft(requestId, 1), choice));
  const back = () => {
    change(backToChoice);
    pendingFocus.current = () => sides.current.kubi;
  };
  const pick = (next: KubiLook) => change((d) => pickLook(d, choice, next));
  const focusRow = (i: number) => rows.current[i]?.focus({ preventScroll: true });

  // The seam keeps away from the pointer, so the side it is over opens up. Written straight to the
  // element: a render per mouse move would be a lot for one number.
  const lean = (e: PointerEvent<HTMLDivElement>) => {
    if (step !== 'choice' || !canApprove || e.pointerType !== 'mouse') return;
    const box = e.currentTarget.getBoundingClientRect();
    const across = (e.clientX - box.left) / box.width;
    e.currentTarget.style.setProperty('--kc-at', `${50 + (0.5 - across) * LEAN}%`);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!asking || !canApprove) return;
    const modifiers = e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing;
    const choosing = step === 'choice';
    if (choosing && !modifiers && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      // A resting pointer no longer holds the seam: it goes with the focus.
      tiles.current?.style.removeProperty('--kc-at');
      sides.current[e.key === 'ArrowLeft' ? 'kubi' : 'skip']?.focus({ preventScroll: true });
      return;
    }
    const action = askKeyAction(e.key, {
      count: choosing ? 2 : KUBI_LOOKS.length,
      own: !choosing,
      typing: isTyping(e.target as HTMLElement),
      modifiers,
    });
    switch (action?.type) {
      case 'pick':
        e.preventDefault();
        // Held down, a key answers one step, not the next one too.
        if (e.repeat) return;
        if (!choosing) {
          pick(KUBI_LOOKS[action.index].look);
          focusRow(action.index);
        } else if (action.index === 0) kubi();
        else skip();
        return;
      case 'own':
        e.preventDefault();
        focusRow(OWN_ROW);
        return;
      case 'move': {
        if (choosing) return;
        e.preventDefault();
        focusRow(rows.current.indexOf(e.target as HTMLElement) + action.delta);
        return;
      }
      case 'enter': {
        // On an option or the button it is their own click; a held one is not a second answer.
        const at = rows.current.indexOf(e.target as HTMLElement);
        if (at < 0 && !e.repeat) return;
        e.preventDefault();
        if (e.repeat) return;
        // Enter picks, and once picked it starts.
        if (KUBI_LOOKS[at].look === look) submit(getAskDraft(requestId, 1));
        else pick(KUBI_LOOKS[at].look);
        return;
      }
      case 'back':
        if (!docked || !choosing) e.preventDefault();
        if (!choosing) back();
        return;
    }
  };

  const tile = (side: Side) => {
    const picked = side === 'kubi' ? step === 'kubi' || step === 'started' : skipped;
    const option = choice[side];
    const body = (
      <>
        <Fold open={asking}>
          <span className={styles.under}>
            <span className={styles.caption}>
              <span className={styles.mark}>{side === 'kubi' ? <KubiMark /> : <IconCode size={20} stroke={1.75} />}</span>
              <span className={styles.label}>
                <OptionLabel label={option.label} />
              </span>
              <span className={styles.desc}>{option.description}</span>
              {canApprove && !phone && (
                <span className={styles.key}>
                  <Keycap>{side === 'kubi' ? 1 : 2}</Keycap>
                </span>
              )}
            </span>
          </span>
        </Fold>
      </>
    );
    if (!canApprove) {
      return (
        <div className={styles.tile} data-side={side}>
          {body}
        </div>
      );
    }
    return (
      <button
        ref={(el) => {
          sides.current[side] = el;
        }}
        type="button"
        role="radio"
        aria-checked={picked}
        className={styles.tile}
        data-side={side}
        data-testid={`kubi-choice-${side}`}
        inert={!asking}
        onClick={() => {
          if (side === 'skip') skip();
          else if (step === 'choice') kubi();
        }}
      >
        {body}
      </button>
    );
  };

  const reveal = () => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    root.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  };

  const time = clockTime(resolvedTs);
  const pickedLook = KUBI_LOOKS.find((l) => l.look === look);
  const answer = look === 'own' ? own.trim() : (pickedLook?.label ?? '');
  const shown = step === 'kubi' ? (pointed ?? focused ?? look) : step === 'started' ? look : 'one';

  return (
    <div
      ref={root}
      className={`${cs.palette} ${styles.root}`}
      data-step={step}
      data-compact={phone || undefined}
      data-testid="kubi-choice"
      onKeyDown={onKeyDown}
    >
      <div
        ref={tiles}
        className={styles.tiles}
        role={canApprove ? 'radiogroup' : 'group'}
        aria-label={choice.question}
        onPointerMove={lean}
        onPointerLeave={(e) => e.currentTarget.style.removeProperty('--kc-at')}
      >
        {canApprove && box && <JoinedShape box={box} joined={step !== 'choice'} still={still} />}
        <KubiChoicePicture look={shown ?? 'few'} own={own} />
        {tile('kubi')}
        {tile('skip')}
      </div>
      {asking && !canApprove && (
        <div className={styles.waiting}>Waiting for {owner?.name ?? owner?.email ?? 'the owner'} to answer.</div>
      )}

      {live && canApprove && (
        <Fold open={step === 'kubi'} onOpened={reveal}>
          <div className={styles.below}>
            <FollowUp
              sessionId={sessionId}
              open={step === 'kubi'}
              look={look}
              own={own}
              phone={phone}
              focused={focused}
              rows={rows}
              onPick={pick}
              onType={(text) => change((d) => typeOwn(d, choice, text))}
              onDictated={(text) =>
                change((d) => typeOwn(d, choice, appendTranscript(d.questions[0]?.otherText ?? '', text)))
              }
              onPoint={setPointed}
              onFocused={setFocused}
              onStart={() => submit(getAskDraft(requestId, 1))}
            />
          </div>
        </Fold>
      )}

      {/* What it leaves behind: beside the shrunken picture, what was chosen, by whom and when. */}
      <button
        ref={note}
        type="button"
        className={styles.note}
        aria-expanded={opened}
        inert={asking}
        onClick={() => setOpened((o) => !o)}
      >
        <span className={styles.noteText}>
          <span className={styles.label}>{splitRecommended((skipped ? choice.skip : choice.kubi).label).label}</span>
          <span className={styles.desc}>
            {answer && !skipped && <span className={styles.answer}>{answer}</span>}
            {phone && time && <span>{answer && !skipped ? ` · ${time}` : time}</span>}
          </span>
        </span>
        {!phone && !asking && (
          <span className={styles.by}>
            <ByWhom actor={data.resolvedActor} voice={voice} verb="Answered" />
            {time ? ` · ${time}` : ''}
          </span>
        )}
        {opened ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
      </button>
      {!asking && (
        <Fold open={opened}>
          <div className={styles.below}>
            <AskCard phone={phone} testId="kubi-choice-log" label={choice.question}>
              <div className={askStyles.qSection}>
                <AskHeader mark="none" wrap dim title={choice.question} />
                <div className={askStyles.rows}>
                  {[choice.kubi, choice.skip].map((o, i) => (
                    <AskRow
                      key={o.label}
                      readOnly
                      picked={skipped === (i === 1)}
                      indicator={<Indicator kind="radio" on={skipped === (i === 1)} />}
                      label={<OptionLabel label={o.label} />}
                      description={o.description}
                    />
                  ))}
                </div>
              </div>
              {answer && !skipped && (
                <div className={askStyles.qSection}>
                  <AskHeader mark="none" wrap dim title={KUBI_FOLLOW_UP} />
                  <AnswerRows picked={pickedLook ? [pickedLook] : []} typed={look === 'own' ? answer : undefined} />
                </div>
              )}
            </AskCard>
          </div>
        </Fold>
      )}
    </div>
  );
}

/**
 * What to show first, on the ask card every question has. A click only selects
 * here, unlike there: the picture shows what an answer means, so it can be
 * looked at before Enter or the button sends it.
 */
function FollowUp({
  sessionId,
  open,
  look,
  own,
  phone,
  focused,
  rows,
  onPick,
  onType,
  onDictated,
  onPoint,
  onFocused,
  onStart,
}: {
  sessionId: string;
  open: boolean;
  look: KubiLook | null;
  own: string;
  phone: boolean;
  focused: KubiLook | null;
  /** The ready answers and the text field, for whoever moves focus here. */
  rows: React.RefObject<(HTMLElement | null)[]>;
  onPick: (look: KubiLook) => void;
  onType: (text: string) => void;
  onDictated: (text: string) => void;
  /** The answer under the pointer, for the picture. */
  onPoint: (look: KubiLook | null) => void;
  onFocused: (look: KubiLook | null) => void;
  onStart: () => void;
}) {
  const canDictate = useCanOnSession(sessionId, 'prompt');
  const dictation = useVoiceDictation(sessionId, (text) => {
    onDictated(text);
    rows.current[OWN_ROW]?.focus({ preventScroll: true });
  });
  const dictating = dictation.voice !== 'idle';
  useEffect(() => {
    if (dictating && !open) dictation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dictating]);

  const typing = focused === 'own' || own.trim().length > 0 || dictating;
  const point = (to: KubiLook) => ({ onMouseEnter: () => onPoint(to), onMouseLeave: () => onPoint(null) });
  const focusRow = (i: number) => rows.current[i]?.focus({ preventScroll: true });

  return (
    <AskCard phone={phone} testId="kubi-follow-up" label={KUBI_FOLLOW_UP}>
      <div className={askStyles.qSection}>
        <AskHeader mark="none" wrap title={KUBI_FOLLOW_UP} />
        <div className={askStyles.rows} role="radiogroup" aria-label={KUBI_FOLLOW_UP}>
          {KUBI_LOOKS.map((l, i) => (
            <div key={l.look} {...point(l.look)}>
              <AskRow
                rowRef={(el) => {
                  rows.current[i] = el;
                }}
                role="radio"
                ariaChecked={look === l.look}
                picked={look === l.look}
                focused={focused === l.look}
                tabIndex={look === l.look || (look === 'own' && i === 0) ? 0 : -1}
                indicator={<Indicator kind="radio" on={look === l.look} />}
                label={l.label}
                description={l.description}
                keyLabel={phone ? undefined : i + 1}
                onFocus={() => onFocused(l.look)}
                onBlur={() => onFocused(null)}
                onClick={() => onPick(l.look)}
              />
            </div>
          ))}
          <label
            className={askStyles.row}
            data-own
            data-picked={look === 'own' || undefined}
            data-focused={focused === 'own' || undefined}
            data-nokey={phone || typing || undefined}
            {...point('own')}
          >
            <Indicator kind="glyph" glyph="✎" />
            <span className={askStyles.own}>
              <input
                ref={(el) => {
                  rows.current[OWN_ROW] = el;
                }}
                className={askStyles.ownInput}
                placeholder="Something else — say what you want to see…"
                aria-label="Your own answer"
                value={own}
                onFocus={() => {
                  onFocused('own');
                  if (own.trim()) onPick('own');
                }}
                onBlur={() => onFocused(null)}
                onChange={(e) => onType(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (own.trim() && !dictating && !e.repeat) onStart();
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    focusRow(OWN_ROW - 1);
                  } else if (e.key === 'Escape') {
                    // Out of the field first; a second Esc goes back to the choice.
                    e.preventDefault();
                    e.stopPropagation();
                    focusRow(0);
                  }
                }}
              />
              {typing && canDictate && (
                <DictateButton dictation={dictation} iconSize={14} size="sm" showTimer keepFocus />
              )}
            </span>
            {!phone && !typing && (
              <span className={askStyles.rowKey}>
                <Keycap>{OWN_ROW + 1}</Keycap>
              </span>
            )}
          </label>
          <DictationError dictation={dictation} />
        </div>
      </div>
      <AskFooter hints={phone ? undefined : <KeyHints count={KUBI_LOOKS.length} own />}>
        {/* Not while words are still on their way: they would be left behind. */}
        <UnstyledButton className={cs.primaryButton} disabled={dictating} onClick={onStart}>
          Start designing
        </UnstyledButton>
      </AskFooter>
    </AskCard>
  );
}
