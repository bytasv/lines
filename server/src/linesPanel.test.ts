import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SessionMeta, TranscriptEvent } from '@lines/shared';
import { inboxCount, inboxEntries } from '../../web/src/lib/inbox.ts';
import { linesActivity, linesOn, opensOnTalk, sortItOut, viaLabel } from '../../web/src/lib/lines.ts';
import { sessionsOnMachine } from '../../web/src/lib/machines.ts';
import { sessionActions } from '../../web/src/lib/sessionActions.ts';
import { buildTranscript, foldAgentTurns, reconcileItems } from '../../web/src/lib/transcript.ts';

/** The coordinator in the web app: which one, where it is listed, and how its messages read (web/src/lib/lines.ts). */

const session = (over: Partial<SessionMeta>): SessionMeta =>
  ({ id: 's', name: 'S', cwd: '/w', model: 'claude-opus-5-6', permissionMode: 'default', status: 'idle', createdAt: Date.now(), updatedAt: Date.now(), ...over }) as SessionMeta;
const LINES = session({ id: 'lines', name: 'Lines', role: 'lines' });
const byId = (...all: SessionMeta[]) => Object.fromEntries(all.map((s) => [s.id, s]));

describe('which one', () => {
  test('each machine has its own, and an older bridge or a shared machine none', () => {
    const other = session({ id: 'there', role: 'lines' });
    const machines = { lines: 'a', there: 'b', s: 'c' };
    const all = byId(LINES, other, session({}));
    assert.equal(linesOn(all, machines, 'a')?.id, 'lines');
    assert.equal(linesOn(all, machines, 'b')?.id, 'there');
    assert.equal(linesOn(all, machines, 'c'), null);
  });

  test('it stands in no list of sessions, and cannot be renamed, grouped or put away', () => {
    assert.deepEqual(Object.keys(sessionsOnMachine(byId(LINES, session({})), {}, '')), ['s']);
    const rights = { mayManage: true, mayDelete: true, hasGroupKey: true };
    const { showManage, showDelete, showGroup } = sessionActions(LINES, rights);
    assert.deepEqual([showManage, showDelete, showGroup], [false, false, false]);
    assert.equal(sessionActions(session({}), rights).showManage, true);
  });
});

describe('the panel', () => {
  test('opens on the conversation while Lines is at work, asks, or has something new', () => {
    for (const status of ['running', 'waiting-permission', 'done', 'error'] as const) {
      assert.equal(opensOnTalk({ ...LINES, status }), true, status);
    }
    assert.equal(opensOnTalk({ ...LINES, interruptedAt: 1 }), true);
    assert.equal(opensOnTalk(LINES), false);
    assert.equal(opensOnTalk(null), false);
  });

  test('its row is in the inbox when it asks or has answered, and not while it is looked at', () => {
    const entries = (status: SessionMeta['status'], over: Partial<SessionMeta> = {}) =>
      inboxEntries({ sessions: byId({ ...LINES, status, ...over }) });
    assert.deepEqual(entries('idle'), []);
    assert.deepEqual(entries('running'), []);
    assert.deepEqual(entries('done').map((e) => [e.kind, e.needsYou]), [['done', false]]);
    const asks = entries('waiting-permission', { pendingPermissionTool: 'AskUserQuestion' });
    assert.deepEqual(asks.map((e) => [e.kind, e.needsYou]), [['question', true]]);
    assert.deepEqual(inboxCount(asks, 'other', null), { waiting: 1, finished: false });
    assert.deepEqual(inboxCount(asks, 'other', 'lines'), { waiting: 0, finished: false });
  });

  test('the logo says what goes on: your voice first, then its own, then work', () => {
    assert.equal(linesActivity({ status: 'idle' }), 'rest');
    assert.equal(linesActivity({ status: undefined }), 'rest');
    assert.equal(linesActivity({ status: 'running' }), 'working');
    assert.equal(linesActivity({ status: 'waiting-permission' }), 'rest');
    assert.equal(linesActivity({ status: 'running', dictating: true }), 'you');
    assert.equal(linesActivity({ status: 'running', phase: 'thinking' }), 'working');
    assert.equal(linesActivity({ status: 'running', phase: 'speaking' }), 'lines');
    assert.equal(linesActivity({ status: 'idle', phase: 'hearing' }), 'you');
    assert.equal(linesActivity({ status: 'idle', phase: 'listening', muted: true }), 'rest');
  });
});

test('“Let Lines sort it out” names the file and both sessions, whatever they are called', () => {
  const text = sortItOut(['/w/backoff.ts'], { id: 'a', name: 'Add [retry]\nto relay' }, { id: 'b', name: 'Fix backoff' });
  assert.equal(
    text,
    '[Add retry to relay](/session/a) and [Fix backoff](/session/b) are both editing `/w/backoff.ts`. Sort out who finishes it, and check the result when both are done.',
  );
});

describe('in a transcript', () => {
  const ev = (seq: number, kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq, ts: seq, kind, data });
  const events = [
    ev(1, 'user', { text: 'mine' }),
    ev(2, 'sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] } }),
    ev(3, 'interject', { text: 'Leave it to the other one.', via: 'lines' }),
    ev(4, 'lines', { type: 'note', text: 'Checked.', via: 'lines' }),
    ev(5, 'sdk', { type: 'result', subtype: 'success' }),
    ev(6, 'user', { text: 'Log every retry.', via: 'relay' }),
    ev(7, 'user', { text: 'The sessions…', source: 'watch', watch: ['a', 'b'] }),
    ev(8, 'lines', { type: 'fresh' }),
  ];

  test('its messages keep their place and say whose words they are', () => {
    const items = foldAgentTurns(buildTranscript(events).items);
    const rows = items.map((i) => (i.kind === 'user' || i.kind === 'interject' ? [i.kind, i.via ?? null] : [i.kind]));
    assert.deepEqual(rows, [['user', null], ['agent-turn'], ['interject', 'lines'], ['lines'], ['result'], ['user', 'relay'], ['user', null], ['lines']]);
    const woken = items.find((i) => i.key === 'u7');
    assert.deepEqual(woken?.kind === 'user' && woken.watch, ['a', 'b']);
    assert.deepEqual([viaLabel('lines'), viaLabel('relay')], ['Lines', 'You, through Lines']);
  });

  test('unchanged rows are handed back as they were', () => {
    const before = buildTranscript(events).items;
    assert.ok(reconcileItems(before, buildTranscript(events).items).every((item, i) => item === before[i]));
  });
});
