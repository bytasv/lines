import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { SessionMeta, SessionStatus } from '@lines/shared';
import {
  dragPosition,
  isSwipe,
  layerAside,
  layerOffset,
  layerShade,
  levelOf,
  positionAt,
  settleSwipe,
  swipeSpeed,
  swipeTravel,
  trackMove,
  viewOf,
  waitingCount,
  type Level,
  type Move,
} from '../../web/src/lib/phoneLayers.ts';

/** The phone shell's layers: where they stand, what a swipe does, and what the badges count. */

const WIDTH = 390;
/** A layer's left edge in px on a 390px phone. */
const left = (level: Level, position: number): number => {
  const { percent, px } = layerOffset(level, position);
  return Math.round((percent / 100) * WIDTH + px);
};

describe('the designs full screen, over the layers', () => {
  test('leave the page unzoomed under them: no layer swipes on a zoomed one', () => {
    // useLayerSwipe takes a drag on a zoomed page for a look around it, and the browser would zoom the
    // page wherever it is given a pinch. The viewer does its own (pictureZoom.ts).
    const css = readFileSync(new URL('../../web/src/components/DesignPreview.module.css', import.meta.url), 'utf8');
    const viewer = css.match(/\n\.viewer \{[^}]*\}/)?.[0] ?? '';
    assert.match(viewer, /touch-action: none;/);
    const others = [...css.matchAll(/touch-action:([^;]+);/g)].map((m) => m[1].trim());
    assert.ok(others.length > 1 && others.every((v) => v === 'none' || v === 'pan-x'), others.join());
  });
});

describe('views and layers', () => {
  test('the open sessions stand in for the session', () => {
    assert.deepEqual((['machines', 'sessions', 'session', 'open'] as const).map(levelOf), [0, 1, 2, 2]);
  });

  test('a level names its view, and anything past the ends the nearest one', () => {
    assert.deepEqual([-1, 0, 1, 2, 3].map(viewOf), ['machines', 'machines', 'sessions', 'session', 'session']);
  });
});

describe('where the layers stand', () => {
  test('the session in front covers the other two', () => {
    assert.deepEqual([left(0, 2), left(1, 2), left(2, 2)], [-36, -28, 0]);
  });

  test('the sessions in front leave the session a 56px edge', () => {
    assert.deepEqual([left(0, 1), left(1, 1), left(2, 1)], [-36, 0, WIDTH - 56]);
  });

  test('the machines in front leave both an edge', () => {
    assert.deepEqual([left(0, 0), left(1, 0), left(2, 0)], [0, WIDTH - 80, WIDTH - 24]);
  });

  test('halfway between two layers is halfway between their places', () => {
    assert.equal(left(2, 1.5), (WIDTH - 56) / 2);
    assert.equal(left(1, 0.5), (WIDTH - 80) / 2);
  });

  test('past the machines they go on moving; past the session nothing does', () => {
    assert.ok(left(1, -0.1) > left(1, 0));
    assert.equal(left(2, 2.3), 0);
  });

  test('a layer on its way tells the position back, for a swipe that catches it', () => {
    for (const [level, position] of [[2, 1.5], [2, 1], [1, 0.25], [1, 0], [2, 2]] as const) {
      const { percent, px } = layerOffset(level, position);
      assert.ok(Math.abs(positionAt(level, (percent / 100) * WIDTH + px, WIDTH) - position) < 1e-9);
    }
    // Pulled past the machines, or off the screen: as far as there is.
    assert.equal(positionAt(1, WIDTH, WIDTH), 0);
    assert.equal(positionAt(2, -5, WIDTH), 2);
  });

  test('a layer darkens as the next one covers it, and only then', () => {
    assert.deepEqual([0, 0.5, 1, 2].map((p) => layerShade(0, p)), [0, 0.225, 0.45, 0.45]);
    assert.deepEqual([0, 1, 1.5, 2].map((p) => layerShade(1, p)), [0, 0, 0.225, 0.45]);
  });

  test('aside runs from in front to fully moved over', () => {
    assert.deepEqual([2, 1.5, 1, 0].map((p) => layerAside(2, p)), [0, 0.5, 1, 1]);
    assert.equal(layerAside(0, 0), 0);
  });
});

describe('a swipe', () => {
  const travel = swipeTravel(WIDTH);

  test('is one after 8px, once it goes sideways more than up or down', () => {
    assert.equal(isSwipe(7, 3), false);
    assert.equal(isSwipe(9, 3), true);
    assert.equal(isSwipe(-9, 3), true);
    assert.equal(isSwipe(5, -12), false);
    // As much down as across is not one yet. A thumb that starts out crooked may still make it one.
    assert.equal(isSwipe(10, 10), false);
    assert.equal(isSwipe(30, 12), true);
  });

  test('its speed is that of its last moments, and none once it has come to rest', () => {
    const moves = ([[0, 0], [10, 100], [20, 200], [50, 216], [80, 232]] as const).reduce<Move[]>(
      (all, [x, t]) => trackMove(all, { x, t }),
      [],
    );
    // The slow start is forgotten: 60px in the last 40ms.
    assert.equal(swipeSpeed(moves, 240), 60 / 40);
    assert.equal(swipeSpeed(moves, 400), 0);
    assert.equal(swipeSpeed([{ x: 0, t: 0 }], 10), 0);
  });

  test('a flick heard of as a single move still has its speed', () => {
    assert.equal(swipeSpeed(trackMove([{ x: 0, t: 0 }], { x: -40, t: 20 }), 24), -40 / 24);
    // On a busy page that move may come late, long after the press.
    assert.equal(swipeSpeed(trackMove([{ x: 0, t: 0 }], { x: 70, t: 104 }), 110), 70 / 110);
  });

  test('a layer follows the finger one to one', () => {
    assert.equal(travel, WIDTH - 56);
    assert.equal(dragPosition({ from: 2, dx: travel, travel, max: 2 }), 1);
    assert.equal(dragPosition({ from: 1, dx: -travel / 2, travel, max: 2 }), 1.5);
  });

  test('past an end only a little of it is followed', () => {
    const over = (n: number) => Number(n.toFixed(4));
    assert.equal(over(dragPosition({ from: 0, dx: travel, travel, max: 2 })), -0.22);
    assert.equal(over(dragPosition({ from: 2, dx: -travel, travel, max: 2 })), 2.22);
    // No session to go forward to: the list is the end.
    assert.equal(over(dragPosition({ from: 1, dx: -travel, travel, max: 1 })), 1.22);
  });

  const settle = (from: number, dx: number, speed = 0, max = 2) => settleSwipe({ from, dx, speed, travel, max });

  test('let go at rest, it takes a good third of the way', () => {
    assert.equal(settle(2, 100), 2);
    assert.equal(settle(2, 200), 1);
    assert.equal(settle(1, -200), 2);
  });

  test('the speed it lifts with counts as more of the way', () => {
    // A flick, however short.
    assert.equal(settle(2, 30, 0.6), 1);
    assert.equal(settle(1, -30, -0.6), 2);
    assert.equal(settle(2, 30, 0.3), 2);
    // A short one that slows down before it lifts, as a thumb's does.
    assert.equal(settle(2, 110, 0.17), 1);
  });

  test('turned round, it goes back to where it started', () => {
    assert.equal(settle(2, 250, -0.6), 2);
    // A thumb that only draws back a little as it lifts has not turned.
    assert.equal(settle(2, 250, -0.1), 1);
  });

  test('one layer at most, and never past an end', () => {
    assert.equal(settle(2, travel * 1.8), 1);
    assert.equal(settle(0, 300, 1), 0);
    assert.equal(settle(2, -300, -1), 2);
    assert.equal(settle(1, -300, -1, 1), 1);
  });
});

describe('waitingCount', () => {
  const session = (id: string, status: SessionStatus, over: Partial<SessionMeta> = {}) =>
    ({ id, name: id, status, createdAt: 1, ...over }) as SessionMeta;
  const all = (...list: SessionMeta[]) => Object.fromEntries(list.map((s) => [s.id, s]));
  const waits = (id: string, over?: Partial<SessionMeta>) => session(id, 'waiting-permission', over);

  test('counts what needs the user, as the rows show it', () => {
    const sessions = all(waits('ask'), session('failed', 'error'), session('busy', 'running'), session('idle', 'idle'));
    assert.equal(waitingCount({ sessions }), 2);
  });

  test('leaves out archived, muted and shared sessions', () => {
    const sessions = all(waits('a'), waits('archived', { archived: true }), waits('muted', { groupId: 'g' }), waits('theirs'));
    const groups = [{ id: 'g', name: 'Parked', muted: true as const }];
    assert.equal(waitingCount({ sessions, groups, isShared: (id) => id === 'theirs' }), 1);
  });

  test('the back badge leaves out the open ones; the counter asks about the others that are open', () => {
    const sessions = all(waits('front'), waits('open'), waits('list'));
    const open = ['front', 'open'];
    assert.equal(waitingCount({ sessions, outside: open }), 1);
    assert.equal(waitingCount({ sessions, among: open, except: 'front' }), 1);
    assert.equal(waitingCount({ sessions, among: ['front'], except: 'front' }), 0);
  });
});
