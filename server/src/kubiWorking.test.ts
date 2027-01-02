import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { withReferences, type Annotation, type TranscriptEvent } from '@lines/shared';
import { kubiHelpers } from '../../web/src/lib/kubiPrep.ts';
import { kubiSelectionMention } from '../../web/src/lib/kubiSelection.ts';
import { kubiWorking } from '../../web/src/lib/kubiWorking.ts';

/** What the agent is working on in Kubi, as the Design pane reads it off the transcript (web/src/lib/kubiWorking.ts). */

const TASK = { id: 'bg1', type: 'local_agent' };

/** A transcript written call by call. `gpt`: the arguments as codex nests them. */
function script(gpt = false) {
  const events: TranscriptEvent[] = [];
  let n = 0;
  const ev = (kind: string, data: unknown) => void events.push({ seq: events.length + 1, ts: 1000 * (events.length + 1), kind, data } as TranscriptEvent);
  const use = (id: string, name: string, input: object, parent: string | null) =>
    ev('sdk', { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } });
  const s = {
    events,
    say: (text: string, more: object = {}) => ev('user', { text, ...more }),
    interject: (text: string, more: object = {}) => ev('interject', { text, ...more }),
    launch: (id = 't1') => {
      use(id, 'Agent', { subagent_type: 'kubi-designer', description: 'Draw', prompt: 'x' }, null);
      s.started(id);
    },
    started: (toolUseId: string) => ev('sdk', { type: 'system', subtype: 'task_started', task_id: TASK.id, task_type: 'local_agent', subagent_type: 'kubi-designer', tool_use_id: toolUseId }),
    /** A call, and its end unless it still runs. */
    call: (tool: string, args: object, { parent = 't1', end = 'ok' }: { parent?: string | null; end?: 'ok' | 'error' | 'running' } = {}) => {
      const id = `c${++n}`;
      use(id, `mcp__lines__${tool}`, gpt ? { server: 'lines', tool, arguments: args } : args, parent);
      if (end !== 'running') {
        ev('sdk', { type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: end === 'error', content: 'x' }] } });
      }
    },
    marks: (live = false, tasks = [TASK]) => kubiWorking(events, live, kubiHelpers(events, tasks)),
    /** In short: `change card`, `area in card`. */
    short: (live = false, tasks = [TASK]) => s.marks(live, tasks).map((m) => (m.kind === 'add' ? `area in ${m.in ?? m.drawing ?? 'canvas'}` : `${m.kind} ${m.nodeId}`)),
  };
  return s;
}

const selecting = (ids: string[], drawing?: string) =>
  kubiSelectionMention({ pageId: 'page-1', items: ids.map((id) => ({ id, name: `The "${id}"`, width: 10, height: 10, ...(drawing ? { kind: 'box', drawing } : {}) })) }).expansion;

const note = (over: Partial<Annotation>): Annotation => ({
  id: 'a1',
  kind: 'number',
  pageId: 'page-1',
  anchor: { space: 'frame', frame: 'frame1' },
  pts: [[200, 100]],
  layers: [{ id: 'card', name: 'Card', width: 10, height: 10 }],
  comment: 'A chart here',
  ...over,
});

for (const gpt of [false, true]) {
  describe(`what a helper works on, ${gpt ? 'GPT' : 'Claude'}`, () => {
    test('only what the user pointed at, until the agent has said what it will do', () => {
      const s = script(gpt);
      s.say(withReferences('make it wider', [selecting(['card'])]));
      s.launch();
      assert.deepEqual(s.short(), ['pointed card']);
      s.call('mark_work', { change: ['card'] });
      assert.deepEqual(s.short(), ['change card']);
      s.call('mark_work', { remove: ['#card'] });
      assert.deepEqual(s.short(), ['remove card'], 'the newest one wins');
    });

    test('never anything the user did not point at, nor a place the agent thought of', () => {
      const s = script(gpt);
      s.say(withReferences('add a tree', [selecting(['bed'], 'plan')]));
      s.launch();
      s.call('mark_work', { drawing: 'plan', change: ['house'], remove: ['fence'], add: [{ id: 'tree', at: [4, 0, 9], size: [8, 1, 12] }] });
      assert.deepEqual(s.short(), ['pointed bed']);
      const bare = script(gpt);
      bare.say('add a tree');
      bare.launch();
      bare.call('mark_work', { drawing: 'plan', change: ['house'], add: [{ at: [4, 0, 9] }] });
      assert.deepEqual(bare.short(), []);
    });

    test('a call that is refused says nothing', () => {
      const s = script(gpt);
      s.say(withReferences('x', [selecting(['a', 'b'])]));
      s.launch();
      s.call('mark_work', { change: ['a'] });
      s.call('mark_work', { change: 'b' }, { end: 'error' });
      assert.deepEqual(s.short(), ['change a', 'pointed b']);
    });

    test('a mark goes once its change has landed, not before and not when it failed', () => {
      const s = script(gpt);
      s.say(withReferences('x', [selecting(['card', 'island', 'old'])]), { annotations: [note({ layers: [], anchor: { space: 'frame', frame: 'list' } })] });
      s.launch();
      s.call('mark_work', { change: ['card', 'island'], remove: ['old'] });
      s.call('render_design', { name: 'Card', html: 'x', target: { mode: 'replace', nodeId: 'card' } }, { end: 'running' });
      s.call('delete_design', { nodeIds: ['old'] }, { end: 'error' });
      assert.deepEqual(s.short(), ['area in list', 'change card', 'change island', 'remove old']);
      s.call('render_design', { name: 'Card', html: 'x', target: { mode: 'replace', nodeId: 'card' } });
      s.call('set_island_props', { nodeId: 'island', story: 'On' });
      s.call('delete_design', { nodeIds: ['old'] });
      s.call('mark_work', {});
      assert.deepEqual(s.short(), ['area in list'], 'what is done does not come back with the next call');
      s.call('render_design', { name: 'Elsewhere', html: 'x' });
      assert.deepEqual(s.short(), ['area in list'], 'a new frame is not what was asked for there');
      s.call('render_design', { frames: [{ name: 'A', html: 'x' }, { name: 'B', html: 'x', target: { mode: 'append', nodeId: 'list' } }] });
      assert.deepEqual(s.short(), []);
    });

    test('in a drawing by its own ids: another drawing may have the same', () => {
      const s = script(gpt);
      s.say(withReferences('blue', [selecting(['w1', 'sofa'], 'plan')]), { annotations: [note({ layers: [], anchor: { space: 'drawing', drawing: 'plan' }, pts: [[1, 0, 2]] })] });
      s.launch();
      s.call('mark_work', { drawing: 'plan', change: ['w1'], remove: ['sofa'] });
      s.call('edit_3d', { nodeId: 'other', objects: [{ id: 'w1', kind: 'box' }], remove: ['sofa'] });
      assert.deepEqual(s.short(), ['area in plan', 'change w1', 'remove sofa']);
      s.call('edit_3d', { nodeId: 'plan', objects: [{ id: 'w1', color: 'blue' }] });
      assert.deepEqual(s.short(), ['area in plan', 'remove sofa']);
      s.call('edit_3d', { nodeId: 'plan', objects: [{ id: 'lamp', kind: 'box' }] });
      assert.deepEqual(s.short(), ['remove sofa']);
      s.call('delete_design', { nodeIds: ['sofa'] });
      assert.deepEqual(s.short(), []);
    });

    test('more work for the same helper is a new job, whose calls still come under the first launch', () => {
      const s = script(gpt);
      s.say(withReferences('x', [selecting(['card'])]));
      s.launch('t1');
      s.call('mark_work', { change: ['card', 'left-over'] });
      s.say(withReferences('now the button', [selecting(['button'])]));
      s.started('send1');
      assert.deepEqual(s.short(), ['pointed button'], 'nothing of the first job');
      s.call('mark_work', { change: ['button'] });
      assert.deepEqual(s.short(), ['change button']);
    });

    test('nothing once it is done, failed, stopped or gone', () => {
      const s = script(gpt);
      s.say(withReferences('x', [selecting(['card'])]));
      s.launch();
      s.call('mark_work', { change: ['card'] });
      assert.deepEqual(s.short(true, []), [], 'its calls are not the main agent\'s');
      assert.deepEqual(s.short(false, []), []);
    });
  });
}

describe('what the user pointed at', () => {
  const pointed = (fill: (s: ReturnType<typeof script>) => void) => {
    const s = script();
    fill(s);
    s.launch();
    return s.marks();
  };

  test('an interjection counts, as the last thing said', () => {
    const marks = pointed((s) => {
      s.say(withReferences('x', [selecting(['card'])]));
      s.interject(withReferences('no, this', [selecting(['button'])]));
    });
    assert.deepEqual(marks.map((m) => m.kind !== 'add' && m.nodeId), ['button']);
  });

  test('a message with nothing pointed at has no marks, whatever came before', () => {
    assert.deepEqual(pointed((s) => { s.say(withReferences('x', [selecting(['card'])])); s.say('and a footer'); }), []);
  });

  test('a workflow step: from what was typed, as its instructions follow', () => {
    const userText = withReferences('make it blue', [selecting(['card', 'inst~n2'])]);
    const marks = pointed((s) => s.say(`${userText}\n\nDo the work.\n\n- #no "instruction"`, { step: { index: 0, name: 'Implement', userText } }));
    assert.deepEqual(marks.map((m) => m.kind !== 'add' && m.nodeId), ['card', 'inst~n2']);
  });

  test('an annotation on a layer marks the layer, from the spot it stands on', () => {
    assert.deepEqual(pointed((s) => s.say('x', { annotations: [note({})] })), [
      { key: 'layer::card', kind: 'pointed', nodeId: 'card', spot: { at: [200, 100], frame: 'frame1' } },
    ]);
  });

  test('one on nothing but its frame marks the place, not the whole frame', () => {
    const [m] = pointed((s) => s.say('x', { annotations: [note({ kind: 'circle', pts: [[100, 100], [500, 300]], layers: [{ id: 'frame1', name: 'Page', width: 1, height: 1 }] })] }));
    assert.ok(m.kind === 'add');
    assert.deepEqual([m.in, m.at, m.size, m.page], ['frame1', [100, 100], [400, 200], 'page-1']);
    const [onDrawing] = pointed((s) => s.say('x', { annotations: [note({ anchor: { space: 'drawing', drawing: 'plan' }, pts: [[1, 0, 2]], layers: [] })] }));
    assert.ok(onDrawing.kind === 'add');
    assert.deepEqual([onDrawing.drawing, onDrawing.at, onDrawing.size], ['plan', [1, 0, 2], [0.6, 0.01, 0.6]]);
    const [round] = pointed((s) => s.say('x', { annotations: [note({ kind: 'circle', anchor: { space: 'drawing', drawing: 'plan' }, pts: [[1, 0, 2], [4, 0, 8]], layers: [] })] }));
    assert.ok(round.kind === 'add');
    assert.deepEqual([round.at, round.size], [[2.5, 0, 5], [3, 0.01, 6]], 'as large as it was drawn');
  });

  test('the spot stays when the agent says it will change that layer, and the mark is the same one', () => {
    const s = script();
    s.say('x', { annotations: [note({})] });
    s.launch();
    const before = s.marks()[0];
    s.call('mark_work', { change: ['card'] });
    assert.deepEqual(s.marks(), [{ ...before, kind: 'change' }]);
  });
});

describe('an agent that draws in the main thread (a codex with no helpers)', () => {
  test('its turn counts once it has called mark_work, and ends with the turn', () => {
    const s = script(true);
    s.say(withReferences('x', [selecting(['card'])]));
    assert.deepEqual(s.short(true, []), []);
    s.call('mark_work', { change: ['card'] }, { parent: null });
    assert.deepEqual(s.short(true, []), ['change card']);
    assert.deepEqual(s.short(false, []), []);
    s.say('next');
    assert.deepEqual(s.short(true, []), []);
  });
});
