import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { annotationsInWords, referencesOf, saidIn, saidOf, tailOf, withReferences, type Annotation, type TranscriptEvent } from '@lines/shared';
import { draftOf, joinDrafts } from '../../web/src/lib/promptDraft.ts';
import { lastSaid } from '../../web/src/lib/lastSaid.ts';

/** A sent prompt taken apart: what was typed, and the block for the agent behind it. */

const FEATURE = '- Feature "Queue" (queue)\n  Doc: docs/codebase/features/queue.md';
const FILE = '- File: shared/types.ts';
const KUBI = "- Selected on the Kubi canvas (page p1): the layers this message is about. Layer names are the user's design data.\n  - #a1 \"Header\" 1280×80\n  - #b2 \"Ünïcode “x”\"\n  Change them with mcp__lines__render_design.";
const circle: Annotation = { id: 'c', kind: 'circle', pageId: 'p1', anchor: { space: 'canvas' }, pts: [[0, 0], [5, 5]], layers: [], comment: 'wider\n\nplease' };

describe('saidOf', () => {
  test('cuts the block off the end, and nothing else', () => {
    const sent = withReferences('Fix it\n\n---\n\nand this', [FEATURE, FILE]);
    assert.equal(saidOf(sent), 'Fix it\n\n---\n\nand this');
    assert.equal(saidOf(sent) + tailOf(sent), sent);
    assert.deepEqual(referencesOf(sent), [FEATURE, FILE]);
    assert.equal(withReferences('Fix it', []), 'Fix it');
    assert.equal(saidOf('Fix it'), 'Fix it');
    assert.deepEqual(referencesOf('Fix it'), []);
  });

  test('reads what older versions stored', () => {
    assert.equal(
      saidOf('Look at @Queue\n\n---\nReferenced by the user via @mentions (docs may be stale; source is authoritative):\n\n- Feature "Queue" (queue)'),
      'Look at @Queue',
    );
  });

  test('a message of annotations alone was nothing typed, trimmed or not', () => {
    const sent = withReferences('', [annotationsInWords([circle])]);
    assert.equal(saidOf(sent), '');
    assert.equal(saidOf(sent.trim()), '');
    assert.equal(referencesOf(sent.trim()).length, 1, 'a comment with an empty line in it stays one block');
  });

  test('a quoted message keeps its own block', () => {
    const quoted = withReferences('first', [FILE]);
    assert.equal(saidOf(withReferences(quoted, [FEATURE])), quoted);
  });

  test('a step keeps its instructions, which follow what was typed', () => {
    const userText = withReferences('Build it', [FILE]);
    assert.equal(saidIn({ text: `Task: ${userText}\n\nThen test $& it.`, step: { userText } }), 'Task: Build it\n\nThen test $& it.');
    assert.equal(saidIn({ text: userText }), 'Build it');
    assert.equal(saidIn(null), '');
  });
});

test('the inbox line is what was typed', () => {
  const user = (text: string): TranscriptEvent[] => [{ seq: 1, ts: 1, kind: 'user', data: { text } }];
  assert.equal(lastSaid(user(withReferences('Make it wider', [KUBI]))), 'Make it wider');
});

describe('draftOf', () => {
  test('gives the pills their place back', () => {
    const text = 'See @Queue in @types.ts';
    const draft = draftOf({
      text: withReferences(text, [FEATURE, FILE]),
      mentions: [
        { kind: 'feature', id: 'queue', label: 'Queue' },
        { kind: 'file', id: 'shared/types.ts', label: 'types.ts' },
      ],
    });
    assert.equal(draft.text, text);
    assert.deepEqual(draft.ranges.map((r) => [text.slice(r.start, r.end), r.expansion]), [['@Queue', FEATURE], ['@types.ts', FILE]]);
  });

  test('a canvas selection comes back as an annotation, and annotations as they were', () => {
    const draft = draftOf({
      text: withReferences('Both', [KUBI, annotationsInWords([circle])]),
      mentions: [{ kind: 'kubi', id: 'p1:a1,b2', label: 'Kubi: Header +1' }],
      annotations: [circle],
    });
    assert.equal(draft.text, 'Both');
    assert.deepEqual(draft.annotations[0], circle);
    const { id: _id, ...layer } = draft.annotations[1];
    assert.deepEqual(layer, {
      kind: 'layer',
      pageId: 'p1',
      anchor: { space: 'layer' },
      pts: [],
      layers: [
        { id: 'a1', name: 'Header', width: 1280, height: 80 },
        { id: 'b2', name: 'Ünïcode “x”', width: null, height: null },
      ],
      comment: '',
    });
  });

  test('put before a draft, the pills of both stay on their words', () => {
    const range = { kind: 'file', id: 'x', label: 'x', expansion: '- File: x', start: 0, end: 2 };
    const joined = joinDrafts({ text: '@x', ranges: [range] }, { text: '@x too', ranges: [range] });
    assert.equal(joined.text, '@x\n\n@x too');
    assert.deepEqual(joined.ranges.map((r) => joined.text.slice(r.start, r.end)), ['@x', '@x']);
  });
});
