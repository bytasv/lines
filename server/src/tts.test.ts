import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { TtsStatus } from '@lines/shared';
import { createTts, KOKORO_DTYPE, KOKORO_MODEL_ID, splitSentences, type HelperReply, type HelperRequest, type TtsChunk } from './tts.ts';

/** A helper that records what it is asked and answers only when told to. */
function fakeHelper() {
  const sent: HelperRequest[] = [];
  let reply: ((r: HelperReply) => void) | null = null;
  let exit: ((m: string) => void) | null = null;
  let spawned = 0;
  let killed = 0;
  return {
    sent,
    spawned: () => spawned,
    killed: () => killed,
    reply: (r: HelperReply) => reply?.(r),
    exit: (m: string) => exit?.(m),
    spawnHelper: (onReply: (r: HelperReply) => void, onExit: (m: string) => void) => {
      spawned++;
      reply = onReply;
      exit = onExit;
      return { send: (req: HelperRequest) => sent.push(req), kill: () => killed++ };
    },
    speaks: () => sent.filter((r): r is Extract<HelperRequest, { op: 'speak' }> => r.op === 'speak'),
  };
}

function setup(opts: { model?: boolean; runtime?: boolean } = {}) {
  const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-tts-'));
  if (opts.model !== false) fs.writeFileSync(path.join(modelDir, `.lines-complete-${KOKORO_DTYPE}`), 'x');
  const helper = fakeHelper();
  const statuses: TtsStatus[] = [];
  const tts = createTts({
    modelDir,
    spawnHelper: helper.spawnHelper,
    runtimeAvailable: () => opts.runtime !== false,
    engine: () => 'onnx',
    onStatus: (s) => statuses.push(s),
    idleMs: 60_000,
  });
  const chunks: TtsChunk[] = [];
  const collect = (c: TtsChunk) => chunks.push(c);
  return { tts, helper, statuses, chunks, collect, modelDir };
}

const audio = (id: string): HelperReply => ({ type: 'audio', id, sampleRate: 24000, audio: 'AAA=' });

describe('splitSentences', () => {
  test('splits on sentence ends and drops punctuation-only pieces', () => {
    assert.deepEqual(splitSentences('Done. Tests pass!  What next? …'), ['Done.', 'Tests pass!', 'What next?']);
  });
  test('keeps a run with no sentence end whole', () => {
    assert.deepEqual(splitSentences('no full stop here'), ['no full stop here']);
  });
  test('cuts a very long sentence below 300 characters', () => {
    const long = `${'word '.repeat(150)}end.`;
    const parts = splitSentences(long);
    assert.ok(parts.length > 1);
    assert.ok(parts.every((p) => p.length <= 300));
  });
});

describe('createTts', () => {
  test('an install of the earlier quantized model reads as a model still to download', () => {
    const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-tts-'));
    fs.writeFileSync(path.join(modelDir, '.lines-complete'), 'x');
    const tts = createTts({ modelDir, runtimeAvailable: () => true, spawnHelper: () => null, engine: () => 'onnx' });
    assert.equal(tts.status().reason, 'missing-model');
  });

  test('status: missing runtime, missing model, ready', () => {
    assert.equal(setup({ runtime: false }).tts.status().reason, 'missing-runtime');
    assert.equal(setup({ model: false }).tts.status().reason, 'missing-model');
    const ready = setup().tts.status();
    assert.equal(ready.ready, true);
    assert.equal(ready.downloading, false);
  });

  test('one sentence at a time, in order, the last chunk marked', () => {
    const { tts, helper, chunks, collect } = setup();
    tts.speak('a', { id: 'r1', text: 'One. Two.' }, collect);
    assert.equal(helper.sent[0]?.op, 'load');
    // Nothing is synthesized before the model has loaded.
    assert.equal(helper.speaks().length, 0);
    helper.reply({ type: 'ready', voices: ['af_heart'] });
    assert.equal(helper.speaks().length, 1);
    assert.equal(helper.speaks()[0].text, 'One.');
    helper.reply(audio('r1'));
    assert.equal(helper.speaks().length, 2, 'the second sentence goes only once the first is back');
    helper.reply(audio('r1'));
    assert.deepEqual(
      chunks.map((c) => [c.seq, c.last]),
      [
        [0, false],
        [1, true],
      ],
    );
    assert.deepEqual(tts.status().voices, ['af_heart']);
  });

  test('requests queue behind each other, bridge-wide', () => {
    const { tts, helper, chunks, collect } = setup();
    tts.speak('a', { id: 'r1', text: 'First.' }, collect);
    tts.speak('b', { id: 'r2', text: 'Second.' }, collect);
    helper.reply({ type: 'ready', voices: [] });
    assert.equal(helper.speaks().length, 1);
    helper.reply(audio('r1'));
    helper.reply(audio('r2'));
    assert.deepEqual(
      chunks.map((c) => c.id),
      ['r1', 'r2'],
    );
    assert.equal(helper.spawned(), 1, 'one long-lived helper');
  });

  test('cancel drops queued work and the audio of the sentence in flight', () => {
    const { tts, helper, chunks, collect } = setup();
    tts.speak('a', { id: 'r1', text: 'One. Two. Three.' }, collect);
    tts.speak('b', { id: 'r2', text: 'Other.' }, collect);
    helper.reply({ type: 'ready', voices: [] });
    tts.cancel('a');
    helper.reply(audio('r1'));
    // Only the other link's request is left.
    assert.deepEqual(
      helper.speaks().map((s) => s.id),
      ['r1', 'r2'],
    );
    helper.reply(audio('r2'));
    assert.deepEqual(
      chunks.map((c) => c.id),
      ['r2'],
    );
  });

  test('cancel by id leaves the same link’s other requests', () => {
    const { tts, helper, chunks, collect } = setup();
    tts.speak('a', { id: 'r1', text: 'One.' }, collect);
    tts.speak('a', { id: 'r2', text: 'Two.' }, collect);
    tts.cancel('a', 'r2');
    helper.reply({ type: 'ready', voices: [] });
    helper.reply(audio('r1'));
    assert.deepEqual(
      chunks.map((c) => c.id),
      ['r1'],
    );
    assert.equal(helper.speaks().length, 1);
  });

  test('a refused request is answered at once with an error chunk', () => {
    const { tts, chunks, collect } = setup({ model: false });
    tts.speak('a', { id: 'r1', text: 'Hello.' }, collect);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].last, true);
    assert.ok(chunks[0].error);
    const empty = setup();
    empty.tts.speak('a', { id: 'r2', text: '```' }, empty.collect);
    assert.equal(empty.chunks[0].error, 'Nothing to say.');
  });

  test('a load failure fails what waits and reports an error status', () => {
    const { tts, helper, chunks, collect } = setup();
    tts.speak('a', { id: 'r1', text: 'Hello.' }, collect);
    helper.reply({ type: 'error', message: 'onnxruntime not found\nstack' });
    assert.equal(chunks[0].error, 'onnxruntime not found');
    assert.equal(tts.status().reason, 'error');
    assert.equal(helper.killed(), 1);
  });

  test('a helper that dies mid-sentence fails the request', () => {
    const { tts, helper, chunks, collect } = setup();
    tts.speak('a', { id: 'r1', text: 'Hello.' }, collect);
    helper.reply({ type: 'ready', voices: [] });
    helper.exit('killed');
    assert.equal(chunks[0].error, 'killed');
  });

  test('download: progress, then ready writes the marker and reports ready', async () => {
    const { tts, helper, statuses, modelDir } = setup({ model: false });
    tts.download();
    assert.deepEqual(helper.sent[0], { op: 'load', modelDir, download: true });
    assert.equal(tts.status().downloading, true);
    helper.reply({ type: 'progress', loaded: 50, total: 100 });
    assert.equal(statuses.at(-1)?.progress, 0.5);
    fs.mkdirSync(path.join(modelDir, KOKORO_MODEL_ID), { recursive: true });
    helper.reply({ type: 'ready', voices: ['af_heart', 'am_adam'] });
    assert.equal(tts.status().ready, true);
    assert.equal(statuses.at(-1)?.ready, true);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(fs.existsSync(path.join(modelDir, `.lines-complete-${KOKORO_DTYPE}`)));
  });

  test('a download that cached the model elsewhere is an error, not ready', () => {
    const { tts, helper, modelDir } = setup({ model: false });
    tts.download();
    helper.reply({ type: 'ready', voices: ['af_heart'] });
    assert.equal(tts.status().reason, 'error');
    assert.equal(fs.existsSync(path.join(modelDir, `.lines-complete-${KOKORO_DTYPE}`)), false);
  });

  test('the MLX engine: its own model folder and marker, and the helper is told which engine', () => {
    const modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-tts-mlx-'));
    const engines: string[] = [];
    let reply!: (r: HelperReply) => void;
    const tts = createTts({
      engine: () => 'mlx',
      runtimeAvailable: () => true,
      modelDir,
      spawnHelper: (onReply, _onExit, engine) => {
        engines.push(engine);
        reply = onReply;
        return { send: () => {}, kill: () => {} };
      },
    });
    assert.equal(tts.status().reason, 'missing-model');
    tts.download();
    fs.mkdirSync(path.join(modelDir, 'hub', 'models--mlx-community--Kokoro-82M-bf16'), { recursive: true });
    reply({ type: 'ready', voices: ['af_heart'] });
    assert.deepEqual(engines, ['mlx']);
    assert.ok(fs.existsSync(path.join(modelDir, '.lines-complete-mlx')));
    assert.equal(tts.status().ready, true);
  });

  test('warm starts the helper only when the model is there', () => {
    const missing = setup({ model: false });
    missing.tts.warm();
    assert.equal(missing.helper.spawned(), 0);
    const present = setup();
    present.tts.warm();
    present.tts.warm();
    assert.equal(present.helper.spawned(), 1);
  });
});
