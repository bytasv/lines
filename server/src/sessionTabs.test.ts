import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  keepClosedTabs,
  normalizeClosedTabs,
  type SessionMeta,
  type SessionStatus,
  type SessionTabRef,
  type UserUiSettings,
} from '@lines/shared';
import { formatAgo, sessionStatusDetail } from '../../web/src/lib/format.ts';
import {
  assetTabRef,
  assetTabTarget,
  closeAlone,
  fileTabId,
  isAssetTab,
  isSessionTab,
  joinedTabs,
  keptSessionTabs,
  loadSessionTabsSync,
  mergeTabs,
  neighbourTab,
  normalizeSessionTabs,
  noteVisibleTab,
  nthTab,
  openSessions,
  pinSessionTab,
  sameSessionTabs,
  saveSessionTabsSync,
  stampTabs,
  steppedTab,
  tabAfterClose,
  tabFile,
  tabsHaveNews,
  withoutOtherSessions,
  withPlacement,
  withSessionTab,
  type TabsState,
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

  test('a new preview of a group goes beside its others, and the old one goes', () => {
    const at = (tabs: SessionTabRef[], after: string) => withSessionTab(tabs, { id: 'n', preview: true }, after).map((t) => t.id).join(' ');
    assert.equal(at([{ id: 'a' }, { id: 'b' }, { id: 'p', preview: true }], 'a'), 'a n b');
    assert.equal(at([{ id: 'p', preview: true }, { id: 'a' }, { id: 'b' }], 'a'), 'a n b');
    // The old one stood last in that very group.
    assert.equal(at([{ id: 'a' }, { id: 'p', preview: true }, { id: 'b' }], 'p'), 'a n b');
    assert.equal(at([{ id: 'a' }, { id: 'p', preview: true }, { id: 'b' }], 'gone'), 'a n b');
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

  test('the synced list leaves the preview out', () => {
    assert.deepEqual(ids(keptSessionTabs([{ id: 'a' }, { id: 'p', preview: true }])), ['a']);
  });
});

describe('one list on every device', () => {
  const NOW = Date.UTC(2026, 11, 25, 12, 0);
  const tab = (id: string, at?: number, over: Partial<SessionTabRef> = {}): SessionTabRef => ({ id, ...(at ? { at } : {}), ...over });
  const side = (tabs: SessionTabRef[], closed: Record<string, number> = {}): TabsState => ({ tabs, closed });
  const ids = (tabs: readonly SessionTabRef[]) => tabs.map((t) => `${t.id}${t.preview ? '*' : ''}`).join(' ');
  const merge = (ours: TabsState, theirs: TabsState, over: Partial<Parameters<typeof mergeTabs>[2]> = {}) =>
    mergeTabs(ours, theirs, { now: NOW, ...over });

  test('the last thing done to a tab counts, and a close goes first in a tie', () => {
    assert.equal(ids(merge(side([tab('a', 10)]), side([], { a: 20 })).tabs), '');
    assert.equal(ids(merge(side([tab('a', 30)]), side([], { a: 20 })).tabs), 'a');
    assert.equal(ids(merge(side([tab('a', 20)]), side([], { a: 20 })).tabs), '');
    // From either side.
    assert.equal(ids(merge(side([], { a: 20 }), side([tab('a', 10)])).tabs), '');
  });

  test('the order is that of the list last opened or moved in; what it lacks goes to its end', () => {
    const ours = side([tab('a', 1), tab('b', 2), tab('x', 3)]);
    const theirs = side([tab('b', 2), tab('a', 9)]);
    assert.equal(ids(merge(ours, theirs).tabs), 'b a x');
    assert.equal(ids(merge(theirs, ours).tabs), 'b a x');
    // A close is not a place: the older list's order does not come back with it.
    assert.equal(ids(merge(side([tab('a', 1), tab('b', 2)], { z: NOW }), theirs).tabs), 'b a');
  });

  test('the group a tab is in is kept with its names, and is each device’s own to know', () => {
    assert.deepEqual(normalizeSessionTabs([{ id: 'a', groupId: 'g' }, { id: 'b', groupId: 7 }]), [{ id: 'a', groupId: 'g' }, { id: 'b' }]);
    assert.equal(sameSessionTabs([{ id: 'a', groupId: 'g' }], [{ id: 'a' }]), false);
    // It left the group here: the other device, which has not heard, does not put it back.
    const heard = mergeTabs({ tabs: [{ id: 'a', at: 1 }], closed: {} }, { tabs: [{ id: 'a', at: 2, groupId: 'g' }], closed: {} }, { now: 10 });
    assert.deepEqual(heard.tabs, [{ id: 'a', at: 2 }]);
    // One only the other device has open comes with what is known of it.
    const news = mergeTabs({ tabs: [], closed: {} }, { tabs: [{ id: 'b', at: 2, groupId: 'g' }], closed: {} }, { now: 10 });
    assert.deepEqual(news.tabs, [{ id: 'b', at: 2, groupId: 'g' }]);
  });

  test('where the user put a tab goes by the later act, whichever side hears of it', () => {
    assert.deepEqual(
      normalizeSessionTabs([{ id: 'a', tabGroup: 'g' }, { id: 'b', tabGroup: '' }, { id: 'c', tabGroup: 7 }, { id: 'd', tabGroup: null }]),
      [{ id: 'a', tabGroup: 'g' }, { id: 'b', tabGroup: '' }, { id: 'c' }, { id: 'd' }],
    );
    assert.equal(sameSessionTabs([{ id: 'a', tabGroup: '' }], [{ id: 'a' }]), false);
    const both = (x: SessionTabRef, y: SessionTabRef) => {
      const [one, two] = [merge(side([x]), side([y])).tabs, merge(side([y]), side([x])).tabs];
      assert.deepEqual(one, two);
      return one[0];
    };
    const put = (at: number, tabGroup?: string) => tab('a', at, tabGroup === undefined ? {} : { tabGroup });
    assert.deepEqual(both(put(1, 'g'), put(2, 'h')), put(2, 'h'));
    assert.deepEqual(both(put(1, 'g'), put(2, '')), put(2, ''));
    // Taken back: absent, and later.
    assert.deepEqual(both(put(1, 'g'), put(2)), put(2));
    // The same moment: something said before nothing, then the greater.
    assert.deepEqual(both(put(2, ''), put(2)), put(2, ''));
    assert.deepEqual(both(put(2, 'g'), put(2, 'h')), put(2, 'h'));
    assert.deepEqual(both(put(2, 'g'), put(2, '')), put(2, 'g'));
    // One only the other device has open comes as it was put.
    assert.deepEqual(merge(side([]), side([put(2, 'g')])).tabs, [put(2, 'g')]);
  });

  test('a tab put in a group is told to the others, though something else was done later', () => {
    const last = tab('z', 9);
    const [ours, theirs] = [side([tab('a', 5, { tabGroup: 'g' }), last]), side([tab('a', 3), last])];
    assert.equal(merge(ours, theirs).push, true);
    const heard = merge(theirs, ours);
    assert.equal(heard.push, false);
    assert.equal(heard.tabs[0].tabGroup, 'g');
    // A build that knows nothing of it saved the list without: it is put back, once.
    const dropped = side([tab('a', 5), last]);
    assert.equal(merge(ours, dropped).push, true);
    assert.equal(merge(dropped, ours).push, false);
  });

  test('closing a tab forgets where it was put', () => {
    const was = side([tab('a', 10, { tabGroup: 'g' })]);
    const closed = stampTabs(was, [], NOW);
    const again = stampTabs(closed, [tab('a')], NOW + 5);
    assert.equal(merge(was, again).tabs[0].tabGroup, undefined);
    // Closed elsewhere while on screen here: a glance, in no group of the user's.
    assert.deepEqual(merge(was, closed, { onScreen: 'a' }).tabs, [tab('a', undefined, { preview: true })]);
  });

  test('moving a group, one of its tabs timed, does not open one closed elsewhere', () => {
    const now = Date.now();
    const before: TabsState = { tabs: [{ id: 'x', at: now - 9 }, { id: 'a', at: now - 8 }, { id: 'b', at: now - 7 }], closed: {} };
    // Here the group (a b) goes to the front; elsewhere b was closed just before.
    const here = stampTabs(before, [before.tabs[1], before.tabs[2], before.tabs[0]], now, 'a');
    const there = stampTabs(before, [before.tabs[0], before.tabs[1]], now - 5);
    const { tabs, closed } = mergeTabs(here, there, { now });
    assert.deepEqual(tabs.map((t) => t.id), ['a', 'x']);
    assert.ok(closed.b);
  });

  test('only an open, a close or a move is told to the others', () => {
    const closed = { z: NOW - 9 };
    const [a, b] = [tab('a', 1), tab('b', 2)];
    const list = side([a, b], closed);
    const told = (ours: TabsState) => merge(ours, list).push;
    assert.equal(told(side([a, b], closed)), false);
    assert.equal(told(side([{ ...a, name: 'New name' }, b], closed)), false, 'a name');
    assert.equal(told(side([a, b, tab('p', undefined, { preview: true })], closed)), false, 'the preview');
    assert.equal(told(side([a, b, tab('c', 3)], closed)), true, 'an open');
    assert.equal(told(side([a], { ...closed, b: NOW })), true, 'a close');
    assert.equal(told(side([a, b], { ...closed, y: NOW })), true, 'a close of a tab they never had');
    assert.equal(told(side([tab('b', 9), a], closed)), true, 'a move');
    // Theirs is news to us, and they know it.
    assert.equal(merge(list, side([a, b, tab('c', 3)], { ...closed, y: NOW })).push, false);
  });

  test('a close too old to keep goes without a word, on whichever clock it is that first', () => {
    const old = { z: NOW - 30 * 24 * 60 * 60 * 1000 + 60_000 };
    const [here, there] = [side([tab('a', 1)], old), side([tab('a', 1)], old)];
    const ahead = { now: NOW + 5 * 60_000 };
    const dropped = merge(here, there, ahead);
    assert.deepEqual(dropped.closed, {});
    assert.equal(dropped.push, false);
    // The slower one still has it to tell, and is not answered.
    assert.equal(merge(there, dropped).push, true);
    assert.equal(merge(dropped, there, ahead).push, false);
  });

  test('acts are timed later than anything the list has seen, whatever this clock says', () => {
    const before = side([tab('a', 5_000), tab('b', 100)], { c: 7_000 });
    const opened = stampTabs(before, [...before.tabs, tab('c')], 1_000);
    assert.equal(opened.tabs[2].at, 7_001);
    assert.deepEqual(opened.closed, {}, 'open again, it is closed no more');
    const now = NOW;
    const closed = stampTabs({ tabs: [tab('a', now + 500)], closed: {} }, [], now);
    assert.deepEqual(closed.closed, { a: now + 501 });
    // The others keep their time; a move is an act of its own.
    assert.deepEqual(stampTabs(before, [before.tabs[1], before.tabs[0]], 1_000, 'b').tabs, [tab('b', 5_001), tab('a', 5_000)]);
    // A glance has no time. Kept, it gets one.
    const glance = side([tab('p', undefined, { preview: true })]);
    assert.equal(stampTabs(side([]), glance.tabs, now).tabs[0].at, undefined);
    assert.equal(stampTabs(glance, [tab('p')], now).tabs[0].at, now);
  });

  test('both devices act within the same second: the later act stands on both', () => {
    const base = side([tab('a', NOW - 1_000)]);
    // The phone's clock is two seconds ahead of the Mac's.
    const phone = stampTabs(base, [], NOW + 2_000);
    const mac = stampTabs(base, [base.tabs[0], tab('b')], NOW);
    const onMac = merge(mac, phone);
    const onPhone = merge(phone, mac);
    assert.equal(ids(onMac.tabs), 'b');
    assert.equal(ids(onPhone.tabs), 'b');
    // Opened again on the Mac, whose clock is behind that close.
    const again = stampTabs(onMac, [...onMac.tabs, tab('a')], NOW + 300);
    assert.equal(ids(merge(phone, again).tabs), 'b a');
  });

  test('a device reloaded after a close elsewhere does not bring the tab back', () => {
    // What the phone kept in storage, and what the machine holds by now.
    const stored = side(normalizeSessionTabs(JSON.parse(JSON.stringify([tab('a', 10), tab('b', 20)]))));
    const { tabs, closed, push } = merge(stored, side([tab('b', 20)], { a: NOW - 5 }));
    assert.equal(ids(tabs), 'b');
    assert.deepEqual(closed, { a: NOW - 5 });
    assert.equal(push, false);
  });

  test('an older build’s list has no times: it joins, and closes nothing here', () => {
    const ours = side([tab('a', 10), tab('b', 20)], { c: NOW });
    const { tabs, push } = merge(ours, side([tab('b'), tab('c'), tab('d')]));
    // Closed here, c stays closed; a and the closes it dropped go back up.
    assert.equal(ids(tabs), 'a b d');
    assert.equal(push, true);
    // Two such lists: the shared one's order, then the rest.
    assert.equal(ids(merge(side([tab('x'), tab('a')]), side([tab('a'), tab('b')])).tabs), 'a b x');
  });

  test('a session completed elsewhere takes its tab with it, and brings it back when that is undone', () => {
    const phone = side([tab('a', 10), tab('b', 20)]);
    const done = { archivedAt: (id: string) => (id === 'a' ? 50 : undefined) };
    const gone = merge(phone, phone, done);
    assert.equal(ids(gone.tabs), 'b');
    // Not a close of this device's own: that would beat the undo of the one it was done on.
    assert.deepEqual(gone.closed, {});
    // Nor something to tell. One that does not know of it would open the tab again, for ever.
    assert.equal(gone.push, false);
    // Undone there: open again, later than the close it got with the completion.
    const mac = stampTabs(stampTabs(phone, [tab('b', 20)], NOW), [tab('a'), tab('b', 20)], NOW + 5_000);
    assert.equal(ids(merge(gone, mac).tabs), 'a b');
    // Completed again after it was opened again.
    assert.equal(ids(merge(side([tab('a', 60)]), side([tab('a', 60)]), done).tabs), 'a');
  });

  test('closed elsewhere while it is on screen here, it stays as the preview', () => {
    const ours = side([tab('a', 10), tab('b', 20), tab('p', undefined, { preview: true })]);
    const theirs = side([tab('b', 20)], { a: NOW });
    const { tabs, push } = merge(ours, theirs, { onScreen: 'a' });
    assert.equal(ids(tabs), 'b a*');
    assert.equal(tabs[1].at, undefined);
    assert.equal(push, false);
    // Not on screen, it goes, and the preview there was stays.
    assert.equal(ids(merge(ours, theirs, { onScreen: 'b' }).tabs), 'b p*');
    // A preview that is kept elsewhere is a tab here too.
    assert.equal(ids(merge(side([tab('p', undefined, { preview: true })]), side([tab('p', 5)])).tabs), 'p');
  });

  test('a phone takes the list over from the other devices, all but the session on screen', () => {
    const old = [tab('x'), tab('y'), tab('new', 5)];
    assert.equal(ids(joinedTabs(old, null)), 'new');
    assert.equal(ids(joinedTabs(old, 'y')), 'y* new');
  });

  test('closes are kept for 30 days, and the 300 newest', () => {
    const DAYS = 24 * 60 * 60 * 1000;
    assert.deepEqual(normalizeClosedTabs({ a: NOW - 31 * DAYS, b: NOW - 29 * DAYS, c: 'x', d: null }, NOW), { b: NOW - 29 * DAYS });
    const many = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`s${i}`, NOW - i]));
    const kept = Object.keys(normalizeClosedTabs(many, NOW));
    assert.equal(kept.length, 300);
    assert.ok(kept.includes('s0') && !kept.includes('s300'));
    assert.deepEqual(normalizeClosedTabs('nope', NOW), {});
    // Past that many, two devices still agree on which, and are silent.
    const half = (from: number) => Object.fromEntries(Object.entries(many).filter((_, i) => i % 2 === from));
    const one = merge(side([], normalizeClosedTabs(half(0), NOW)), side([], normalizeClosedTabs(half(1), NOW)));
    assert.equal(merge(side([], normalizeClosedTabs(half(1), NOW)), one).push, false);
  });

  /** A settings blob as a device reads it. */
  const read = (blob: UserUiSettings) => side(normalizeSessionTabs(blob.sessionTabs), normalizeClosedTabs(blob.closedTabs, NOW));
  /** What a machine holds once it has pulled `remote`, as `syncNow` does it. */
  const pulled = (local: UserUiSettings, remote: UserUiSettings) => {
    if ((remote.updatedAt ?? 0) <= (local.updatedAt ?? 0)) return local;
    const { settings, changed } = keepClosedTabs(local, { ...local, ...remote }, NOW);
    return changed ? { ...settings, updatedAt: (remote.updatedAt ?? 0) + 1 } : settings;
  };

  test('the bridge keeps the closes a save does not mention', () => {
    const known = { closedTabs: { x: NOW - 5 } };
    const old = keepClosedTabs(known, { voiceLanguage: 'lt', sessionTabs: [tab('a'), tab('x')], updatedAt: 7 }, NOW);
    assert.deepEqual(old, {
      settings: { voiceLanguage: 'lt', sessionTabs: [tab('a')], closedTabs: { x: NOW - 5 }, updatedAt: 7 },
      changed: true,
    });
    // The close alone is news to the sender.
    assert.equal(keepClosedTabs(known, { sessionTabs: [tab('a')] }, NOW).changed, true);
    // Of two closes the later counts, whoever has it.
    const twice = (ours: number, theirs: number) => keepClosedTabs({ closedTabs: { x: ours } }, { closedTabs: { x: theirs } }, NOW);
    assert.deepEqual(twice(NOW - 5, NOW - 9), { settings: { closedTabs: { x: NOW - 5 } }, changed: false });
    assert.deepEqual(twice(NOW - 9, NOW - 5), { settings: { closedTabs: { x: NOW - 5 } }, changed: false });
  });

  test('a tab opened after its close stays; opened before it, or at the same time, it goes', () => {
    const known = { closedTabs: { x: NOW - 5 } };
    const kept = (at?: number) => keepClosedTabs(known, { sessionTabs: [tab('x', at)], closedTabs: {} }, NOW);
    assert.deepEqual(kept(NOW), { settings: { sessionTabs: [tab('x', NOW)], closedTabs: {} }, changed: false });
    for (const at of [NOW - 5, NOW - 6, undefined]) {
      assert.deepEqual(kept(at), { settings: { sessionTabs: [], closedTabs: known.closedTabs }, changed: true });
    }
    // Open here is not carried over: leaving it out is how an old build closes it.
    assert.deepEqual(keepClosedTabs({ sessionTabs: [tab('a', 1)] }, { sessionTabs: [] }, NOW).settings.sessionTabs, []);
  });

  test('a save that says nothing of tabs, or nonsense, is left to say it', () => {
    const silent = keepClosedTabs({ sessionTabs: [tab('a', 1)], closedTabs: { x: NOW } }, { voiceLanguage: 'lt' }, NOW).settings;
    assert.equal('sessionTabs' in silent, false);
    assert.deepEqual(keepClosedTabs(null, { voiceLanguage: 'lt' }, NOW), { settings: { voiceLanguage: 'lt' }, changed: false });
    const known = { closedTabs: { x: NOW } };
    const broken = [null, 3, 'x', {}, { id: 4 }, { id: 'x', at: 'late' }];
    assert.deepEqual(keepClosedTabs(known, { sessionTabs: broken } as never, NOW).settings.sessionTabs, broken.slice(0, 5));
    for (const raw of [null, 'x', 4, [], { x: 'y' }]) {
      assert.doesNotThrow(() => keepClosedTabs({ closedTabs: raw } as never, { sessionTabs: raw, closedTabs: raw } as never, NOW));
    }
  });

  test('closes that go for their age or their number are no change', () => {
    const old = { z: NOW - 31 * DAY };
    assert.deepEqual(keepClosedTabs({ closedTabs: old }, { closedTabs: old }, NOW), { settings: { closedTabs: {} }, changed: false });
    assert.equal(keepClosedTabs({ closedTabs: old }, {}, NOW).changed, false);
    const many = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`s${i}`, NOW - i]));
    const full = keepClosedTabs({ closedTabs: many }, { closedTabs: many }, NOW);
    assert.equal(Object.keys(full.settings.closedTabs ?? {}).length, 300);
    assert.equal(full.changed, false);
  });

  test('a newer list from another machine does not bring a closed tab back', () => {
    const first: UserUiSettings = { sessionTabs: [tab('a', 10)], closedTabs: { x: NOW }, updatedAt: 100 };
    const second: UserUiSettings = { sessionTabs: [tab('a', 10), tab('x', 20)], closedTabs: {}, updatedAt: 200 };
    const held = pulled(first, second);
    assert.equal(ids(merge(side([]), read(held)).tabs), 'a', 'on a device that never heard of the close');
    assert.equal(held.updatedAt, 201);
    // The other machine takes the repair, and has nothing to answer.
    const there = pulled(second, held);
    assert.deepEqual(there, held);
    assert.equal(pulled(held, there), held);
  });

  test('an old build that joins its saved tabs and drops the closes is answered without them', () => {
    const known: UserUiSettings = { sessionTabs: [tab('a', 10)], closedTabs: { x: NOW - 5 }, updatedAt: 100 };
    const { settings } = keepClosedTabs(known, { sessionTabs: [tab('a'), tab('x'), tab('b')], updatedAt: 200 }, NOW);
    assert.equal(ids(settings.sessionTabs ?? []), 'a b');
    assert.deepEqual(settings.closedTabs, known.closedTabs);
    assert.equal(settings.updatedAt, 200, 'the answer to its own save');
  });

  /**
   * Machines that each keep the newest blob and tell their own devices, each of whom
   * hears it in their own time. Between machines whole blobs go through one storage,
   * which keeps whatever it was sent last.
   */
  function network(names: string[], rand: () => number, machineCount = 1) {
    let stored: UserUiSettings = { sessionTabs: [], closedTabs: {}, updatedAt: 0 };
    const machines = Array.from({ length: machineCount }, () => ({ blob: stored }));
    type Machine = (typeof machines)[number];
    const at = (blob: UserUiSettings) => blob.updatedAt ?? 0;
    let saves = 0;
    const device = (name: string, i: number) => ({
      name,
      machine: machines[i % machineCount],
      state: side([]),
      held: stored,
      inbox: [] as UserUiSettings[],
      dirty: false,
      // No two clocks agree: up to five minutes apart.
      skew: Math.round((i - 1) * 5 * 60_000 * rand()),
    });
    const devices = names.map(device);
    type Device = (typeof devices)[number];
    let clock = NOW;
    const act = (d: Device, next: SessionTabRef[], moved?: string) => {
      clock += Math.round(rand() * 1_500);
      const before = d.state;
      d.state = stampTabs(before, next, clock + d.skew, moved);
      if (tabsHaveNews(d.state, before)) d.dirty = true;
    };
    const tell = (m: Machine, blob: UserUiSettings) => {
      m.blob = blob;
      for (const d of devices) if (d.machine === m) d.inbox.push(blob);
    };
    const push = (d: Device) => {
      d.dirty = false;
      if (!tabsHaveNews(d.state, read(d.held))) return;
      saves++;
      const sent: UserUiSettings = {
        sessionTabs: keptSessionTabs(d.state.tabs),
        closedTabs: d.state.closed,
        updatedAt: Math.max(clock + d.skew, at(d.held) + 1),
      };
      d.held = sent;
      // The bridge drops an older one without a word.
      if (at(sent) <= at(d.machine.blob)) return;
      tell(d.machine, keepClosedTabs(d.machine.blob, sent, clock).settings);
      stored = d.machine.blob;
    };
    const exchange = (m: Machine) => {
      const blob = pulled(m.blob, stored);
      if (blob !== m.blob) tell(m, blob);
      stored = blob;
    };
    const hear = (d: Device) => {
      const heard = d.inbox.shift();
      if (!heard) return;
      if (at(heard) >= at(d.held)) d.held = heard;
      const { tabs, closed, push: news } = mergeTabs(d.state, read(heard), { now: clock });
      d.state = { tabs, closed };
      if (news) d.dirty = true;
    };
    /** Everything said is heard and answered, until nobody has anything to add. */
    const settle = () => {
      const from = saves;
      for (let turns = 0; ; turns++) {
        assert.ok(turns < 2_000, 'the devices never come to rest');
        const behind = machines.filter((m) => at(m.blob) !== at(stored));
        const busy = devices.filter((d) => d.dirty || d.inbox.length > 0);
        if (behind.length + busy.length === 0) break;
        const pick = Math.floor(rand() * (behind.length + busy.length));
        if (pick < behind.length) {
          exchange(behind[pick]);
          continue;
        }
        const d = busy[pick - behind.length];
        if (d.inbox.length > 0 && (!d.dirty || rand() < 0.7)) hear(d);
        else push(d);
      }
      return saves - from;
    };
    return { devices, machines, act, push, hear, exchange, settle };
  }

  /** The same numbers on every run. */
  const seeded = (seed: number) => () => {
    seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return seed / 4_294_967_296;
  };

  for (const machineCount of [1, 2]) test(`three devices on ${machineCount} machine(s), hearing of each other in any order, end with the same tabs, and silent`, () => {
    for (let round = 0; round < 300; round++) {
      const rand = seeded(round + 1);
      const net = network(['mac', 'phone', 'laptop'], rand, machineCount);
      let made = 0;
      for (let step = 0; step < 25; step++) {
        const d = net.devices[Math.floor(rand() * 3)];
        const kept = [...d.state.tabs];
        const at = Math.floor(rand() * kept.length);
        if (machineCount > 1 && rand() < 0.15) net.exchange(net.machines[Math.floor(rand() * machineCount)]);
        const what = rand();
        if (what < 0.35 || kept.length === 0) net.act(d, [...kept, tab(`t${rand() < 0.3 ? Math.floor(rand() * 6) : made++}`)].filter((t, i, l) => l.findIndex((o) => o.id === t.id) === i));
        else if (what < 0.55) net.act(d, kept.filter((_, i) => i !== at));
        else if (what < 0.65) {
          const [moved] = kept.splice(at, 1);
          net.act(d, [moved, ...kept], moved.id);
        } else if (what < 0.7) {
          const put = ['g', 'h', '', undefined][Math.floor(rand() * 4)];
          net.act(d, kept.map((t, i) => (i === at ? withPlacement(t, put) : t)), kept[at].id);
        } else if (what < 0.78) net.act(d, kept.map((t, i) => (i === at ? { ...t, name: `${d.name} calls it` } : t)));
        else if (what < 0.9) net.hear(d);
        else if (d.dirty) net.push(d);
      }
      net.settle();
      // Two machines can save different lists at the very same `updatedAt`, clocks being
      // apart, and then neither takes the other's. The next thing anybody does ends that.
      const placed = (tabs: readonly SessionTabRef[]) => tabs.map((t) => `${t.id}/${t.tabGroup ?? '-'}`).join(' ');
      const shut = (closed: Record<string, number>) => Object.keys(closed).sort().join();
      const tied = () => new Set(net.machines.map((m) => `${placed(read(m.blob).tabs)}|${shut(read(m.blob).closed)}`)).size > 1;
      for (let again = 0; tied(); again++) {
        assert.ok(again < 5, `round ${round}: the machines stay apart`);
        assert.equal(new Set(net.machines.map((m) => m.blob.updatedAt)).size, 1, `round ${round}: apart without a tie`);
        net.act(net.devices[0], [...net.devices[0].state.tabs, tab(`next${again}`)]);
        net.settle();
      }
      const [first, ...rest] = net.devices.map((d) => placed(keptSessionTabs(d.state.tabs)));
      for (const m of net.machines) assert.equal(first, placed(read(m.blob).tabs), `round ${round}`);
      for (const other of rest) assert.equal(other, first, `round ${round}`);
      const closes = net.devices.map((d) => shut(d.state.closed));
      assert.ok(closes.every((c) => c === closes[0]), `round ${round}`);
      // The list heard once more, as every reconnect does, is nothing to answer.
      for (const d of net.devices) d.inbox.push(d.machine.blob);
      for (const m of net.machines) net.exchange(m);
      assert.equal(net.settle(), 0, `round ${round}`);
    }
  });

  test('the switch is on until it is turned off, and off stays off', () => {
    const store = new Map<string, string>();
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    });
    try {
      assert.equal(loadSessionTabsSync(), true);
      saveSessionTabsSync(false);
      assert.equal(loadSessionTabsSync(), false);
      saveSessionTabsSync(true);
      assert.equal(loadSessionTabsSync(), true);
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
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

describe('folder and asset tabs', () => {
  const folder = assetTabRef({ folder: 'hero' }, 'Landing hero');
  const asset = assetTabRef({ asset: 'a1' }, 'desert-road');

  test('an id says what the tab shows, and none of them is a session', () => {
    assert.deepEqual(folder, { id: 'folder:hero', folder: 'hero', name: 'Landing hero' });
    assert.equal(asset.id, 'asset:a1');
    assert.equal(assetTabTarget(asset.id), 'a1');
    assert.deepEqual([folder, asset, { id: 's1' }, { id: fileTabId('/a.ts') }].map(isAssetTab), [true, true, false, false]);
    assert.deepEqual([folder, asset, { id: 's1' }, { id: fileTabId('/a.ts') }].map(isSessionTab), [false, false, true, false]);
    assert.deepEqual(openSessions([folder, { id: 's1' }, asset]).map((t) => t.id), ['s1']);
    assert.deepEqual(withoutOtherSessions([folder, { id: 's1' }, { id: 's2' }, asset], 's1').map((t) => t.id), ['folder:hero', 's1', 'asset:a1']);
  });

  test('the strip has one preview, whatever it shows', () => {
    const strip = withSessionTab([{ id: 's1', preview: true }], { ...asset, preview: true });
    assert.deepEqual(strip.map((t) => [t.id, !!t.preview]), [['asset:a1', true]]);
    // Off disk: a second preview is kept as a tab, and what does not match its id is dropped.
    assert.deepEqual(normalizeSessionTabs([{ ...folder, preview: true }, { ...asset, preview: true }, { id: 'asset:x', asset: 'y' }]), [
      { ...folder, preview: true },
      asset,
      { id: 'asset:x' },
    ]);
  });

  test('a folder an asset was opened from stays', () => {
    const before = [{ id: 's1' }, { ...folder, preview: true as const }];
    const strip = withSessionTab(pinSessionTab(before, folder.id), { ...asset, preview: true });
    assert.deepEqual(strip.map((t) => [t.id, !!t.preview]), [['s1', false], ['folder:hero', false], ['asset:a1', true]]);
  });

  test('a kept one is on every device, and closed on one stays closed on the others', () => {
    const now = 1_800_000_000_000;
    const none: TabsState = { tabs: [], closed: {} };
    const opened = stampTabs(none, [folder, { ...asset, preview: true }], now);
    // The preview is this device's own.
    assert.deepEqual(mergeTabs(none, opened, { now }).tabs.map((t) => t.id), ['folder:hero']);
    const closed = stampTabs(opened, [], now + 1000);
    assert.ok(closed.closed['folder:hero']);
    assert.deepEqual(mergeTabs(closed, opened, { now: now + 2000 }).tabs, []);
    assert.deepEqual(mergeTabs(opened, closed, { now: now + 2000 }).tabs.filter((t) => !t.preview), []);
    const kept = keepClosedTabs({ closedTabs: closed.closed }, { sessionTabs: opened.tabs }, now + 2000);
    assert.deepEqual(kept.settings.sessionTabs?.filter((t) => t.id === 'folder:hero'), []);
  });
});
