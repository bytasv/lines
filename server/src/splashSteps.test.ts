import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  fillEdge,
  nextMove,
  segmentEnd,
  stepsFor,
  turnsBack,
  type LineState,
  type Shape,
  type Want,
} from '../../web/src/lib/splashSteps.ts';

const LAST_THREE = ['connect', 'load', 'open'];

describe('stepsFor', () => {
  test('a hosted start shows all five', () => {
    assert.deepEqual(stepsFor('signin'), { steps: ['signin', 'machines', ...LAST_THREE], at: 0 });
    // The splash was skipped at boot and came back: signing in is behind it.
    assert.deepEqual(stepsFor('machines'), { steps: ['signin', 'machines', ...LAST_THREE], at: 1 });
  });

  test('a start past the machine list shows the last three', () => {
    assert.deepEqual(stepsFor('connect'), { steps: LAST_THREE, at: 0 });
    // After enrolment the socket is already open, so loading comes before connecting.
    assert.deepEqual(stepsFor('load'), { steps: LAST_THREE, at: 1 });
    assert.deepEqual(stepsFor('open'), { steps: LAST_THREE, at: 2 });
  });
});

describe('the segments, in the widths of loader.css', () => {
  const css = readFileSync(new URL('../../web/src/loader.css', import.meta.url), 'utf8');
  const block = (selector: string) => {
    const start = css.indexOf(`\n${selector} {`);
    assert.notEqual(start, -1, `${selector} is in loader.css`);
    return css.slice(start, css.indexOf('}', start));
  };
  const read = (rules: string, name: string) => {
    const found = rules.match(new RegExp(`--line-${name}: ([\\d.]+)px`));
    return found ? Number(found[1]) : null;
  };
  const base = block('.lines-splash-steps');
  const three = block(".lines-splash-steps[data-steps='3']");

  for (const [count, own] of [[5, base], [3, three]] as const) {
    const px = (name: string) => read(own, name) ?? read(base, name)!;
    const shape: Shape = { length: px('length'), gap: px('gap'), narrow: px('narrow'), wide: px('wide') };

    test(`${count} segments and their gaps fill the line, whichever is the wide one`, () => {
      assert.equal(shape.wide + (count - 1) * (shape.narrow + shape.gap), shape.length);
      for (let focus = 0; focus < count; focus++) {
        assert.equal(segmentEnd(shape, focus, count - 1), shape.length);
        for (let i = 1; i < count; i++) {
          const width = segmentEnd(shape, focus, i) - segmentEnd(shape, focus, i - 1) - shape.gap;
          assert.equal(width, i === focus ? shape.wide : shape.narrow);
        }
      }
    });

    test(`${count} segments: a fill ends inside a gap, or with the line`, () => {
      assert.equal(fillEdge(shape, count, 0, -1), 0);
      assert.equal(fillEdge(shape, count, 0, 0), shape.wide + shape.gap / 2);
      assert.equal(fillEdge(shape, count, 0, count - 1), shape.length);
    });
  }
});

describe('nextMove', () => {
  const on = (step: number): LineState => ({ focus: step, filled: step, stuck: false });
  const want = (at: number, stuck = false): Want => ({ at, stuck });
  /** Every move until the line is where the app is. */
  const moves = (line: LineState, to: Want) => {
    const kinds: string[] = [];
    for (let move = nextMove(line, to); move; move = nextMove(line, to)) {
      kinds.push(move.kind);
      line = move.line;
      assert.ok(kinds.length < 10, 'the line gets there');
    }
    assert.deepEqual(line, { focus: to.at, filled: to.at, stuck: to.stuck });
    return kinds;
  };

  test('nothing to do where the app is', () => {
    assert.equal(nextMove(on(2), want(2)), null);
  });

  test('a step fills before the next one opens', () => {
    const fill = nextMove(on(0), want(1));
    assert.deepEqual(fill, { kind: 'fill', line: { focus: 0, filled: 1, stuck: false } });
    assert.deepEqual(nextMove(fill!.line, want(1)), { kind: 'go', line: on(1) });
  });

  test('steps that end in the meantime become one move', () => {
    assert.deepEqual(moves(on(0), want(4)), ['fill', 'go']);
    const filling = nextMove(on(0), want(1))!.line;
    assert.deepEqual(moves(filling, want(3)), ['go']);
  });

  test('going back does not fill', () => {
    assert.deepEqual(moves(on(3), want(2)), ['go']);
    assert.deepEqual(moves({ focus: 3, filled: 4, stuck: false }, want(1)), ['go']);
  });

  test('offline and back', () => {
    assert.deepEqual(moves(on(2), want(2, true)), ['stick']);
    const stuck = { ...on(2), stuck: true };
    assert.deepEqual(moves(stuck, want(2)), ['unstick']);
    assert.deepEqual(moves(stuck, want(3)), ['fill', 'go']);
    assert.deepEqual(moves(on(3), want(2, true)), ['go', 'stick']);
  });

  test('offline during a fill turns the fill back', () => {
    const filling = nextMove(on(2), want(3))!.line;
    assert.ok(turnsBack(filling, want(2, true)));
    assert.ok(turnsBack(filling, want(1)));
    assert.ok(!turnsBack(filling, want(4)));
    assert.ok(!turnsBack(on(3), want(2)));
    assert.deepEqual(moves(filling, want(2, true)), ['unfill', 'stick']);
  });
});
