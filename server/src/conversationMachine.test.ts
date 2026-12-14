import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  CONFIRM_STOP_MS,
  INITIAL_STATE,
  LINE_CARRY_ON,
  LINE_CONFIRM_STOP,
  phaseOf,
  step,
  type MachineEvent,
  type MachineState,
} from '../../web/src/lib/conversationMachine.ts';

/** Run events in order; return the final state and every effect. */
function run(events: MachineEvent[], from: MachineState = INITIAL_STATE) {
  let state = from;
  const effects: ReturnType<typeof step>['effects'] = [];
  for (const e of events) {
    const r = step(state, e);
    state = r.state;
    effects.push(...r.effects);
  }
  return { state, effects };
}

const heard = (text: string, over: Partial<Extract<MachineEvent, { type: 'transcript' }>> = {}): MachineEvent => ({
  type: 'transcript',
  text,
  now: 1000,
  english: true,
  recentSpoken: [],
  interruptible: true,
  ...over,
});

describe('conversation machine', () => {
  test('phases: listening, hearing, transcribing, thinking, speaking', () => {
    let s = INITIAL_STATE;
    assert.equal(phaseOf(s), 'listening');
    s = step(s, { type: 'vadStart' }).state;
    assert.equal(phaseOf(s), 'hearing');
    s = step(s, { type: 'vadEnd' }).state;
    assert.equal(phaseOf(s), 'transcribing');
    s = step(s, { type: 'turn', running: true }).state;
    s = step(s, heard('fix the tests')).state;
    assert.equal(phaseOf(s), 'thinking');
    s = step(s, { type: 'speaking', speaking: true }).state;
    assert.equal(phaseOf(s), 'speaking');
  });

  test('a prompt is sent; the server decides steer, queue or new turn', () => {
    const { effects } = run([{ type: 'vadStart' }, { type: 'vadEnd' }, heard('also update the docs')]);
    assert.deepEqual(effects, [{ type: 'send', text: 'also update the docs' }]);
  });

  test('barge-in pauses playback; noise resumes it', () => {
    const { state, effects } = run([
      { type: 'speaking', speaking: true },
      { type: 'vadStart' },
      { type: 'vadEnd' },
      heard('Thank you.'),
    ]);
    assert.deepEqual(effects, [{ type: 'pausePlayback' }, { type: 'resumePlayback' }]);
    assert.equal(state.playbackPaused, false);
  });

  test('playback that ran out as barge-in paused it leaves the player resumed, so later lines are heard', () => {
    const { state, effects } = run([
      { type: 'speaking', speaking: true },
      { type: 'vadStart' },
      // The last sound ended a moment before the pause landed.
      { type: 'speaking', speaking: false },
      { type: 'vadEnd' },
      heard('Thank you.'),
    ]);
    assert.deepEqual(effects, [{ type: 'pausePlayback' }, { type: 'resumePlayback' }]);
    assert.equal(state.playbackPaused, false);
  });

  test('a click the detector cancels resumes playback', () => {
    const { effects } = run([{ type: 'speaking', speaking: true }, { type: 'vadStart' }, { type: 'vadCancel' }]);
    assert.deepEqual(effects, [{ type: 'pausePlayback' }, { type: 'resumePlayback' }]);
  });

  test('an echo of what was spoken resumes playback, not a prompt', () => {
    const { effects } = run([
      { type: 'speaking', speaking: true },
      { type: 'vadStart' },
      { type: 'vadEnd' },
      heard('the tests all pass now', { recentSpoken: ['The tests all pass now.'] }),
    ]);
    assert.deepEqual(effects, [{ type: 'pausePlayback' }, { type: 'resumePlayback' }]);
  });

  test('a real utterance over the speech flushes it and is sent', () => {
    const { effects } = run([
      { type: 'speaking', speaking: true },
      { type: 'vadStart' },
      { type: 'vadEnd' },
      heard('use postgres instead'),
    ]);
    assert.deepEqual(effects, [{ type: 'pausePlayback' }, { type: 'flushPlayback' }, { type: 'send', text: 'use postgres instead' }]);
  });

  test('stop asks for confirmation; yes stops the agent and ends the conversation', () => {
    const asked = run([{ type: 'turn', running: true }, { type: 'vadEnd' }, heard('stop')]);
    assert.deepEqual(asked.effects, [{ type: 'say', text: LINE_CONFIRM_STOP }]);
    assert.equal(phaseOf(asked.state), 'confirm-stop');
    const yes = run([{ type: 'vadEnd' }, heard('yes')], asked.state);
    assert.deepEqual(yes.effects, [{ type: 'interrupt' }, { type: 'exit' }]);
    assert.equal(yes.state.confirmUntil, null);
  });

  test('the answer to the stop dialog is not taken for its echo (the dialog itself says "yes")', () => {
    for (const answer of ['Yes.', 'Yes, stop.']) {
      const { effects } = run([
        { type: 'turn', running: true },
        { type: 'vadStart' },
        { type: 'vadEnd' },
        heard('Stop.'),
        { type: 'vadStart' },
        { type: 'vadEnd' },
        heard(answer, { recentSpoken: [LINE_CONFIRM_STOP] }),
      ]);
      assert.deepEqual(effects, [{ type: 'say', text: LINE_CONFIRM_STOP }, { type: 'interrupt' }, { type: 'exit' }], answer);
    }
    // A "stop" that shares its word with something just read out still stops.
    const { effects } = run([heard('Stop.', { recentSpoken: ['Stopping the dev server, then stop the watcher.'] })]);
    assert.deepEqual(effects, [{ type: 'say', text: LINE_CONFIRM_STOP }]);
  });

  test('no cancels; the timeout cancels; anything else cancels and is sent', () => {
    const asked = run([{ type: 'vadEnd' }, heard('stop')]).state;
    assert.deepEqual(run([{ type: 'vadEnd' }, heard('no, keep going')], asked).effects, [{ type: 'say', text: LINE_CARRY_ON }]);

    const early = run([{ type: 'tick', now: 1000 + CONFIRM_STOP_MS - 1 }], asked);
    assert.deepEqual(early.effects, []);
    const timedOut = run([{ type: 'tick', now: 1000 + CONFIRM_STOP_MS }], asked);
    assert.deepEqual(timedOut.effects, [{ type: 'say', text: LINE_CARRY_ON }]);
    assert.equal(phaseOf(timedOut.state), 'listening');

    const other = run([{ type: 'vadEnd' }, heard('rename the function instead')], asked);
    assert.deepEqual(other.effects, [{ type: 'send', text: 'rename the function instead' }]);
  });

  test('stop with only the speech playing just stops the speech', () => {
    const { state, effects } = run([
      { type: 'speaking', speaking: true },
      { type: 'vadStart' },
      { type: 'vadEnd' },
      heard('stop', { interruptible: false }),
    ]);
    assert.deepEqual(effects, [{ type: 'pausePlayback' }, { type: 'flushPlayback' }]);
    assert.equal(state.confirmUntil, null);
  });

  test('the buttons answer the dialog too, and a turn that ends closes it', () => {
    const asked = run([{ type: 'vadEnd' }, heard('stop')]).state;
    assert.deepEqual(run([{ type: 'confirm', yes: true }], asked).effects, [{ type: 'interrupt' }, { type: 'exit' }]);
    assert.deepEqual(run([{ type: 'confirm', yes: false }], asked).effects, [{ type: 'say', text: LINE_CARRY_ON }]);
    assert.equal(run([{ type: 'turn', running: false }], asked).state.confirmUntil, null);
  });

  test('repeat and exit', () => {
    assert.deepEqual(run([{ type: 'vadEnd' }, heard('say that again')]).effects, [{ type: 'flushPlayback' }, { type: 'repeat' }]);
    assert.deepEqual(run([{ type: 'vadEnd' }, heard('end conversation')]).effects, [{ type: 'exit' }]);
  });

  test('while a plan waits, speech is still just a prompt (the bridge turns it into plan feedback)', () => {
    const { effects } = run([{ type: 'turn', running: true }, { type: 'vadEnd' }, heard('make step two smaller')]);
    assert.deepEqual(effects, [{ type: 'send', text: 'make step two smaller' }]);
  });

  test('muted: voice activity is ignored', () => {
    const { state, effects } = run([{ type: 'mute', muted: true }, { type: 'speaking', speaking: true }, { type: 'vadStart' }]);
    assert.equal(state.hearing, false);
    assert.deepEqual(effects, []);
  });
});
