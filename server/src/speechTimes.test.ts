import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { hear, hearWith, soundIn, type Ears } from './speechTimes.ts';

/** What is said, and when: with every word's time, with whisper alone, and with neither. */

const SR = 16000;
/** Sound at `level` for each stretch, and a faint hiss between. */
function recording(seconds: number, stretches: [from: number, to: number][], level = 8000): Int16Array {
  const s = Int16Array.from({ length: seconds * SR }, (_, i) => (i % 2 ? 12 : -12));
  for (const [from, to] of stretches) for (let i = from * SR; i < to * SR; i++) s[i] = Math.sin(i / 8) * level;
  return s;
}
function wavOf(s: Int16Array): Buffer {
  const head = Buffer.from('RIFF....WAVEfmt \x10\0\0\0', 'latin1');
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(1, 2);
  fmt.writeUInt32LE(SR, 4);
  // As ffmpeg writes it: with a chunk of its own before the samples.
  const list = Buffer.from('LIST\x05\0\0\0hello\0data', 'latin1');
  const size = Buffer.alloc(4);
  size.writeUInt32LE(s.byteLength);
  return Buffer.concat([head, fmt, list, size, Buffer.from(s.buffer, s.byteOffset, s.byteLength)]);
}
const near = (got: { from: number; to: number }[], want: [number, number][]) => {
  assert.equal(got.length, want.length, JSON.stringify(got));
  want.forEach(([from, to], i) => assert.ok(Math.abs(got[i].from - from) < 0.03 && Math.abs(got[i].to - to) < 0.03, JSON.stringify(got[i])));
};

const none: Ears = { times: () => null, transcribe: () => Promise.reject(new Error('No model here.')) };
afterEach(() => hearWith(none));
const spoken = (text: string) => [{ from: 1, to: 2.5, text, words: [[1, 'one'], [1.4, 'two']] as [number, string][] }];

test('sound is what lies between the pauses, in a loud recording and in a quiet one', () => {
  const parts: [number, number][] = [[0.5, 2], [2.4, 3], [5, 5.8]];
  near(soundIn(recording(7, parts)), parts);
  near(soundIn(recording(7, parts, 700)), parts);
  near(soundIn(recording(4, [[1, 1.5], [1.6, 2]])), [[1, 2]]);
  near(soundIn(recording(4, [[1, 1.04]])), []);
  near(soundIn(recording(2, [])), []);
});

test('with the models for it, every word has its time', async () => {
  hearWith({ ...none, times: async () => spoken('This is what the turnip said to the light in the fridge.') });
  assert.deepEqual(await hear(wavOf(recording(3, [[1, 2.5]]))), { stretches: spoken('This is what the turnip said to the light in the fridge.') });
});

test('in another language whisper says the words, of the longest stretch first, and they keep its times', async () => {
  const asked: { language: string; seconds: number }[] = [];
  const lithuanian = [{ from: 1, to: 2, text: 'Labas rytas mažas ropės vaike', words: [] }, { from: 3, to: 6, text: 'Užmerk akis ir klausyk pasakos apie šaldytuvą', words: [] }];
  hearWith({
    times: async () => lithuanian,
    transcribe: async (wav, o) => {
      asked.push({ language: o.language, seconds: Math.round((Buffer.from(wav, 'base64').readUInt32LE(40) / 2 / SR) * 10) / 10 });
      o.onLanguage?.('lt');
      return `whisper ${asked.length}`;
    },
  });
  const heard = await hear(wavOf(recording(7, [[1, 2], [3, 6]])));
  assert.deepEqual(asked, [{ language: 'auto', seconds: 3.3 }, { language: 'lt', seconds: 1.3 }]);
  assert.deepEqual(heard.stretches, [{ from: 1, to: 2, text: 'whisper 2' }, { from: 3, to: 6, text: 'whisper 1' }]);
  assert.match(heard.missing!, /English/);

  hearWith({ ...none, times: async () => lithuanian });
  const alone = await hear(wavOf(recording(7, [[1, 2], [3, 6]])));
  assert.deepEqual(alone.stretches, lithuanian);
  assert.match(alone.missing!, /may be wrong/);
});

test('without those models the pauses are there all the same, with whisper’s words or with none', async () => {
  const wav = wavOf(recording(5, [[1, 2], [3, 4]]));
  hearWith({ ...none, transcribe: async () => 'heard' });
  const heard = await hear(wav);
  near(heard.stretches, [[1, 2], [3, 4]]);
  assert.deepEqual(heard.stretches.map((s) => s.text), ['heard', 'heard']);
  assert.match(heard.missing!, /conversation mode/);

  hearWith(none);
  const silent = await hear(wav);
  near(silent.stretches, [[1, 2], [3, 4]]);
  assert.deepEqual([silent.stretches[0].text, silent.missing], [undefined, 'Where there is sound is known, not what is said: No model here.']);

  hearWith({ ...none, times: () => Promise.reject(new Error('The speech helper stopped.')) });
  near((await hear(wav)).stretches, [[1, 2], [3, 4]]);
});

test('a stopped turn stops the listening', async () => {
  const turn = new AbortController();
  let calls = 0;
  hearWith({ ...none, transcribe: async () => (calls++, turn.abort(), 'heard') });
  await hear(wavOf(recording(5, [[1, 2], [3, 4]])), turn.signal);
  assert.equal(calls, 1);
});
