import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { ActionIcon, Drawer, HoverCard, Loader, Menu, Popover, Tooltip, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconCheck, IconChevronDown } from '@tabler/icons-react';
import { useIsPhone } from '../lib/layout';
import {
  figuresText,
  isFull,
  isWorking,
  trail,
  type HeaderButton,
  type HeaderView,
  type StepFigures,
} from '../lib/workflowHeader';
import composer from './Composer.module.css';
import styles from './WorkflowLine.module.css';

/*
 * A workflow above its transcript, drawn as the boot splash draws a start
 * (loader.css): a line with a segment per step, the one under way wide with a light
 * passing through it, and one row of words that turn as it moves on. The words open
 * the list of steps; the next move is always the last thing on the right.
 *
 * Only draws. What it says comes from lib/workflowHeader.ts, what it does from
 * WorkflowStepper.
 */

export interface LineStep {
  name: string;
  figures: StepFigures;
  /** Whether it stops for you, in the list, for a step still to come. */
  gate: string;
  /** The same as the note beside it: "then waits for you". */
  next: string;
  /** It has started, so the transcript has a place to jump to. */
  started: boolean;
  /** Its settings, on hover in the list. */
  details: ReactNode;
  /** "Update available", in the list. */
  update: ReactNode;
}

export interface SettingsSection {
  title: string;
  choices: { label: string; hint?: string; disabled?: boolean; onClick: () => void }[];
}

export interface WorkflowLineProps {
  workflowName: string;
  steps: LineStep[];
  view: HeaderView;
  /** The whole run's figures, once it has finished. */
  total: StepFigures;
  settings: SettingsSection[];
  /** The bridge is out of reach, so nothing can be sent. */
  offline: boolean;
  onAct: (kind: HeaderButton['kind']) => void;
  onStep: (i: number) => void;
  /** Something opened from the list lies over it: a click there is not a click away. */
  listHeld: boolean;
  onListClose: () => void;
}

/** `view` with the pauses `trail` puts between two steps. */
function useTrail(view: HeaderView): HeaderView {
  const shown = useRef<HeaderView | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const { draw, hold } = trail(shown.current, view);
  useLayoutEffect(() => {
    shown.current = draw;
  });
  const latest = useRef(view);
  latest.current = view;
  // One timer per pause: the state may change again while it runs.
  useEffect(() => {
    if (!hold) return;
    const timer = setTimeout(() => {
      shown.current = latest.current;
      redraw();
    }, hold);
    return () => clearTimeout(timer);
  }, [hold]);
  return draw;
}

/** Ticks on its own while a turn runs, so only the figures render every second. */
function Figures({ value }: { value: StepFigures }) {
  const live = value.since !== undefined;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  return <>{figuresText(value, now)}</>;
}

/** Words stacked in one place. The active one shows; the ones before it left upwards, the rest wait below. */
function Roll({ items, active, className }: { items: string[]; active: number; className: string }) {
  const root = useRef<HTMLSpanElement>(null);
  const said = items[active];
  useLayoutEffect(() => {
    const el = root.current;
    const now = el?.querySelector<HTMLElement>(`[data-place='now']`);
    if (!el || !now) return;
    const fit = () => (el.style.width = `${now.offsetWidth + 1}px`);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(now);
    return () => observer.disconnect();
  }, [active, said]);
  return (
    <span className={`${styles.roll} ${className}`} ref={root}>
      {items.map((text, i) => (
        <span
          key={i}
          data-place={i < active ? 'past' : i > active ? 'ahead' : 'now'}
          aria-hidden={i !== active || undefined}
        >
          {text}
        </span>
      ))}
    </span>
  );
}

function Line({
  steps,
  view,
  lit,
  onPeek,
  onStep,
}: Pick<WorkflowLineProps, 'steps' | 'view' | 'onStep'> & {
  /** The segment to lift: the one under the pointer, here or in the list. */
  lit: number | null;
  onPeek: (i: number | null) => void;
}) {
  const finished = view.phase === 'finished';
  // The line lights up once for a run that ends on screen, not for one opened finished.
  const [bornFinished] = useState(finished);
  return (
    <div
      className={styles.line}
      role="group"
      aria-label="Workflow steps"
      data-finished={finished || undefined}
      data-flash={(finished && !bornFinished) || undefined}
      onPointerLeave={() => onPeek(null)}
    >
      {steps.map((step, i) => {
        const now = i === view.at && !finished && view.phase !== 'not-started';
        const full = finished || (view.phase !== 'not-started' && i < view.at) || (now && isFull(view.phase));
        return (
          <button
            key={i}
            type="button"
            className={styles.hit}
            // The list is the way in for a keyboard.
            tabIndex={-1}
            aria-label={`Step ${i + 1}: ${step.name}`}
            aria-disabled={!step.started || undefined}
            data-now={now || undefined}
            data-full={full || undefined}
            data-started={step.started || undefined}
            data-failed={(now && view.phase === 'failed') || undefined}
            data-lit={lit === i || undefined}
            // A mouse only: after a tap nothing would take the words back.
            onPointerEnter={(e: PointerEvent) => e.pointerType === 'mouse' && onPeek(i)}
            onClick={step.started ? () => onStep(i) : undefined}
          >
            <span className={styles.segment}>
              {/* Transcript finds these by their DOM order, one per step, and writes
                  their width: how far the step is scrolled through. Whether the step
                  is done is the transform's to say. */}
              <span
                className={styles.fill}
                data-progress-fill
                data-on={full || undefined}
                data-filling={(now && view.phase === 'filling') || undefined}
              />
              {now && isWorking(view.phase) && <span className={styles.light} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Every step, in the popover or the sheet. Holds no `[data-progress-fill]`: see Line. */
function StepRows({
  steps,
  view,
  phone,
  onPoint,
  onPick,
}: Pick<WorkflowLineProps, 'steps' | 'view'> & {
  phone: boolean;
  onPoint: (i: number | null) => void;
  onPick: (i: number) => void;
}) {
  return (
    <div className={styles.rows} data-phone={phone || undefined} onPointerLeave={() => onPoint(null)}>
      {steps.map((step, i) => {
        const started = view.phase !== 'not-started';
        const state = view.phase === 'finished' || (started && i < view.at) ? 'done' : started && i === view.at ? 'now' : 'ahead';
        const { usd, tokens, durationMs, since } = step.figures;
        const spent = usd > 0 || tokens > 0 || durationMs > 0 || since !== undefined;
        return (
          <div key={i} className={styles.row} data-state={state} data-started={step.started || undefined}>
            <HoverCard
              disabled={phone}
              openDelay={350}
              closeDelay={80}
              position="right-start"
              width={240}
              shadow="md"
              withArrow
            >
              <HoverCard.Target>
                <button
                  type="button"
                  className={styles.rowButton}
                  aria-current={state === 'now' ? 'step' : undefined}
                  aria-disabled={!step.started || undefined}
                  onPointerEnter={(e) => e.pointerType === 'mouse' && onPoint(i)}
                  onClick={step.started ? () => onPick(i) : undefined}
                >
                  <span className={styles.mark}>{state === 'done' ? <IconCheck size={12} stroke={2.5} /> : <i />}</span>
                  <span className={styles.rowName}>{step.name}</span>
                  <span className={styles.rowSide}>
                    {spent ? <Figures value={step.figures} /> : step.gate}
                    {/* A phone has no hover card to say it in. */}
                    {phone && usd > 0 && tokens > 0 && ` · ${tokens.toLocaleString()} tokens`}
                  </span>
                </button>
              </HoverCard.Target>
              <HoverCard.Dropdown>{step.details}</HoverCard.Dropdown>
            </HoverCard>
            {step.update}
          </div>
        );
      })}
    </div>
  );
}

/** The composer's menu motion (Composer.tsx), from above instead of below. */
const DROP_MOTION = {
  transition: {
    in: { opacity: 1, transform: 'translateY(0)' },
    out: { opacity: 0, transform: 'translateY(-6px)' },
    transitionProperty: 'opacity, transform',
  },
  duration: 240,
  timingFunction: 'cubic-bezier(0.22, 1.15, 0.36, 1)',
};

/** Everything about the step and the ones after it that is not the next move. */
function Settings({ sections }: { sections: SettingsSection[] }) {
  return (
    <Menu
      position="bottom-end"
      offset={6}
      width={256}
      transitionProps={DROP_MOTION}
      classNames={{
        dropdown: `${composer.palette} ${composer.menu}`,
        label: composer.menuLabel,
        item: composer.menuItem,
      }}
    >
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" size={22} aria-label="Step settings" className={styles.tune}>
          <IconAdjustmentsHorizontal size={14} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {sections.map((section) => (
          <div key={section.title}>
            <Menu.Label className={styles.sectionTitle}>{section.title}</Menu.Label>
            {section.choices.map((choice) => (
              <Menu.Item key={choice.label} disabled={choice.disabled} onClick={choice.onClick}>
                <div className={composer.menuRow}>
                  <span className={composer.menuItemLabel}>{choice.label}</span>
                  {choice.hint && <span className={composer.menuItemHint}>{choice.hint}</span>}
                </div>
              </Menu.Item>
            ))}
          </div>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

/** The next move. It slides in when the step waits and out once it has moved on. */
function NextMove({
  button,
  offline,
  onAct,
}: {
  button: HeaderButton | null;
  offline: boolean;
  onAct: WorkflowLineProps['onAct'];
}) {
  // Kept to slide out with its label on.
  const last = useRef(button);
  if (button) last.current = button;
  const shown = last.current;
  const off = !button || button.disabled || offline;
  return (
    <span className={styles.go} data-on={button ? true : undefined}>
      <span className={styles.goClip}>
        {shown && (
          <UnstyledButton
            className={`${composer.primaryButton} ${styles.goButton}`}
            // Busy is server-owned, so every tab agrees and the loader cannot hang on a
            // dropped message. Not `disabled`: that would fade it and take the focus.
            data-busy={shown.busy || undefined}
            aria-busy={shown.busy || undefined}
            disabled={off && !shown.busy}
            onClick={() => button && !off && !button.busy && onAct(button.kind)}
          >
            <span>{shown.label}</span>
            {shown.busy && <Loader size={12} color="currentColor" />}
          </UnstyledButton>
        )}
      </span>
    </span>
  );
}

export function WorkflowLine({
  workflowName,
  steps,
  view: next,
  total,
  settings,
  offline,
  onAct,
  onStep,
  listHeld,
  onListClose,
}: WorkflowLineProps) {
  const isPhone = useIsPhone();
  const view = useTrail(next);
  const [peek, setPeek] = useState<number | null>(null);
  /** The row under the pointer in the list: lifts its segment, leaves the words alone. */
  const [pointed, setPointed] = useState<number | null>(null);
  const [listOpen, setListOpen] = useState(false);
  /** The words last turned for the pointer, which wants an answer sooner than a step that moved on. */
  const [quick, setQuick] = useState(false);
  useEffect(() => setQuick(false), [view.at, view.phase]);

  const closeList = () => {
    setListOpen(false);
    setPointed(null);
    onListClose();
  };
  const toggleList = () => (listOpen ? closeList() : setListOpen(true));
  const pick = (i: number) => {
    onStep(i);
    closeList();
  };

  const count = steps.length;
  const { phase } = view;
  // With no step to speak of, the words are about the run.
  const whole = peek === null && (phase === 'finished' || phase === 'not-started');
  const shown = peek ?? view.at;
  const step = steps[shown];
  const current = shown === view.at && phase !== 'finished' && phase !== 'not-started';
  const past = phase === 'finished' || (phase !== 'not-started' && shown < view.at);
  const note = whole ? '' : current ? view.note : past ? 'done' : step?.next;
  const more = current ? view.more : undefined;
  const unusual = current && !!view.unusual;
  const figures = whole ? (phase === 'finished' ? total : undefined) : step?.figures;

  const rows = <StepRows steps={steps} view={view} phone={isPhone} onPoint={setPointed} onPick={pick} />;

  return (
    <div
      className={`${styles.root} ${composer.palette} lines-transcript-column`}
      data-quick={quick || undefined}
      data-acting={(view.button && peek === null) || undefined}
      data-phone={isPhone || undefined}
    >
      <Line
        steps={steps}
        view={view}
        lit={peek ?? pointed}
        onStep={onStep}
        onPeek={(i) => {
          setQuick(true);
          setPeek(i);
        }}
      />
      <div className={styles.words}>
        <Popover
          opened={!isPhone && listOpen}
          onChange={(o) => !o && closeList()}
          position="bottom-start"
          offset={6}
          width={320}
          trapFocus
          returnFocus
          closeOnClickOutside={!listHeld}
          closeOnEscape={!listHeld}
          transitionProps={DROP_MOTION}
          classNames={{ dropdown: `${composer.palette} ${composer.menu} ${styles.tones}` }}
        >
          <Popover.Target>
            <button
              type="button"
              className={styles.said}
              aria-expanded={listOpen}
              aria-label={`${whole ? workflowName : `Step ${view.at + 1} of ${count}: ${steps[view.at]?.name}`}. Show every step`}
              onClick={toggleList}
            >
              <Roll
                className={styles.name}
                items={[...steps.map((s) => s.name), phase === 'not-started' ? workflowName : 'Workflow finished']}
                active={whole ? count : shown}
              />
              <span className={styles.place}>
                {whole ? (
                  `${count} ${count === 1 ? 'step' : 'steps'}`
                ) : (
                  <>
                    <span className={styles.word}>Step </span>
                    <Roll className={styles.digit} items={steps.map((_, i) => String(i + 1))} active={shown} />
                    {` of ${count}`}
                  </>
                )}
              </span>
              <span className={styles.chevron} data-open={listOpen || undefined} data-update={steps.some((s) => s.update) || undefined}>
                <IconChevronDown size={12} />
              </span>
            </button>
          </Popover.Target>
          <Popover.Dropdown>{rows}</Popover.Dropdown>
        </Popover>
        {note && (
          <span className={`${styles.note} ${styles.turn}`} data-unusual={unusual || undefined} key={`${shown} ${note}`}>
            {note}
            {more && <span className={styles.more}>{more}</span>}
          </span>
        )}
        {figures && (
          <Tooltip
            label={`${figures.tokens.toLocaleString()} tokens spent`}
            disabled={figures.tokens === 0}
            withArrow
            fz="xs"
          >
            <span className={`${styles.figures} ${styles.turn}`} key={`${shown} ${whole}`}>
              <Figures value={figures} />
            </span>
          </Tooltip>
        )}
        <span className={styles.end}>
          {settings.length > 0 && <Settings sections={settings} />}
          <NextMove button={view.button} offline={offline} onAct={onAct} />
        </span>
      </div>
      {/* Over the page rather than wedged into it: in place, the list would push the
          conversation down by its height every time you check where you are. The same
          bottom sheet the composer's Options uses. */}
      <Drawer
        opened={isPhone && listOpen}
        onClose={closeList}
        position="bottom"
        size="auto"
        padding="sm"
        title={phase === 'not-started' ? workflowName : `Step ${view.at + 1} of ${count}`}
        classNames={{ content: `lines-mobile-sheet ${styles.tones}`, inner: 'lines-mobile-sheet-inner' }}
      >
        <div className="lines-safe-bottom">{rows}</div>
      </Drawer>
    </div>
  );
}
