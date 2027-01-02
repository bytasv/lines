import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  cleanText,
  createVoicePipeline,
  downloadModels,
  type HelperReply,
  type HelperRequest,
  type VoiceEventOut,
  type VoicePipeline,
} from './voicePipeline.ts';

const tick = () => new Promise((r) => setImmediate(r));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SR = 16000;

function modelDir(present = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-voice-'));
  if (present) fs.writeFileSync(path.join(dir, '.lines-complete'), 'x');
  return dir;
}

/**
 * A pipeline over a fake helper that answers asr/turn/clip from scripts, the way
 * the real one would after a decode. Events from the "VAD" are sent by the test.
 */
async function harness(
  opts: {
    language?: string;
    asr?: string[];
    turn?: number[];
    whisper?: string[];
    detected?: string;
    user?: string;
    /** Runs before the stream opens (to give the pipeline a remembered language). */
    seed?: (pipeline: VoicePipeline) => Promise<void>;
  } = {},
) {
  const sent: HelperRequest[] = [];
  let reply!: (r: HelperReply) => void;
  const asr = [...(opts.asr ?? [])];
  const turn = [...(opts.turn ?? [])];
  const whisperTexts = [...(opts.whisper ?? [])];
  const whisperCalls: { language: string; translate: boolean; detect: boolean }[] = [];
  const pipeline = createVoicePipeline({
    spawnHelper: (onReply) => {
      reply = onReply;
      return {
        send: (req) => {
          sent.push(req);
          setImmediate(() => {
            if (req.op === 'load') reply({ type: 'ready' });
            else if (req.op === 'asr' || req.op === 'asrWav') reply({ type: 'asr', id: req.id, text: asr.shift() ?? '' });
            else if (req.op === 'turn') reply({ type: 'turn', id: req.id, p: turn.shift() ?? 0 });
            else if (req.op === 'clip') reply({ type: 'clip', id: req.id, wav: 'UklGRg==' });
          });
        },
        kill: () => {},
      };
    },
    runtimeAvailable: () => true,
    modelDir: modelDir(),
    transcribe: async (_wav, o) => {
      whisperCalls.push({ language: o.language, translate: o.translate, detect: Boolean(o.onLanguage) });
      if (o.onLanguage && opts.detected) o.onLanguage(opts.detected);
      return whisperTexts.shift() ?? '';
    },
    unfinishedExtraMs: 30,
    partialEveryMs: 0,
  });
  const events: VoiceEventOut[] = [];
  await opts.seed?.(pipeline);
  assert.equal(pipeline.open('link', 'st1', { language: opts.language ?? 'en', pauseMs: 450, user: opts.user }, (e) => events.push(e)), true);
  await tick();
  await tick();
  const hid = (sent.find((r) => r.op === 'open') as { stream: string }).stream;
  const speech = (atSec: number) => reply({ type: 'speech', stream: hid, at: atSec * SR });
  const segment = (startSec: number, endSec: number) =>
    reply({ type: 'segment', stream: hid, start: startSec * SR, end: endSec * SR, total: (endSec + 0.45) * SR });
  const settle = async () => {
    for (let i = 0; i < 6; i++) await tick();
  };
  return { pipeline, sent, events, hid, reply: (r: HelperReply) => reply(r), speech, segment, settle, whisperCalls };
}

const kinds = (events: VoiceEventOut[]) => events.map((e) => (e.text ? `${e.event}:${e.text}` : e.event));

test('voice pipeline: a recording on this machine, with the time of its words', async () => {
  const stretches = [{ from: 0.5, to: 2, text: 'All right.', words: [[0.5, 'All'], [0.8, 'right.']] as [number, string][] }];
  const made = (ready: boolean) => {
    const sent: HelperRequest[] = [];
    let reply!: (r: HelperReply) => void;
    const pipeline = createVoicePipeline({
      spawnHelper: (onReply) => {
        reply = onReply;
        return {
          send: (req) => {
            sent.push(req);
            setImmediate(() => reply(req.op === 'times' ? { type: 'times', id: req.id, stretches } : { type: 'ready' }));
          },
          kill: () => {},
        };
      },
      runtimeAvailable: () => ready,
      modelDir: modelDir(),
      transcribe: async () => '',
    });
    return { pipeline, sent };
  };
  const h = made(true);
  assert.deepEqual(await h.pipeline.times('/tmp/speech.wav'), stretches);
  assert.deepEqual(h.sent.map((r) => r.op), ['load', 'times']);
  h.pipeline.shutdown();
  assert.equal(made(false).pipeline.times('/tmp/speech.wav'), null);
});

describe('voice pipeline: when a turn is over', () => {
  test('a finished English turn is sent at the pause, transcribed by Parakeet', async () => {
    const h = await harness({ asr: ['Run the tests.'], turn: [0.9] });
    h.speech(1);
    h.segment(1, 2.5);
    await h.settle();
    assert.deepEqual(kinds(h.events), ['speech', 'utterance:Run the tests.']);
    assert.equal(h.events[1].language, 'en');
    const asrReq = h.sent.find((r) => r.op === 'asr') as { from: number; to: number };
    // Pre-roll before the detected start; Smart Turn hears 200 ms of the pause.
    assert.deepEqual([asrReq.from, asrReq.to], [0.7 * SR, 2.5 * SR]);
    const turnReq = h.sent.find((r) => r.op === 'turn') as { from: number; to: number };
    assert.deepEqual([turnReq.from, turnReq.to], [0.7 * SR, 2.7 * SR]);
    h.pipeline.shutdown();
  });

  test('an unfinished turn waits, then goes anyway when the speaker stays quiet', async () => {
    // Real time, not a fake clock: a fake clock also fires timers left by other turns, and under load that broke this test.
    const h = await harness({ asr: ['So I want to see if the'], turn: [0.05] });
    h.speech(0.5);
    h.segment(0.5, 2);
    await h.settle();
    // While it waits, all that was heard is shown: the speaker sees their last words too.
    assert.deepEqual(kinds(h.events), ['speech', 'partial:So I want to see if the']);
    // The quiet wait is 30 ms here: well past it, with room for a slow machine.
    await wait(250);
    assert.deepEqual(kinds(h.events), ['speech', 'partial:So I want to see if the', 'utterance:So I want to see if the']);
    h.pipeline.shutdown();
  });

  test('speech that resumes joins the same turn', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = await harness({ asr: ['So I want to see if the', 'So I want to see if the conversation works.'], turn: [0.05, 0.95] });
    h.speech(0.5);
    h.segment(0.5, 2);
    await h.settle();
    h.speech(3);
    t.mock.timers.tick(60);
    assert.deepEqual(kinds(h.events), ['speech', 'partial:So I want to see if the'], 'resuming cancels the wait');
    h.segment(3, 4.2);
    await h.settle();
    assert.deepEqual(kinds(h.events), [
      'speech',
      'partial:So I want to see if the',
      'utterance:So I want to see if the conversation works.',
    ]);
    // Each pause transcribes the whole utterance so far, not just the newest stretch.
    const asrReqs = h.sent.filter((r) => r.op === 'asr') as { from: number; to: number }[];
    assert.deepEqual(
      asrReqs.map((r) => [r.from, r.to]),
      [
        [0.2 * SR, 2 * SR],
        [0.2 * SR, 4.2 * SR],
      ],
    );
    h.pipeline.shutdown();
  });

  test('a stream whose speech goes to whisper warms it at once', async () => {
    let warmed = 0;
    const p = createVoicePipeline({
      spawnHelper: () => ({ send: () => {}, kill: () => {} }),
      runtimeAvailable: () => true,
      modelDir: modelDir(),
      transcribe: async () => '',
      warmWhisper: () => warmed++,
    });
    p.open('l', 'en', { language: 'en' }, () => {});
    assert.equal(warmed, 0);
    p.open('l', 'lt', { language: 'lt' }, () => {});
    assert.equal(warmed, 1);
    p.shutdown();
  });

  test('an announced list waits even when it sounds finished', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = await harness({ asr: ["Okay, so let's do three things."], turn: [0.9] });
    h.speech(0.2);
    h.segment(0.2, 2);
    await h.settle();
    assert.deepEqual(kinds(h.events), ['speech', "partial:Okay, so let's do three things."]);
    h.pipeline.shutdown();
  });

  test('noise is discarded: a burst too short for a segment, or a segment with no words', async () => {
    const a = await harness();
    a.speech(1);
    a.reply({ type: 'quiet', stream: a.hid });
    await a.settle();
    assert.deepEqual(kinds(a.events), ['speech', 'discard']);
    a.pipeline.shutdown();
    const b = await harness({ asr: [''], turn: [0.9] });
    b.speech(1);
    b.segment(1, 1.4);
    await b.settle();
    assert.deepEqual(kinds(b.events), ['speech', 'discard']);
    b.pipeline.shutdown();
  });
});

describe('voice pipeline: which transcriber', () => {
  test('Lithuanian goes to whisper', async () => {
    const h = await harness({ language: 'lt', whisper: ['Paleisk testus.'], turn: [0.9] });
    h.speech(0.3);
    h.segment(0.3, 2);
    await h.settle();
    assert.ok(h.sent.some((r) => r.op === 'clip'));
    assert.ok(!h.sent.some((r) => r.op === 'asr'));
    assert.deepEqual(h.whisperCalls, [{ language: 'lt', translate: false, detect: false }]);
    assert.deepEqual(kinds(h.events), ['speech', 'utterance:Paleisk testus.']);
    h.pipeline.shutdown();
  });

  test('auto: whisper detects the language once, then English goes to Parakeet', async () => {
    const h = await harness({ language: 'auto', whisper: ['Run the tests.'], asr: ['And the linter.'], turn: [0.9, 0.9], detected: 'en' });
    h.speech(0.3);
    h.segment(0.3, 1.5);
    await h.settle();
    assert.deepEqual(h.whisperCalls, [{ language: 'auto', translate: false, detect: true }]);
    h.speech(3);
    h.segment(3, 4);
    await h.settle();
    assert.equal(h.whisperCalls.length, 1);
    assert.deepEqual(kinds(h.events), ['speech', 'utterance:Run the tests.', 'speech', 'utterance:And the linter.']);
    h.pipeline.shutdown();
  });

  test('a caption of the utterance so far while it is spoken', async () => {
    const h = await harness({ asr: ['So I want'] });
    h.speech(0.2);
    h.pipeline.audio('link', 'st1', Buffer.alloc(3200).toString('base64'));
    await h.settle();
    assert.deepEqual(kinds(h.events), ['speech', 'partial:So I want']);
    h.pipeline.shutdown();
  });
});

describe('voice pipeline: dictation', () => {
  test('fillers out, first letter up', () => {
    assert.equal(cleanText('Uh can we look into that how this could be integrated and um what should that be?'), 'Can we look into that how this could be integrated and what should that be?');
    assert.equal(cleanText('Can you check why uh the session list is slow?'), 'Can you check why the session list is slow?');
    assert.equal(cleanText('- [BLANK_AUDIO] Run the tests.'), 'Run the tests.');
    assert.equal(cleanText('Summary of the hummus'), 'Summary of the hummus');
  });

  test('a dictated WAV goes to Parakeet in one request', async () => {
    const sent: HelperRequest[] = [];
    let reply!: (r: HelperReply) => void;
    const p = createVoicePipeline({
      spawnHelper: (onReply) => {
        reply = onReply;
        return {
          send: (req) => {
            sent.push(req);
            setImmediate(() => {
              if (req.op === 'load') reply({ type: 'ready' });
              if (req.op === 'asrWav') reply({ type: 'asr', id: req.id, text: ' Run the tests. ' });
            });
          },
          kill: () => {},
        };
      },
      runtimeAvailable: () => true,
      modelDir: modelDir(),
      transcribe: async () => assert.fail('not whisper'),
    });
    assert.equal(await p.transcribeWav('UklGRg=='), 'Run the tests.');
    assert.deepEqual(
      sent.map((r) => r.op),
      ['load', 'asrWav'],
    );
    p.shutdown();
  });

  test('not ready: no Parakeet, the caller uses whisper', () => {
    const p = createVoicePipeline({ runtimeAvailable: () => true, modelDir: modelDir(false), transcribe: async () => '' });
    assert.equal(p.transcribeWav('UklGRg=='), null);
  });
});

describe('voice pipeline: English on Parakeet under auto', () => {
  const wav = 'UklGRg==';
  const whisperWith = (text: string, detected?: string) => {
    const calls: { detect: boolean }[] = [];
    const fn = async (onLanguage?: (l: string) => void) => {
      calls.push({ detect: Boolean(onLanguage) });
      if (onLanguage && detected) onLanguage(detected);
      return text;
    };
    return { calls, fn };
  };

  test('dictation: whisper detects first; once English is heard, Parakeet takes over', async () => {
    const h = await harness({ asr: ['Run the tests.'] });
    const w1 = whisperWith('Fix the build.', 'en');
    assert.deepEqual(await h.pipeline.dictate('u1', wav, { language: 'auto' }, w1.fn), { text: 'Fix the build.', language: 'en' });
    assert.deepEqual(w1.calls, [{ detect: true }]);
    assert.equal(h.pipeline.rememberedLanguage('u1'), 'en');
    const w2 = whisperWith('unused');
    assert.deepEqual(await h.pipeline.dictate('u1', wav, { language: 'auto' }, w2.fn), { text: 'Run the tests.', language: 'en' });
    assert.equal(w2.calls.length, 0, 'English remembered: Parakeet, no whisper');
    // Another user has their own memory.
    const w3 = whisperWith('Labas.', 'lt');
    await h.pipeline.dictate('u2', wav, { language: 'auto' }, w3.fn);
    assert.equal(w3.calls.length, 1);
    h.pipeline.shutdown();
  });

  test('dictation: remembered English, but this clip is not: whisper re-detects and the memory moves on', async () => {
    const h = await harness({ asr: ['Paleistik testus ir pasakė, kasnereikia.'] });
    await h.pipeline.dictate('u1', wav, { language: 'auto' }, whisperWith('Run.', 'en').fn);
    const w = whisperWith('Paleisk testus ir pasakyk, kas neveikia.', 'lt');
    assert.deepEqual(await h.pipeline.dictate('u1', wav, { language: 'auto' }, w.fn), {
      text: 'Paleisk testus ir pasakyk, kas neveikia.',
      language: 'lt',
    });
    assert.equal(h.pipeline.rememberedLanguage('u1'), 'lt');
    h.pipeline.shutdown();
  });

  test('dictation: named English needs no check; translation always goes to whisper', async () => {
    const h = await harness({ asr: ['Labas rytas.'] });
    assert.deepEqual(await h.pipeline.dictate('u1', wav, { language: 'en' }, whisperWith('x').fn), { text: 'Labas rytas.' });
    const w = whisperWith('Good morning.');
    await h.pipeline.dictate('u1', wav, { language: 'en', translate: true }, w.fn);
    assert.equal(w.calls.length, 1);
    h.pipeline.shutdown();
  });

  test('conversation under auto starts in the language this user spoke last, checked every turn', async () => {
    const h = await harness({
      language: 'auto',
      user: 'u1',
      asr: ['Run the tests.', 'Paleistik testus ir pasakė, kasnereikia.'],
      turn: [0.9, 0.9],
      whisper: ['Paleisk testus ir pasakyk, kas neveikia.'],
      detected: 'lt',
      seed: (p) => p.dictate('u1', wav, { language: 'auto' }, whisperWith('Hello there.', 'en').fn).then(() => {}),
    });
    h.speech(0.3);
    h.segment(0.3, 1.5);
    await h.settle();
    assert.equal(h.whisperCalls.length, 0, 'English remembered: the first turn is already Parakeet');
    h.speech(3);
    h.segment(3, 4);
    await h.settle();
    assert.deepEqual(h.whisperCalls, [{ language: 'auto', translate: false, detect: true }], 'not English: whisper detects again');
    assert.equal(h.pipeline.rememberedLanguage('u1'), 'lt');
    assert.deepEqual(
      h.events.filter((e) => e.event === 'utterance').map((e) => [e.text, e.language]),
      [
        ['Run the tests.', 'en'],
        ['Paleisk testus ir pasakyk, kas neveikia.', 'lt'],
      ],
    );
    h.pipeline.shutdown();
  });

  test('a remembered language other than English does not lock the next conversation', async () => {
    const h = await harness({
      language: 'auto',
      user: 'u1',
      asr: ['Now fix the build.'],
      turn: [0.9, 0.9],
      whisper: ['Run the tests.'],
      detected: 'en',
      seed: (p) => p.dictate('u1', wav, { language: 'auto' }, whisperWith('Labas.', 'lt').fn).then(() => {}),
    });
    h.speech(0.3);
    h.segment(0.3, 1.5);
    await h.settle();
    assert.deepEqual(h.whisperCalls, [{ language: 'auto', translate: false, detect: true }], 'whisper detects again');
    h.speech(3);
    h.segment(3, 4);
    await h.settle();
    assert.equal(h.whisperCalls.length, 1, 'English heard: Parakeet from the next turn');
    assert.equal(h.pipeline.rememberedLanguage('u1'), 'en');
    assert.deepEqual(
      h.events.filter((e) => e.event === 'utterance').map((e) => e.text),
      ['Run the tests.', 'Now fix the build.'],
    );
    h.pipeline.shutdown();
  });
});

describe('voice pipeline: streams and status', () => {
  test('status: missing runtime, missing models, ready; nothing opens until ready', () => {
    const base = { transcribe: async () => '' };
    assert.equal(createVoicePipeline({ ...base, runtimeAvailable: () => false, modelDir: modelDir() }).status().reason, 'missing-runtime');
    const noModels = createVoicePipeline({ ...base, runtimeAvailable: () => true, modelDir: modelDir(false) });
    assert.equal(noModels.status().reason, 'missing-model');
    assert.equal(noModels.open('l', 's', {}, () => {}), false);
    assert.equal(createVoicePipeline({ ...base, runtimeAvailable: () => true, modelDir: modelDir() }).status().ready, true);
  });

  test('closing a stream drops what it was still judging', async () => {
    const h = await harness({ asr: ['Run the tests.'], turn: [0.9] });
    h.speech(1);
    h.segment(1, 2);
    h.pipeline.closeAll('link');
    await h.settle();
    assert.deepEqual(kinds(h.events), ['speech']);
    assert.ok(h.sent.some((r) => r.op === 'close'));
    h.pipeline.shutdown();
  });

  test('oversized audio chunks are refused', async () => {
    const h = await harness();
    h.pipeline.audio('link', 'st1', Buffer.alloc(5 * SR * 2).toString('base64'));
    assert.ok(!h.sent.some((r) => r.op === 'audio'));
    h.pipeline.shutdown();
  });

  test('download: every file through a .part, sizes checked, then the marker', async () => {
    const dir = modelDir(false);
    const files = [
      { file: 'parakeet/tokens.txt', url: 'https://x/tokens.txt', bytes: 5 },
      { file: 'silero_vad.onnx', url: 'https://x/silero', bytes: 3 },
    ];
    const bodies: Record<string, string> = { 'https://x/tokens.txt': 'abcde', 'https://x/silero': 'xyz' };
    const fakeFetch = (async (url: string) => new Response(bodies[url])) as typeof fetch;
    const seen: number[] = [];
    await downloadModels(dir, fakeFetch, (p) => seen.push(p), files);
    assert.equal(fs.readFileSync(path.join(dir, 'parakeet/tokens.txt'), 'utf8'), 'abcde');
    assert.ok(fs.existsSync(path.join(dir, '.lines-complete')));
    assert.equal(seen.at(-1), 1);
    // A short body is refused and leaves nothing behind.
    const dir2 = modelDir(false);
    const short = (async () => new Response('ab')) as unknown as typeof fetch;
    await assert.rejects(downloadModels(dir2, short, () => {}, files), /incomplete/);
    assert.ok(!fs.existsSync(path.join(dir2, 'parakeet/tokens.txt')));
    assert.ok(!fs.existsSync(path.join(dir2, 'parakeet/tokens.txt.part')));
  });
});
