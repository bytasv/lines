import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PermissionRequestData, SessionMeta, SessionStatus, TranscriptEvent, WorkflowState } from '@lines/shared';
import { keepPlanningReason } from '@lines/shared';
import {
  answerTo,
  answerWords,
  inboxCount,
  inboxEntries,
  inboxRows,
  isQuiet,
  keepRows,
  kindNow,
  openRequest,
  planEdited,
  type InboxEntry,
  type InboxFilter,
} from '../../web/src/lib/inbox.ts';

/** The inbox's rules: which sessions are in it, as what, how many count, and which request a row may answer. */

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 25, 12, 0);

const session = (id: string, status: SessionStatus, over: Partial<SessionMeta> = {}) =>
  ({ id, name: id, status, createdAt: 1, updatedAt: NOW, ...over }) as SessionMeta;
const asks = (id: string, tool = 'Bash', over: Partial<SessionMeta> = {}) =>
  session(id, 'waiting-permission', { pendingPermissionTool: tool, ...over });
const flow = (stepStatuses: WorkflowState['stepStatuses'], stepIndex: number, over: Partial<WorkflowState> = {}) => ({
  workflow: { workflowId: 'w', started: true, stepIndex, stepStatuses, ...over } as WorkflowState,
});
const all = (...list: SessionMeta[]) => Object.fromEntries(list.map((s) => [s.id, s]));
const entries = (list: SessionMeta[], over: Partial<Parameters<typeof inboxEntries>[0]> = {}) =>
  inboxEntries({ sessions: all(...list), now: NOW, ...over });
const kinds = (list: SessionMeta[]) => Object.fromEntries(entries(list).map((e) => [e.id, `${e.kind}${e.needsYou ? '!' : ''}`]));

describe('what is in it', () => {
  test('each kind, and whether it needs the user', () => {
    assert.deepEqual(
      kinds([
        asks('permission'),
        asks('question', 'AskUserQuestion'),
        asks('plan', 'ExitPlanMode'),
        asks('offer', 'mcp__lines__start_session'),
        session('interrupted', 'idle', { interruptedAt: 5 }),
        session('failed', 'error', { errorMessage: 'API Error' }),
        session('parked', 'waiting-approval', flow(['done', 'waiting-approval', 'pending'], 1)),
        session('done', 'done'),
        session('busy', 'running'),
        session('idle', 'idle'),
      ]),
      {
        permission: 'permission!',
        question: 'question!',
        plan: 'plan!',
        offer: 'permission!',
        interrupted: 'interrupted!',
        failed: 'failed!',
        parked: 'parked',
        done: 'done',
      },
    );
  });

  test('designs not looked at put nothing in it by themselves', () => {
    const unseenDesigns = ['Frame-1'];
    assert.deepEqual(kinds([session('looked-at', 'idle', { unseenDesigns }), session('done', 'done', { unseenDesigns })]), { done: 'done' });
  });

  test('the last one to move comes first', () => {
    const list = [asks('old', 'Bash', { updatedAt: NOW - 3 * HOUR }), session('new', 'done'), asks('mid', 'Bash', { updatedAt: NOW - HOUR })];
    assert.deepEqual(entries(list).map((e) => e.id), ['new', 'mid', 'old']);
  });

  test('what moves it is activity, not a save: an old finish that was only renamed stays where it was', () => {
    const list = [asks('ask', 'Bash', { activeAt: NOW - HOUR }), session('renamed', 'done', { activeAt: NOW - 2 * HOUR, updatedAt: NOW })];
    assert.deepEqual(entries(list).map((e) => e.id), ['ask', 'renamed']);
    assert.deepEqual(kinds([session('done', 'done', { activeAt: NOW - 25 * HOUR, updatedAt: NOW })]), {});
  });

  test('one marked seen is quiet, whatever it wants, until something happens in it', () => {
    const at = { activeAt: NOW - HOUR, seenAt: NOW - HOUR };
    const list = (over: Partial<SessionMeta>) => [asks('ask', 'Bash', over), session('failed', 'error', over), session('done', 'done', over)];
    assert.deepEqual(kinds(list(at)), {});
    assert.deepEqual(inboxCount(entries(list(at))), { waiting: 0, finished: false });
    assert.deepEqual(Object.keys(kinds(list({ ...at, activeAt: NOW }))), ['ask', 'failed', 'done']);
    // From a bridge without the clock, the last save counts.
    assert.equal(isQuiet(asks('old', 'Bash', { seenAt: NOW - 1 })), false);
  });

  test('put aside, a session still stands on what it asks: its row answers it', () => {
    const at = { seenAt: NOW };
    assert.equal(kindNow(asks('ask', 'Bash', at), NOW), 'permission');
    assert.equal(kindNow(asks('ask', 'ExitPlanMode', { inboxHidden: true }), NOW), 'plan');
    assert.equal(kindNow(session('w', 'waiting-approval', flow(['waiting-approval', 'pending'], 0, { parkSeen: true })), NOW), 'parked');
    assert.equal(kindNow(session('idle', 'idle'), NOW), null);
    assert.equal(kindNow(session('busy', 'running'), NOW), null);
  });

  test('a finish leaves after a day; what needs the user never does', () => {
    const ago = { updatedAt: NOW - 25 * HOUR };
    assert.deepEqual(kinds([session('done', 'done', ago), asks('ask', 'Bash', ago), session('failed', 'error', ago)]), {
      ask: 'permission!',
      failed: 'failed!',
    });
    assert.deepEqual(kinds([session('done', 'done', { updatedAt: NOW - 23 * HOUR })]), { done: 'done' });
  });

  test('leaves out archived and muted sessions, those of a shared machine, and of one this browser has left', () => {
    const list = [
      asks('mine'),
      asks('archived', 'Bash', { archived: true }),
      asks('muted', 'Bash', { groupId: 'g' }),
      asks('theirs'),
      asks('away'),
    ];
    const out = entries(list, {
      groups: [{ id: 'g', name: 'Parked', muted: true }],
      isShared: (id) => id === 'theirs',
      isAway: (id) => id === 'away',
    });
    assert.deepEqual(out.map((e) => e.id), ['mine']);
  });

  test('a session whose agents still work in the background has not finished', () => {
    const backgroundTasks = [{ id: 't', type: 'subagent', description: 'look' }];
    assert.deepEqual(
      kinds([
        session('done', 'done', { backgroundTasks }),
        session('parked', 'waiting-approval', { backgroundTasks, ...flow(['waiting-approval', 'pending'], 0) }),
      ]),
      {},
    );
  });
});

describe('a workflow', () => {
  test('between two steps is not finished, though its turn is', () => {
    assert.deepEqual(kinds([session('w', 'done', flow(['done', 'running', 'pending'], 1))]), {});
    assert.deepEqual(kinds([session('w', 'done', flow(['done', 'done'], 1))]), { w: 'done' });
    // Attached and never started, it says nothing of the turn that ended.
    assert.deepEqual(kinds([session('w', 'done', flow(['pending'], 0, { started: false }))]), { w: 'done' });
  });

  test('a parked step is news until it is seen, and not once it is approved', () => {
    const parked = (over: Partial<WorkflowState>) => session('w', 'waiting-approval', flow(['waiting-approval', 'pending'], 0, over));
    assert.deepEqual(kinds([parked({})]), { w: 'parked' });
    assert.deepEqual(kinds([parked({ parkSeen: true })]), {});
    // Approved, with its output being merged for the next step.
    assert.deepEqual(kinds([session('w', 'waiting-approval', flow(['done', 'pending'], 0, { advancing: true }))]), {});
  });
});

describe('the count on the logo', () => {
  const list = entries([asks('a'), asks('b'), session('c', 'done')]);

  test('counts what needs the user; a finish is only a dot', () => {
    assert.deepEqual(inboxCount(list), { waiting: 2, finished: true });
    assert.deepEqual(inboxCount(entries([session('c', 'done')])), { waiting: 0, finished: true });
    assert.deepEqual(inboxCount([]), { waiting: 0, finished: false });
  });

  test('leaves out the session on screen, and only that one', () => {
    assert.deepEqual(inboxCount(list, 'a'), { waiting: 1, finished: true });
    assert.deepEqual(inboxCount(list, 'c'), { waiting: 2, finished: false });
    // Nobody is looking: the window has lost the focus.
    assert.deepEqual(inboxCount(list, null), { waiting: 2, finished: true });
  });
});

describe('what it lists', () => {
  const rows = (list: SessionMeta[], tabs: string[], over: Parameters<typeof entries>[1] = {}) =>
    inboxRows({ entries: entries(list, over), sessions: all(...list), tabs: tabs.map((id) => ({ id })) });
  const shown = (out: InboxEntry[]) => out.map((e) => `${e.open ? 'open' : 'not'} ${e.id} ${e.kind ?? '-'}`);
  const ago = (hours: number) => ({ activeAt: NOW - hours * HOUR });

  test('every session tab, then what wants something without one, each once', () => {
    const list = [asks('ask', 'Bash', ago(3)), session('idle', 'idle', ago(1)), session('done', 'done', ago(2)), session('closed', 'idle')];
    assert.deepEqual(shown(rows(list, ['idle', 'file:/a.ts', 'folder:f', 'ask'])), ['open idle -', 'open ask permission', 'not done done']);
  });

  test('those at work first, then the last one to move, in both sections', () => {
    const list = [
      asks('a', 'Bash', ago(1)),
      session('b', 'running', ago(5)),
      session('c', 'idle', ago(2)),
      session('d', 'running', ago(4)),
      asks('e', 'Bash', ago(3)),
      session('f', 'done', ago(2)),
    ];
    assert.deepEqual(rows(list, ['c', 'a', 'b', 'd']).map((e) => e.id), ['d', 'b', 'a', 'c', 'f', 'e']);
  });

  test('a tab whose session is not here comes last', () => {
    assert.deepEqual(shown(rows([session('here', 'idle', ago(50))], ['gone', 'here'])), ['open here -', 'open gone -']);
  });

  test('a muted, shared or unreachable tab is listed, and asks for nothing', () => {
    const list = [asks('muted', 'Bash', { groupId: 'g' }), asks('theirs'), asks('away')];
    const over = {
      groups: [{ id: 'g', name: 'Parked', muted: true }],
      isShared: (id: string) => id === 'theirs',
      isAway: (id: string) => id === 'away',
    };
    assert.deepEqual(shown(rows(list, ['muted', 'theirs', 'away'], over)), ['open muted -', 'open theirs -', 'open away -']);
    assert.deepEqual(rows(list, [], over), []);
  });

  test('a hidden one is listed only where the filter asks for it, and never counted', () => {
    const hidden = { inboxHidden: true } as const;
    const list = [
      asks('tab', 'Bash', { ...hidden, ...ago(1) }),
      asks('none', 'Bash', { ...hidden, ...ago(2) }),
      session('rest', 'idle', { ...hidden, ...ago(3) }),
      session('gone', 'idle', { ...hidden, archived: true }),
      asks('shown', 'Bash', ago(4)),
    ];
    const by = (filter?: InboxFilter) =>
      shown(inboxRows({ entries: entries(list), sessions: all(...list), tabs: [{ id: 'tab' }, { id: 'away' }], filter }));
    assert.deepEqual(by(), ['open away -', 'not shown permission']);
    assert.deepEqual(by('hidden'), ['open tab -', 'not none -', 'not rest -']);
    assert.deepEqual(inboxCount(entries(list)), { waiting: 1, finished: false });
  });

  test('marked seen, a tab stays and a session without one leaves', () => {
    const seen = { activeAt: NOW, seenAt: NOW };
    assert.deepEqual(shown(rows([asks('tab', 'Bash', seen), asks('none', 'Bash', seen)], ['tab'])), ['open tab -']);
  });
});

describe('the rows of an open inbox', () => {
  const entry = (id: string, needsYou = true, open = false): InboxEntry => ({ id, kind: needsYou ? 'permission' : 'done', needsYou, open });
  const idle = (id: string): InboxEntry => ({ id, kind: null, needsYou: false, open: true });
  const ids = (rows: InboxEntry[]) => rows.map((r) => r.id);

  test('one that was dealt with keeps its place, and a new one joins at the end', () => {
    const rows = [entry('a'), entry('b'), entry('c')];
    assert.deepEqual(ids(keepRows(rows, [entry('d'), entry('c'), entry('a')])), ['a', 'b', 'c', 'd']);
  });

  test('one whose tab was closed or opened is listed once, at the end of the other section', () => {
    const rows = [entry('a', true, true), entry('b', true, true), entry('c')];
    const next = keepRows(rows, [entry('b', true, true), entry('a'), entry('c')]);
    assert.deepEqual(ids(next), ['b', 'c', 'a']);
    assert.equal(next[2].open, false);
    assert.deepEqual(ids(keepRows(next, rows)), ['b', 'c', 'a']);
  });

  test('one that wants something else now keeps its place', () => {
    const next = keepRows([entry('a', false), entry('b', false)], [entry('b', false), entry('a')]);
    assert.deepEqual(ids(next), ['a', 'b']);
    assert.equal(next[0].needsYou, true);
  });

  test('an open one that was dealt with stays as what it was; put aside, it is quiet', () => {
    const rows = [entry('a', true, true), entry('b')];
    const now = [idle('a')];
    assert.deepEqual(keepRows(rows, now), rows);
    assert.deepEqual(keepRows(rows, now, { quiet: () => true }), now, 'and one without a tab leaves');
    // What wanted nothing before has nothing to say either.
    const [woken] = keepRows([idle('a')], [entry('a', true, true)]);
    assert.equal(woken.kind, 'permission');
  });

  test('a closed tab goes, but not one that was completed here', () => {
    const rows = [idle('a'), idle('b')];
    assert.deepEqual(ids(keepRows(rows, [idle('b')])), ['b']);
    assert.deepEqual(ids(keepRows(rows, [idle('b')], { pinned: (id) => id === 'a' })), ['a', 'b']);
    // Completed while it had news: for a moment it is one that is not open.
    const done = [entry('a', false, true), idle('b')];
    assert.deepEqual(keepRows(done, [idle('b'), entry('a', false)], { pinned: (id) => id === 'a' }), done);
  });

  test('a row takes over what its session wants now', () => {
    const [row] = keepRows([entry('a')], [{ id: 'a', kind: 'question', needsYou: true, open: false }]);
    assert.equal(row.kind, 'question');
  });

  test('one put back goes from the list of the hidden ones', () => {
    const hidden: InboxEntry = { id: 'a', kind: null, needsYou: false, open: false };
    assert.deepEqual(keepRows([hidden, idle('b')], [idle('b')]), [idle('b')]);
  });
});

let seq = 0;
const event = (kind: TranscriptEvent['kind'], data: unknown) => ({ seq: ++seq, ts: 0, kind, data }) as TranscriptEvent;
const request = (requestId: string, toolName: string, over: Partial<PermissionRequestData> = {}) =>
  event('permission', { requestId, toolName, input: {}, ...over });
const answer = (requestId: string, resolution = 'allow', over: Partial<PermissionRequestData> = {}) =>
  event('permission', { requestId, toolName: '', input: {}, resolution, ...over });

describe('the request a row may answer', () => {
  const idOf = (s: SessionMeta, events: TranscriptEvent[], loaded = true) => openRequest(s, events, loaded)?.requestId ?? null;

  test('is the newest nobody has answered', () => {
    assert.equal(idOf(asks('s'), [request('r1', 'Bash'), answer('r1'), request('r2', 'Bash')]), 'r2');
    // Two at once, the newer one answered.
    const events = [request('r1', 'Bash'), request('r2', 'AskUserQuestion'), answer('r2')];
    assert.equal(idOf(asks('s'), events), 'r1');
  });

  test('never an old plan that was left open', () => {
    const left = [request('p1', 'ExitPlanMode')];
    // The session has long gone on: an answer to that plan would start a turn.
    assert.equal(idOf(session('s', 'done'), left), null);
    assert.equal(idOf(asks('s'), left), null);
    assert.equal(idOf(asks('s'), [...left, request('r1', 'Bash')]), 'r1');
  });

  test('none without the transcript, or one that says something else', () => {
    assert.equal(idOf(asks('s'), [request('r1', 'Bash')], false), null);
    assert.equal(idOf(asks('s', 'WebFetch'), [request('r1', 'Bash')]), null);
    assert.equal(openRequest(asks('s'), undefined, true), null);
  });

  test('one approved without asking is not open', () => {
    assert.equal(idOf(asks('s'), [request('r1', 'Bash'), request('r2', 'Read', { resolution: 'allow', resolvedBy: 'auto' })]), 'r1');
  });

  test('a sign-in has no tool, and goes by its server', () => {
    const elicitation = { serverName: 'linear', message: '', mode: 'url' as const, url: 'https://example.com' };
    assert.equal(idOf(asks('s', 'Authorize linear'), [request('e1', '', { elicitation })]), 'e1');
  });

  test('a plan its side chat has changed is known by it', () => {
    const chat = (role: string, over = {}) => event('plan-chat', { requestId: 'p1', askId: 'a', role, text: '', ...over });
    assert.equal(planEdited([request('p1', 'ExitPlanMode'), chat('question'), chat('answer')], 'p1'), false);
    assert.equal(planEdited([request('p1', 'ExitPlanMode'), chat('answer', { planEdited: true })], 'p1'), true);
    assert.equal(planEdited([chat('answer', { planEdited: true })], 'p2'), false);
  });
});

describe('what came of it', () => {
  const words = (toolName: string, resolution: 'allow' | 'deny' | 'expired', over: Partial<PermissionRequestData> = {}) =>
    answerWords({ toolName }, { resolution, ...over });

  test('is read off the answer in the transcript, the newest one', () => {
    const events = [request('r1', 'Bash'), answer('r1', 'expired'), answer('r1', 'deny', { denyMessage: 'use staging' })];
    assert.equal(answerTo(events, 'r1')?.resolution, 'deny');
    assert.equal(answerTo(events, 'r2'), null);
  });

  test('in a few words, with the user’s own when there are any', () => {
    assert.equal(words('Bash', 'allow'), 'Allowed');
    assert.equal(words('Bash', 'deny'), 'Denied');
    assert.equal(words('Bash', 'deny', { denyMessage: 'use staging' }), 'Denied: “use staging”');
    assert.equal(words('ExitPlanMode', 'allow'), 'Plan approved');
    assert.equal(words('ExitPlanMode', 'deny', { denyMessage: keepPlanningReason('skip the test') }), 'Keeps planning: “skip the test”');
    assert.equal(words('AskUserQuestion', 'allow', { answers: { Which: 'This one (Recommended)' } }), 'This one');
    assert.equal(words('AskUserQuestion', 'deny'), 'Skipped');
    assert.equal(words('mcp__lines__start_session', 'deny'), 'Continued here');
    assert.equal(words('Bash', 'deny', { resolvedBy: 'stop' }), 'Stopped');
    assert.equal(words('Bash', 'expired'), 'No longer asked');
  });
});
