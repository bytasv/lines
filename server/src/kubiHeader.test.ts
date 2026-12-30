import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { KUBI_GUARD_MAX_FILES } from '@lines/shared';
import { elsewhereText, filesReading, liveElsewhere, liveReading, rowLine } from '../../web/src/lib/kubiHeader.ts';

describe('rowLine', () => {
  const quiet = { problem: null, activity: null, saveState: null };

  it('says signed out before the activity, and the activity before a failed save', () => {
    const all = { problem: 'signedOut' as const, activity: 'Drawing “Home”…', saveState: 'error' as const };
    assert.deepEqual(rowLine(all), { kind: 'signedOut', text: 'Signed out of Kubi' });
    assert.deepEqual(rowLine({ ...all, problem: null }), { kind: 'activity', text: 'Drawing “Home”…' });
    assert.deepEqual(rowLine({ ...all, problem: null, activity: null }), { kind: 'unsaved', text: 'Not saved' });
  });

  it('is silent while all is well', () => {
    assert.equal(rowLine(quiet), null);
    assert.equal(rowLine({ ...quiet, saveState: 'saved' }), null);
    assert.equal(rowLine({ ...quiet, saveState: 'saving' }), null);
  });

  it("leaves a document that would not open to Kubi's own message", () => {
    assert.equal(rowLine({ ...quiet, problem: 'not-found' }), null);
  });
});

describe('filesReading', () => {
  it('says when nothing changed, and still names changed Kubi definitions', () => {
    assert.equal(filesReading({ state: 'clean', files: [] }).hint, 'no changes');
    const scaffolding = filesReading({ state: 'clean', files: [], designFiles: ['.kubi/components/A.kubi.tsx'] });
    assert.equal(scaffolding.hint, 'no changes');
    assert.match(scaffolding.tip, /\.kubi\/components\/A\.kubi\.tsx/);
  });

  it('counts and lists the changed files', () => {
    const reading = filesReading({ state: 'changed', files: ['a.ts', 'b.ts', 'c.ts'] });
    assert.equal(reading.hint, '3 changed');
    assert.match(reading.tip, /a\.ts\nb\.ts\nc\.ts/);
  });

  it('does not pass a capped list off as the whole count', () => {
    const files = Array.from({ length: KUBI_GUARD_MAX_FILES }, (_, i) => `${i}.ts`);
    assert.equal(filesReading({ state: 'changed', files }).hint, `${KUBI_GUARD_MAX_FILES}+ changed`);
  });

  it('never reads an unknown, failed or unfinished check as clean', () => {
    const failed = filesReading({ state: 'unknown', files: [], reason: 'error 500' });
    assert.equal(failed.hint, "can't check");
    assert.match(failed.tip, /error 500/);
    assert.equal(filesReading({ state: 'unknown', files: [] }).hint, "can't check");
    assert.equal(filesReading({ state: 'checking', files: [] }).hint, 'checking…');
    assert.equal(filesReading(null).hint, 'checking…');
  });
});

describe('liveReading', () => {
  const used = { linked: true, trusted: true, serving: true, components: 72 };
  const running = { runner: { state: 'running' as const }, editor: used, live: { count: 72, failed: 0 }, connectError: null };

  it('counts what is ready while the document uses it', () => {
    assert.deepEqual(liveReading(running), { hint: '72 ready', alert: false });
    // Before Kubi reports its catalogue.
    assert.deepEqual(liveReading({ ...running, live: null }), { hint: '72 ready', alert: false });
  });

  it('takes the failed ones off the count, which includes them', () => {
    assert.deepEqual(liveReading({ ...running, live: { count: 72, failed: 1 } }), {
      hint: '71 ready, 1 failed',
      tone: 'yellow',
      alert: false,
    });
  });

  it('says what it is doing until then', () => {
    const connecting = { hint: 'connecting…', alert: false };
    assert.deepEqual(liveReading({ ...running, editor: null }), connecting);
    assert.deepEqual(liveReading({ ...running, editor: { ...used, linked: false } }), connecting);
    assert.deepEqual(liveReading({ ...running, editor: { ...used, trusted: false } }), connecting);
    assert.deepEqual(liveReading({ ...running, editor: { ...used, serving: false } }), connecting);
    assert.deepEqual(liveReading({ ...running, runner: { state: 'starting' } }), { hint: 'starting…', alert: false });
    assert.deepEqual(liveReading({ ...running, runner: { state: 'login' } }), { hint: 'approving…', alert: false });
  });

  it('is yellow while offline, and quiet while off', () => {
    assert.deepEqual(liveReading({ ...running, runner: { state: 'offline' } }), { hint: 'offline', tone: 'yellow', alert: false });
    assert.deepEqual(liveReading({ ...running, runner: { state: 'off' } }), { hint: 'off', alert: false });
    assert.deepEqual(liveReading({ ...running, runner: { state: 'stopped' } }), { hint: 'off', alert: false });
    assert.deepEqual(liveReading({ ...running, runner: null }), { hint: 'off', alert: false });
  });

  it('asks for a look when the runner failed or could not connect', () => {
    assert.deepEqual(liveReading({ ...running, runner: { state: 'failed' } }), { hint: 'stopped', tone: 'red', alert: true });
    const broken = { ...running, editor: null, connectError: 'Kubi could not approve kubi-connect.' };
    const reading = { hint: 'could not connect', tone: 'red', alert: true };
    assert.deepEqual(liveReading(broken), reading);
    assert.deepEqual(liveReading({ ...broken, runner: { state: 'login' } }), reading);
  });

  it('says where they run when that is another computer, and what the runner there is doing before it', () => {
    const editor = { ...used, serving: false, elsewhere: true };
    const away = { ...running, editor, elsewhere: { machine: 'Personal' } };
    assert.deepEqual(liveReading(away), { hint: 'on Personal', alert: false });
    assert.deepEqual(liveReading({ ...away, elsewhere: { machine: null } }), { hint: 'on another computer', alert: false });
    assert.equal(liveReading({ ...away, runner: { state: 'starting' } }).hint, 'starting…');
    assert.equal(liveReading({ ...away, runner: { state: 'stopped' } }).hint, 'off');
    assert.equal(liveReading({ ...away, runner: { state: 'offline' } }).hint, 'offline');
    assert.equal(elsewhereText('Personal'), 'They run on Personal. Here you see how each last looked.');
    assert.equal(elsewhereText(null), 'They run on another computer. Here you see how each last looked.');
  });

  it('drops an old connect error once connected, or once started again', () => {
    assert.equal(liveReading({ ...running, connectError: 'old' }).hint, '72 ready');
    assert.equal(liveReading({ ...running, editor: null, runner: { state: 'starting' }, connectError: 'old' }).hint, 'starting…');
  });
});

describe('liveElsewhere', () => {
  const editor = { linked: true, trusted: true, online: true, serving: false, components: 0 };

  it('takes the word of Kubi, which tried to reach them', () => {
    assert.equal(liveElsewhere({ ...editor, elsewhere: true }, false), true);
    // Still building, or not looked at yet.
    assert.equal(liveElsewhere(editor, false), false);
    assert.equal(liveElsewhere(null, false), false);
  });

  it('and that of a window which sits at another machine, until they load in it after all', () => {
    assert.equal(liveElsewhere(null, true), true);
    assert.equal(liveElsewhere(editor, true), true);
    assert.equal(liveElsewhere({ ...editor, serving: true }, true), false);
  });
});
