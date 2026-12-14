import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { classifyUtterance, isEcho, isNoise } from '../../web/src/lib/voiceIntent.ts';

describe('voiceIntent', () => {
  test('whisper silence hallucinations are noise', () => {
    for (const t of ['Thank you.', 'you', '', '...', '[BLANK_AUDIO]', '(music)', ' Thanks for watching! ']) {
      assert.equal(isNoise(t), true, JSON.stringify(t));
    }
    assert.equal(isNoise('Thank you, now fix the tests'), false);
  });

  test('stop, repeat and exit', () => {
    assert.deepEqual(classifyUtterance('Stop.'), { kind: 'stop' });
    assert.deepEqual(classifyUtterance('Okay stop it please'), { kind: 'stop' });
    assert.deepEqual(classifyUtterance('Say that again?'), { kind: 'repeat' });
    assert.deepEqual(classifyUtterance('End conversation.'), { kind: 'exit' });
    assert.deepEqual(classifyUtterance('Stop conversation mode'), { kind: 'exit' });
  });

  test('yes and no mean something only while confirming', () => {
    assert.deepEqual(classifyUtterance('Yes.', { confirming: true }), { kind: 'yes' });
    assert.deepEqual(classifyUtterance('Confirm', { confirming: true }), { kind: 'yes' });
    assert.deepEqual(classifyUtterance('No, keep going.', { confirming: true }), { kind: 'no' });
    assert.deepEqual(classifyUtterance('Yes.'), { kind: 'prompt', text: 'Yes.' });
  });

  test('anything else is a prompt, and a sentence mentioning stop is not a stop', () => {
    assert.deepEqual(classifyUtterance('Stop using the old API and switch to fetch.'), {
      kind: 'prompt',
      text: 'Stop using the old API and switch to fetch.',
    });
    assert.deepEqual(classifyUtterance('Also update the README', { confirming: true }), {
      kind: 'prompt',
      text: 'Also update the README',
    });
  });

  test('outside English everything but noise is a prompt', () => {
    assert.deepEqual(classifyUtterance('stop', { english: false }), { kind: 'prompt', text: 'stop' });
  });

  test('echo: the mic heard what was just spoken', () => {
    const spoken = ['I fixed the login bug and the tests pass.'];
    assert.equal(isEcho('fixed the login bug and the tests pass', spoken), true);
    assert.equal(isEcho('now deploy it to staging please', spoken), false);
    assert.equal(isEcho('anything', []), false);
  });
});
