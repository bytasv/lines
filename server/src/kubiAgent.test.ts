import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { KUBI_AGENT_NAME } from '@lines/shared';
import { KUBI_AGENT, KUBI_DRAWING_TOOLS, kubiDrawingRules, kubiHandoverNote, kubiRefusal } from './kubiAgent.ts';
import { CODEX_KUBI_INSTRUCTION, linesToolManifest } from './mcpWorkflowTools.ts';

/** The background helper a Claude session hands its work in Kubi to. */

describe('the Kubi helper', () => {
  test('runs in the background, on the model of the session', () => {
    assert.equal(KUBI_AGENT.background, true);
    assert.equal(KUBI_AGENT.model, undefined);
    assert.equal(KUBI_AGENT.tools, undefined, 'it inherits the tools, or it would have none of Lines\' own');
  });

  test('cannot ask, plan, or start agents of its own', () => {
    assert.deepEqual([...(KUBI_AGENT.disallowedTools ?? [])].sort(), ['Agent', 'AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'Task']);
  });

  test('is told only of tools that exist', () => {
    const offered = new Set(linesToolManifest({ kubi: true }).tools.map((t) => `mcp__lines__${t.name}`));
    const named: string[] = KUBI_AGENT.prompt.match(/mcp__lines__[a-z0-9_]+/g) ?? [];
    for (const tool of ['render_design', 'read_design', 'copy_island', 'delete_design', 'edit_3d']) assert.ok(named.includes(`mcp__lines__${tool}`), tool);
    for (const name of named) assert.ok(offered.has(name), name);
  });

  test('draws by the rules codex draws by', () => {
    // The parts after what each engine is told for itself.
    const shared = kubiDrawingRules({ write: '\u0000', drawing: '\u0000' }).split('\u0000');
    assert.equal(shared.length, 3);
    for (const part of shared) {
      assert.ok(KUBI_AGENT.prompt.includes(part), part.slice(0, 60));
      assert.ok(CODEX_KUBI_INSTRUCTION.includes(part), part.slice(0, 60));
    }
  });

  test('knows it is the helper, leaves app code alone unless syncing, and reports ids', () => {
    assert.match(KUBI_AGENT.prompt, new RegExp(`"${KUBI_AGENT_NAME}" are for the main agent. You are that agent`));
    assert.match(KUBI_AGENT.prompt, /App code is read-only for you unless the brief says it is a sync/);
    assert.match(KUBI_AGENT.prompt, /each frame or scene you made or changed by its name and id/);
  });

  test('what the main agent may not call are tools that exist, and looking is not among them', () => {
    const offered = new Set(linesToolManifest({ kubi: true }).tools.map((t) => t.name));
    for (const tool of KUBI_DRAWING_TOOLS) assert.ok(offered.has(tool), tool);
    for (const tool of ['read_design', 'read_plan', 'list_components']) assert.equal(KUBI_DRAWING_TOOLS.has(tool), false, tool);
  });

  test('the note and the refusal name the tool each engine starts a helper with, as the wish of the user', () => {
    for (const text of [kubiHandoverNote('claude'), kubiRefusal('claude')]) assert.match(text, /Agent with subagent_type "kubi-designer"/);
    for (const text of [kubiHandoverNote('gpt'), kubiRefusal('gpt')]) assert.match(text, /spawn_agent, task_name "kubi_designer_"/);
    assert.match(kubiHandoverNote('gpt'), /I want a background agent to do all of it[\s\S]*before you read or build anything/);
  });
});
