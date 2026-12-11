import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SessionMeta, SessionStatus, SessionTabRef } from '@lines/shared';
import { formatAgo, sessionStatusDetail } from '../../web/src/lib/format.ts';
import { fileTabId, normalizeSessionTabs, tabFile, withSessionTab } from '../../web/src/lib/sessionTabs.ts';

/** The desktop tab strip's pure helpers, and the row/tab status text beside them. */

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe('formatAgo', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0);
  test('counts up in the shortest unit', () => {
    assert.equal(formatAgo(now - 30_000, now), 'now');
    assert.equal(formatAgo(now - 4 * MIN, now), '4m');
    assert.equal(formatAgo(now - 3 * 60 * MIN, now), '3h');
    assert.equal(formatAgo(now - 2 * DAY, now), '2d');
    assert.equal(formatAgo(now - 8 * DAY, now), '1w');
  });
  test('past four weeks shows the date, and a future time reads as now', () => {
    assert.equal(formatAgo(Date.UTC(2026, 9, 12, 12, 0), now), '12 Oct');
    assert.equal(formatAgo(now + 5 * MIN, now), 'now');
  });
});

describe('sessionStatusDetail', () => {
  const s = (status: SessionStatus, over: Partial<SessionMeta> = {}): SessionMeta =>
    ({ id: 'a', name: 'a', status, createdAt: 1, ...over }) as SessionMeta;

  test('names what the session waits on or failed with', () => {
    assert.equal(sessionStatusDetail(s('waiting-permission', { pendingPermissionTool: 'Bash' })), 'Bash');
    assert.equal(sessionStatusDetail(s('error', { errorMessage: 'boom' })), 'boom');
    assert.equal(sessionStatusDetail(s('done')), 'not seen yet');
  });
  test('says nothing for archived or finished sessions', () => {
    assert.equal(sessionStatusDetail(s('done', { archived: true })), null);
    assert.equal(sessionStatusDetail(s('done'), { finished: true }), null);
  });
  test('a running workflow shows its step and the actor', () => {
    const workflow = { workflowId: 'w', stepIndex: 1, stepStatuses: ['done', 'running', 'pending'], started: true };
    assert.equal(
      sessionStatusDetail(s('running', { workflow } as Partial<SessionMeta>), { actorName: 'Kubi' }),
      'Step 2/3 · Kubi',
    );
  });
});

describe('session tabs', () => {
  test('a file tab is recognised by its field or its id', () => {
    assert.equal(tabFile({ id: fileTabId('/p/a.ts'), file: '/p/a.ts' }), '/p/a.ts');
    assert.equal(tabFile({ id: 'file:/p/b.ts' }), '/p/b.ts');
    assert.equal(tabFile({ id: 'session-1' }), null);
  });

  test('normalize drops duplicates, junk, and a file that does not match its id', () => {
    const out = normalizeSessionTabs([
      { id: 's1', name: 'one' },
      { id: 's1', name: 'dupe' },
      null,
      { id: '' },
      { id: 'file:/p/a.ts', file: '/p/a.ts' },
      { id: 's2', file: '/p/elsewhere.ts', deviceId: 7 },
    ]);
    assert.deepEqual(out, [
      { id: 's1', name: 'one' },
      { id: 'file:/p/a.ts', file: '/p/a.ts' },
      { id: 's2' },
    ]);
    assert.deepEqual(normalizeSessionTabs('nope'), []);
  });

  test('a new tab goes to the end; an open one keeps its place', () => {
    const tabs: SessionTabRef[] = [{ id: 'a' }, { id: 'b' }];
    assert.deepEqual(
      withSessionTab(tabs, { id: 'c' }).map((t) => t.id),
      ['a', 'b', 'c'],
    );
    assert.deepEqual(
      withSessionTab(tabs, { id: 'a', name: 'renamed' }).map((t) => t.id),
      ['a', 'b'],
    );
  });
});
