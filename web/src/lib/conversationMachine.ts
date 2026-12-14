/**
 * Conversation mode's turn-taking rules, as a pure step function: an event in,
 * the next state and the effects to run out. `useConversation` owns the
 * microphone, the player and the socket and does what the effects say; every
 * decision lives here, so it is tested without a browser
 * (server/src/conversationMachine.test.ts).
 */
import { classifyUtterance, isEcho } from './voiceIntent.ts';

export type ConversationPhase = 'listening' | 'hearing' | 'transcribing' | 'thinking' | 'speaking' | 'confirm-stop';

/** How long the stop dialog waits for a yes. */
export const CONFIRM_STOP_MS = 10_000;

export const LINE_CONFIRM_STOP = 'Stop the agent? Say yes to confirm.';
export const LINE_CARRY_ON = 'Okay, carrying on.';

export interface MachineState {
  /** Voice activity is in progress (after the detector's start). */
  hearing: boolean;
  /** Utterances sent to whisper and not back yet. */
  transcribing: number;
  /** The player has audio playing or queued. */
  speaking: boolean;
  /** Playback was paused because the user started talking over it. */
  playbackPaused: boolean;
  /** A turn is running in the session. */
  turnRunning: boolean;
  /** The stop dialog is up until this time (ms epoch); null when it is not. */
  confirmUntil: number | null;
  muted: boolean;
}

export const INITIAL_STATE: MachineState = {
  hearing: false,
  transcribing: 0,
  speaking: false,
  playbackPaused: false,
  turnRunning: false,
  confirmUntil: null,
  muted: false,
};

export type MachineEvent =
  | { type: 'vadStart' }
  | { type: 'vadCancel' }
  /** The utterance ended and was sent to whisper. */
  | { type: 'vadEnd' }
  | {
      type: 'transcript';
      text: string;
      now: number;
      /** Intents are English only. */
      english: boolean;
      /** What was spoken aloud recently, for the echo filter. */
      recentSpoken: readonly string[];
      /** The session has a turn `interrupt` would stop. */
      interruptible: boolean;
    }
  | { type: 'transcriptFailed' }
  | { type: 'speaking'; speaking: boolean }
  | { type: 'turn'; running: boolean }
  | { type: 'tick'; now: number }
  | { type: 'mute'; muted: boolean }
  /** The Yes / Keep going buttons of the stop dialog. */
  | { type: 'confirm'; yes: boolean };

export type Effect =
  | { type: 'pausePlayback' }
  | { type: 'resumePlayback' }
  /** Stop playback and drop everything queued: the text is on screen. */
  | { type: 'flushPlayback' }
  | { type: 'say'; text: string }
  | { type: 'send'; text: string }
  | { type: 'interrupt' }
  | { type: 'repeat' }
  | { type: 'exit' };

export function phaseOf(state: MachineState): ConversationPhase {
  if (state.confirmUntil !== null) return 'confirm-stop';
  if (state.hearing) return 'hearing';
  if (state.transcribing > 0) return 'transcribing';
  if (state.speaking && !state.playbackPaused) return 'speaking';
  if (state.turnRunning) return 'thinking';
  return 'listening';
}

export function step(state: MachineState, event: MachineEvent): { state: MachineState; effects: Effect[] } {
  const effects: Effect[] = [];
  let next: MachineState = state;
  const set = (patch: Partial<MachineState>) => {
    next = { ...next, ...patch };
  };

  switch (event.type) {
    case 'vadStart':
      if (state.muted) break;
      set({ hearing: true });
      // Barge-in: hush at once; whether it was speech is known only later.
      if (state.speaking && !state.playbackPaused) {
        set({ playbackPaused: true });
        effects.push({ type: 'pausePlayback' });
      }
      break;
    case 'vadCancel':
      set({ hearing: false });
      if (state.playbackPaused && state.transcribing === 0) {
        set({ playbackPaused: false });
        effects.push({ type: 'resumePlayback' });
      }
      break;
    case 'vadEnd':
      set({ hearing: false, transcribing: state.transcribing + 1 });
      break;
    case 'transcriptFailed': {
      set({ transcribing: Math.max(0, state.transcribing - 1) });
      if (state.playbackPaused && next.transcribing === 0 && !state.hearing) {
        set({ playbackPaused: false });
        effects.push({ type: 'resumePlayback' });
      }
      break;
    }
    case 'transcript': {
      set({ transcribing: Math.max(0, state.transcribing - 1) });
      const confirming = state.confirmUntil !== null;
      const intent = classifyUtterance(event.text, { confirming, english: event.english });
      // Our own voice coming back is dropped, but only ever as a would-be prompt: a
      // command is the user answering us. The stop dialog itself says "yes", so a
      // spoken "Yes" (or "Yes, stop") right after it read as its echo, and the
      // dialog timed out instead of stopping the agent.
      const noise = intent.kind === 'noise' || (intent.kind === 'prompt' && isEcho(event.text, event.recentSpoken));
      if (noise) {
        // Noise or our own voice: carry on as if nothing was said.
        if (state.playbackPaused && next.transcribing === 0 && !state.hearing) {
          set({ playbackPaused: false });
          effects.push({ type: 'resumePlayback' });
        }
        break;
      }
      // A real utterance: what was being read out is dropped, it is on screen.
      if (state.playbackPaused || (state.speaking && intent.kind !== 'repeat')) {
        set({ playbackPaused: false, speaking: false });
        effects.push({ type: 'flushPlayback' });
      }
      if (confirming) {
        set({ confirmUntil: null });
        if (intent.kind === 'yes') {
          // Stopping the agent ends the conversation too: there is nothing left to talk over.
          effects.push({ type: 'interrupt' }, { type: 'exit' });
          break;
        }
        if (intent.kind === 'no' || intent.kind === 'stop') {
          effects.push({ type: 'say', text: LINE_CARRY_ON });
          break;
        }
        // Anything else cancels the dialog and is what it sounds like.
      }
      switch (intent.kind) {
        case 'stop':
          if (event.interruptible) {
            set({ confirmUntil: event.now + CONFIRM_STOP_MS });
            effects.push({ type: 'say', text: LINE_CONFIRM_STOP });
          }
          // Only the speech was playing: flushing it was the whole stop.
          break;
        case 'repeat':
          effects.push({ type: 'flushPlayback' }, { type: 'repeat' });
          break;
        case 'exit':
          effects.push({ type: 'exit' });
          break;
        case 'prompt':
          effects.push({ type: 'send', text: intent.text });
          break;
        case 'yes':
        case 'no':
          // Only reachable while confirming, handled above.
          break;
      }
      break;
    }
    case 'speaking':
      set({ speaking: event.speaking, ...(event.speaking ? {} : { playbackPaused: false }) });
      // It ran out just as barge-in paused it (the last sound ended a moment before
      // the pause landed): the player is still paused, and would swallow every
      // later line in silence.
      if (!event.speaking && state.playbackPaused) effects.push({ type: 'resumePlayback' });
      break;
    case 'turn':
      set({ turnRunning: event.running });
      // The turn ended on its own: nothing left to stop.
      if (!event.running && state.confirmUntil !== null) set({ confirmUntil: null });
      break;
    case 'tick':
      if (state.confirmUntil !== null && event.now >= state.confirmUntil) {
        set({ confirmUntil: null });
        effects.push({ type: 'say', text: LINE_CARRY_ON });
      }
      break;
    case 'mute':
      set({ muted: event.muted, ...(event.muted ? { hearing: false } : {}) });
      if (event.muted && state.playbackPaused) {
        set({ playbackPaused: false });
        effects.push({ type: 'resumePlayback' });
      }
      break;
    case 'confirm':
      if (state.confirmUntil === null) break;
      set({ confirmUntil: null });
      if (event.yes) effects.push({ type: 'interrupt' }, { type: 'exit' });
      else effects.push({ type: 'say', text: LINE_CARRY_ON });
      break;
  }
  return { state: next, effects };
}
