import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  OTHER,
  advance,
  allAnswered,
  answerOf,
  answersPayload,
  emptyDraft,
  frontier,
  nextSelected,
  openCard,
  openIndex,
  pickAnswer,
  setOwnText,
  splitRecommended,
  spokenAnswer,
  voiceAnswer,
  type DraftQuestion,
} from '../../web/src/lib/askDraft.ts';

const QUESTIONS: DraftQuestion[] = [
  { question: 'When should the download start?', header: 'Auto-install', options: [{ label: 'First dictation (Recommended)' }, { label: 'App start' }] },
  { question: 'Which tools?', header: 'Tools', multiSelect: true, options: [{ label: 'Bash' }, { label: 'Edit, Write' }] },
  { question: 'Ship when?', header: 'Release', options: [{ label: 'Now' }, { label: 'Later' }] },
];

describe('askDraft', () => {
  test('the multiSelect quirk: an option drops the typed answer, Other toggles alone', () => {
    const typed = { selected: [OTHER], otherText: 'mine' };
    assert.deepEqual(nextSelected(typed, 'Bash', true), ['Bash']);
    assert.deepEqual(nextSelected({ selected: ['Bash'], otherText: '' }, 'Bash', true), []);
    assert.deepEqual(nextSelected({ selected: ['Bash'], otherText: '' }, OTHER, true), ['Bash', OTHER]);
    assert.deepEqual(nextSelected({ selected: ['Bash'], otherText: '' }, 'Now', false), ['Now']);
  });

  test('answerOf resolves the typed answer and skips a blank one', () => {
    assert.equal(answerOf({ selected: ['Bash', OTHER], otherText: ' grep ' }), 'Bash, grep');
    assert.equal(answerOf({ selected: [OTHER], otherText: '  ' }), '');
  });

  test('answersPayload is the map the card always sent: raw question text, ", " joined', () => {
    let d = emptyDraft(3);
    d = pickAnswer(d, 0, 'First dictation (Recommended)', false);
    d = pickAnswer(d, 1, 'Bash', true);
    d = pickAnswer(d, 1, 'Edit, Write', true);
    d = setOwnText(d, 2, 'after the tests pass', false);
    assert.deepEqual(answersPayload(QUESTIONS, d), {
      'When should the download start?': 'First dictation (Recommended)',
      'Which tools?': 'Bash, Edit, Write',
      'Ship when?': 'after the tests pass',
    });
  });

  test('advance opens the next unanswered question, then is ready', () => {
    let d = emptyDraft(3);
    assert.equal(openIndex(d), 0);
    d = pickAnswer(d, 0, 'App start', false);
    let r = advance(d, 0);
    assert.equal(r.draft.open, 1);
    assert.equal(r.ready, false);
    // Answering the last one first comes back round to the skipped one.
    d = pickAnswer(r.draft, 2, 'Now', false);
    r = advance(d, 2);
    assert.equal(r.draft.open, 1);
    assert.equal(frontier(r.draft), 1);
    d = pickAnswer(r.draft, 1, 'Bash', true);
    r = advance(d, 1);
    assert.equal(r.ready, true);
    assert.equal(r.draft.open, null);
    assert.equal(allAnswered(r.draft), true);
    assert.equal(frontier(r.draft), null);
  });

  test('an unanswered question stays open; openCard reopens a folded one', () => {
    const d = emptyDraft(2);
    assert.equal(advance(d, 1).draft.open, 1);
    assert.equal(openIndex(openCard(pickAnswer(d, 0, 'A', false), 0)), 0);
    assert.equal(allAnswered(emptyDraft(0)), false);
  });

  test('a voice answer picks the named options, or keeps the words', () => {
    let d = voiceAnswer(emptyDraft(1), 0, ['App start'], 'the app start one');
    assert.equal(answerOf(d.questions[0]), 'App start');
    assert.equal(d.voice, true);
    d = voiceAnswer(d, 0, null, 'only on wifi');
    assert.equal(answerOf(d.questions[0]), 'only on wifi');
    assert.equal(pickAnswer(d, 0, 'App start', false).voice, false);
  });

  test('splitRecommended and spokenAnswer', () => {
    assert.deepEqual(splitRecommended('First dictation (Recommended)'), { label: 'First dictation', recommended: true });
    assert.deepEqual(splitRecommended('Ship (recommended) now'), { label: 'Ship now', recommended: true });
    assert.deepEqual(splitRecommended('App start'), { label: 'App start', recommended: false });
    assert.equal(spokenAnswer(['First dictation (Recommended)', 'App start']), 'First dictation, App start.');
  });
});
