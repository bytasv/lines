import { isSessionActive, isSessionInterruptible } from '@lines/shared';
import type { SessionStatus, WorkflowState } from '@lines/shared';
import { formatDuration, formatSpendUsd, formatTokens } from './format.ts';

/**
 * What the workflow header (components/WorkflowLine.tsx) draws for a run's state.
 * Pure: no store, no React, tested in server/src/workflowHeader.test.ts.
 */

/** `filling` is never derived: `trail` draws it between a step's end and the next one. */
export type HeaderPhase =
  | 'not-started'
  | 'running'
  | 'asking'
  | 'stopping'
  | 'filling'
  | 'parked'
  | 'compacting'
  | 'advancing'
  | 'failed'
  | 'interrupted'
  | 'stalled'
  | 'resumable'
  | 'finished';

export interface HeaderButton {
  kind: 'approve' | 'settle' | 'start' | 'continue';
  label: string;
  busy?: boolean;
  disabled?: boolean;
  /** Asks before it acts. */
  confirm?: boolean;
}

export interface HeaderView {
  phase: HeaderPhase;
  /** The step it is on, from 0. */
  at: number;
  note: string;
  /** The rest of the note, dropped when there is little room. */
  more?: string;
  /** Neither the button nor a banner says it, so a phone gives it a line of its own. */
  unusual?: boolean;
  button: HeaderButton | null;
}

export interface HeaderInput {
  state: Pick<
    WorkflowState,
    'started' | 'stepIndex' | 'stepStatuses' | 'stepFailure' | 'stepGoal' | 'advancing' | 'advanceOnComplete'
  >;
  status: SessionStatus;
  /** Per step, whether it goes on by itself; undefined when its content is not available here. */
  autoAdvance: (boolean | undefined)[];
  /** Background tasks the session's CLI still runs. Any implicit advance (auto-
   *  advance, an approved plan, a met goal) is held server-side while there are any
   *  (see WorkflowEngine.holdForBackground). */
  backgroundCount: number;
  /** The step's goal as its chip labels it (GoalChip's `goalStatusLabel`). */
  goalLabel?: string;
  /** A Studio concept is being chosen in the transcript, and that choice is the approval. */
  choosingConcept: boolean;
  /** The step's package has produced nothing to hand over yet. */
  packageBlocked: boolean;
  /** The session is in Plan's Design mode: settling asks for the plan, whose card is the gate. */
  planDesign: boolean;
  /** Approving renders the Studio preview. */
  rendersNext: boolean;
}

/** Whether a light passes through the current segment. */
export const isWorking = (phase: HeaderPhase) => phase === 'running' || phase === 'stopping';

/** Whether the current segment is full, though the run has not left it. */
export const isFull = (phase: HeaderPhase) =>
  phase === 'filling' ||
  phase === 'parked' ||
  phase === 'compacting' ||
  phase === 'advancing' ||
  phase === 'resumable';

/** Whether a step stops for you. Empty for the last one, or one whose content is not available here. */
export function gateWords(autoAdvance: boolean | undefined, last: boolean): string {
  if (last || autoAdvance === undefined) return '';
  return autoAdvance ? 'goes on by itself' : 'waits for you';
}

/** What follows a step, as the note beside it. */
export function gateNote(autoAdvance: boolean | undefined, last: boolean): string {
  if (last) return 'the last step';
  const words = gateWords(autoAdvance, last);
  return words && `then ${words}`;
}

const startButton: HeaderButton = { kind: 'start', label: 'Start step', confirm: true };

export function headerView(input: HeaderInput): HeaderView {
  const { state, status, backgroundCount } = input;
  const count = state.stepStatuses.length;
  const at = Math.min(Math.max(state.stepIndex, 0), Math.max(count - 1, 0));
  const step = state.stepStatuses[at];
  const last = at === count - 1;
  const view = (phase: HeaderPhase, note: string, rest: Partial<HeaderView> = {}): HeaderView => ({
    phase,
    at,
    note,
    button: null,
    ...rest,
  });

  if (!state.started) return view('not-started', '');

  /** Server-owned: an approve is in flight and the step's output is being consolidated. */
  const advancing = !!state.advancing;
  /** A force-advance stopped the live turn and the advance waits on it settling. */
  const stopping = state.advanceOnComplete === 'interrupted';

  // Ahead of the error: skipping a failed step advances with the session still in it.
  if (advancing) {
    return view('advancing', input.autoAdvance[at] ? 'Done' : 'Approved', { more: ' — wrapping up the output…' });
  }
  if (count > 0 && state.stepStatuses.every((s) => s === 'done')) return view('finished', '');
  if (stopping) return view('stopping', 'Stopping', { more: ' — the next step starts once it settles' });

  const goal = state.stepGoal?.stepIndex === at ? state.stepGoal : undefined;
  const live = isSessionInterruptible(status);

  if (step === 'waiting-approval') {
    /** A parked step with a live turn over it can only be a manual compaction — nothing
     *  else runs a turn on a parked step. The server refuses approve/force-advance for
     *  the duration (see WorkflowEngine.approve), so the button must not offer it. */
    const compacting = live;
    /** Parked only because the main thread ended its turn while background agents
     *  work on; their result opens a turn that re-opens the step. Approve stays
     *  available — the user may still proceed without waiting, after a confirm. */
    const backgroundBusy = backgroundCount > 0;
    const approve: HeaderButton = {
      // Approving in Design mode would hand the next step chat text and no plan.
      kind: input.planDesign ? 'settle' : 'approve',
      label: input.planDesign ? 'Settle plan' : input.rendersNext ? 'Approve & render' : 'Approve',
      busy: compacting,
      disabled: input.packageBlocked,
      // Proceeding past live background tasks sends their report into the next step.
      confirm: backgroundBusy,
    };
    if (state.stepFailure && !compacting) {
      // The red alert carries Retry and Skip step. Without it (the session has left
      // the error, say through a compaction) the way past the step has to be here.
      const alerted = status === 'error' || input.packageBlocked;
      return view('failed', 'Stopped on an error', { button: alerted ? null : approve });
    }
    if (input.choosingConcept) return view('parked', 'choose a concept below');
    if (compacting) {
      return view('compacting', 'Compacting context', {
        more: ' — still waiting for you',
        unusual: true,
        button: approve,
      });
    }
    if (backgroundBusy) {
      const one = backgroundCount === 1;
      return view('parked', `Waiting on ${backgroundCount} background ${one ? 'task' : 'tasks'}`, {
        more: ` — continues when ${one ? 'it reports' : 'they report'} back`,
        unusual: true,
        button: approve,
      });
    }
    // The goal says why the step stopped.
    const ended = goal && goal.status !== 'active' && goal.status !== 'evaluating' && input.goalLabel;
    return view('parked', ended ? `Goal ${ended.toLowerCase()}` : 'Finished', {
      more: ' — approve, or reply to keep iterating',
      button: approve,
    });
  }

  if (step === 'running') {
    if (status === 'error') return view('failed', 'Stopped on an error');
    if (status === 'waiting-permission') return view('asking', 'waiting for your answer');
    // The judge runs between turns, with none of them live.
    if (goal?.status === 'evaluating') return view('running', 'checking its goal');
    if (!live) return view('interrupted', 'Interrupted');
    if (goal?.status === 'active') {
      const turn = goal.turnsUsed > 0 ? `, turn ${goal.turnsUsed} of ${goal.maxTurns}` : '';
      return view('running', `working towards its goal${turn}`);
    }
    return view('running', gateNote(input.autoAdvance[at], last));
  }

  if (step === 'done') {
    /** The advance marked the current step done but never started the next one (a bridge
     *  death mid-consolidation). Deliberately NOT gated on isSessionActive: the session
     *  status is whatever it was before the approve — usually the stale 'waiting-approval'
     *  from the park — and `advancing` is the only honest marker of a live advance. */
    return view('resumable', 'Done, but the next step never started', {
      unusual: true,
      button: { kind: 'continue', label: 'Continue' },
    });
  }

  if (status === 'error') return view('failed', 'Stopped on an error', { button: startButton });
  // Pending under a live turn: its first prompt is on the way.
  if (isSessionActive(status)) return view('running', gateNote(input.autoAdvance[at], last));
  /** The current step never got its first turn and nothing is in flight to give it one
   *  (an advance that died mid-flight) — so only the user can start it. */
  return view('stalled', 'Never started', {
    more: ', and nothing is running',
    unusual: true,
    button: startButton,
  });
}

/** How long a finished segment fills before the next one opens, as on the boot splash. */
export const FILL_MS = 380;

/**
 * What to draw now, given what is on screen, and for how long before `next` may
 * replace it (0: nothing is held back). Approve is never held back.
 */
export function trail(shown: HeaderView | null, next: HeaderView): { draw: HeaderView; hold: number } {
  if (!shown) return { draw: next, hold: 0 };
  const same = shown.at === next.at;
  const worked = isWorking(shown.phase) || shown.phase === 'asking' || shown.phase === 'filling';

  if (next.phase === 'advancing' && same && shown.button) {
    return { draw: { ...next, note: 'Approved', button: { ...shown.button, busy: true } }, hold: 0 };
  }
  // Leaving a step that was at work: its segment fills up first.
  if (worked && (next.at > shown.at || next.phase === 'finished' || (next.phase === 'advancing' && same))) {
    return { draw: { ...shown, phase: 'filling', button: null }, hold: FILL_MS };
  }
  // An advance broadcasts the next step as pending before its turn starts, and a
  // settled turn leaves its step running until the engine has decided. Both read
  // as trouble only when they last.
  const passing = next.phase === 'stalled' || next.phase === 'interrupted';
  if (passing && !(same && shown.phase === next.phase)) {
    return { draw: shown.button ? { ...shown, button: { ...shown.button, busy: true } } : shown, hold: FILL_MS };
  }
  return { draw: next, hold: 0 };
}

/** What a step, or a whole run, has cost and taken. */
export interface StepFigures {
  usd: number;
  /** The amount is an estimate, not money the provider reported. */
  estimated: boolean;
  tokens: number;
  durationMs: number;
  /** ms epoch the turn under way started; its time is not in `durationMs` yet. */
  since?: number;
}

/** "$1.12 · 2m 4s", with tokens in place of a price where the model has none. */
export function figuresText({ usd, estimated, tokens, durationMs, since }: StepFigures, now: number): string {
  const ms = durationMs + (since === undefined ? 0 : Math.max(0, now - since));
  return [
    usd > 0 ? formatSpendUsd(usd, estimated) : tokens > 0 ? `${formatTokens(tokens)} tokens` : '',
    ms > 0 ? formatDuration(ms) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function totalFigures(steps: StepFigures[]): StepFigures {
  return steps.reduce<StepFigures>(
    (sum, s) => ({
      usd: sum.usd + s.usd,
      estimated: sum.estimated || (s.estimated && s.usd > 0),
      tokens: sum.tokens + s.tokens,
      durationMs: sum.durationMs + s.durationMs,
    }),
    { usd: 0, estimated: false, tokens: 0, durationMs: 0 },
  );
}
