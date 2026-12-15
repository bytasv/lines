import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { appendTranscript, commitOutcome, joinTranscript } from '../../web/src/lib/dictationCommit.ts';

describe('commitOutcome', () => {
  test('an empty commit over words the preview showed is retried', () => {
    assert.equal(commitOutcome({ text: '', previewText: 'hello there' }), 'retry');
    assert.equal(commitOutcome({ text: '  ', previewText: 'hello there' }), 'retry');
  });

  test('an empty commit with an empty preview is silence and advances', () => {
    assert.equal(commitOutcome({ text: '', previewText: '' }), 'advance');
    assert.equal(commitOutcome({ text: '', previewText: ' ' }), 'advance');
  });

  test('a commit with text advances', () => {
    assert.equal(commitOutcome({ text: 'hello there', previewText: 'hello there' }), 'advance');
    assert.equal(commitOutcome({ text: 'hello', previewText: '' }), 'advance');
  });
});

describe('joinTranscript', () => {
  test('either side may be empty', () => {
    assert.equal(joinTranscript('', 'second'), 'second');
    assert.equal(joinTranscript('first', ''), 'first');
    assert.equal(joinTranscript('', ''), '');
  });

  test('two pieces are joined with one space', () => {
    assert.equal(joinTranscript('first ', 'second'), 'first second');
  });

  test('appendTranscript adds no space to an empty field', () => {
    assert.equal(appendTranscript('   ', 'text'), 'text');
    assert.equal(appendTranscript('note', 'text'), 'note text');
  });
});
