import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { announcesList, looksEnglish, turnComplete, unfinishedWaitMs, whisperLanguageCode } from '@lines/shared';

describe('voiceTurn', () => {
  test('a list announced and not yet given', () => {
    for (const t of ["Okay, so let's do three things.", 'There are a couple of issues', 'I have a few questions.', 'Two changes:', 'Do this:']) {
      assert.equal(announcesList(t), true, t);
    }
    for (const t of ['Run the tests.', 'Fix the three things I mentioned in the login flow.', 'First rename the helper and', 'Can you check why the session list is slow?']) {
      assert.equal(announcesList(t), false, t);
    }
  });

  test('Smart Turn decides, overruled by an announced list', () => {
    assert.equal(turnComplete(0.83, "Okay, so let's do three things."), false);
    assert.equal(turnComplete(0.95, 'Add caching to the session list endpoint.'), true);
    assert.equal(turnComplete(0.17, 'Noriu pažiūrėti, ar.'), false);
    assert.equal(turnComplete(0.5, 'Run the tests.'), true);
  });

  test('the surer Smart Turn is that the speaker is mid-sentence, the longer the wait', () => {
    assert.equal(unfinishedWaitMs(0.01), 3_000);
    assert.equal(unfinishedWaitMs(0.35), 1_500);
  });

  test('whisper language names become codes', () => {
    assert.equal(whisperLanguageCode('lithuanian'), 'lt');
    assert.equal(whisperLanguageCode('English'), 'en');
    assert.equal(whisperLanguageCode('en'), 'en');
    assert.equal(whisperLanguageCode('klingon'), undefined);
    assert.equal(whisperLanguageCode(undefined), undefined);
  });
});

describe('looksEnglish', () => {
  test('English, with or without a foreign name in it', () => {
    for (const t of [
      'Can you check why the session list is slow when I switch projects?',
      'Run the tests.',
      'Yes, go ahead.',
      'Ask Jonas Žukauskas to review the pull request',
      'Add caching to the session list standpoint.',
    ]) {
      assert.equal(looksEnglish(t), true, t);
    }
  });

  test('Lithuanian, as whisper or Parakeet writes it', () => {
    for (const t of [
      'Paleisk testus ir pasakyk, kas neveikia.',
      'Paleistik testus ir pasakė, kasnereikia.',
      'Noriu pažiūrėti, ar',
      'Sukurk naują šaką ir perkelk ten pakeitimus',
    ]) {
      assert.equal(looksEnglish(t), false, t);
    }
  });
});
