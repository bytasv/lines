import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { picksKubiDesign } from '@lines/shared';
import { answersPayload, emptyDraft, type AskDraft, type DraftQuestion } from '../../web/src/lib/askDraft.ts';
import {
  backToChoice,
  draftState,
  kubiChoice,
  pickKubi,
  pickLook,
  pickSkip,
  recordedState,
  spokenKubi,
  typeOwn,
} from '../../web/src/lib/kubiChoice.ts';

const KUBI = { label: 'Design it in Kubi first (Recommended)', description: 'I draw 2-3 directions.' };
const SKIP = { label: 'Skip, implement', description: 'I plan it now.' };
const QUESTION = 'Should I design this first?';
const ask = (options: DraftQuestion['options'], extra: Partial<DraftQuestion> = {}): DraftQuestion => ({
  question: QUESTION,
  options,
  ...extra,
});
const questions = [ask([KUBI, SKIP])];
const choice = kubiChoice(questions)!;
const start = emptyDraft(1);
const answer = (d: AskDraft) => answersPayload(questions, d)[QUESTION];

describe('which question gets the card', () => {
  test('the two options, in either order, recommended or not', () => {
    assert.deepEqual(choice, { question: QUESTION, kubi: KUBI, skip: SKIP });
    assert.deepEqual(kubiChoice([ask([SKIP, KUBI])]), choice);
    const plain = kubiChoice([ask([{ label: 'Design it in Kubi first' }, { label: 'Skip, implement (Recommended)' }])]);
    assert.equal(plain?.kubi.label, 'Design it in Kubi first');
    assert.equal(plain?.skip.label, 'Skip, implement (Recommended)');
  });

  test('nothing else', () => {
    assert.equal(kubiChoice([]), null);
    assert.equal(kubiChoice([ask([KUBI, SKIP]), ask([KUBI, SKIP])]), null, 'two questions');
    assert.equal(kubiChoice([ask([KUBI, SKIP, { label: 'Later' }])]), null, 'three options');
    assert.equal(kubiChoice([ask([KUBI])]), null, 'one option');
    assert.equal(kubiChoice([ask([KUBI, SKIP], { multiSelect: true })]), null, 'several picks');
    assert.equal(kubiChoice([ask([{ label: 'SQLite' }, SKIP])]), null, 'no Kubi option');
    assert.equal(kubiChoice([ask([KUBI, { label: 'Design in Kubi later' }])]), null, 'two Kubi options');
  });
});

describe('answering it', () => {
  test('starts at the choice', () => {
    assert.deepEqual(draftState(choice, start), { step: 'choice', look: null, own: '' });
  });

  test('Kubi opens the follow-up with a few directions picked', () => {
    const d = pickKubi(start, choice);
    assert.deepEqual(draftState(choice, d), { step: 'kubi', look: 'few', own: '' });
    assert.equal(answer(d), 'Design it in Kubi first (Recommended), A few directions');
    assert.ok(picksKubiDesign(answer(d)), 'the bridge still reads it as Kubi');
  });

  test('skip is the whole answer', () => {
    const d = pickSkip(start, choice);
    assert.equal(answer(d), 'Skip, implement');
    assert.equal(draftState(choice, { ...d, sent: 'you' })?.step, 'skipped');
    assert.equal(draftState(choice, d)?.step, 'choice', 'one that did not go out can be chosen again');
  });

  test('own words are picked by typing, dropped by clearing, kept by picking another', () => {
    let d = typeOwn(pickKubi(start, choice), choice, 'the header, then the list');
    assert.deepEqual(draftState(choice, d), { step: 'kubi', look: 'own', own: 'the header, then the list' });
    d = pickLook(d, choice, 'one');
    assert.equal(answer(d), 'Design it in Kubi first (Recommended), One design');
    assert.equal(draftState(choice, d)?.own, 'the header, then the list');
    d = pickLook(d, choice, 'own');
    assert.equal(answer(d), 'Design it in Kubi first (Recommended), the header, then the list');
    assert.equal(draftState(choice, typeOwn(d, choice, '  '))?.look, 'few');
  });

  test('back is the choice again, with no answer', () => {
    const d = backToChoice(pickKubi(start, choice));
    assert.equal(draftState(choice, d)?.step, 'choice');
    assert.equal(answer(d), '');
  });

  test('sent some other way, the card is not its own', () => {
    assert.equal(draftState(choice, { ...start, sent: 'voice' }), null);
  });
});

describe('reading the recorded answer', () => {
  test('what went out comes back', () => {
    const kubi = pickKubi(start, choice);
    for (const d of [kubi, pickLook(kubi, choice, 'one'), typeOwn(start, choice, 'the header, then the list, dark')]) {
      const live = draftState(choice, { ...d, sent: 'you' });
      assert.equal(live?.step, 'started');
      assert.deepEqual(recordedState(choice, answer(d)), live);
    }
    assert.equal(recordedState(choice, answer(pickSkip(start, choice)))?.step, 'skipped');
  });

  test('the bare option, and answers that are neither', () => {
    assert.deepEqual(recordedState(choice, KUBI.label), { step: 'started', look: null, own: '' });
    assert.equal(recordedState(choice, undefined), null);
    assert.equal(recordedState(choice, 'only the settings page'), null);
    assert.equal(recordedState(choice, 'Skip, implement, but later'), null);
  });
});

describe('answering by voice', () => {
  const say = (text: string, d: AskDraft = start, c = choice) => {
    const r = spokenKubi(c, d, text);
    return r && answer(r.draft);
  };
  const FEW = 'Design it in Kubi first (Recommended), A few directions';

  test('either option by name', () => {
    for (const text of ['Design it in Kubi first.', 'Kubi', "Let's design it"]) assert.equal(say(text), FEW, text);
    for (const text of ['Skip.', 'Skip it, please', 'Just implement it', 'Skip, implement']) {
      assert.equal(say(text), 'Skip, implement', text);
    }
    assert.equal(spokenKubi(choice, start, 'Kubi')?.draft.voice, true);
    assert.equal(spokenKubi(choice, start, 'Kubi')?.say, 'Design it in Kubi first.');
  });

  test('numbers follow the card, not the order the agent listed them in', () => {
    const flipped = kubiChoice([ask([SKIP, KUBI])])!;
    assert.equal(say('One', start, flipped), FEW);
    assert.equal(say('The second one', start, flipped), 'Skip, implement');
  });

  test('a dismissal, and words that name neither, are not read here', () => {
    assert.equal(say('Never mind'), null);
    assert.equal(say('Only change the settings page and leave everything else'), null);
  });

  test('with the follow-up open, words answer it and Kubi stays', () => {
    const open = pickKubi(start, choice);
    assert.equal(say('Two', open), 'Design it in Kubi first (Recommended), One design');
    assert.equal(say('One design', open), 'Design it in Kubi first (Recommended), One design');
    assert.equal(say('A few directions', open), FEW);
    assert.equal(say('Start designing', open), FEW);
    assert.equal(say('Show the empty state, on a phone', open), 'Design it in Kubi first (Recommended), Show the empty state, on a phone');
    assert.equal(say('Skip', open), 'Skip, implement');
    assert.equal(say('Never mind', open), null);
  });
});
