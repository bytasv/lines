import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sessionActions } from '../../web/src/lib/sessionActions.ts';

/** What a session's menu offers (the sidebar row's ⋮, a tab's right-click). */

const full = { mayManage: true, mayDelete: true, hasGroupKey: true };

describe('sessionActions', () => {
  test('a started session: everything, completed or archived rather than deleted', () => {
    assert.deepEqual(sessionActions({}, full), {
      locked: false,
      disabled: false,
      showManage: true,
      showDelete: true,
      showGroup: true,
      canGroup: true,
      ending: 'started',
    });
  });

  test('an archived session has no group to move between, unstarted or not', () => {
    for (const nameAuto of [undefined, true]) {
      const actions = sessionActions({ archived: true, nameAuto }, full);
      assert.equal(actions.ending, 'archived');
      assert.equal(actions.showGroup, false);
      assert.equal(actions.canGroup, false);
    }
  });

  test('an unstarted session is deleted outright', () => {
    assert.equal(sessionActions({ nameAuto: true }, full).ending, 'unstarted');
    assert.equal(sessionActions({ nameAuto: false }, full).ending, 'started');
  });

  test('a read-only session lists its actions, greyed out', () => {
    const actions = sessionActions({ readOnly: true }, full);
    assert.equal(actions.locked, true);
    assert.equal(actions.disabled, true);
    assert.equal(actions.showManage, true);
    assert.equal(actions.showDelete, true);
    assert.equal(actions.showGroup, true);
    assert.equal(actions.canGroup, false);
  });

  test('an unreachable machine greys them out without the read-only line', () => {
    const actions = sessionActions({}, { ...full, unreachable: true });
    assert.equal(actions.locked, false);
    assert.equal(actions.disabled, true);
    assert.equal(actions.showManage, true);
    assert.equal(actions.canGroup, false);
  });

  test('a guest never sees what the grant leaves out, read-only session included', () => {
    for (const readOnly of [undefined, true]) {
      const noManage = sessionActions({ readOnly }, { ...full, mayManage: false });
      assert.equal(noManage.showManage, false);
      assert.equal(noManage.showGroup, false);
      assert.equal(noManage.canGroup, false);
      assert.equal(noManage.showDelete, true);
      const noDelete = sessionActions({ readOnly }, { ...full, mayDelete: false });
      assert.equal(noDelete.showDelete, false);
      assert.equal(noDelete.showManage, true);
    }
  });

  test('grouping the tab alone needs no rights on the machine, no link to it and no project’s groups', () => {
    const guest = { mayManage: false, mayDelete: false, hasGroupKey: false, unreachable: true, groupsLocally: true };
    for (const readOnly of [undefined, true]) {
      const actions = sessionActions({ readOnly }, guest);
      assert.equal(actions.showGroup, true);
      assert.equal(actions.canGroup, true);
      // Everything else is as it was.
      assert.equal(actions.showManage, false);
      assert.equal(actions.showDelete, false);
      assert.equal(actions.disabled, true);
    }
    assert.equal(sessionActions({ archived: true }, guest).showGroup, false);
    assert.equal(sessionActions({ role: 'lines' }, guest).showGroup, false);
  });

  test('no group key, no "Move to group"', () => {
    const actions = sessionActions({}, { ...full, hasGroupKey: false });
    assert.equal(actions.showGroup, false);
    assert.equal(actions.canGroup, false);
    assert.equal(actions.showManage, true);
  });
});
