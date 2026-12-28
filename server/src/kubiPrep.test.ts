import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { kubiPrep } from '../../web/src/lib/kubiPrep.ts';
import type { ToolBlock, TranscriptItem } from '../../web/src/lib/transcript.ts';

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
