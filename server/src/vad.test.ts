import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createVad, type VadEvent } from '../../web/src/lib/vad.ts';

/** Feed `ms` of a constant level in 50 ms buffers; collect events. */
function feed(vad: ReturnType<typeof createVad>, level: number, ms: number, out: VadEvent[]) {
  for (let t = 0; t < ms; t += 50) {
    const e = vad.push(level, 50);
    if (e) out.push(e);
  }
}

describe('createVad', () => {
  test('a quiet room settles the floor and stays quiet', () => {
    const vad = createVad();
    const events: VadEvent[] = [];
    feed(vad, 0.003, 2000, events);
    assert.deepEqual(events, []);
    assert.ok(vad.floor() < 0.005);
  });

  test('onset needs ~200 ms of speech; a blip does not start one', () => {
    const vad = createVad({ onsetMs: 200 });
    const events: VadEvent[] = [];
    feed(vad, 0.003, 1000, events);
    feed(vad, 0.2, 100, events);
    feed(vad, 0.003, 500, events);
    assert.deepEqual(events, []);
    feed(vad, 0.2, 250, events);
    const first = events[0] as VadEvent | undefined;
    assert.equal(first?.type, 'start');
    assert.equal(first?.startMs, 1600);
  });

  test('the hangover ends the utterance after the pause', () => {
    const vad = createVad({ hangoverMs: 900 });
    const events: VadEvent[] = [];
    feed(vad, 0.003, 1000, events);
    feed(vad, 0.2, 1000, events);
    // A short dip inside the utterance does not end it.
    feed(vad, 0.003, 400, events);
    feed(vad, 0.2, 500, events);
    assert.equal(events.length, 1);
    feed(vad, 0.003, 1000, events);
    const end = events[1];
    assert.equal(end?.type, 'end');
    if (end?.type === 'end') {
      assert.equal(end.startMs, 1000);
      assert.equal(end.endMs, 2900);
      assert.equal(end.speechMs, 1500);
    }
    assert.equal(vad.speaking(), false);
  });

  test('less than the minimum speech is cancelled, not ended', () => {
    const vad = createVad({ onsetMs: 100, minSpeechMs: 300, hangoverMs: 500 });
    const events: VadEvent[] = [];
    feed(vad, 0.003, 1000, events);
    feed(vad, 0.2, 200, events);
    feed(vad, 0.003, 600, events);
    assert.deepEqual(
      events.map((e) => e.type),
      ['start', 'cancel'],
    );
  });

  test('steady loud noise raises the floor slowly but quiet lowers it fast', () => {
    const vad = createVad();
    const events: VadEvent[] = [];
    feed(vad, 0.05, 1000, events);
    const raised = vad.floor();
    feed(vad, 0.003, 1000, events);
    assert.ok(vad.floor() < raised);
  });
});
