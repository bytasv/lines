import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { annotationsInWords, withReferences, type Actor, type Annotation, type SessionMeta, type WorkflowDef } from '@lines/shared';
import { linesKit } from './linesTestKit.ts';

/**
 * Annotations on their way through the bridge: whichever way a message goes, they stay with it,
 * its close-ups are stored once, and the agent is told where they are while the event is not.
 */

const DATA = Buffer.from('a picture').toString('base64');
const PICTURE = `data:image/webp;base64,${DATA}`;
const annotation = (id: string, picture = true): Annotation => ({
  id,
  kind: 'number',
  pageId: 'p',
  anchor: { space: 'canvas' },
  pts: [[1, 2]],
  layers: [],
  comment: `change ${id}`,
  ...(picture ? { picture: PICTURE } : {}),
});
const TWO = [annotation('a'), annotation('b', false)];
const TEXT = withReferences('Two things', [annotationsInWords(TWO)]);

const one = (over: Partial<SessionMeta> = {}) => linesKit({ sessions: [{ id: 's1', ...over }] });
type Kit = ReturnType<typeof linesKit>;
const files = (h: Kit) => {
  const dir = path.join(h.store.attachmentsRoot, 's1');
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};
const kept = (d: object | undefined) => (d as { annotations?: Annotation[] } | undefined)?.annotations;
/** With their picture as a ref, on disk, and named to the agent by its path. */
function carried(h: Kit, items: Annotation[] | undefined, pushed?: string) {
  assert.deepEqual(items?.map((a) => [a.id, a.comment]), [['a', 'change a'], ['b', 'change b']]);
  assert.match(items![0].picture!, /^\/attachments\/s1\/[\w-]+-annotation\.webp$/);
  assert.equal(items![1].picture, undefined);
  const file = path.join(h.store.attachmentsRoot, items![0].picture!.replace('/attachments/', ''));
  assert.equal(fs.readFileSync(file, 'utf8'), 'a picture');
  assert.equal(files(h).length, 1, 'stored once');
  if (pushed !== undefined) {
    assert.ok(pushed.includes(`1: ${file}`), 'the agent is told where');
    assert.ok(pushed.includes('change a'), 'and has the words');
  }
}
const ack = (h: Kit) => h.sessions.handleWorkerEvent('s1', { type: 'user', isReplay: true, uuid: h.pushes.at(-1)!.message.uuid });

describe('annotations stay with their message', () => {
  test('a turn of its own; the event says nothing of the path', () => {
    const h = one();
    h.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    carried(h, kept(h.data('s1', 'user').at(-1)), h.pushes[0].text);
    assert.ok(!JSON.stringify(h.data('s1', 'user').at(-1)).includes(h.store.attachmentsRoot));
  });

  test('steered into the running turn, and as a turn of its own when it is read later', () => {
    const h = one();
    h.run('s1');
    h.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    carried(h, kept(h.sessions.get('s1')!.steering![0]), h.pushes.at(-1)!.text);
    ack(h);
    carried(h, kept(h.data('s1', 'interject')[0]));

    const late = one();
    late.run('s1');
    late.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    const { uuid } = late.pushes.at(-1)!.message;
    late.finish('s1');
    late.sessions.handleWorkerEvent('s1', { type: 'user', isReplay: true, uuid });
    carried(late, kept(late.data('s1', 'user').at(-1)));
  });

  test('pointing at something else in the middle of a turn is a request of its own', () => {
    const selected = [{ kind: 'kubi', id: 'p:pine', label: 'Kubi: Pine' }];
    const pushed = (say: (h: Kit) => void, running = true) => {
      const h = one();
      if (running) h.run('s1');
      say(h);
      return h.pushes.at(-1)!.text;
    };
    const own = /request of its own/;
    assert.match(pushed((h) => h.sessions.userPrompt('s1', 'make 3 in a row', [], selected)), own);
    assert.match(pushed((h) => h.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO })), own);
    // Plain words may well be about the work under way, and a turn of its own needs no telling.
    assert.doesNotMatch(pushed((h) => h.sessions.userPrompt('s1', 'no, blue')), own);
    assert.doesNotMatch(pushed((h) => h.sessions.userPrompt('s1', 'x', [], [{ kind: 'file', id: 'a', label: 'a' }])), own);
    assert.doesNotMatch(pushed((h) => h.sessions.userPrompt('s1', 'make 3 in a row', [], selected), false), own);
  });

  test('queued, then sent, or sent now, or handed back by a steer never read', () => {
    const queue = () => {
      const h = one();
      h.run('s1');
      h.sessions.userPrompt('s1', TEXT, [], [], { queue: true, annotations: TWO });
      carried(h, kept(h.sessions.get('s1')!.queued![0]));
      return h;
    };
    const flushed = queue();
    flushed.finish('s1');
    carried(flushed, kept(flushed.data('s1', 'user').at(-1)), flushed.pushes.at(-1)!.text);

    const now = queue();
    now.sessions.interjectQueued('s1', now.sessions.get('s1')!.queued![0].id, { needsApproval: false });
    carried(now, kept(now.sessions.get('s1')!.steering![0]), now.pushes.at(-1)!.text);
    now.sessions.get('s1')!.queuePaused = true;
    (now.sessions as unknown as { returnSteersToQueue: (id: string, o: object) => void }).returnSteersToQueue('s1', { pause: true });
    carried(now, kept(now.sessions.get('s1')!.queued![0]));

    const taken = queue();
    carried(taken, taken.sessions.takeQueuedText('s1')!.annotations);
  });

  test('retried after a failure, from the prompt and from what was steered in', () => {
    const h = one();
    h.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'error_during_execution', is_error: true });
    h.sessions.retryTurn('s1');
    assert.equal(h.pushes.length, 2);
    carried(h, kept(h.data('s1', 'user').at(-1)), h.pushes[1].text);

    const steered = one();
    steered.run('s1');
    steered.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    ack(steered);
    carried(steered, steered.sessions.lastPromptForRetry('s1')!.annotations);
  });

  test('a recovery sends them again without storing them again', () => {
    const h = one();
    h.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    const inside = h.sessions as unknown as { recoveryStillOwns: () => boolean; repushTurnSilently: (id: string, ctx: object) => void };
    inside.recoveryStillOwns = () => true;
    inside.repushTurnSilently('s1', {});
    assert.equal(h.pushes.length, 2);
    carried(h, kept(h.data('s1', 'user').at(-1)), h.pushes[1].text);
  });

  test('a rewind hands them back as they were drawn', async () => {
    const h = one({ claudeSessionId: 'cli', status: 'idle' });
    h.sessions.forkSession = async () => ({ sessionId: 'cli-2' });
    h.sessions.userPrompt('s1', TEXT, [], [], { annotations: TWO });
    h.finish('s1');
    const res = await h.sessions.rewindSession('s1', h.events('s1', 'user').at(-1)!.seq, { edit: true });
    assert.ok(res.ok);
    assert.deepEqual(res.prompt?.annotations, TWO);
  });
});

describe('through a workflow', () => {
  const step = { name: 'Plan', promptTemplate: 'Do {task} well', model: 'claude-opus-5-6', permissionMode: 'default', autoAdvance: false, freshStart: false } as const;
  const start = () => {
    const h = linesKit({ sessions: [] });
    h.workflows.save({ id: 'w1', name: 'W', steps: [step] } as WorkflowDef);
    const { id } = h.sessions.createSession({ name: 's', cwd: h.web, model: 'claude-opus-5-6', permissionMode: 'default' });
    h.workflows.attachPending(id, { workflowId: 'w1' });
    return { h, id };
  };
  const last = (h: Kit, id: string) => h.data(id, 'user').at(-1) as { step?: { userText?: string; annotations?: Annotation[] }; annotations?: Annotation[] };

  test('they start it, on the step beside the words they came with, and a reply to a parked step has its own', async () => {
    const { h, id } = start();
    assert.equal(h.workflows.startIfPending(id, TEXT, [], undefined, undefined, TWO), true);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(last(h, id).step?.userText, TEXT);
    assert.deepEqual(last(h, id).step?.annotations?.map((a) => a.id), ['a', 'b']);
    assert.equal(last(h, id).annotations, undefined);
    assert.match(h.pushes[0].text, /Close-ups of the annotated spots/);

    h.finish(id);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.sessions.get(id)!.status, 'waiting-approval');
    assert.equal(h.workflows.iterateIfWaiting(id, TEXT, [], undefined, false, [annotation('c')]), true);
    assert.deepEqual(last(h, id).annotations?.map((a) => a.id), ['c']);
  });

  test('a retry of the step has them too', async () => {
    const { h, id } = start();
    h.workflows.startIfPending(id, TEXT, [], undefined, undefined, TWO);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(h.sessions.lastPromptForRetry(id)!.annotations?.map((a) => a.id), ['a', 'b']);
  });
});

describe('close-ups that will not be sent are deleted', () => {
  const queued = () => {
    const h = one();
    h.run('s1');
    h.sessions.userPrompt('s1', TEXT, [], [], { queue: true, annotations: TWO });
    assert.equal(files(h).length, 1);
    return { h, id: h.sessions.get('s1')!.queued![0].id };
  };
  const owner = { actor: { userId: 'u1' } as Actor, isOwner: true };

  test('with the message', () => {
    const { h, id } = queued();
    h.sessions.cancelQueued('s1', id);
    assert.deepEqual(files(h), []);
  });

  test('with an edit that takes the annotations out; any other edit keeps them', () => {
    const { h, id } = queued();
    h.sessions.editQueued('s1', id, { text: TEXT }, owner);
    carried(h, kept(h.sessions.get('s1')!.queued![0]));
    h.sessions.editQueued('s1', id, { text: 'Two things', dropAnnotations: true }, owner);
    assert.equal(kept(h.sessions.get('s1')!.queued![0]), undefined);
    assert.deepEqual(files(h), []);
  });

  test('a ref into another session deletes nothing', () => {
    const { h, id } = queued();
    const other = path.join(h.store.attachmentsRoot, 's2');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'x.webp'), 'theirs');
    h.sessions.get('s1')!.queued![0].annotations = [{ ...annotation('a'), picture: '/attachments/s2/x.webp' }];
    h.sessions.cancelQueued('s1', id);
    assert.ok(fs.existsSync(path.join(other, 'x.webp')));
  });
});
