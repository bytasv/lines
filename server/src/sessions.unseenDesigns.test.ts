import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { UNSEEN_DESIGNS_MAX, type ServerMessage, type SessionMeta } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';

/**
 * Designs the user has not had on screen (`SessionMeta.unseenDesigns`): what the
 * agent drew goes on, what Kubi reports as seen comes off, and neither counts as
 * session activity.
 */

const ID = '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04';
const OTHER = '7a1b2c3d-0000-4b6a-8f3c-2a7d5e1b9c04';

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta =>
  ({
    id,
    name: id,
    cwd: '/tmp',
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }) as SessionMeta;

function harness(seed: SessionMeta[] = [meta('s1', { design: { projectId: ID, name: 'Doc' } })]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-unseen-'));
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify(seed));
  const store = createStore(root);
  const broadcasts: ServerMessage[] = [];
  const sessions = new SessionManager(store, new GuardAllowlist(store), (msg) => broadcasts.push(msg));
  sessions.attachWorker({ setModel: () => {}, close: () => {}, push: () => {}, interrupt: () => {} } as never);
  const unseen = (id = 's1') => sessions.get(id)!.unseenDesigns;
  const add = (...ids: string[]) => sessions.changeUnseenDesigns('s1', { add: ids, remove: [] });
  return { root, sessions, broadcasts, unseen, add };
}

test('what is drawn goes on once, the newest last, and is kept on disk', () => {
  const h = harness();
  h.add('a');
  h.add('b');
  h.add('a');
  assert.deepEqual(h.unseen(), ['b', 'a']);
  assert.equal(h.broadcasts.filter((m) => m.type === 'sessionUpsert').length, 3);
  h.sessions.flushPersist();
  const saved = JSON.parse(fs.readFileSync(path.join(h.root, 'sessions.json'), 'utf8')) as SessionMeta[];
  assert.deepEqual(saved[0]!.unseenDesigns, ['b', 'a']);
});

test('the newest are kept', () => {
  const h = harness();
  h.add(...Array.from({ length: UNSEEN_DESIGNS_MAX + 5 }, (_, i) => `n${i}`));
  assert.equal(h.unseen()!.length, UNSEEN_DESIGNS_MAX);
  assert.equal(h.unseen()![0], 'n5');
});

test('a replaced or deleted design comes off; an empty list is no list', () => {
  const h = harness();
  h.add('a', 'b');
  h.sessions.changeUnseenDesigns('s1', { add: ['c'], remove: ['a'] });
  assert.deepEqual(h.unseen(), ['b', 'c']);
  h.sessions.changeUnseenDesigns('s1', { add: [], remove: ['b', 'c'] });
  assert.equal(h.unseen(), undefined);
});

test('what was seen comes off; a malformed or repeated report changes nothing', () => {
  const h = harness();
  h.add('a', 'b');
  h.sessions.markDesignsSeen('s1', ['a', 'never-listed', 7]);
  assert.deepEqual(h.unseen(), ['b']);
  const sent = h.broadcasts.length;
  for (const bad of ['b', null, undefined, {}, ['a']]) h.sessions.markDesignsSeen('s1', bad);
  h.sessions.markDesignsSeen('gone', ['b']);
  assert.deepEqual(h.unseen(), ['b']);
  assert.equal(h.broadcasts.length, sent);
});

test('neither is activity: `updatedAt` stays', () => {
  const h = harness();
  const before = h.sessions.get('s1')!.updatedAt;
  h.add('a', 'b');
  h.sessions.markDesignsSeen('s1', ['a']);
  assert.equal(h.sessions.get('s1')!.updatedAt, before);
});

test('another document, or none, clears it; a rename does not', () => {
  const h = harness();
  h.add('a');
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 'Renamed' });
  assert.deepEqual(h.unseen(), ['a']);
  h.sessions.setSessionDesign('s1', { projectId: OTHER, name: 'Other' });
  assert.equal(h.unseen(), undefined);
  h.add('b');
  h.sessions.setSessionDesign('s1', null);
  assert.equal(h.unseen(), undefined);
});

test('a first link keeps what was drawn into the document it made', () => {
  const h = harness([meta('s1')]);
  h.add('a');
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 'Doc' });
  assert.deepEqual(h.unseen(), ['a']);
});

test("a synced row neither brings a list nor changes this machine's", () => {
  const h = harness();
  h.add('a');
  h.sessions.adoptSynced(meta('s1', { updatedAt: 10, unseenDesigns: ['x'] }));
  assert.deepEqual(h.unseen(), ['a']);
  h.sessions.adoptSynced(meta('s2', { updatedAt: 10, unseenDesigns: ['x'] }));
  assert.equal(h.unseen('s2'), undefined);
});
