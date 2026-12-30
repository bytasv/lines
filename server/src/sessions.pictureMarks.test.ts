import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pictureMarksInWords, referencesOf, saidOf, withReferences, type Attachment, type PictureMark, type PromptAttachment } from '@lines/shared';
import { draftOf } from '../../web/src/lib/promptDraft.ts';
import { linesKit } from './linesTestKit.ts';

/** A picture that was drawn on, attached in chat: the agent gets the annotated copy, whichever way the message goes. */

const b64 = (s: string) => Buffer.from(s).toString('base64');
const marks: PictureMark[] = [{ id: 'm', kind: 'number', pts: [[0.5, 0.25]], comment: 'Bigger' }];
const DRAWN: PromptAttachment = { name: 'desk.png', mediaType: 'image/png', data: b64('clean'), marks, marked: b64('annotated') };
const TEXT = withReferences('Look', [pictureMarksInWords(1, 'desk.png', marks)]);

type Kit = ReturnType<typeof linesKit>;
const one = () => linesKit({ sessions: [{ id: 's1' }] });
const files = (h: Kit) => {
  const dir = path.join(h.store.attachmentsRoot, 's1');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};
/** The pictures of the last push, as bytes. */
const seen = (h: Kit) =>
  (h.pushes.at(-1)!.message as { message: { content: { type: string; source?: { data: string; media_type: string } }[] } }).message.content
    .filter((b) => b.type === 'image')
    .map((b) => [b.source!.media_type, Buffer.from(b.source!.data, 'base64').toString()]);
const SHOWN = [['image/jpeg', 'annotated']];
const refOf = (d: object | undefined) => (d as { attachments?: Attachment[] }).attachments![0];

describe('a picture that was drawn on', () => {
  test('is shown to the agent annotated, once, and kept both ways', () => {
    const h = one();
    h.sessions.userPrompt('s1', TEXT, [DRAWN]);
    assert.deepEqual(seen(h), SHOWN);
    const ref = refOf(h.data('s1', 'user').at(-1));
    assert.deepEqual(ref.marks, marks);
    const read = (url: string) => fs.readFileSync(path.join(h.store.attachmentsRoot, url.replace('/attachments/', '')), 'utf8');
    assert.deepEqual([read(ref.url), read(ref.marked!)], ['clean', 'annotated']);
  });

  test('without a copy, or without marks, the picture itself goes', () => {
    const h = one();
    h.sessions.userPrompt('s1', TEXT, [{ ...DRAWN, marked: undefined }]);
    assert.deepEqual(seen(h), [['image/png', 'clean']]);
    assert.equal(files(h).length, 1);
  });

  test('steered, queued and sent after a turn, it is the same', () => {
    const h = one();
    h.run('s1');
    h.sessions.userPrompt('s1', TEXT, [DRAWN]);
    assert.deepEqual(seen(h), SHOWN);

    const q = one();
    q.run('s1');
    q.sessions.userPrompt('s1', TEXT, [DRAWN], [], { queue: true });
    assert.deepEqual(q.sessions.get('s1')!.queued![0].attachments![0].marks, marks);
    q.finish('s1');
    assert.deepEqual(seen(q), SHOWN);
  });

  test('taken out of the queue, both its files go', () => {
    const h = one();
    h.run('s1');
    h.sessions.userPrompt('s1', TEXT, [DRAWN], [], { queue: true });
    assert.equal(files(h).length, 2);
    h.sessions.cancelQueued('s1', h.sessions.get('s1')!.queued![0].id);
    assert.deepEqual(files(h), []);
  });

  test('a retry shows it annotated again, and a rewind hands it back to go on drawing', async () => {
    const h = linesKit({ sessions: [{ id: 's1', claudeSessionId: 'cli', status: 'idle' }] });
    h.sessions.forkSession = async () => ({ sessionId: 'cli-2' });
    h.sessions.userPrompt('s1', TEXT, [DRAWN]);
    const last = h.sessions.lastPromptForRetry('s1')!;
    assert.deepEqual([last.attachments[0].marks, last.attachments[0].marked], [marks, DRAWN.marked]);
    h.finish('s1');
    const { seq } = h.events('s1', 'user').at(-1)!;
    const back = await h.sessions.rewindSession('s1', seq, { edit: true });
    assert.ok(back.ok && back.prompt);
    assert.deepEqual(back.prompt.attachments[0], DRAWN);
    const draft = draftOf(back.prompt);
    assert.deepEqual([draft.text, draft.annotations], ['Look', []], 'and its words are not typed text');
  });
});

test('the words for the agent say which attachment, where and what', () => {
  assert.equal(saidOf(TEXT), 'Look');
  const [block] = referencesOf(TEXT);
  assert.match(block, /^- 1 annotation the user drew on attachment 1 \("desk\.png"\)/);
  assert.match(block, /1\. Spot at 50% from the left, 25% from the top: Bigger$/);
});
