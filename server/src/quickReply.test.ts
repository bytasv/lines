import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { copyBlock, keyFacts, quickText, spokenLine, storedQuick, takeQuick, type QuickReply } from '@lines/shared';

const fence = (json: unknown) => `\`\`\`quick\n${typeof json === 'string' ? json : JSON.stringify(json)}\n\`\`\``;
const DONE: QuickReply = {
  title: 'The project list is fixed',
  text: 'It now refreshes every time you open it.',
  facts: [
    { title: 'Your real browser', text: 'Not tried yet.', state: 'unchecked' },
    { title: 'For you', text: 'Reload the extension', state: 'you' },
  ],
};

describe('takeQuick', () => {
  test('takes the block off the head of the reply', () => {
    assert.deepEqual(takeQuick(`${fence(DONE)}\n\nFixed in \`list.ts\`.`), { text: 'Fixed in `list.ts`.', quick: DONE });
  });

  test('a short preface stays in the text, a long one means the block is not ours', () => {
    assert.deepEqual(takeQuick(`Done.\n\n${fence(DONE)}\nDetails.`), { text: 'Done.\n\nDetails.', quick: DONE });
    const long = `${'word '.repeat(60)}\n\n${fence(DONE)}`;
    assert.deepEqual(takeQuick(long), { text: long });
  });

  test('only the first fence counts', () => {
    const reply = `\`\`\`ts\nconst a = 1;\n\`\`\`\n\n${fence(DONE)}`;
    assert.deepEqual(takeQuick(reply), { text: reply });
  });

  test('text without a block is the same string', () => {
    for (const text of ['', 'Plain.', '```\ncode\n```', '```quickstart\nrun\n```']) {
      assert.deepEqual(takeQuick(text), { text });
      assert.equal(takeQuick(text).text, text);
    }
  });

  test('a fence inside a string does not end the block', () => {
    const quick = { title: 'Use a fence', steps: [{ do: 'Run it', run: '```' }] };
    assert.deepEqual(takeQuick(`${fence(quick)}\nBody.`), { text: 'Body.', quick });
  });

  test('a broken block is dropped, unless it is all there is', () => {
    assert.deepEqual(takeQuick(`${fence('{"title": oops')}\n\nBody.`), { text: 'Body.' });
    assert.deepEqual(takeQuick(`${fence({ facts: [] })}\n\nBody.`), { text: 'Body.' });
    const alone = fence('{"title": oops');
    assert.deepEqual(takeQuick(alone), { text: alone });
  });

  test('a forgotten closing fence: the object says where the block ends', () => {
    assert.deepEqual(takeQuick(`\`\`\`quick\n${JSON.stringify(DONE)}\n\nBody.`), { text: 'Body.', quick: DONE });
    assert.deepEqual(takeQuick('```quick\n{"title":"cut\n\nBody.'), { text: 'Body.' });
  });

  test('trailing commas are forgiven', () => {
    assert.equal(takeQuick(`${fence('{"title":"Done",}')}\nBody.`).quick?.title, 'Done');
  });

  test('while streaming, the half-written block never shows', () => {
    const whole = `${fence(DONE)}\n\nBody.`;
    for (let i = 1; i < whole.indexOf('\n\nBody'); i++) {
      assert.equal(takeQuick(whole.slice(0, i), true).text, '', JSON.stringify(whole.slice(0, i)));
    }
    assert.deepEqual(takeQuick(whole, true), { text: 'Body.', quick: DONE });
    // Another language's fence shows as soon as it cannot be ours.
    assert.equal(takeQuick('```ts\nconst', true).text, '```ts\nconst');
    assert.equal(takeQuick('Some words', true).text, 'Some words');
  });

  const facts = (...facts: unknown[]) => takeQuick(`${fence({ title: 'So', facts })}\nBody.`).quick?.facts;

  test('words are plain and capped; a title loses its full stop or colon, a text keeps it', () => {
    const { quick } = takeQuick(`${fence({ title: 'It **works**.', text: `**Bold** \`code\` ${'x'.repeat(700)}` })}\nBody.`);
    assert.equal(quick!.title, 'It works');
    assert.ok(quick!.text!.startsWith('Bold code x'));
    assert.equal(quick!.text!.length, 600);
    assert.deepEqual(facts({ title: 'Cause:', text: 'It waited.' }, { title: 'The site.', text: '**Live** now.' }), [
      { title: 'Cause', text: 'It waited.' },
      { title: 'The site', text: 'Live now.' },
    ]);
  });

  test('a fact without a title is named by its mark, and one string alone is the fact', () => {
    assert.deepEqual(facts({ text: 'Reload it.', state: 'you' }), [{ title: 'For you', text: 'Reload it.', state: 'you' }]);
    assert.deepEqual(facts({ title: 'Reload it', state: 'you' }), [{ title: 'For you', text: 'Reload it', state: 'you' }]);
    assert.deepEqual(facts({ text: 'It is live.', state: 'nonsense' }), [{ text: 'It is live.' }]);
    assert.equal(facts({ state: 'risk' }), undefined);
  });

  test('a fact titled as a state has it, whether or not the agent said so', () => {
    assert.deepEqual(facts({ title: 'Decided for you', text: 'Grey only.' }), [{ title: 'Decided for you', text: 'Grey only.', state: 'decided' }]);
    assert.deepEqual(facts({ title: 'risk:', text: 'Seams.' }), [{ title: 'risk', text: 'Seams.', state: 'risk' }]);
    assert.deepEqual(facts({ title: 'Risk', text: 'None left.', state: 'checked' }), [{ title: 'Risk', text: 'None left.', state: 'checked' }]);
    assert.deepEqual(facts({ title: 'Website', text: 'It is live.' }), [{ title: 'Website', text: 'It is live.' }]);
  });

  test('a text alone is the title, and one that repeats it is left out', () => {
    const head = (title?: string, text?: string) => takeQuick(`${fence({ title, text })}\nBody.`).quick;
    assert.deepEqual(head(undefined, 'It works.'), { title: 'It works' });
    assert.deepEqual(head('It works', 'It works.'), { title: 'It works' });
    assert.deepEqual(head('It works', 'In every browser.'), { title: 'It works', text: 'In every browser.' });
  });

  test('what does not fit is counted, not lost without a word', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ title: `Finding ${i}`, text: 'It is wrong.' }));
    const { quick } = takeQuick(`${fence({ title: 'Many', facts: many, more: 4 })}\nBody.`);
    assert.equal(quick!.facts!.length, 8);
    assert.equal(quick!.more, 5);
    const numbers = ['a', 'b', 'c', 'd'].map((title) => ({ title, now: '1' }));
    assert.equal(takeQuick(`${fence({ title: 'Many', numbers })}\nBody.`).quick!.more, 1);
  });

  test('a list is names, and what does not fit is counted', () => {
    const list = (value: unknown) => takeQuick(`${fence({ title: 'Plants', list: value })}\nBody.`).quick!;
    assert.deepEqual(list(['Lavender, 24', '**Sedum**', { title: 'Yarrow' }, '', null]).list, ['Lavender, 24', 'Sedum', 'Yarrow']);
    const long = list(Array.from({ length: 23 }, (_, i) => `Plant ${i}`));
    assert.equal(long.list!.length, 20);
    assert.equal(long.more, 3);
    // One that cannot be read costs the list, not the short version.
    assert.deepEqual(list('Lavender'), { title: 'Plants' });
  });

  test('a list is in the copied text and read aloud', () => {
    const quick = { title: 'Two plants', list: ['Lavender, 24', 'Sedum, 28'] };
    assert.equal(quickText(quick), 'Two plants\n\n- Lavender, 24\n- Sedum, 28');
    assert.equal(spokenLine(quick), 'Two plants. Lavender, 24; Sedum, 28.');
  });

  test('options are never cut: too many, or one unreadable, and the reply stays full', () => {
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Option ${i}` }));
    assert.equal(takeQuick(`${fence({ title: 'Pick', options: options(7) })}\nBody.`).quick!.options!.length, 7);
    assert.equal(takeQuick(`${fence({ title: 'Pick', options: options(13) })}\nBody.`).quick, undefined);
    assert.equal(takeQuick(`${fence({ title: 'Pick', options: [{ title: 'A' }, { text: 'No name.' }] })}\nBody.`).quick, undefined);
  });

  test('copy needs something to copy', () => {
    const quick = { title: 'A new post', copy: 'Your post' };
    assert.equal(takeQuick(`${fence(quick)}\n\n> Hello\n> there\n\nMore.`).quick!.copy, 'Your post');
    assert.equal(takeQuick(`${fence(quick)}\n\nNo quote here.`).quick!.copy, undefined);
  });
});

test('a transcript from before titles reads as one of today’s', () => {
  const stored = {
    say: 'You get a gradient.',
    parts: [{ title: 'Why', text: 'The window looks flat.' }],
    boxes: [
      { label: 'Phone', main: 'Follows', sub: 'in both schemes' },
      { state: 'risk', main: 'Visible seams' },
    ],
    options: [{ main: 'Start now', sub: 'half an hour', pick: true }],
    numbers: [{ label: 'Surfaces', now: '4' }],
    copy: 'Your note',
  };
  assert.deepEqual(storedQuick(stored), {
    title: 'You get a gradient',
    facts: [
      { title: 'Why', text: 'The window looks flat.' },
      { title: 'Phone', text: 'Follows, in both schemes' },
      { title: 'Risk', text: 'Visible seams', state: 'risk' },
    ],
    options: [{ title: 'Start now', text: 'half an hour', pick: true }],
    numbers: [{ title: 'Surfaces', now: '4' }],
    copy: 'Your note',
  });
  // Written from both notes at once, which a long session may have.
  assert.deepEqual(storedQuick({ title: 'A gradient', say: 'You get it everywhere.' }), { title: 'A gradient', text: 'You get it everywhere.' });
  // The same object each time, so that a rebuilt transcript sees no change.
  assert.equal(storedQuick(stored), storedQuick(stored));
  assert.deepEqual(storedQuick(DONE), DONE);
  assert.equal(storedQuick(undefined), undefined);
  assert.equal(storedQuick({ facts: [] }), undefined);
});

describe('keyFacts', () => {
  const plan = (...states: (string | undefined)[]) =>
    ({ title: 'So', facts: states.map((state, i) => ({ title: `T${i}`, text: `F${i}`, ...(state ? { state } : {}) })) }) as QuickReply;
  const titles = (quick: QuickReply) => keyFacts(quick).map((fact) => fact.title);

  test('are those of a plan that may speak against it', () => {
    assert.deepEqual(titles(plan(undefined, undefined, 'same', undefined, 'risk')), ['T2', 'T4']);
    assert.deepEqual(titles(plan('change', 'same', 'decided', 'risk', 'check')), ['T1', 'T3']);
    assert.deepEqual(titles(plan('same', 'risk', 'you', 'unchecked')), ['T0', 'T1', 'T2']);
  });

  test('are its first two when none does, and all of a short one', () => {
    assert.deepEqual(titles(plan(undefined, undefined, undefined, undefined)), ['T0', 'T1']);
    assert.deepEqual(titles(plan(undefined, 'risk', undefined)), ['T0', 'T1', 'T2']);
    assert.deepEqual(keyFacts({ title: 'So' }), []);
  });
});

test('copyBlock is the first quote or code block, without its marks', () => {
  assert.equal(copyBlock('Text\n\n> One\n>\n> Two\n\n```\nlater\n```'), 'One\n\nTwo');
  assert.equal(copyBlock('Text\n\n```sh\ntilt up\n```\n\n> later'), 'tilt up');
  assert.equal(copyBlock('Nothing.'), null);
});

describe('quickText and spokenLine', () => {
  test('facts', () => {
    assert.equal(
      quickText(DONE),
      `${DONE.title}\n\n${DONE.text}\n\n- Your real browser: Not tried yet.\n- For you: Reload the extension`,
    );
    assert.equal(
      spokenLine(DONE),
      `${DONE.title}. ${DONE.text} Your real browser: Not tried yet. For you: Reload the extension.`,
    );
  });

  test('a plan is copied whole, and heard by its key facts', () => {
    const quick: QuickReply = {
      title: 'You get a gradient',
      text: 'The window looks flat.',
      facts: [
        { title: 'What changes', text: 'It gets depth.' },
        { title: 'What stays the same', text: 'Menus.', state: 'same' },
        { title: 'Risk', text: 'Seams may show', state: 'risk' },
        { title: 'How I check it', text: 'By eye.' },
      ],
    };
    assert.equal(
      quickText(quick),
      'You get a gradient\n\nThe window looks flat.\n\n- What changes: It gets depth.\n- What stays the same: Menus.\n- Risk: Seams may show\n- How I check it: By eye.',
    );
    assert.equal(spokenLine(quick), 'You get a gradient. The window looks flat. What stays the same: Menus. Risk: Seams may show.');
  });

  test('options and a question', () => {
    const quick: QuickReply = {
      title: 'Not pushed: four tests fail',
      options: [{ title: 'Fix them first', pick: true }, { title: 'Push anyway', text: 'Failing code goes live.' }],
      ask: 'Which one?',
    };
    assert.equal(
      quickText(quick),
      'Not pushed: four tests fail\n\n1. Fix them first (my pick)\n2. Push anyway: Failing code goes live.\n\nWhich one?',
    );
    assert.equal(
      spokenLine(quick),
      'Not pushed: four tests fail. Option 1, my pick: Fix them first. Option 2: Push anyway. Failing code goes live. Which one?',
    );
  });

  test('numbers, steps, words to copy and what is left', () => {
    const quick: QuickReply = {
      title: 'Here it is',
      numbers: [{ title: 'Pixels', now: '99%', was: '94%' }],
      steps: [{ do: 'Start it', run: 'tilt up', sub: 'It takes a minute.' }],
      copy: 'Your post',
      more: 4,
    };
    assert.equal(quickText(quick), 'Here it is\n\n- Pixels: 99% (was 94%)\n1. Start it: `tilt up` (It takes a minute.)');
    assert.equal(
      spokenLine(quick),
      'Here it is. Pixels: 99%, was 94%. Step 1: Start it, tilt up. It takes a minute. Your post: ready to copy in the chat. 4 more in the full reply.',
    );
  });
});
