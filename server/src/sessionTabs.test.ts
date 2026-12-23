import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SessionMeta, SessionStatus, SessionTabRef } from '@lines/shared';
import { formatAgo, sessionStatusDetail } from '../../web/src/lib/format.ts';
import {
  closeAlone,
  fileTabId,
  keptSessionTabs,
  mergeSessionTabs,
  neighbourTab,
  normalizeSessionTabs,
  noteVisibleTab,
  nthTab,
  openSessions,
  pinSessionTab,
  sameSessionTabs,
  steppedTab,
  tabAfterClose,
  tabFile,
  withLocalPreview,
  withoutOtherSessions,
  withSessionTab,
} from '../../web/src/lib/sessionTabs.ts';

/** The open sessions' pure helpers (the desktop's tab strip, the phone's list), and the status text beside them. */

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
  test('a question and a plan have said it all in their status', () => {
    assert.equal(sessionStatusDetail(s('waiting-permission', { pendingPermissionTool: 'AskUserQuestion' })), null);
    assert.equal(sessionStatusDetail(s('waiting-permission', { pendingPermissionTool: 'ExitPlanMode' })), null);
    assert.equal(sessionStatusDetail(s('waiting-permission')), null);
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

describe('preview tabs', () => {
  const ids = (tabs: SessionTabRef[]) => tabs.map((t) => `${t.id}${t.preview ? '*' : ''}`);

  test('a new preview replaces the current preview where it stands', () => {
    const tabs: SessionTabRef[] = [{ id: 'a' }, { id: 'b', preview: true }, { id: 'c' }];
    assert.deepEqual(ids(withSessionTab(tabs, { id: 'd', preview: true })), ['a', 'd*', 'c']);
  });

  test('a new preview with none open goes at the end', () => {
    assert.deepEqual(ids(withSessionTab([{ id: 'a' }], { id: 'b', preview: true })), ['a', 'b*']);
  });

  test('a new kept tab leaves the preview alone', () => {
    const tabs: SessionTabRef[] = [{ id: 'a', preview: true }];
    assert.deepEqual(ids(withSessionTab(tabs, { id: 'b' })), ['a*', 'b']);
  });

  test('a kept open of the preview pins it in place', () => {
    const tabs: SessionTabRef[] = [{ id: 'a', preview: true }, { id: 'b' }];
    assert.deepEqual(ids(withSessionTab(tabs, { id: 'a' })), ['a', 'b']);
  });

  test('a preview open of a kept tab keeps it kept', () => {
    const tabs: SessionTabRef[] = [{ id: 'a' }, { id: 'b', preview: true }];
    assert.deepEqual(ids(withSessionTab(tabs, { id: 'a', preview: true })), ['a', 'b*']);
  });

  test("a created session opens kept and leaves another machine's preview open", () => {
    const tabs: SessionTabRef[] = [{ id: 'a' }, { id: 'b', deviceId: 'machine-b', preview: true }];
    // The store's claim opens the new session kept; the selection effect's
    // preview open that follows must leave it as is.
    const created = withSessionTab(tabs, { id: 'new' });
    const out = withSessionTab(created, { id: 'new', preview: true });
    assert.deepEqual(ids(out), ['a', 'b*', 'new']);
    assert.equal(out[1].deviceId, 'machine-b');
  });

  test('pinSessionTab clears preview and nothing else', () => {
    const tabs: SessionTabRef[] = [{ id: 'a', name: 'A', preview: true }, { id: 'b' }];
    assert.deepEqual(pinSessionTab(tabs, 'a'), [{ id: 'a', name: 'A' }, { id: 'b' }]);
    assert.deepEqual(pinSessionTab(tabs, 'zz'), tabs);
  });

  test('normalizeSessionTabs keeps one preview at most, and never a file', () => {
    const f = fileTabId('/x/y.ts');
    const out = normalizeSessionTabs([
      { id: f, file: '/x/y.ts', preview: true },
      { id: 'a', preview: true },
      { id: 'b', preview: true },
      { id: 'c', preview: 'yes' },
    ]);
    assert.deepEqual(ids(out), [f, 'a*', 'b', 'c']);
  });

  test('sameSessionTabs sees preview', () => {
    assert.equal(sameSessionTabs([{ id: 'a' }], [{ id: 'a', preview: true }]), false);
    assert.equal(sameSessionTabs([{ id: 'a', preview: true }], [{ id: 'a', preview: true }]), true);
  });

  test('mergeSessionTabs drops previews from theirs', () => {
    const out = mergeSessionTabs([{ id: 'a', preview: true }], [{ id: 'b', preview: true }, { id: 'c' }]);
    assert.deepEqual(ids(out), ['a*', 'c']);
  });

  test('synced list leaves the preview out; a remote apply keeps the local one', () => {
    const local: SessionTabRef[] = [{ id: 'a' }, { id: 'p', preview: true }];
    assert.deepEqual(ids(keptSessionTabs(local)), ['a']);
    assert.deepEqual(ids(withLocalPreview([{ id: 'a' }, { id: 'b' }], local)), ['a', 'b', 'p*']);
    // Already kept remotely: no duplicate.
    assert.deepEqual(ids(withLocalPreview([{ id: 'p' }], local)), ['p']);
  });
});

describe('closing a tab', () => {
  const tabs = (...ids: string[]): SessionTabRef[] => ids.map((id) => ({ id }));

  test('noteVisibleTab moves the id to the front, dedups and caps', () => {
    assert.deepEqual(noteVisibleTab([], 'a'), ['a']);
    assert.deepEqual(noteVisibleTab(['a', 'b', 'c'], 'c'), ['c', 'a', 'b']);
    assert.deepEqual(noteVisibleTab(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
    const history = ['a', 'b'];
    assert.equal(noteVisibleTab(history, 'a'), history);
  });

  test('tabAfterClose picks the most recent other open tab over a nearer neighbour', () => {
    assert.equal(tabAfterClose(tabs('a', 'b', 'c'), ['c', 'a', 'b'], 'c'), 'a');
    assert.equal(neighbourTab(tabs('a', 'b', 'c'), 'c'), 'b');
  });

  test('tabAfterClose skips history ids no longer open', () => {
    // 'x' closed earlier, 'p' a preview since replaced.
    assert.equal(tabAfterClose(tabs('a', 'b', 'c'), ['b', 'x', 'p', 'c', 'a'], 'b'), 'c');
  });

  test('tabAfterClose returns a file tab from the history', () => {
    const file = fileTabId('/repo/src/a.ts');
    assert.equal(tabAfterClose(tabs('a', file, 'b'), ['b', file, 'a'], 'b'), file);
  });

  test('tabAfterClose falls back to the right neighbour, then the left, then null', () => {
    assert.equal(tabAfterClose(tabs('a', 'b', 'c'), [], 'b'), 'c');
    assert.equal(tabAfterClose(tabs('a', 'b', 'c'), ['x', 'y'], 'c'), 'b');
    assert.equal(tabAfterClose(tabs('a'), ['a'], 'a'), null);
  });

  test('closes in a row walk back through the history', () => {
    // Visited c, then a, then b; b is active.
    let open = tabs('a', 'b', 'c');
    let history = ['c', 'a', 'b'].reduce<string[]>((h, id) => noteVisibleTab(h, id), []);
    assert.deepEqual(history, ['b', 'a', 'c']);
    const first = tabAfterClose(open, history, 'b');
    assert.equal(first, 'a');
    open = open.filter((t) => t.id !== 'b');
    history = noteVisibleTab(history, first!);
    assert.equal(tabAfterClose(open, history, 'a'), 'c');
  });
});

describe('the open sessions on a phone', () => {
  const file = fileTabId('/repo/a.ts');
  const tabs: SessionTabRef[] = [{ id: 'a' }, { id: file, file: '/repo/a.ts' }, { id: 'b' }, { id: 'c', preview: true }];
  const ids = (list: SessionTabRef[]) => list.map((t) => t.id);

  test('file tabs are not among them', () => {
    assert.deepEqual(ids(openSessions(tabs)), ['a', 'b', 'c']);
  });

  test('closing one opens nothing in its place', () => {
    const closed = closeAlone(tabs, 'b', 'b');
    assert.deepEqual(ids(closed.tabs), ['a', file, 'c']);
    assert.equal(closed.selected, null);
  });

  test('closing another leaves the current one alone', () => {
    assert.equal(closeAlone(tabs, 'a', 'b').selected, 'b');
    assert.equal(closeAlone(tabs, 'a', null).selected, null);
  });

  test('"Close others" keeps the current session and every file', () => {
    assert.deepEqual(ids(withoutOtherSessions(tabs, 'b')), [file, 'b']);
    // Kept as it was: a preview stays one.
    assert.equal(withoutOtherSessions(tabs, 'c').at(-1)?.preview, true);
    assert.deepEqual(ids(withoutOtherSessions(tabs, null)), [file]);
  });
});

describe('keyboard tab navigation', () => {
  const tabs = (...ids: string[]): SessionTabRef[] => ids.map((id) => ({ id }));

  test('steppedTab moves one step either way from the middle', () => {
    assert.equal(steppedTab(tabs('a', 'b', 'c'), 'b', 1), 'c');
    assert.equal(steppedTab(tabs('a', 'b', 'c'), 'b', -1), 'a');
  });

  test('steppedTab wraps at both ends', () => {
    assert.equal(steppedTab(tabs('a', 'b', 'c'), 'c', 1), 'a');
    assert.equal(steppedTab(tabs('a', 'b', 'c'), 'a', -1), 'c');
  });

  test('steppedTab with no current tab in the strip starts from an end', () => {
    assert.equal(steppedTab(tabs('a', 'b', 'c'), 'x', 1), 'a');
    assert.equal(steppedTab(tabs('a', 'b', 'c'), 'x', -1), 'c');
    assert.equal(steppedTab(tabs('a', 'b', 'c'), null, 1), 'a');
    assert.equal(steppedTab(tabs('a', 'b', 'c'), null, -1), 'c');
  });

  test('steppedTab has nowhere to go with one current tab or none', () => {
    assert.equal(steppedTab(tabs('a'), 'a', 1), null);
    assert.equal(steppedTab(tabs('a'), 'a', -1), null);
    assert.equal(steppedTab(tabs('a'), null, 1), 'a');
    assert.equal(steppedTab([], null, 1), null);
    assert.equal(steppedTab([], 'a', -1), null);
  });

  test('nthTab picks by position, 9 being the last', () => {
    const nine = tabs('1', '2', '3', '4', '5', '6', '7', '8', '9', '10');
    assert.equal(nthTab(nine, 1), '1');
    assert.equal(nthTab(nine, 8), '8');
    assert.equal(nthTab(nine, 9), '10');
    assert.equal(nthTab(tabs('a', 'b', 'c'), 9), 'c');
  });

  test('nthTab is null out of range', () => {
    assert.equal(nthTab(tabs('a', 'b', 'c'), 4), null);
    assert.equal(nthTab(tabs('a', 'b'), 0), null);
    assert.equal(nthTab(tabs('a', 'b'), 10), null);
    assert.equal(nthTab([], 1), null);
    assert.equal(nthTab([], 9), null);
  });
});
