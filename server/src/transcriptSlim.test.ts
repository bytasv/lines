import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { buildTranscript } from '../../web/src/lib/transcript.ts';
import { searchableTexts } from './sessionSearch.ts';
import { createStore } from './store.ts';
import { DROP_IMAGES_AFTER_MS, SLIM_AFTER_MS, slimArchived, slimEvent, withoutResultCopy } from './transcriptSlim.ts';

const NOW = 1_800_000_000_000;
const PIXELS = Buffer.from('pixels'.repeat(500)).toString('base64');

const sdk = (seq: number, data: Record<string, unknown>): TranscriptEvent => ({ seq, ts: seq, kind: 'sdk', data });

/** A turn that reads an image and edits a file, with every kind of record nothing reads back. */
const TURN: TranscriptEvent[] = [
  { seq: 0, ts: 0, kind: 'user', data: { text: 'look at it' } },
  sdk(1, { type: 'system', subtype: 'init', uuid: 'i', model: 'claude', tools: ['Read', 'Edit'], slash_commands: ['x'] }),
  sdk(2, { type: 'system', subtype: 'commands_changed', commands: ['x'] }),
  sdk(3, {
    type: 'assistant',
    uuid: 'a1',
    wire_tool_inputs: { t1: { file_path: '/a.png' } },
    message: {
      content: [
        { type: 'thinking', thinking: 'hm', signature: 'sig'.repeat(100) },
        { type: 'text', text: 'Reading it' },
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a.png' } },
      ],
    },
  }),
  sdk(4, { type: 'rate_limit_event' }),
  sdk(5, {
    type: 'user',
    uuid: 'u1',
    tool_use_result: { file: { base64: PIXELS } },
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 't1',
          content: [
            { type: 'text', text: 'an image' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PIXELS } },
          ],
        },
      ],
    },
  }),
  { seq: 6, ts: 6, kind: 'file-snapshot', data: { toolUseId: 't2', toolName: 'Edit', filePath: '/a.ts', before: 'one' } },
  sdk(7, {
    type: 'assistant',
    uuid: 'a2',
    message: { content: [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/a.ts', old_string: 'one', new_string: 'two' } }] },
  }),
  sdk(8, { type: 'result', subtype: 'success', uuid: 'r', duration_ms: 5 }),
];

function setup(events: TranscriptEvent[] = TURN, meta: Partial<SessionMeta> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-slim-'));
  const store = createStore(root);
  const file = path.join(root, 'transcripts', 's1.jsonl');
  // As an older build wrote it: past appendTranscript, which already drops the copy.
  fs.writeFileSync(file, events.map((e) => JSON.stringify(e) + '\n').join(''));
  const session = { id: 's1', status: 'idle', archived: true, archivedAt: NOW - SLIM_AFTER_MS, ...meta } as SessionMeta;
  const sessions = { list: () => [session], get: (id: string) => (id === 's1' ? session : undefined) };
  return { root, store, file, session, sweep: (now = NOW) => slimArchived(store, sessions, now) };
}

test('an event is saved without the second copy of its tool answer', () => {
  const { store } = setup([]);
  store.appendTranscript('s1', TURN[5]);
  const [saved] = store.loadTranscript('s1');
  assert.ok(!('tool_use_result' in (saved.data as object)));
  assert.deepEqual(saved, JSON.parse(store.loadTranscriptRaw('s1')[0]));
  assert.ok('tool_use_result' in (TURN[5].data as object), 'the event being broadcast is not touched');
  assert.equal(withoutResultCopy(TURN[0]), TURN[0]);
});

test('a slimmed transcript shows and finds the same, images kept until 30 days', async () => {
  const { store, file, sweep } = setup();
  const before = store.loadTranscript('s1');
  assert.ok((await sweep()) > 0);
  const week = store.loadTranscript('s1');
  assert.deepEqual(week.map((e) => e.seq), [0, 1, 3, 5, 6, 7, 8]);
  assert.ok(fs.readFileSync(file, 'utf8').includes(PIXELS));

  assert.equal(await sweep(), 0, 'nothing left to do');
  assert.ok((await sweep(NOW - SLIM_AFTER_MS + DROP_IMAGES_AFTER_MS)) > 0);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(PIXELS));

  for (const after of [week, store.loadTranscript('s1')]) {
    assert.deepEqual(buildTranscript(after).items, buildTranscript(before).items);
    assert.deepEqual(searchableTexts(after), searchableTexts(before));
  }
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['s1.jsonl']);
});

test('the last event stays whatever it is, so the next one is numbered on from it', async () => {
  const { store, sweep } = setup([...TURN, sdk(9, { type: 'rate_limit_event' })]);
  await sweep();
  assert.equal(store.loadTranscript('s1').at(-1)?.seq, 9);
});

test('only sessions archived long enough and at rest are slimmed', async () => {
  for (const meta of [
    { archived: false },
    { archivedAt: undefined },
    { archivedAt: NOW - SLIM_AFTER_MS + 1 },
    { status: 'running' as const },
  ]) {
    const { file, sweep } = setup(TURN, meta);
    const size = fs.statSync(file).size;
    assert.equal(await sweep(), 0);
    assert.equal(fs.statSync(file).size, size);
  }
});

test('a transcript written to, deleted or unarchived while it is slimmed is left alone', async () => {
  // The last question before the swap is where each of these gets in between.
  const written = setup();
  const more: TranscriptEvent = { seq: 9, ts: 9, kind: 'user', data: { text: 'more' } };
  const appending = () => (written.store.appendTranscript('s1', more), true);
  assert.equal(await written.store.slimTranscript('s1', { images: true }, appending), null);
  assert.deepEqual(written.store.loadTranscript('s1').map((e) => e.seq), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok((await written.sweep()) > 0, 'the next sweep takes it');

  const deleted = setup();
  const deleting = () => (deleted.store.deleteTranscript('s1'), true);
  assert.equal(await deleted.store.slimTranscript('s1', { images: true }, deleting), null);
  assert.deepEqual(fs.readdirSync(path.dirname(deleted.file)), []);

  const opened = setup();
  const sweeping = opened.sweep();
  opened.session.archived = false;
  assert.equal(await sweeping, 0);
  assert.equal(opened.store.loadTranscript('s1').length, TURN.length);
});

test('a slimmed session that is continued and archived again is slimmed again', async () => {
  const { store, session, sweep } = setup();
  await sweep();
  store.appendTranscript('s1', sdk(9, { type: 'rate_limit_event' }));
  store.appendTranscript('s1', { seq: 10, ts: 10, kind: 'user', data: { text: 'on' } });
  session.archivedAt = NOW;
  assert.equal(await sweep(), 0);
  assert.ok((await sweep(NOW + SLIM_AFTER_MS)) > 0);
  assert.deepEqual(store.loadTranscript('s1').map((e) => e.seq), [0, 1, 3, 5, 6, 7, 8, 10]);
});

test("another install's transcript is never rewritten", async () => {
  const theirs = setup();
  const size = fs.statSync(theirs.file).size;
  const own = createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-slim-')), { sharedRoot: theirs.root });
  const sessions = { list: () => [theirs.session], get: () => theirs.session };
  assert.equal(await slimArchived(own, sessions, NOW), 0);
  assert.equal(fs.statSync(theirs.file).size, size);
});

test('a status record with a compaction outcome is kept', () => {
  const verdict = sdk(0, { type: 'system', subtype: 'status', compact_result: 'failed' });
  assert.equal(slimEvent(verdict, { images: true }), verdict);
  assert.equal(slimEvent(sdk(0, { type: 'system', subtype: 'status' }), { images: true }), null);
});
