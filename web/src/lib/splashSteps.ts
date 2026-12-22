/**
 * The steps of a start as the boot splash shows them, and what its line does to
 * follow them. No DOM in here: lib/splashLine.ts draws it, lib/splash.ts feeds it.
 */

export type StepId = 'signin' | 'machines' | 'connect' | 'load' | 'open';

const STEPS: readonly StepId[] = ['signin', 'machines', 'connect', 'load', 'open'];

/** The caption for a step. web/index.html and splash-guard.js hold the first one of each start. */
export function stepText(step: StepId, machine = 'your machine'): string {
  switch (step) {
    case 'signin':
      return 'Signing in…';
    case 'machines':
      return 'Finding your machines…';
    case 'connect':
      return `Connecting to ${machine}…`;
    case 'load':
      return 'Loading sessions and projects…';
    case 'open':
      return 'Opening your session…';
  }
}

/**
 * Which steps a splash shows when it comes up on `step`, and how many of them are
 * already behind it. Signing in and finding machines are only part of a hosted
 * start; one that begins past them (local, a machine switch, on from a gate) is
 * three steps long.
 */
export function stepsFor(step: StepId): { steps: readonly StepId[]; at: number } {
  const steps = step === 'signin' || step === 'machines' ? STEPS : STEPS.slice(2);
  return { steps, at: steps.indexOf(step) };
}

/** The line's measures in px, from the CSS variables in loader.css. */
export interface Shape {
  length: number;
  gap: number;
  /** A segment, and the one of the step under way. */
  narrow: number;
  wide: number;
}

/** Where segment `i` ends while the segment of step `focus` is the wide one. */
export function segmentEnd({ gap, narrow, wide }: Shape, focus: number, i: number): number {
  return (i + 1) * narrow + i * gap + (i >= focus ? wide - narrow : 0);
}

/** Where a fill up to and with segment `i` ends: in the middle of the gap, out of sight. */
export function fillEdge(shape: Shape, count: number, focus: number, i: number): number {
  if (i < 0) return 0;
  return i >= count - 1 ? shape.length : segmentEnd(shape, focus, i) + shape.gap / 2;
}

export interface LineState {
  /** The step whose segment is the wide one. */
  focus: number;
  /** How many segments are filled, or filling: past `focus` once its own is. */
  filled: number;
  stuck: boolean;
}

/** Where the app has got to. */
export interface Want {
  at: number;
  stuck: boolean;
}

export interface Move {
  kind: 'fill' | 'unfill' | 'go' | 'stick' | 'unstick';
  /** The line once the move is made. */
  line: LineState;
}

/** The segment under way is filling, or has just filled, and the next is not open yet. */
export function isFilling(line: LineState): boolean {
  return line.filled > line.focus;
}

/**
 * The one next thing the line does to get to where the app is; null once it is
 * there. A step fills to its end before the next one opens, and the steps that
 * ended meanwhile are caught up in that same move. Going back fills nothing.
 */
export function nextMove(line: LineState, want: Want): Move | null {
  const go: Move = { kind: 'go', line: { focus: want.at, filled: want.at, stuck: false } };
  if (want.at < line.focus) return go;
  if (isFilling(line)) {
    return want.at > line.focus ? go : { kind: 'unfill', line: { ...line, filled: line.focus } };
  }
  if (want.at > line.focus) return { kind: 'fill', line: { ...line, filled: line.focus + 1 } };
  if (want.stuck !== line.stuck) {
    return { kind: want.stuck ? 'stick' : 'unstick', line: { ...line, stuck: want.stuck } };
  }
  return null;
}

/**
 * Whether the app has turned back on a fill under way, which then does not play
 * out first. An offline machine reads as connected for a moment (ws.ts opens the
 * socket to the relay before it learns that nobody is behind it).
 */
export function turnsBack(line: LineState, want: Want): boolean {
  return isFilling(line) && want.at <= line.focus;
}
