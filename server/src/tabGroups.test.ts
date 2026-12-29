import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ProjectColor, SessionGroup } from '@lines/shared';
import { coloredGroups } from '../../web/src/lib/sessionGroups.ts';
import {
  groupTabsShown,
  labelKey,
  lift,
  nudged,
  placedGroup,
  put,
  shownTabs,
  sortTabs,
  spotOf,
  spotsOf,
  tabUnits,
  unitTabs,
  withoutEmpty,
  type TabRights,
  type TabUnit,
} from '../../web/src/lib/tabGroups.ts';

/** Session groups in the desktop's tab strip: what is drawn, the rules of a drag, and the groups' colours. */

/** `a b/g c/g`: tabs, each with the group it is in. */
const units = (text: string): TabUnit[] => {
  const tabs = text.split(' ').map((t) => ({ id: t.split('/')[0], group: t.split('/')[1] }));
  return tabUnits(tabs, (t) => t.group);
};
/** The other way: `a g(b c)`. */
const draw = (list: readonly TabUnit[]) =>
  list.map((u) => (u.kind === 'tab' ? u.id : `${u.id}(${u.tabs.join(' ')})`)).join(' ');

const FREE: TabRights = { mayEnter: () => true, mayLeave: true };
const NO_ENTRY: TabRights = { mayEnter: () => false, mayLeave: true };
const SHUT_IN: TabRights = { mayEnter: () => false, mayLeave: false };

describe('what the strip draws', () => {
  test('the tabs of a group stand together where its first one does', () => {
    assert.equal(draw(units('a b/g c/g d')), 'a g(b c) d');
    assert.equal(draw(units('a/g b c/h d/g e/h f')), 'g(a d) b h(c e) f');
    assert.equal(draw(units('a b')), 'a b');
    assert.deepEqual(unitTabs(units('a/g b c/g')), ['a', 'c', 'b']);
  });

  test('where the user put a tab goes over its session’s own group', () => {
    const mine = new Map([['m', 'mine'], ['t', 'strip only']]);
    const at = (tabGroup: string | undefined, host: string | null) => placedGroup(tabGroup, (id) => mine.get(id), host);
    assert.equal(at(undefined, 'host'), 'host');
    assert.equal(at('m', 'host'), 'mine');
    assert.equal(at('t', null), 'strip only');
    assert.equal(at('', 'host'), null, 'in none, whatever the host says');
    // Deleted since.
    assert.equal(at('gone', 'host'), 'host');
    assert.equal(at('gone', null), null);
  });

  test('own and shared tabs stand in one group', () => {
    const tabs = [{ id: 'own', host: 'g' }, { id: 'loose' }, { id: 'shared', host: 'h', tabGroup: 'g' }, { id: 'left', host: 'h', tabGroup: '' }];
    const drawn = tabUnits(tabs, (t) => placedGroup(t.tabGroup, (id) => (id === 'g' ? id : undefined), t.host ?? null));
    assert.equal(draw(drawn), 'g(own shared) loose left');
  });

  test('a folded group shows only the tab on screen', () => {
    const all = units('a b/g c/g d/h e/h');
    assert.deepEqual(shownTabs(all, [], 'a'), ['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(shownTabs(all, ['g'], 'a'), ['a', 'd', 'e']);
    assert.deepEqual(shownTabs(all, ['g', 'h'], 'c'), ['a', 'c']);
    assert.deepEqual(shownTabs(units('b/g'), ['g'], null), []);
    assert.deepEqual(groupTabsShown(['b', 'c'], true, 'x'), []);
  });

  test('sorting never drops a tab: one it was not told of keeps its place', () => {
    const tabs = ['a', 'hidden', 'b', 'c', 'new'].map((id) => ({ id }));
    const ids = (order: string[]) => sortTabs(tabs, order).map((t) => t.id).join(' ');
    assert.equal(ids(['c', 'a', 'b']), 'c hidden a b new');
    assert.equal(ids(['b', 'closed', 'a', 'c', 'b']), 'b hidden a c new');
    assert.equal(ids([]), 'a hidden b c new');
  });
});

describe('moving a tab or a group', () => {
  /** Every place `id` can come to, left to right. */
  const places = (text: string, id: string, rights: TabRights | null, folded: string[] = []) => {
    const from = units(text);
    const { rest, item } = lift(from, id);
    const { spots, walls } = spotsOf(rest, spotOf(from, id)!, folded, rights);
    assert.equal(walls.length, spots.length - 1, 'something stands between every two');
    return spots.map((spot) => draw(withoutEmpty(put(rest, spot, item))));
  };

  test('a tab goes along the strip, into an open group and out of it', () => {
    assert.deepEqual(places('a b/g c', 'a', FREE), ['a g(b) c', 'g(a b) c', 'g(b a) c', 'g(b) a c', 'g(b) c a']);
    assert.deepEqual(places('a b/g c/g', 'b', FREE), ['b a g(c)', 'a b g(c)', 'a g(b c)', 'a g(c b)', 'a g(c) b']);
  });

  test('the last tab out of a group can go back in until it is let go', () => {
    assert.deepEqual(places('a b/g', 'b', FREE), ['b a', 'a b', 'a g(b)', 'a b']);
  });

  test('a group it may not enter, or a folded one, is passed whole', () => {
    assert.deepEqual(places('a b/g c/g d', 'a', NO_ENTRY), ['a g(b c) d', 'g(b c) a d', 'g(b c) d a']);
    assert.deepEqual(places('a b/g c/g d', 'a', FREE, ['g']), ['a g(b c) d', 'g(b c) a d', 'g(b c) d a']);
    const only: TabRights = { mayEnter: (g) => g === 'h', mayLeave: true };
    assert.deepEqual(places('a b/g c/h', 'a', only), ['a g(b) h(c)', 'g(b) a h(c)', 'g(b) h(a c)', 'g(b) h(c a)', 'g(b) h(c) a']);
  });

  test('a tab that may not leave its group moves inside it only', () => {
    assert.deepEqual(places('a b/g c/g d', 'b', SHUT_IN), ['a g(b c) d', 'a g(c b) d']);
    assert.deepEqual(places('a b/g c/g d', 'b', SHUT_IN, ['g']), ['a g(b c) d']);
    assert.deepEqual(places('a b c/g', 'a', SHUT_IN), ['a b g(c)', 'b a g(c)', 'b g(c) a']);
  });

  test('the tab that shows of its own folded group can leave it', () => {
    assert.deepEqual(places('a b/g c/g d', 'c', FREE, ['g']), ['c a g(b) d', 'a c g(b) d', 'a g(b c) d', 'a g(b) c d', 'a g(b) d c']);
  });

  test('a group goes among the units, never into another', () => {
    assert.deepEqual(places('a b/g c/h', 'g', null), ['g(b) a h(c)', 'a g(b) h(c)', 'a h(c) g(b)']);
  });

  test('what stands in the way is a tab, a name, a whole group or a bare edge', () => {
    const { rest } = lift(units('a b/g c/h'), 'a');
    const here = { group: null, index: 0 };
    assert.deepEqual(spotsOf(rest, here, ['h'], FREE).walls, [labelKey('g'), 'b', null, 'h']);
    assert.deepEqual(spotsOf(rest, here, [], null).walls, ['g', 'h']);
  });

  test('a key press goes one spot along, by the same rules', () => {
    const go = (text: string, id: string, way: 1 | -1, rights: TabRights | null, folded: string[] = []) => {
      const next = nudged(units(text), id, way, folded, rights);
      return next && draw(next);
    };
    assert.equal(go('a b/g', 'a', 1, FREE), 'g(a b)');
    assert.equal(go('a b/g', 'b', 1, FREE), 'a b');
    assert.equal(go('a b/g c', 'a', 1, NO_ENTRY), 'g(b) a c');
    assert.equal(go('a b/g c', 'g', 1, null), 'a c g(b)');
    assert.equal(go('a b', 'a', -1, FREE), null);
    assert.equal(go('a b', 'gone', 1, FREE), null);
  });
});

describe('the groups’ colours', () => {
  const g = (id: string, color?: ProjectColor): SessionGroup => ({ id, name: id, ...(color ? { color } : {}) });
  const colors = (groups: SessionGroup[]) => Object.fromEntries(coloredGroups(groups).map((x) => [x.id, x.color]));

  test('are the same whatever order the groups stand in', () => {
    const want = { a: 'violet', b: 'teal', c: 'orange' };
    assert.deepEqual(colors([g('a'), g('b'), g('c')]), want);
    assert.deepEqual(colors([g('c'), g('a'), g('b')]), want);
    assert.deepEqual(coloredGroups([g('c'), g('a')]).map((x) => x.id), ['c', 'a'], 'in the order given');
  });

  test('one chosen stays, and is not given to another', () => {
    assert.deepEqual(colors([g('a'), g('b', 'violet'), g('c', 'gray')]), { a: 'teal', b: 'violet', c: 'gray' });
    assert.deepEqual(colors([g('a', 'nope' as ProjectColor)]), { a: 'violet' });
  });

  test('once written down, none moves on when a group is added or goes', () => {
    const was = coloredGroups([g('m'), g('n')]);
    assert.deepEqual(colors([...was, g('a')]), { m: 'violet', n: 'teal', a: 'orange' });
    assert.deepEqual(colors(was.slice(1)), { n: 'teal' });
  });

  test('past eight they come round again', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `g${i}`);
    const given = Object.values(colors(ids.map((id) => g(id))));
    assert.equal(new Set(given.slice(0, 8)).size, 8);
    assert.deepEqual(given.slice(8), given.slice(0, 2));
    assert.ok(!given.includes('gray'));
  });

  test('the same list gives the same objects', () => {
    const list = [g('a')];
    assert.equal(coloredGroups(list), coloredGroups(list));
  });
});
