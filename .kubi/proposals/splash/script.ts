/*
 * A start of the app as the preview plays it: the steps the splash goes through,
 * each in three tenses, and what can hold one up. They are the captions the
 * splash shows today (web/src/main.tsx, ConnectingMachine.tsx), in their order.
 */

export type StepId = 'signin' | 'machines' | 'connect' | 'load' | 'open';
export type Trouble = 'slow' | 'offline';
export type Scenario = 'normal' | 'fast' | 'slow' | 'offline' | 'switch';
/** The states of the real splash (web/src/lib/splash.ts) the preview goes through. */
export type SplashState = 'shown' | 'finishing' | 'leaving' | 'hidden';

export interface Step {
  id: StepId;
  /** The words up to where the tenses part: "Connect", then "", "ing" or "ed". */
  stem: string;
  next: string;
  now: string;
  done: string;
  rest: string;
  /** Its chapter on the player. */
  chapter: string;
}

/** One moment of a start: what the splash shows, and for how long. */
export interface Beat {
  key: string;
  chapter: string;
  ms: number;
  /** Index of the step under way; the number of steps once all are done. */
  at: number;
  trouble: Trouble | null;
  splash: SplashState;
}

export interface Script {
  machine: string;
  steps: Step[];
  beats: Beat[];
}

/** What a direction draws from. */
export interface View {
  machine: string;
  steps: Step[];
  at: number;
  trouble: Trouble | null;
  splash: SplashState;
  /** Before Play: a still. */
  still: boolean;
}

function stepsFor(machine: string): Step[] {
  return [
    { id: 'signin', stem: 'Sign', next: '', now: 'ing', done: 'ed', rest: ' in', chapter: 'Sign in' },
    { id: 'machines', stem: 'F', next: 'ind', now: 'inding', done: 'ound', rest: ' your machines', chapter: 'Machines' },
    { id: 'connect', stem: 'Connect', next: '', now: 'ing', done: 'ed', rest: ` to ${machine}`, chapter: 'Connect' },
    { id: 'load', stem: 'Load', next: '', now: 'ing', done: 'ed', rest: ' sessions and projects', chapter: 'Sessions' },
    { id: 'open', stem: 'Open', next: '', now: 'ing', done: 'ed', rest: ' your session', chapter: 'Open' },
  ];
}

/** Slow enough to watch each step. */
const PACE: Record<StepId, number> = { signin: 1300, machines: 1200, connect: 2000, load: 1600, open: 1300 };
/** A warm start: most steps are over before they can be read. */
const FAST: Record<StepId, number> = { signin: 280, machines: 180, connect: 420, load: 320, open: 260 };

/** The mark's settle and hold, and the splash's fade, as long as they are in the app. */
const FINISH_MS = 780;
const LEAVE_MS = 560;

export function scriptFor(scenario: Scenario): Script {
  const machine = scenario === 'switch' ? 'Mac mini' : 'MacBook Pro';
  const all = stepsFor(machine);
  // Switching machines from inside the app: signed in already, and the list is there.
  const steps = scenario === 'switch' ? all.slice(2) : all;
  const pace = scenario === 'fast' ? FAST : PACE;
  const beats: Beat[] = [];
  const shown = (key: string, chapter: string, ms: number, at: number, trouble: Trouble | null = null) =>
    beats.push({ key, chapter, ms, at, trouble, splash: 'shown' });

  steps.forEach((step, i) => {
    shown(step.id, step.chapter, pace[step.id], i);
    if (step.id !== 'connect') return;
    if (scenario === 'slow') shown('slow', 'Slow', 3800, i, 'slow');
    if (scenario === 'offline') {
      shown('offline', 'Offline', 4200, i, 'offline');
      shown('retry', 'Reconnect', 1600, i);
    }
  });

  const over = { at: steps.length, trouble: null };
  beats.push({ key: 'finish', chapter: 'Done', ms: FINISH_MS, splash: 'finishing', ...over });
  beats.push({ key: 'leave', chapter: 'App', ms: LEAVE_MS, splash: 'leaving', ...over });
  beats.push({ key: 'app', chapter: 'App', ms: 1500, splash: 'hidden', ...over });
  return { machine, steps, beats };
}
