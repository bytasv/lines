import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SessionMeta, SessionStatus, WorkflowState } from '@lines/shared';
import { isAlertTransition, isSessionMuted } from '@lines/shared';
import {
  compareSessions,
  machineActivity,
  projectStatusMeta,
  readsWorkflowFinished,
  sessionRowMeta,
  sessionStatusDetail,
  sessionStatusWords,
  tracksSeen,
} from '../../web/src/lib/format.ts';

/**
 * How a workflow step's clean park reads in the web UI.
 *
 * The park is `waiting-approval`, but approval only matters for moving on, so it
 * presents like `done`: a calm "step finished" row that lights the project tab
 * only as a steady recent-finish dot, never the machine's "needs you" count, and
 * sorts above plain done.
 */

const HOUR = 60 * 60 * 1000;
const now = 100 * HOUR;

const wf: WorkflowState = {
  workflowId: 'w1',
  stepIndex: 0,
  stepStatuses: ['waiting-approval', 'pending'],
  started: true,
};

const s = (id: string, status: SessionStatus, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, name: id, status, createdAt: 1, updatedAt: now - HOUR, ...over }) as SessionMeta;

const park = (id = 'park') => s(id, 'waiting-approval', { workflow: wf });

describe('a clean workflow park', () => {
  test('reads as step finished, not actionable', () => {
    const meta = sessionRowMeta(park());
    assert.equal(meta.label, 'step finished');
    assert.equal(meta.actionable, false);
  });

  test('lights the project tab as a steady dot only while recent and unseen', () => {
    assert.deepEqual(projectStatusMeta([park()], {}, now), {
      color: 'green',
      label: 'step finished',
      pulse: false,
    });
    assert.equal(projectStatusMeta([park()], { park: 'step finished' }, now), null);
    const old = s('park', 'waiting-approval', { workflow: wf, updatedAt: now - 25 * HOUR });
    assert.equal(projectStatusMeta([old], {}, now), null);
    const perm = s('perm', 'waiting-permission', { pendingPermissionTool: 'Bash' });
    assert.equal(projectStatusMeta([park(), perm], {}, now)?.label, 'needs permission');
  });

  test("is not counted as needing the user on the machine summary", () => {
    assert.deepEqual(machineActivity([park()]), { running: 0, actionable: 0 });
  });

  test('sorts after anything that needs the user and before done', () => {
    const sorted = [s('done', 'done'), park(), s('perm', 'waiting-permission')].sort(
      compareSessions('status'),
    );
    assert.deepEqual(
      sorted.map((m) => m.id),
      ['perm', 'park', 'done'],
    );
  });
});

describe('project tab dot', () => {
  test('running reads as a steady blue dot, whatever the seen map says', () => {
    assert.deepEqual(projectStatusMeta([s('r', 'running')], { r: 'running' }, now), {
      color: 'blue',
      label: 'running',
      pulse: false,
    });
  });

  test('a settled turn with background tasks reads as steady background work', () => {
    const bg = s('bg', 'done', { backgroundTasks: [{}] as SessionMeta['backgroundTasks'] });
    const dot = projectStatusMeta([bg], {}, now);
    assert.equal(dot?.label, 'background work');
    assert.equal(dot?.pulse, false);
  });

  test('actionable beats live, and live beats a recent finish', () => {
    const perm = s('perm', 'waiting-permission');
    const run = s('run', 'running');
    const done = s('done', 'done');
    assert.deepEqual(projectStatusMeta([done, run, perm], {}, now), {
      color: 'yellow',
      label: 'needs permission',
      pulse: true,
    });
    assert.equal(projectStatusMeta([done, run], {}, now)?.label, 'running');
  });

  test('done lights green only while unseen and within 24h', () => {
    assert.deepEqual(projectStatusMeta([s('d', 'done')], {}, now), {
      color: 'green',
      label: 'done',
      pulse: false,
    });
    assert.equal(projectStatusMeta([s('d', 'done')], { d: 'done' }, now), null);
    assert.equal(projectStatusMeta([s('d', 'done', { updatedAt: now - 25 * HOUR })], {}, now), null);
  });

  test('archived and idle sessions never light the tab', () => {
    assert.equal(projectStatusMeta([s('a', 'done', { archived: true })], {}, now), null);
    assert.equal(projectStatusMeta([s('i', 'idle')], {}, now), null);
  });

  test('tracksSeen covers actionable states and finishes, not live work', () => {
    const meta = (m: SessionMeta) => sessionRowMeta(m);
    assert.equal(tracksSeen(meta(s('p', 'waiting-permission'))), true);
    assert.equal(tracksSeen(meta(s('e', 'error'))), true);
    assert.equal(tracksSeen(meta(s('d', 'done'))), true);
    assert.equal(tracksSeen(meta(park())), true);
    assert.equal(tracksSeen(meta(s('r', 'running'))), false);
    assert.equal(tracksSeen(meta(s('i', 'idle'))), false);
    const bg = s('bg', 'done', { backgroundTasks: [{}] as SessionMeta['backgroundTasks'] });
    assert.equal(tracksSeen(meta(bg)), false);
  });
});

describe('designs not looked at', () => {
  const unseenDesigns = ['Frame-1', 'Frame-2'];
  const label = (status: SessionStatus, over: Partial<SessionMeta> = {}) => sessionRowMeta(s('x', status, { unseenDesigns, ...over })).label;

  test('read as design ready once the session is at rest', () => {
    for (const status of ['idle', 'done', 'waiting-approval'] as const) assert.equal(label(status), 'design ready', status);
    assert.deepEqual(sessionRowMeta(s('x', 'idle', { unseenDesigns })), { color: 'violet', label: 'design ready', actionable: false });
    assert.equal(sessionRowMeta(s('x', 'idle', { unseenDesigns: [] })).label, 'idle');
  });

  test('anything at work, or waiting on the user, comes first', () => {
    assert.equal(label('running'), 'running');
    assert.equal(label('error'), 'error');
    assert.equal(label('waiting-permission', { pendingPermissionTool: 'ExitPlanMode' }), 'plan ready');
    assert.equal(label('waiting-permission', { pendingPermissionTool: 'AskUserQuestion' }), 'needs answer');
    assert.equal(label('waiting-permission'), 'needs permission');
    assert.equal(label('idle', { interruptedAt: 5 }), 'interrupted');
    assert.equal(label('done', { backgroundTasks: [{}] as SessionMeta['backgroundTasks'] }), 'background work');
    assert.equal(label('idle', { archived: true }), 'completed');
  });

  test('light the project tab steadily, ahead of a finish and behind live work', () => {
    const design = s('design', 'idle', { unseenDesigns });
    assert.deepEqual(projectStatusMeta([s('d', 'done'), design], {}, now), { color: 'violet', label: 'design ready', pulse: false });
    assert.equal(projectStatusMeta([design, s('r', 'running')], {}, now)?.label, 'running');
    assert.equal(projectStatusMeta([design], { design: 'design ready' }, now), null);
    assert.deepEqual(machineActivity([design]), { running: 0, actionable: 0 });
  });

  test('sort after what needs the user and before the finished', () => {
    const rows = [s('done', 'done'), park(), s('design', 'idle', { unseenDesigns }), s('perm', 'waiting-permission'), s('idle', 'idle')];
    assert.deepEqual(rows.sort(compareSessions('status')).map((r) => r.id), ['perm', 'design', 'park', 'done', 'idle']);
  });

  test('say how many, also over a finished workflow, whose check waits', () => {
    const workflow = { ...wf, stepIndex: 1, stepStatuses: ['done', 'done'] } as WorkflowState;
    const finished = s('f', 'done', { workflow });
    assert.equal(readsWorkflowFinished(finished), true);
    assert.equal(sessionStatusWords(finished), 'Workflow finished');
    const design = { ...finished, unseenDesigns };
    assert.equal(readsWorkflowFinished(design), false);
    assert.equal(sessionStatusWords(design), 'Design ready');
    assert.equal(sessionStatusDetail(design), '2 not seen yet');
    assert.equal(sessionStatusDetail(s('r', 'running', { unseenDesigns })), null);
  });
});

describe('muted groups', () => {
  const groups = [
    { id: 'quiet', name: 'For future', muted: true },
    { id: 'loud', name: 'Later' },
  ];
  const perm = (over: Partial<SessionMeta> = {}) => s('p', 'waiting-permission', over);

  test('a muted session never lights the tab or counts as actionable', () => {
    assert.equal(projectStatusMeta([perm({ groupId: 'quiet' })], {}, now, groups), null);
    assert.deepEqual(machineActivity([perm({ groupId: 'quiet' })], groups), { running: 0, actionable: 0 });
  });

  test('an unmuted group, a deleted group and no groups list all still light it', () => {
    assert.equal(projectStatusMeta([perm({ groupId: 'loud' })], {}, now, groups)?.label, 'needs permission');
    assert.equal(projectStatusMeta([perm({ groupId: 'gone' })], {}, now, groups)?.label, 'needs permission');
    assert.equal(projectStatusMeta([perm({ groupId: 'quiet' })], {}, now)?.label, 'needs permission');
    assert.deepEqual(machineActivity([perm({ groupId: 'loud' })], groups), { running: 0, actionable: 1 });
  });

  test('isSessionMuted gates an alert transition without changing it', () => {
    const quiet = perm({ groupId: 'quiet' });
    const loud = perm({ groupId: 'loud' });
    assert.equal(isAlertTransition('running', quiet), true);
    assert.equal(isAlertTransition('running', quiet) && !isSessionMuted(quiet, groups), false);
    assert.equal(isAlertTransition('running', loud) && !isSessionMuted(loud, groups), true);
    assert.equal(isSessionMuted(s('u', 'idle'), groups), false);
    assert.equal(isSessionMuted(quiet, undefined), false);
  });
});

describe('manual sort', () => {
  test('placed sessions follow the order, unplaced ones sit on top newest first', () => {
    const rows = [
      s('a', 'idle', { createdAt: 1 }),
      s('b', 'idle', { createdAt: 2 }),
      s('new1', 'idle', { createdAt: 10 }),
      s('new2', 'idle', { createdAt: 20 }),
    ];
    const ids = rows.sort(compareSessions('manual', ['b', 'a'])).map((r) => r.id);
    assert.deepEqual(ids, ['new2', 'new1', 'b', 'a']);
  });

  test('with no order yet, manual reads as newest first', () => {
    const rows = [s('a', 'idle', { createdAt: 1 }), s('b', 'idle', { createdAt: 2 })];
    assert.deepEqual(rows.sort(compareSessions('manual')).map((r) => r.id), ['b', 'a']);
  });
});
