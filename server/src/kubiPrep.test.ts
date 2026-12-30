import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TranscriptEvent } from '@lines/shared';
import { kubiHelpers, kubiPrep, NO_HELPERS, prepStart } from '../../web/src/lib/kubiPrep.ts';
import { buildTranscript, type ToolBlock, type TranscriptItem } from '../../web/src/lib/transcript.ts';

/**
 * Whether the agent is still getting a Kubi design ready (web/src/lib/kubiPrep.ts),
 * which keeps the Design pane's splash over an unfinished canvas.
 */

const user: TranscriptItem = { kind: 'user', key: 'u1', text: 'continue designing', source: 'user', ts: 1 } as TranscriptItem;

function say(key: string, text: string): TranscriptItem {
  return { kind: 'assistant', key, blocks: [{ type: 'text', text }] } as TranscriptItem;
}

function tool(id: string, name: string, input: Record<string, unknown>, extra: Partial<ToolBlock> = {}): ToolBlock {
  return { type: 'tool', id, name, input, result: 'ok', ...extra };
}

function group(...tools: ToolBlock[]): TranscriptItem {
  return { kind: 'tool-group', key: `g${tools[0].id}`, tools };
}

const list = (id: string, extra: Partial<ToolBlock> = {}) => tool(id, 'mcp__lines__list_components', {}, extra);
const brief = tool('r1', 'mcp__lines__render_design', { name: 'Brief', html: '<div><h1>Generation form</h1></div>' });
const islands = tool('r2', 'mcp__lines__render_design', {
  name: 'Current',
  html: '<div><kubi-component name="GenerationForm" story="Default"></kubi-component></div>',
});

describe('kubiPrep', () => {
  test('a turn that never works in Kubi prepares nothing', () => {
    const items = [user, say('a1', 'Reading the form first.'), group(tool('t1', 'Read', { file_path: '/repo/src/Form.tsx' }))];
    assert.equal(kubiPrep(items, true).preparing, false);
  });

  test('listing the islands with no setup yet is the setup stage', () => {
    const items = [user, group(list('l1', { isError: true, result: 'This repo has no Kubi setup yet' }))];
    const prep = kubiPrep(items, true);
    assert.equal(prep.preparing, true);
    assert.equal(prep.stage, 'setup');
    assert.equal(prep.drawn, false);
    assert.equal(prep.startedAt, 1, 'the turn began at its user row');
  });

  test('a brief frame is not a design: still preparing', () => {
    const items = [user, group(list('l1', { isError: true })), group(brief)];
    assert.equal(kubiPrep(items, true).preparing, true);
  });

  test('a codex patch into .kubi counts as setup; one elsewhere does not', () => {
    const patch = (file: string) => [user, group(tool('p1', 'ApplyPatch', { changes: [{ path: file, kind: { type: 'add' }, diff: '' }] }))];
    assert.equal(kubiPrep(patch('/repo/.kubi/components/Card.kubi.tsx'), true).wroteSetup, true);
    assert.equal(kubiPrep(patch('/repo/src/Card.tsx'), true).preparing, false);
  });

  test('writing .kubi setup moves to build, a listed catalogue to render', () => {
    const wrote = [
      user,
      group(list('l1', { isError: true })),
      group(tool('w1', 'Write', { file_path: '/repo/.kubi/components/GenerationForm.kubi.tsx', content: 'x' })),
    ];
    assert.equal(kubiPrep(wrote, true).stage, 'build');
    assert.equal(kubiPrep(wrote, true).wroteSetup, true);
    const listed = [...wrote, group(list('l2'))];
    assert.equal(kubiPrep(listed, true).stage, 'render');
  });

  test('a list still running has not listed anything yet', () => {
    const items = [user, group(tool('w1', 'Write', { file_path: '/repo/.kubi/kubi.config.tsx' })), group(list('l1', { result: undefined }))];
    assert.equal(kubiPrep(items, true).stage, 'build');
  });

  test('a first frame with islands does not end it: the agent goes on drawing', () => {
    const items = [user, group(list('l1')), group(islands), group(list('l2', { input: { wait: true } }))];
    const prep = kubiPrep(items, true);
    assert.equal(prep.preparing, true);
    assert.equal(prep.drawn, true);
    assert.equal(prep.stage, 'render');
  });

  test('asking the user hands the design over: a question or a plan', () => {
    const base = [user, group(list('l1')), group(islands)];
    for (const name of ['AskUserQuestion', 'ExitPlanMode']) {
      const asked = [...base, group(tool('q1', name, {}, { result: undefined }))];
      assert.equal(kubiPrep(asked, true).preparing, false, name);
    }
  });

  test('a question before any Kubi work is not a handover (the "design first?" one)', () => {
    const items = [
      user,
      group(tool('q0', 'AskUserQuestion', { questions: [] }, { result: 'The user answered: Design it in Kubi first' })),
      group(list('l1')),
    ];
    assert.equal(kubiPrep(items, true).preparing, true);
  });

  test('the turn ending hands it over too', () => {
    const items = [user, group(list('l1')), group(islands)];
    const prep = kubiPrep(items, false);
    assert.equal(prep.preparing, false);
    assert.equal(prep.drawn, true);
  });

  test('a failed island render has drawn nothing', () => {
    const items = [user, group(list('l1')), group({ ...islands, isError: true, result: 'Kubi did not answer' })];
    assert.equal(kubiPrep(items, true).drawn, false);
  });

  test('reading or deleting alone is not preparing a design', () => {
    const items = [user, group(tool('d1', 'mcp__lines__read_design', {})), group(tool('d2', 'mcp__lines__delete_design', { nodeIds: ['a'] }))];
    assert.equal(kubiPrep(items, true).preparing, false);
  });

  test('building in 3D is not one either: each scene shows as it lands', () => {
    assert.equal(kubiPrep([user, group(tool('s1', 'mcp__lines__edit_3d', { name: 'Bench' }))], true).preparing, false);
  });

  test('a finished turn prepares nothing', () => {
    assert.equal(kubiPrep([user, group(list('l1', { isError: true }))], false).preparing, false);
  });

  test("the status is the agent's running task", () => {
    const items = [
      user,
      group(
        tool('k1', 'TaskCreate', { subject: 'Define form islands', activeForm: 'Defining form islands' }, { result: 'Task #1 created successfully: Define form islands' }),
        tool('k2', 'TaskCreate', { subject: 'Render current-state frames', activeForm: 'Rendering current-state frames' }, { result: 'Task #2 created successfully: Render current-state frames' }),
      ),
      group(tool('k3', 'TaskUpdate', { taskId: '1', status: 'in_progress' }, { result: 'Updated task #1 status' })),
      group(tool('w1', 'Write', { file_path: '/repo/.kubi/components/Form.kubi.tsx' })),
    ];
    assert.equal(kubiPrep(items, true).doing, 'Defining form islands');
  });
});

describe('kubiPrep with the background helper', () => {
  const running = new Set(['bg1']);
  const job = (children: TranscriptItem[], extra: Partial<ToolBlock> = {}) =>
    group(
      tool('a1', 'Agent', { subagent_type: 'kubi-designer', description: 'Draw two directions' }, {
        result: 'Async agent launched successfully',
        background: { taskId: 'bg1', status: 'running' },
        children,
        ...extra,
      }),
    );

  test("a subagent's calls count, in the foreground too", () => {
    const items = [user, group(tool('a0', 'Agent', { subagent_type: 'general-purpose' }, { result: undefined, children: [group(list('l1')), group(islands)] }))];
    const prep = kubiPrep(items, true);
    assert.equal(prep.preparing, true);
    assert.equal(prep.drawn, true);
  });

  test('it holds after the main turn ended, and says what the helper does', () => {
    const items = [user, job([group(list('l1')), say('c1', 'Drawing the two directions now.'), group({ ...islands, result: undefined })]), say('m1', 'Drawing it in the background.')];
    const prep = kubiPrep(items, false, running);
    assert.equal(prep.preparing, true);
    assert.equal(prep.stage, 'render');
    assert.match(prep.doing ?? '', /two directions/);
    assert.equal(kubiPrep(items, false).preparing, false, 'and not once the helper is gone');
  });

  test('a new prompt, and a question in it, do not end it', () => {
    const next = { ...user, key: 'u2', ts: 9 } as TranscriptItem;
    const items = [user, job([group(list('l1'))]), next, group(tool('q1', 'AskUserQuestion', {}, { result: undefined }))];
    const prep = kubiPrep(items, true, running);
    assert.equal(prep.preparing, true);
    assert.equal(prep.startedAt, 1, 'still the preparation of the first prompt');
    assert.equal(prep.doing !== null, true);
  });

  test('the helper finishing hands the design over, before the main agent has replied', () => {
    const items = [user, job([group(list('l1')), group(islands)], { background: { taskId: 'bg1', status: 'completed' } }), say('m1', 'Two directions are up.')];
    const prep = kubiPrep(items, true);
    assert.equal(prep.preparing, false);
    assert.equal(prep.drawn, true);
  });

  test('a helper that only builds in 3D prepares no design', () => {
    assert.equal(kubiPrep([user, job([group(tool('s1', 'mcp__lines__edit_3d', { name: 'Bench' }))])], false, running).preparing, false);
  });

  test('its turn is found in the events, through later prompts', () => {
    let seq = 0;
    const ev = (kind: string, data: unknown) => ({ seq: ++seq, ts: 1000 * seq, kind, data }) as TranscriptEvent;
    const call = (id: string, name: string, input: object, parent: string | null = null) =>
      ev('sdk', { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } });
    const events = [
      ev('user', { text: 'Hello' }),
      ev('user', { text: 'Draw it' }),
      call('t1', 'Agent', { subagent_type: 'kubi-designer', description: 'Draw', prompt: 'x' }),
      ev('sdk', { type: 'system', subtype: 'task_started', task_id: 'bg1', task_type: 'local_agent', tool_use_id: 't1' }),
      ev('user', { text: 'Meanwhile' }),
      call('t2', 'mcp__lines__list_components', {}, 't1'),
    ];
    const helpers = kubiHelpers(events, [{ id: 'bg1', type: 'local_agent' }]);
    assert.deepEqual(helpers, { ids: running, since: 3 });
    assert.equal(prepStart(events, helpers), 1);
    assert.equal(prepStart(events, NO_HELPERS), 4, 'without one, the last prompt');
    const { items } = buildTranscript(events.slice(1));
    assert.equal(kubiPrep(items, false, helpers.ids).preparing, true);
    // Any other background task is not the helper.
    assert.equal(kubiHelpers(events.map((e) => (e.seq === 3 ? call('t1', 'Agent', { subagent_type: 'Explore' }) : e)), [{ id: 'bg1', type: 'local_agent' }]).ids.size, 0);
  });
});
