import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ServerMessage, SessionMeta } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';

/**
 * The design pane's link (`SessionMeta.design`): one optional field on the
 * synced meta. It becomes part of a Kubi URL, so it is validated on every set
 * and every adopt, and an unchanged re-send does not bump `updatedAt` — that is
 * the sidebar's activity clock, and the pane re-sends on every document load.
 */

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

function harness(seed: SessionMeta[] = [meta('s1')]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-design-'));
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify(seed));
  const store = createStore(root);
  const broadcasts: ServerMessage[] = [];
  const sessions = new SessionManager(store, new GuardAllowlist(store), (msg) => broadcasts.push(msg));
  sessions.attachWorker({ setModel: () => {}, close: () => {}, push: () => {}, interrupt: () => {} } as never);
  return { store, sessions, broadcasts };
}

const ID = '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04';

test('setSessionDesign links, persists and unlinks', () => {
  const h = harness();
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 'Onboarding' });
  assert.deepEqual(h.sessions.get('s1')!.design, { projectId: ID, name: 'Onboarding' });
  h.sessions.flushPersist();
  assert.deepEqual(h.store.loadSessions().find((s) => s.id === 's1')?.design, { projectId: ID, name: 'Onboarding' });
  h.sessions.setSessionDesign('s1', null);
  assert.equal(h.sessions.get('s1')!.design, undefined);
});

test('an unchanged link is not re-written, so updatedAt does not move', () => {
  const h = harness();
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 'Onboarding' });
  const stamped = h.sessions.get('s1')!.updatedAt;
  const count = h.broadcasts.length;
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 'Onboarding' });
  assert.equal(h.sessions.get('s1')!.updatedAt, stamped);
  assert.equal(h.broadcasts.length, count);
  // Unlinking an unlinked session is a no-op too.
  const h2 = harness();
  h2.sessions.setSessionDesign('s1', null);
  assert.equal(h2.broadcasts.length, 0);
});

test('a malformed link is refused and the current one kept', () => {
  const h = harness();
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 'Onboarding' });
  for (const bad of [
    { projectId: 'new', name: 'x' },
    { projectId: '../admin', name: 'x' },
    { projectId: 'a'.repeat(129), name: 'x' },
    { projectId: 'https://evil.example/x', name: 'x' },
    'not an object',
    {},
  ]) {
    h.sessions.setSessionDesign('s1', bad);
    assert.deepEqual(h.sessions.get('s1')!.design, { projectId: ID, name: 'Onboarding' }, JSON.stringify(bad));
  }
});

test('names are cleaned and capped', () => {
  const h = harness();
  h.sessions.setSessionDesign('s1', { projectId: ID, name: `  a\u0000b\n${'x'.repeat(300)}` });
  const name = h.sessions.get('s1')!.design!.name;
  assert.equal(name.startsWith('ab'), true);
  assert.equal(name.length, 200);
  h.sessions.setSessionDesign('s1', { projectId: ID, name: 42 });
  assert.equal(h.sessions.get('s1')!.design!.name, 'Untitled');
});

test('adoptSynced keeps a valid remote link and drops a hostile one', () => {
  const h = harness([]);
  h.sessions.adoptSynced(meta('s2', { design: { projectId: ID, name: 'Remote' }, updatedAt: 10 }));
  assert.deepEqual(h.sessions.get('s2')!.design, { projectId: ID, name: 'Remote' });
  h.sessions.adoptSynced(
    meta('s2', { design: { projectId: '../../projects/x?embed=', name: '<img>' }, updatedAt: 20 } as never),
  );
  assert.equal(h.sessions.get('s2')!.design, undefined);
});

test('a Claude session gets the Kubi helper where Kubi is offered; the coordinator and codex do not', () => {
  type Build = (m: SessionMeta, t: string | null) => { agents?: Record<string, { background?: boolean }> };
  const before = process.env.LINES_KUBI_DESIGN;
  const h = harness();
  const build = h.sessions as unknown as { buildQueryOptions: Build; buildCodexOptions: (m: SessionMeta) => object };
  try {
    process.env.LINES_KUBI_DESIGN = '1';
    const { agents } = build.buildQueryOptions(meta('s1'), null);
    assert.deepEqual(Object.keys(agents ?? {}), ['kubi-designer']);
    assert.equal(agents?.['kubi-designer'].background, true);
    // The options cross to the worker as JSON.
    assert.deepEqual(JSON.parse(JSON.stringify(agents)), agents);
    assert.equal('agents' in build.buildQueryOptions(meta('l1', { role: 'lines' }), null), false);
    assert.equal('agents' in build.buildCodexOptions(meta('c1', { model: 'gpt-6.1-terra' })), false);
    process.env.LINES_KUBI_DESIGN = '0';
    assert.equal('agents' in build.buildQueryOptions(meta('s1'), null), false);
  } finally {
    if (before === undefined) delete process.env.LINES_KUBI_DESIGN;
    else process.env.LINES_KUBI_DESIGN = before;
  }
});
