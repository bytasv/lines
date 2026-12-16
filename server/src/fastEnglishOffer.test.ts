import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VoicePipelineStatus, VoiceRuntimeStatus } from '@lines/shared';
import { fastEnglishOffer } from '../../web/src/lib/fastEnglishOffer.ts';

const missingRuntime: VoiceRuntimeStatus = { state: 'missing', gpu: false };
const noSpeech: VoicePipelineStatus = { ready: false, downloading: false, reason: 'missing-runtime' };
const base = {
  ownMachine: true,
  language: 'en',
  translate: false,
  runtime: missingRuntime,
  speech: noSpeech,
  answer: null,
  dictated: true,
} as const;

test('offered once after a dictation on the own machine, runtime first', () => {
  assert.deepEqual(fastEnglishOffer(base), { kind: 'offer', sizeLabel: '1.3 GB', install: 'installVoiceRuntime' });
  assert.deepEqual(fastEnglishOffer({ ...base, runtime: { state: 'missing', gpu: true } }), {
    kind: 'offer',
    sizeLabel: '2 GB',
    install: 'installVoiceRuntime',
  });
  // Runtime already there: only the speech models are missing.
  assert.deepEqual(
    fastEnglishOffer({
      ...base,
      runtime: { state: 'ready', gpu: false },
      speech: { ready: false, downloading: false, reason: 'missing-model' },
    }),
    { kind: 'offer', sizeLabel: '680 MB', install: 'installVoiceModels' },
  );
});

test('not offered before a dictation, once declined, or when it cannot help', () => {
  assert.equal(fastEnglishOffer({ ...base, dictated: false }), null);
  assert.equal(fastEnglishOffer({ ...base, answer: 'declined' }), null);
  assert.equal(fastEnglishOffer({ ...base, ownMachine: false }), null);
  assert.equal(fastEnglishOffer({ ...base, language: 'lt' }), null);
  assert.equal(fastEnglishOffer({ ...base, translate: true }), null);
  assert.equal(fastEnglishOffer({ ...base, runtime: undefined }), null);
  assert.equal(fastEnglishOffer({ ...base, speech: { ready: true, downloading: false } }), null);
  // Started from Settings already: nothing to ask.
  assert.equal(fastEnglishOffer({ ...base, runtime: { state: 'installing', gpu: false } }), null);
});

test('after a yes, progress until ready, and a failure offers a retry', () => {
  const accepted = { ...base, answer: 'accepted' } as const;
  assert.deepEqual(fastEnglishOffer({ ...accepted, runtime: { state: 'installing', gpu: false, progress: 0.4, phase: 'Installing…' } }), {
    kind: 'installing',
    progress: 0.4,
    phase: 'Installing…',
  });
  assert.equal(
    fastEnglishOffer({ ...accepted, runtime: { state: 'ready', gpu: false }, speech: { ready: false, downloading: true, progress: 0.5 } })?.kind,
    'installing',
  );
  assert.deepEqual(
    fastEnglishOffer({
      ...accepted,
      runtime: { state: 'ready', gpu: false },
      speech: { ready: false, downloading: false, reason: 'error', message: 'arrived incomplete' },
    }),
    { kind: 'failed', message: 'arrived incomplete', install: 'installVoiceModels' },
  );
  assert.equal(fastEnglishOffer({ ...accepted, speech: { ready: true, downloading: false } }), null);
});
