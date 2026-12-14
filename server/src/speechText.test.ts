import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { firstSentences, speechSentences, speechText } from '../../web/src/lib/speechText.ts';

describe('speechText', () => {
  test('a code block becomes a pointer to the screen', () => {
    assert.equal(speechText('Fixed it.\n\n```ts\nconst a = 1;\n```\n\nDone.'), "Fixed it. There's code on screen. Done.");
  });

  test('a table becomes a pointer to the screen', () => {
    const md = 'Results:\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\nAll good.';
    assert.equal(speechText(md), "Results: There's a table on screen. All good.");
  });

  test('URLs become "a link"; a link keeps its words', () => {
    assert.equal(speechText('See https://example.com/x?y=1 now'), 'See a link now.');
    assert.equal(speechText('Read [the docs](https://example.com) first.'), 'Read the docs first.');
    assert.equal(speechText('[https://a.b](https://a.b)'), 'a link.');
  });

  test('long inline code is dropped, short is read', () => {
    assert.equal(speechText('Run `npm test` then `someVeryLongFunctionName(withArguments, andMore)`.'), 'Run npm test then.');
  });

  test('file paths are reduced to the file name', () => {
    assert.equal(speechText('Changed web/src/lib/transcript.ts and `server/src/sessions.ts:120`.'), 'Changed transcript.ts and sessions.ts.');
  });

  test('Markdown syntax and emoji are dropped', () => {
    assert.equal(speechText('## Summary\n\n- **Bold** item\n- _italic_ item ✅\n\n> 🔊 Quoted.'), 'Summary. Bold item. italic item. Quoted.');
  });

  test('sentences split for streaming', () => {
    assert.deepEqual(speechSentences('One. Two? Three!'), ['One.', 'Two?', 'Three!']);
    assert.equal(firstSentences('First one. Second one. Third one.', 2), 'First one. Second one.');
  });
});
