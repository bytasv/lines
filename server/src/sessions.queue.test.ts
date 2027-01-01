import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type {
  Actor,
  Attachment,
  MentionRange,
  PermissionRequestData,
  QueuedPrompt,
  ServerMessage,
  SessionMeta,
} from '@lines/shared';
import { createStore } from './store.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { PLAN_QUICK_MISSING, QUICK_PLAN_PROMPT, QUICK_PROMPT } from './quickPrompt.ts';
import { SessionManager, VOICE_PROMPT } from './sessions.ts';
import type { WorkerClient } from './workerClient.ts';

/**
 * The server-side prompt queue: editing an item in place, and the file cleanup
 * that cancelling one does.
 *
 * The queue is the shared-session approval surface — a guest's prompt lands
 * paused in the owner's queue and runs on the owner's machine, as them — so the
 * cases that matter here are the authority ones: who may rewrite whose prompt,
 * and that an edit is not an approval.
 */

const ALICE: Actor = { userId: 'u-alice', name: 'Alice', imageUrl: null };
const BOB: Actor = { userId: 'u-bob', name: 'Bob', imageUrl: null };
const OWNER: Actor = { userId: 'u-owner', name: 'Owner', imageUrl: null };

const SID = 's1';

const meta = (over: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id: SID,
    name: SID,
    cwd: '/tmp',
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    // Busy, so userPrompt takes the queue branch instead of starting a real turn.
    status: 'running',
    createdAt: 1,
    ...over,
  }) as SessionMeta;

/** A manager over a throwaway store, seeded with one session. */
function harness(over: Partial<SessionMeta> = {}, workerOpts: { linkOpen?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-queue-'));
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta(over)]));
  const store = createStore(root);
  const broadcasts: ServerMessage[] = [];
  const sessions = new SessionManager(store, new GuardAllowlist(store), (m) => broadcasts.push(m));
  const pushes: Record<string, unknown>[] = [];
  const closes: string[] = [];
  const rpcResults: unknown[] = [];
  sessions.attachWorker({
    push: (_sid: string, message: unknown) => pushes.push(message as Record<string, unknown>),
    close: (sid: string) => closes.push(sid),
    interrupt: () => {},
    rpcResult: (_id: string, result: unknown) => rpcResults.push(result),
    // The one guard against a push being buffered into a *future* query.
    get linkOpen() {
      return workerOpts.linkOpen ?? true;
    },
  } as unknown as WorkerClient);
  /** Write a real attachment file and return the ref a queued item would hold. */
  const stage = (name: string): Attachment => {
    const file = store.saveAttachment(SID, name, Buffer.from(name).toString('base64'));
    return { name, mediaType: 'text/plain', kind: 'text', url: `/attachments/${SID}/${file}` };
  };
  const onDisk = (att: Attachment) =>
    fs.existsSync(`${store.attachmentsRoot}/${SID}/${att.url.split('/').pop()}`);
  const queue = () => sessions.get(SID)!.queued ?? [];
  const events = () => store.loadTranscript(SID);
  /**
   * Start a real turn, so the session has a query this bridge knows it spawned
   * (`queryTokens`) — canInterject refuses without one. Everything captured
   * during setup is dropped, so assertions see only what the interjection did.
   */
  const live = () => {
    sessions.prompt(SID, 'go');
    pushes.length = 0;
    closes.length = 0;
    return events().length;
  };
  return { sessions, store, broadcasts, stage, onDisk, queue, events, pushes, closes, rpcResults, live };
}

/** Put items straight on the queue — the in-memory meta is the same object get() returns. */
function seed(sessions: SessionManager, items: QueuedPrompt[]) {
  sessions.get(SID)!.queued = items;
}

/**
 * The CLI's replay echo for the steer in `pushes[i]` — what it sends the moment
 * it takes the message in (`--replay-user-messages`).
 */
function ack(h: ReturnType<typeof harness>, i = h.pushes.length - 1) {
  h.sessions.handleWorkerEvent(SID, {
    type: 'user',
    isReplay: true,
    uuid: h.pushes[i]!.uuid,
    message: h.pushes[i]!.message,
    parent_tool_use_id: null,
  });
}

const item = (over: Partial<QueuedPrompt> = {}): QueuedPrompt => ({
  id: 'q1',
  ts: 1000,
  text: 'original',
  ...over,
});

const range = (label: string): MentionRange => ({
  kind: 'feature',
  id: 'f1',
  label,
  expansion: `- Feature "${label}" (f1)`,
  start: 0,
  end: label.length + 1,
});

describe('editQueued', () => {
  test('replaces text, mentions and draft without moving the item', () => {
    const h = harness();
    seed(h.sessions, [
      item({ id: 'q0', ts: 10, text: 'first' }),
      item({ id: 'q1', ts: 20, text: 'second', actor: ALICE }),
      item({ id: 'q2', ts: 30, text: 'third' }),
    ]);
    const draft = { text: '@Auth check this', ranges: [range('Auth')] };
    const result = h.sessions.editQueued(
      SID,
      'q1',
      {
        text: 'second, expanded',
        mentions: [{ kind: 'feature', id: 'f1', label: 'Auth' }],
        draft,
      },
      { actor: ALICE, isOwner: false },
    );
    assert.equal(result.ok, true);

    const queue = h.queue();
    assert.deepEqual(
      queue.map((q) => q.id),
      ['q0', 'q1', 'q2'],
    );
    const edited = queue[1];
    assert.equal(edited.text, 'second, expanded');
    assert.equal(edited.ts, 20); // FIFO is by ts; an edit is not a re-send
    assert.deepEqual(edited.mentions, [{ kind: 'feature', id: 'f1', label: 'Auth' }]);
    assert.deepEqual(edited.draft, draft);
    assert.equal(edited.actor, ALICE);
    // The author fixed their own prompt: nothing to announce.
    assert.equal(edited.editedAt, undefined);
    assert.equal(edited.editedBy, undefined);
  });

  test('a draft with no ranges is not persisted', () => {
    // `text` is already the draft when there are no pills, and `queued` rides the
    // synced session blob.
    const h = harness();
    seed(h.sessions, [item({ actor: ALICE })]);
    h.sessions.editQueued(
      SID,
      'q1',
      { text: 'plain', draft: { text: 'plain', ranges: [] } },
      { actor: ALICE, isOwner: false },
    );
    assert.equal(h.queue()[0].draft, undefined);
  });

  test('editing does not release a paused queue', () => {
    // The regression that matters most: the owner reviewing a guest's
    // pending-approval prompt must be able to fix it *without* thereby approving
    // it and running it on their machine.
    const h = harness({ queuePaused: true });
    seed(h.sessions, [item({ actor: ALICE })]);
    const result = h.sessions.editQueued(
      SID,
      'q1',
      { text: 'owner tightened this up' },
      { actor: OWNER, isOwner: true },
    );
    assert.equal(result.ok, true);
    assert.equal(h.sessions.get(SID)!.queuePaused, true);
    assert.equal(h.queue().length, 1);
    // Still the guest's prompt, so the released turn is still attributed to them.
    assert.equal(h.queue()[0].actor, ALICE);
  });

  test('an edit by anyone but the author is stamped', () => {
    const h = harness({ queuePaused: true });
    seed(h.sessions, [item({ actor: ALICE })]);
    h.sessions.editQueued(SID, 'q1', { text: 'rewritten' }, { actor: OWNER, isOwner: true });
    const edited = h.queue()[0];
    assert.ok(edited.editedAt);
    assert.deepEqual(edited.editedBy, OWNER);
  });

  test('removing an attachment drops the ref and unlinks the file', () => {
    const h = harness();
    const keep = h.stage('keep.txt');
    const drop = h.stage('drop.txt');
    seed(h.sessions, [item({ actor: ALICE, attachments: [keep, drop] })]);

    const result = h.sessions.editQueued(
      SID,
      'q1',
      { text: 'original', removeAttachments: [drop.url] },
      { actor: ALICE, isOwner: false },
    );
    assert.equal(result.ok, true);
    assert.deepEqual(h.queue()[0].attachments, [keep]);
    assert.equal(h.onDisk(keep), true);
    assert.equal(h.onDisk(drop), false);
  });

  test('added attachments are staged after the kept ones', () => {
    const h = harness();
    const keep = h.stage('keep.txt');
    const drop = h.stage('drop.txt');
    seed(h.sessions, [item({ actor: ALICE, attachments: [keep, drop] })]);

    h.sessions.editQueued(
      SID,
      'q1',
      {
        text: 'original',
        removeAttachments: [drop.url],
        addAttachments: [{ name: 'new.txt', mediaType: 'text/plain', data: 'aGk=' }],
      },
      { actor: ALICE, isOwner: false },
    );
    const attachments = h.queue()[0].attachments!;
    assert.deepEqual(
      attachments.map((a) => a.name),
      ['keep.txt', 'new.txt'],
    );
    assert.equal(h.onDisk(attachments[1]), true);
    assert.equal(h.onDisk(drop), false);
  });

  test('a url the item does not hold is ignored, not deleted', () => {
    // removeAttachments is matched against the item's own refs; treating it as a
    // path would make the message an arbitrary-delete primitive.
    const h = harness();
    const mine = h.stage('mine.txt');
    const other = h.stage('other.txt');
    seed(h.sessions, [item({ actor: ALICE, attachments: [mine] })]);

    h.sessions.editQueued(
      SID,
      'q1',
      { text: 'original', removeAttachments: [other.url] },
      { actor: ALICE, isOwner: false },
    );
    assert.deepEqual(h.queue()[0].attachments, [mine]);
    assert.equal(h.onDisk(other), true);
  });

  describe('who may edit', () => {
    test('the author may edit their own item', () => {
      const h = harness();
      seed(h.sessions, [item({ actor: ALICE })]);
      assert.equal(
        h.sessions.editQueued(SID, 'q1', { text: 'mine' }, { actor: ALICE, isOwner: false }).ok,
        true,
      );
    });

    test('a peer may not rewrite somebody else’s prompt', () => {
      // It would still flush attributed to ALICE — words in her mouth.
      const h = harness();
      seed(h.sessions, [item({ actor: ALICE })]);
      const result = h.sessions.editQueued(
        SID,
        'q1',
        { text: 'not yours' },
        { actor: BOB, isOwner: false },
      );
      assert.equal(result.ok, false);
      assert.equal(h.queue()[0].text, 'original');
    });

    test('the owner may edit anything in their queue', () => {
      const h = harness();
      seed(h.sessions, [item({ actor: ALICE })]);
      assert.equal(
        h.sessions.editQueued(SID, 'q1', { text: 'reviewed' }, { actor: OWNER, isOwner: true }).ok,
        true,
      );
    });

    test('an item with no actor is the owner’s alone', () => {
      // Queued before attribution existed: treat it as the machine owner's.
      const h = harness();
      seed(h.sessions, [item()]);
      assert.equal(
        h.sessions.editQueued(SID, 'q1', { text: 'nope' }, { actor: ALICE, isOwner: false }).ok,
        false,
      );
      assert.equal(
        h.sessions.editQueued(SID, 'q1', { text: 'yes' }, { actor: OWNER, isOwner: true }).ok,
        true,
      );
    });
  });

  test('an unknown id is refused and leaves the queue untouched', () => {
    // The flush-while-editing race: the turn settled and the item went out.
    const h = harness();
    seed(h.sessions, [item({ actor: ALICE })]);
    const before = JSON.stringify(h.queue());
    const result = h.sessions.editQueued(
      SID,
      'gone',
      { text: 'too late' },
      { actor: ALICE, isOwner: false },
    );
    assert.equal(result.ok, false);
    assert.equal(JSON.stringify(h.queue()), before);
  });

  test('an edit may not empty the item, but text-free with an attachment is fine', () => {
    const h = harness();
    const att = h.stage('shot.png');
    seed(h.sessions, [item({ actor: ALICE, attachments: [att] })]);

    const emptied = h.sessions.editQueued(
      SID,
      'q1',
      { text: '   ', removeAttachments: [att.url] },
      { actor: ALICE, isOwner: false },
    );
    assert.equal(emptied.ok, false);
    assert.equal(h.queue()[0].text, 'original');
    assert.equal(h.onDisk(att), true); // refused before anything was unlinked

    const imageOnly = h.sessions.editQueued(
      SID,
      'q1',
      { text: '   ' },
      { actor: ALICE, isOwner: false },
    );
    assert.equal(imageOnly.ok, true);
    assert.equal(h.queue()[0].text, '');
    assert.deepEqual(h.queue()[0].attachments, [att]);
  });
});

describe('userPrompt queueing', () => {
  test('a queued prompt keeps its draft, but only when it has pills', () => {
    const h = harness({ queuePaused: undefined });
    const draft = { text: '@Auth review', ranges: [range('Auth')] };
    h.sessions.userPrompt(SID, '@Auth review\n\n---\nexpansion', [], [], {
      needsApproval: true,
      actor: ALICE,
      draft,
    });
    h.sessions.userPrompt(SID, 'no mentions here', [], [], {
      needsApproval: true,
      actor: ALICE,
      draft: { text: 'no mentions here', ranges: [] },
    });
    const queue = h.queue();
    assert.equal(queue.length, 2);
    assert.deepEqual(queue[0].draft, draft);
    assert.equal(queue[1].draft, undefined);
    assert.equal(h.sessions.get(SID)!.queuePaused, true);
  });
});

/**
 * Steer-on-send: a plain composer send while a turn runs goes into that turn,
 * the same delivery "Send now" makes. Every case that cannot steer safely must
 * fall back to the queue, so the worst outcome stays the old behaviour.
 */
describe('userPrompt steering', () => {
  /** Reach the private in-flight sets the gate reads. */
  const flags = (h: ReturnType<typeof harness>) =>
    h.sessions as unknown as {
      compacting: Set<string>;
      interrupting: Set<string>;
      rewinding: Set<string>;
    };

  test('a send into a running turn is pushed, not queued', () => {
    const h = harness();
    const before = h.live();
    const turn = structuredClone(h.sessions.get(SID)!);

    h.sessions.userPrompt(SID, 'also check the tests', [], [], { actor: ALICE });

    assert.equal(h.queue().length, 0);
    const steer = h.sessions.get(SID)!.steering?.[0];
    assert.deepEqual(h.pushes, [
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text: 'also check the tests' }] },
        parent_tool_use_id: null,
        uuid: steer?.id,
        priority: 'next',
      },
    ]);
    ack(h);
    assert.equal(h.sessions.get(SID)!.steering, undefined);
    const added = h.events().slice(before);
    // 'interject', never 'user': a 'user' event would split collectTurns.
    assert.deepEqual(
      added.map((e) => e.kind),
      ['interject'],
    );
    assert.equal((added[0].data as { text: string }).text, 'also check the tests');
    assert.deepEqual((added[0].data as { actor?: Actor }).actor, ALICE);
    // Never recycles the query — a rotated token would kill the live turn.
    assert.deepEqual(h.closes, []);
    const after = h.sessions.get(SID)!;
    for (const key of ['turnSource', 'turnStartedAt', 'turnActor', 'status', 'interruptedAt'] as const) {
      assert.deepEqual(after[key], turn[key], `steering moved ${key}`);
    }
  });

  const queues = (name: string, setup: (h: ReturnType<typeof harness>) => void, opts = {}) =>
    test(name, () => {
      const h = harness();
      const before = h.live();
      setup(h);
      h.sessions.userPrompt(SID, 'later', [], [], opts);
      assert.equal(h.queue().at(-1)?.text, 'later');
      assert.equal(h.pushes.length, 0);
      assert.ok(!h.events().slice(before).some((e) => e.kind === 'interject'));
    });

  queues('an explicit queue send waits for the turn', () => {}, { queue: true });
  queues('a prompt that needs approval is held, paused', () => {}, { needsApproval: true });
  queues('an existing queue keeps FIFO — the send goes behind it', (h) => seed(h.sessions, [item()]));
  queues('a compacting turn is never steered', (h) => flags(h).compacting.add(SID));
  queues('a Stop in flight is never steered', (h) => flags(h).interrupting.add(SID));
  queues('a rewind in flight is never steered', (h) => flags(h).rewinding.add(SID));
  queues('a session waiting on permission is not steered', (h) => {
    h.sessions.get(SID)!.status = 'waiting-permission';
  });
  queues('a workflow mid-advance is not steered', (h) => {
    h.sessions.get(SID)!.workflow = { advancing: true } as SessionMeta['workflow'];
  });

  test('needsApproval pauses the queue', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'later', [], [], { needsApproval: true });
    assert.equal(h.sessions.get(SID)!.queuePaused, true);
  });

  test('an existing queue is queued behind, in order', () => {
    const h = harness();
    h.live();
    seed(h.sessions, [item({ id: 'q1' })]);
    h.sessions.userPrompt(SID, 'later');
    assert.deepEqual(
      h.queue().map((q) => q.text),
      ['original', 'later'],
    );
  });

  const TXT = { name: 'a.txt', mediaType: 'text/plain', data: 'YQ==' };
  const PNG = { name: 'a.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' };
  const PNG_BLOCK = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.data } };
  const content = (push: Record<string, unknown> | undefined) => (push?.message as { content: unknown[] }).content;
  const filesOf = (event: { data: unknown } | undefined) =>
    (event?.data as { attachments?: Attachment[] } | undefined)?.attachments;

  test('a send with attachments is steered, its files ahead of the text', () => {
    const h = harness();
    const before = h.live();
    h.sessions.userPrompt(SID, 'look', [PNG, TXT]);

    assert.equal(h.queue().length, 0);
    assert.deepEqual(content(h.pushes[0]), [
      PNG_BLOCK,
      { type: 'text', text: 'Attached file "a.txt":\n```\na\n```' },
      { type: 'text', text: 'look' },
    ]);
    // Refs only: the session blob is synced and must never carry the files.
    const refs = h.sessions.get(SID)!.steering![0].attachments!;
    assert.deepEqual(refs.map((a) => a.name), ['a.png', 'a.txt']);
    assert.ok(!JSON.stringify(h.sessions.get(SID)).includes(PNG.data));
    assert.ok(refs.every(h.onDisk));

    ack(h);
    const added = h.events().slice(before);
    assert.deepEqual(added.map((e) => e.kind), ['interject']);
    assert.deepEqual(filesOf(added[0]), refs);
  });

  test('an image alone is steered with no empty text block', () => {
    const h = harness();
    const before = h.live();
    h.sessions.userPrompt(SID, '', [PNG]);
    assert.deepEqual(content(h.pushes[0]), [PNG_BLOCK]);
    ack(h);
    assert.equal(filesOf(h.events().slice(before)[0])?.length, 1);
  });

  test('a steer with attachments acked after the turn opens a turn that keeps them', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'look', [PNG]);
    const refs = h.sessions.get(SID)!.steering![0].attachments;
    result(h);
    const before = h.events().length;
    ack(h);
    const added = h.events().slice(before);
    assert.deepEqual(added.map((e) => e.kind), ['user']);
    assert.deepEqual(filesOf(added[0]), refs);
  });

  test('a steer never acked goes back to the queue with its files', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'look', [PNG]);
    const refs = h.sessions.get(SID)!.steering![0].attachments!;
    // Behind another held prompt, so the row can be seen before it is sent.
    seed(h.sessions, [item({ text: 'later' })]);
    const inner = h.sessions as unknown as { returnSteersToQueue(id: string, o: { pause: boolean }): void };
    inner.returnSteersToQueue(SID, { pause: true });
    assert.equal(h.sessions.get(SID)!.steering, undefined);
    assert.deepEqual(h.queue().map((q) => q.text), ['look', 'later']);
    assert.deepEqual(h.queue()[0].attachments, refs);
    assert.ok(refs.every(h.onDisk));
  });

  const queuesFiles = (
    name: string,
    setup: (h: ReturnType<typeof harness>) => void,
    opts: Parameters<SessionManager['userPrompt']>[4] = {},
    worker: { linkOpen?: boolean } = {},
  ) =>
    test(`attachments queue, staged: ${name}`, () => {
      const h = harness({}, worker);
      h.live();
      setup(h);
      h.sessions.userPrompt(SID, 'look', [TXT], [], opts);
      const row = h.queue().at(-1)!;
      assert.equal(row.text, 'look');
      assert.equal(row.attachments?.length, 1);
      assert.ok(h.onDisk(row.attachments![0]));
      assert.equal(h.pushes.length, 0);
      assert.equal(h.sessions.get(SID)!.steering, undefined);
    });

  test('a PDF queues on Claude, whose CLI drops one that joins a turn', () => {
    const h = harness();
    h.live();
    const pdf = { name: 'spec.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' };
    h.sessions.userPrompt(SID, 'read this', [PNG, pdf]);
    assert.equal(h.pushes.length, 0);
    const [row] = h.queue();
    assert.deepEqual(row.attachments?.map((a) => a.name), ['a.png', 'spec.pdf']);

    const res = h.sessions.interjectQueued(SID, row.id, { actor: OWNER, needsApproval: false });
    assert.equal(res.ok === false && res.code, 'refused');
    assert.equal(h.queue().length, 1);
    assert.ok(row.attachments!.every(h.onDisk));
  });

  queuesFiles('behind an existing queue', (h) => seed(h.sessions, [item()]));
  queuesFiles('on an explicit queue send', () => {}, { queue: true });
  queuesFiles('for a guest who needs approval', () => {}, { needsApproval: true });
  queuesFiles('on a closed worker link', () => {}, {}, { linkOpen: false });

  test('a closed worker link queues rather than buffering into a future query', () => {
    const h = harness({}, { linkOpen: false });
    h.live();
    h.sessions.userPrompt(SID, 'later');
    assert.equal(h.queue().length, 1);
    assert.equal(h.pushes.length, 0);
  });

  const result = (h: ReturnType<typeof harness>) =>
    h.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'success' });

  test('a steer acked after the turn settled opens a turn of its own', () => {
    // Measured on Claude: during a text-only answer the CLI only takes the message
    // in after the `result`, then runs it as a second turn.
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'make it shorter', [], [], { actor: ALICE });
    result(h);
    assert.equal(h.sessions.get(SID)!.status, 'done');
    assert.equal(h.sessions.get(SID)!.steering?.[0]?.afterTurn, true);

    const before = h.events().length;
    ack(h);
    const added = h.events().slice(before);
    assert.deepEqual(
      added.map((e) => e.kind),
      ['user'],
    );
    assert.equal((added[0].data as { text: string }).text, 'make it shorter');
    assert.deepEqual((added[0].data as { actor?: Actor }).actor, ALICE);
    const after = h.sessions.get(SID)!;
    assert.equal(after.status, 'running');
    assert.equal(after.turnSource, 'user');
    assert.equal(after.steering, undefined);
    // Nothing pushed: the CLI already has the message.
    assert.equal(h.pushes.length, 1);
  });

  test('a pending steer holds the queue back until it lands', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'make it shorter');
    result(h);
    // Sent while the CLI is about to run the steer as its own turn: queued, and
    // not flushed into that turn's way.
    h.sessions.userPrompt(SID, 'then add tests');
    assert.deepEqual(
      h.queue().map((q) => q.text),
      ['then add tests'],
    );
    assert.equal(h.pushes.length, 1);
  });

  test('a second steer in the same live turn steers too', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'one');
    h.sessions.userPrompt(SID, 'two');
    assert.equal(h.queue().length, 0);
    assert.equal(h.sessions.get(SID)!.steering?.length, 2);
    assert.equal(h.pushes.length, 2);
  });

  test('a steer never acked after the turn falls back to the queue', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'make it shorter');
    result(h);
    t.mock.timers.tick(30_000);
    assert.equal(h.sessions.get(SID)!.steering, undefined);
    // Back at the head of the queue and flushed as the next turn.
    assert.equal(h.pushes.length, 2);
    assert.equal(h.sessions.get(SID)!.status, 'running');
    assert.ok(h.events().some((e) => e.kind === 'user' && (e.data as { text: string }).text === 'make it shorter'));
  });

  test('a failed turn hands its unacked steers back to the queue', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'make it shorter');
    h.sessions.failTurn(SID, 'boom');
    assert.equal(h.sessions.get(SID)!.steering, undefined);
    assert.ok(h.events().some((e) => e.kind === 'user' && (e.data as { text: string }).text === 'make it shorter'));
  });

  test('replay echoes are never persisted, and a foreign one acks nothing', () => {
    const h = harness();
    const before = h.live();
    h.sessions.userPrompt(SID, 'make it shorter');
    h.sessions.handleWorkerEvent(SID, { type: 'user', isReplay: true, uuid: 'not-ours', message: {} });
    assert.equal(h.sessions.get(SID)!.steering?.length, 1);
    assert.equal(h.events().length, before);
  });

  test('an idle session opens a turn as before', () => {
    const h = harness({ status: 'idle' });
    const before = h.events().length;
    h.sessions.userPrompt(SID, 'hello');
    assert.equal(h.queue().length, 0);
    assert.ok(h.events().slice(before).some((e) => e.kind === 'user'));
  });
});

describe('spoken prompts (conversation mode)', () => {
  const texts = (push: Record<string, unknown> | undefined) =>
    ((push?.message as { content: { type: string; text?: string }[] }).content ?? []).map((b) => b.text);

  test('a spoken steer carries the voice addendum; the transcript keeps only what was said', () => {
    const h = harness();
    const before = h.live();
    h.sessions.userPrompt(SID, 'also check the tests', [], [], { voice: true });
    assert.equal(h.queue().length, 0);
    assert.deepEqual(texts(h.pushes[0]), ['also check the tests', VOICE_PROMPT]);
    ack(h);
    const added = h.events().slice(before);
    assert.deepEqual(
      added.map((e) => e.kind),
      ['interject'],
    );
    assert.equal((added[0].data as { text: string }).text, 'also check the tests');
    // Recorded as spoken, so conversation mode can show the turn as it sounded.
    assert.equal((added[0].data as { voice?: boolean }).voice, true);
  });

  test('a typed steer carries no addendum and is not marked spoken', () => {
    const h = harness();
    const before = h.live();
    h.sessions.userPrompt(SID, 'typed');
    assert.deepEqual(texts(h.pushes[0]), ['typed']);
    ack(h);
    assert.equal((h.events().slice(before)[0].data as { voice?: boolean }).voice, undefined);
  });

  test('a spoken prompt that queues keeps the flag and gets the addendum when it flushes', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'after this', [], [], { voice: true, queue: true });
    assert.equal(h.queue()[0]?.voice, true);
    assert.equal(h.pushes.length, 0);
    h.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'success' });
    const pushed = h.pushes.at(-1);
    assert.deepEqual(texts(pushed), ['after this', VOICE_PROMPT]);
    const user = h.events().filter((e) => e.kind === 'user').at(-1);
    assert.equal((user?.data as { text: string }).text, 'after this');
    assert.equal((user?.data as { voice?: boolean }).voice, true);
  });

  test('a guest whose prompts need approval is queued, flag kept, never steered', () => {
    const h = harness();
    h.live();
    h.sessions.userPrompt(SID, 'please', [], [], { voice: true, needsApproval: true });
    assert.equal(h.queue()[0]?.voice, true);
    assert.equal(h.sessions.get(SID)!.queuePaused, true);
    assert.equal(h.pushes.length, 0);
  });

  test('a spoken prompt to an idle session starts a turn with the addendum', () => {
    const h = harness({ status: 'idle' });
    h.sessions.userPrompt(SID, 'hello', [], [], { voice: true });
    assert.deepEqual(texts(h.pushes.at(-1)), ['hello', VOICE_PROMPT]);
    const user = h.events().filter((e) => e.kind === 'user').at(-1);
    assert.equal((user?.data as { voice?: boolean }).voice, true);
  });
});

describe('Quick view: the note that asks for a short version', () => {
  const texts = (push: Record<string, unknown> | undefined) =>
    ((push?.message as { content: { type: string; text?: string }[] }).content ?? []).map((b) => b.text);
  const ready = (over: Partial<SessionMeta> = {}) => harness({ status: 'idle', ...over });
  const shortPlan = (facts: number) => ({
    title: 'You will get a list',
    text: 'Today there is none.',
    facts: Array.from({ length: facts }, (_, i) => ({ title: `Title ${i}`, text: 'There is none today.' })),
  });

  test('requests short replies and plans by default and respects an explicit opt-out', () => {
    const h = ready();
    h.sessions.userPrompt(SID, 'hello');
    assert.deepEqual(texts(h.pushes.at(-1)), ['hello', QUICK_PROMPT]);
    assert.equal((h.events().find((e) => e.kind === 'user')!.data as { text: string }).text, 'hello');

    const planning = ready({ permissionMode: 'plan' });
    planning.store.saveSettings({ suggestedReplies: false });
    planning.sessions.userPrompt(SID, 'plan it');
    assert.deepEqual(texts(planning.pushes.at(-1)), ['plan it', QUICK_PLAN_PROMPT]);

    const off = ready();
    off.store.saveSettings({ quickReplies: false });
    off.sessions.userPrompt(SID, 'hello');
    assert.deepEqual(texts(off.pushes.at(-1)), ['hello']);
    off.store.saveSettings({ quickReplies: true });
    off.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'success' });
    off.sessions.userPrompt(SID, 'again');
    assert.deepEqual(texts(off.pushes.at(-1)), ['again', QUICK_PROMPT]);
  });

  test('Antigravity gets the same default and opt-out on its flattened prompt', () => {
    const h = ready({ model: 'agy:gemini-helium' });
    h.sessions.userPrompt(SID, 'hello');
    assert.equal(h.pushes.at(-1)?.text, `hello\n\n${QUICK_PROMPT}`);
    h.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'success' });
    h.store.saveSettings({ quickReplies: false });
    h.sessions.userPrompt(SID, 'again');
    assert.equal(h.pushes.at(-1)?.text, 'again');
  });

  test('an Antigravity plan without a chat message keeps its short version on the approval card', () => {
    const h = ready({ model: 'agy:gemini-helium', permissionMode: 'plan' });
    h.sessions.userPrompt(SID, 'plan it');
    assert.equal(h.pushes.at(-1)?.text, `plan it\n\n${QUICK_PLAN_PROMPT}`);
    h.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'success' });
    const short = shortPlan(3);
    const plan = '```quick\n' + JSON.stringify(short) + '\n```\n\n# A list';
    h.sessions.handleWorkerEvent(SID, { type: 'agy_plan', plan });
    const card = h.events().find((e) => e.kind === 'permission')!.data as PermissionRequestData;
    assert.deepEqual(card.quick, short);
    assert.equal(card.input.plan, '# A list');
  });

  test('settling a tool turn skips the separate summary query and event', async () => {
    const h = ready();
    h.sessions.userPrompt(SID, 'check it');
    let queries = 0;
    h.sessions.helper = async () => {
      queries++;
      return 'Checked the file.';
    };
    h.sessions.handleWorkerEvent(SID, {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'read1', name: 'Read', input: { file_path: '/foo' } }] },
    });
    h.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'success' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(queries, 0);
    assert.equal(h.events().some((event) => event.kind === 'turn-summary'), false);
  });

  test('a spoken prompt gets its own note, never two', () => {
    const h = ready();
    h.sessions.userPrompt(SID, 'hello', [], [], { voice: true });
    assert.deepEqual(texts(h.pushes.at(-1)), ['hello', VOICE_PROMPT]);
  });

  test('not with a slash command, a message to the coordinator, or a typed steer', () => {
    const slash = ready();
    slash.sessions.userPrompt(SID, '/compact');
    assert.deepEqual(texts(slash.pushes.at(-1)), ['/compact']);

    const lines = ready({ role: 'lines' });
    lines.sessions.userPrompt(SID, 'what is running?');
    assert.ok(!texts(lines.pushes.at(-1)).includes(QUICK_PROMPT));

    const steered = ready({ status: 'running' });
    steered.live();
    steered.sessions.userPrompt(SID, 'also the tests');
    assert.deepEqual(texts(steered.pushes.at(-1)), ['also the tests']);
  });

  test('a retry of a spoken prompt is still spoken', () => {
    const h = ready();
    h.sessions.userPrompt(SID, 'hello', [], [], { voice: true });
    h.sessions.handleWorkerEvent(SID, { type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom'] });
    assert.equal(h.sessions.lastPromptForRetry(SID)?.voice, true);
    h.sessions.retryTurn(SID);
    assert.deepEqual(texts(h.pushes.at(-1)).slice(-1), [VOICE_PROMPT]);
    assert.equal((h.events().filter((e) => e.kind === 'user').at(-1)!.data as { voice?: boolean }).voice, true);
  });

  test('the block leaves the reply before it is stored, and goes on the plan it led to', async () => {
    const h = ready({ permissionMode: 'plan' });
    h.sessions.userPrompt(SID, 'plan it');
    const short = shortPlan(3);
    const text = `\`\`\`quick\n${JSON.stringify(short)}\n\`\`\`\n\nThe plan is written.`;
    h.sessions.handleWorkerEvent(SID, { type: 'assistant', message: { content: [{ type: 'text', text }] } });
    const said = h.events().at(-1)!.data as { quick?: unknown; message: { content: { text: string }[] } };
    assert.deepEqual(said.quick, short);
    assert.equal(said.message.content[0]!.text, 'The plan is written.');

    void h.sessions.handleWorkerRpc({
      id: 'p1',
      sessionId: SID,
      kind: 'canUseTool',
      resend: false,
      payload: { toolName: 'ExitPlanMode', input: { plan: '# A list' } },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const card = h.events().find((e) => e.kind === 'permission')!.data as { quick?: unknown };
    assert.deepEqual(card.quick, short);
  });

  for (const [what, facts] of [['without its short version', 0], ['with one that says too little', 2]] as const) {
    test(`a plan ${what} goes back once, then shows as it is`, async () => {
      const h = ready({ permissionMode: 'plan' });
      h.sessions.userPrompt(SID, 'plan it');
      if (facts) {
        const text = `\`\`\`quick\n${JSON.stringify(shortPlan(facts))}\n\`\`\`\n\nThe plan is written.`;
        h.sessions.handleWorkerEvent(SID, { type: 'assistant', message: { content: [{ type: 'text', text }] } });
      }
      const cards = () => h.events().filter((e) => e.kind === 'permission').length;
      const propose = (id: string) =>
        h.sessions.handleWorkerRpc({
          id,
          sessionId: SID,
          kind: 'canUseTool',
          resend: false,
          payload: { toolName: 'ExitPlanMode', input: { plan: '# A list' } },
        });
      await propose('p1');
      assert.deepEqual(h.rpcResults, [{ behavior: 'deny', message: PLAN_QUICK_MISSING }]);
      assert.equal(cards(), 0);
      void propose('p2');
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(cards(), 1);
    });
  }
});

describe('cancelQueued', () => {
  test('dropping an item unlinks its attachments and leaves the others alone', () => {
    const h = harness();
    const mine = h.stage('mine.txt');
    const theirs = h.stage('theirs.txt');
    seed(h.sessions, [
      item({ id: 'q1', attachments: [mine] }),
      item({ id: 'q2', attachments: [theirs] }),
    ]);

    h.sessions.cancelQueued(SID, 'q1');
    assert.deepEqual(
      h.queue().map((q) => q.id),
      ['q2'],
    );
    assert.equal(h.onDisk(mine), false);
    assert.equal(h.onDisk(theirs), true);
  });

  test('emptying the queue clears the pause', () => {
    const h = harness({ queuePaused: true });
    seed(h.sessions, [item()]);
    h.sessions.cancelQueued(SID, 'q1');
    assert.equal(h.queue().length, 0);
    assert.equal(h.sessions.get(SID)!.queuePaused, undefined);
  });
});

/**
 * "Send now": a queued prompt delivered into the turn that is already running.
 *
 * Two failure modes drive most of these cases. A refusal must leave the item
 * queued, so the worst outcome is always the pre-existing behaviour (it flushes
 * when the turn settles). And the push must never rotate the access token, since
 * pushWithToken closes the query on a mismatch — which would silently *end* the
 * turn the interjection was joining.
 */
describe('interjectQueued', () => {
  const send = (h: ReturnType<typeof harness>, id = 'q1', needsApproval = false) =>
    h.sessions.interjectQueued(SID, id, { actor: OWNER, needsApproval });

  test('delivers into the live turn without opening a new one', () => {
    const h = harness();
    const before = h.live();
    seed(h.sessions, [item({ text: 'also check the tests' })]);

    assert.deepEqual(send(h), { ok: true });
    assert.equal(h.queue().length, 0);

    assert.equal(h.pushes.length, 1);
    const steer = h.sessions.get(SID)!.steering?.[0];
    assert.ok(steer, 'held as a pending steer until the CLI acks it');
    assert.deepEqual(h.pushes[0], {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'also check the tests' }] },
      parent_tool_use_id: null,
      uuid: steer.id,
      // Measured, not chosen: 'now' makes the CLI end the running turn and start
      // a new one (two results). See the comment in interjectQueued.
      priority: 'next',
    });
    assert.equal(h.events().length, before, 'nothing in the transcript until the ack');

    ack(h);
    const added = h.events().slice(before);
    assert.deepEqual(
      added.map((e) => e.kind),
      ['interject'],
    );
    assert.equal((added[0].data as { text: string }).text, 'also check the tests');
  });

  test('runs as its author, not as whoever pressed the button', () => {
    const h = harness();
    const before = h.live();
    seed(h.sessions, [item({ actor: BOB, mentions: [] })]);

    // The owner releases Bob's prompt; the transcript must still credit Bob.
    assert.deepEqual(send(h), { ok: true });
    ack(h);
    const added = h.events().slice(before);
    assert.deepEqual((added[0].data as { actor?: Actor }).actor, BOB);
  });

  test('leaves every turn field alone', () => {
    const h = harness();
    h.live();
    seed(h.sessions, [item()]);
    const before = structuredClone(h.sessions.get(SID)!);

    assert.deepEqual(send(h), { ok: true });

    const after = h.sessions.get(SID)!;
    for (const key of [
      'turnSource',
      'turnStartedAt',
      'turnActor',
      'status',
      'interruptedAt',
      'workflow',
    ] as const) {
      assert.deepEqual(after[key], before[key], `interjection moved ${key}`);
    }
  });

  test('never recycles the query — a rotated token would kill the live turn', () => {
    const h = harness();
    h.live();
    seed(h.sessions, [item()]);
    assert.deepEqual(send(h), { ok: true });
    assert.deepEqual(h.closes, []);
  });

  test('the rest of the queue keeps waiting for the turn', () => {
    const h = harness();
    h.live();
    seed(h.sessions, [item({ id: 'q1' }), item({ id: 'q2', text: 'later' })]);

    assert.deepEqual(send(h, 'q2'), { ok: true });
    assert.deepEqual(
      h.queue().map((q) => q.id),
      ['q1'],
    );
    // One push, not two: no maybeFlush side effect.
    assert.equal(h.pushes.length, 1);
  });

  test('releasing one item is not a release of the queue', () => {
    const h = harness({ queuePaused: true });
    h.live();
    seed(h.sessions, [item({ id: 'q1' }), item({ id: 'q2' })]);
    assert.deepEqual(send(h, 'q2'), { ok: true });
    assert.equal(h.sessions.get(SID)!.queuePaused, true);
  });

  test('emptying the queue clears the pause', () => {
    const h = harness({ queuePaused: true });
    h.live();
    seed(h.sessions, [item()]);
    assert.deepEqual(send(h), { ok: true });
    assert.equal(h.sessions.get(SID)!.queuePaused, undefined);
  });

  for (const status of ['idle', 'done', 'waiting-approval'] as const) {
    test(`a ${status} session is 'settled' and the item stays queued`, () => {
      const h = harness();
      const before = h.live();
      h.sessions.get(SID)!.status = status;
      seed(h.sessions, [item()]);

      const res = send(h);
      assert.equal(res.ok, false);
      assert.equal(res.ok === false && res.code, 'settled');
      assert.equal(h.queue().length, 1);
      assert.equal(h.pushes.length, 0);
      assert.equal(h.events().length, before);
    });
  }

  test('a guest whose prompts need approval cannot release their own', () => {
    const h = harness();
    const before = h.live();
    seed(h.sessions, [item({ actor: ALICE })]);

    const res = h.sessions.interjectQueued(SID, 'q1', { actor: ALICE, needsApproval: true });
    assert.equal(res.ok, false);
    assert.equal(res.ok === false && res.code, 'refused');
    assert.equal(h.queue().length, 1);
    assert.equal(h.pushes.length, 0);
    // Nothing emitted either: the refusal is the first line, before any write.
    assert.equal(h.events().length, before);
  });

  test('an item with attachments is delivered on the files it already staged', () => {
    const h = harness();
    const before = h.live();
    const att = h.stage('notes.txt');
    seed(h.sessions, [item({ text: 'read this', attachments: [att] })]);

    assert.deepEqual(send(h), { ok: true });
    assert.equal(h.queue().length, 0);
    assert.deepEqual((h.pushes[0].message as { content: unknown }).content, [
      { type: 'text', text: 'Attached file "notes.txt":\n```\nnotes.txt\n```' },
      { type: 'text', text: 'read this' },
    ]);
    ack(h);
    const [event] = h.events().slice(before);
    // The same ref, so the file was neither staged a second time nor deleted.
    assert.deepEqual((event.data as { attachments?: Attachment[] }).attachments, [att]);
    assert.equal(h.onDisk(att), true);
  });

  test('an unknown id leaves the queue untouched', () => {
    const h = harness();
    h.live();
    seed(h.sessions, [item()]);
    const res = send(h, 'nope');
    assert.equal(res.ok, false);
    assert.equal(res.ok === false && res.code, 'refused');
    assert.equal(h.queue().length, 1);
    assert.equal(h.pushes.length, 0);
  });

  test('a closed worker link refuses rather than buffering into a future query', () => {
    const h = harness({}, { linkOpen: false });
    h.live();
    seed(h.sessions, [item()]);
    const res = send(h);
    assert.equal(res.ok, false);
    assert.equal(res.ok === false && res.code, 'settled');
    assert.equal(h.queue().length, 1);
    assert.equal(h.pushes.length, 0);
  });
});

/**
 * The fold a "Keep planning" click performs. Its whole reason for existing is
 * that a keep-planning deny never settles the turn, so these rows have no other
 * way out — see resolvePermission and sessions.permission.test.ts for the deny
 * end of it.
 */
describe('takeQueuedPlanReply', () => {
  const take = (h: ReturnType<typeof harness>, actor?: Actor) =>
    (
      h.sessions as unknown as {
        takeQueuedPlanReply(meta: SessionMeta, actor?: Actor): string[];
      }
    ).takeQueuedPlanReply(h.sessions.get(SID)!, actor);

  test('folds a text-only item and removes its row', () => {
    const h = harness();
    seed(h.sessions, [item({ text: '  add a rollback step  ' })]);

    const before = h.broadcasts.length;
    assert.deepEqual(take(h), ['add a rollback step']);
    assert.deepEqual(h.queue(), []);
    // Broadcast before the caller resolves: no client may render a row the model
    // has already been handed.
    assert.ok(h.broadcasts.length > before);
  });

  test('folds the whole leading run, in order', () => {
    const h = harness();
    seed(h.sessions, [
      item({ id: 'q0', text: 'first' }),
      item({ id: 'q1', text: 'second' }),
      item({ id: 'q2', text: 'third' }),
    ]);

    assert.deepEqual(take(h), ['first', 'second', 'third']);
    assert.deepEqual(h.queue(), []);
  });

  test('a paused queue is left intact', () => {
    // A guest's held prompt waits for the owner's release, never for a button
    // that was aimed at the plan card.
    const h = harness({ queuePaused: true });
    seed(h.sessions, [item({ text: 'held' })]);

    const before = h.broadcasts.length;
    assert.deepEqual(take(h), []);
    assert.equal(h.queue().length, 1);
    assert.equal(h.broadcasts.length, before);
  });

  test('a foreign-authored item stops the walk and keeps FIFO', () => {
    const h = harness();
    seed(h.sessions, [
      item({ id: 'q0', text: 'mine', actor: ALICE }),
      item({ id: 'q1', text: 'theirs', actor: BOB }),
      item({ id: 'q2', text: 'mine again', actor: ALICE }),
    ]);

    assert.deepEqual(take(h, ALICE), ['mine']);
    assert.deepEqual(
      h.queue().map((q) => q.id),
      ['q1', 'q2'],
    );
  });

  test('an unattributed item belongs to the machine owner', () => {
    const h = harness();
    seed(h.sessions, [
      item({ id: 'q0', text: 'owner wrote this' }),
      item({ id: 'q1', text: 'guest', actor: ALICE }),
    ]);

    assert.deepEqual(take(h), ['owner wrote this']);
    assert.deepEqual(
      h.queue().map((q) => q.id),
      ['q1'],
    );
  });

  test('an attachments item keeps its row with the text stripped, and stops the walk', () => {
    const h = harness();
    const att = h.stage('shot.png');
    seed(h.sessions, [
      item({
        id: 'q0',
        text: 'look at this',
        attachments: [att],
        mentions: [{ kind: 'feature', id: 'f1', label: 'Auth' }],
        draft: { text: '@Auth look at this', ranges: [range('Auth')] },
      }),
      item({ id: 'q1', text: 'after' }),
    ]);

    assert.deepEqual(take(h), ['look at this']);
    const [row] = h.queue();
    assert.equal(row.id, 'q0', 'the row holds its place so the file still arrives in order');
    assert.equal(row.text, '');
    assert.equal(row.mentions, undefined);
    assert.equal(row.draft, undefined);
    assert.deepEqual(row.attachments, [att]);
    assert.equal(h.onDisk(att), true);
    assert.equal(h.queue().length, 2, 'the walk stopped at the attachments row');
  });

  test('an attachment-only row is left completely alone', () => {
    const h = harness();
    const att = h.stage('shot.png');
    seed(h.sessions, [item({ text: '', attachments: [att] })]);

    const before = h.broadcasts.length;
    assert.deepEqual(take(h), []);
    assert.equal(h.queue().length, 1);
    assert.equal(h.broadcasts.length, before, 'nothing changed, so nothing to broadcast');
  });

  test('an empty queue folds to nothing', () => {
    const h = harness();
    const before = h.broadcasts.length;
    assert.deepEqual(take(h), []);
    assert.equal(h.broadcasts.length, before);
  });
});
