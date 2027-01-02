import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { toolFields, toolSummary } from '../../web/src/lib/toolFields.ts';
import type { TranscriptEvent } from '@lines/shared';
import {
  actionCount,
  buildTranscript,
  foldAgentTurns,
  groupDiffTotals,
  groupSummary,
  turnToolStats,
  type ToolBlock,
  type TranscriptItem,
} from '../../web/src/lib/transcript.ts';
import { movedTo, narrationLabel, taskCarries, turnSteps, type TurnStep } from '../../web/src/lib/turnSteps.ts';

/**
 * The Compact-level turn checklist's step inference (web/src/lib/turnSteps.ts),
 * tested from the server's runner because that is the only test runner this repo has.
 */

function say(key: string, text: string): TranscriptItem {
  return { kind: 'assistant', key, blocks: [{ type: 'text', text }] } as TranscriptItem;
}

function think(key: string): TranscriptItem {
  return { kind: 'assistant', key, blocks: [{ type: 'thinking', text: 'hmm' }] } as TranscriptItem;
}

function tool(id: string, name: string, input: Record<string, unknown>, extra: Partial<ToolBlock> = {}): ToolBlock {
  return { type: 'tool', id, name, input, result: 'ok', ...extra };
}

function group(...tools: ToolBlock[]): TranscriptItem {
  return { kind: 'tool-group', key: `g${tools[0].id}`, tools };
}

function result(key: string, isError: boolean): TranscriptItem {
  return { kind: 'result', key, isError, stopped: false, recovering: false } as TranscriptItem;
}

/** An attempt the bridge re-sent the turn after. */
function lost(key: string, costUsd?: number): TranscriptItem {
  return { kind: 'result', key, isError: false, stopped: false, recovering: true, costUsd } as TranscriptItem;
}

function steps(items: TranscriptItem[], live = false): TurnStep[] {
  return turnSteps(items, live).filter((e): e is TurnStep => e.kind === 'step');
}

describe('turnSteps', () => {
  test('narration and the tools after it are one step', () => {
    const items = [
      say('a1', 'Let me read the config loader to see how defaults merge.'),
      group(tool('t1', 'Read', { file_path: '/x/config.ts' }), tool('t2', 'Grep', { pattern: 'merge' })),
    ];
    const out = steps(items);
    assert.equal(out.length, 1);
    assert.equal(out[0].label, 'Read the config loader to see how defaults merge');
    assert.equal(out[0].items.length, 2);
    assert.equal(out[0].tools.length, 2);
    assert.equal(out[0].status, 'done');
  });

  test('tools with no narration before them get a label from the tool summary', () => {
    const out = steps([group(tool('t1', 'Bash', { command: 'npm test' }))]);
    assert.equal(out.length, 1);
    assert.equal(out[0].label, 'Run npm test');
  });

  test('silent tool calls are a step each; narration absorbs the calls after it', () => {
    const out = steps([
      group(tool('t1', 'Read', { file_path: '/a' })),
      think('a2'),
      group(tool('t3', 'Grep', { pattern: 'x' })),
      say('a4', 'Now check the build script for the flag.'),
      group(tool('t5', 'Read', { file_path: '/b' })),
      group(tool('t6', 'Bash', { command: 'npm run build' })),
    ]);
    assert.deepEqual(
      out.map((s) => s.key),
      ['gt1', 'a2', 'a4'],
    );
    assert.equal(out[1].label, 'Search for x');
    assert.equal(out[2].tools.length, 2);
  });

  test('a merged silent group splits into runs of the same tool; a narrated one stays whole', () => {
    const silent = steps([
      group(
        tool('t1', 'Read', { file_path: '/a' }),
        tool('t2', 'Read', { file_path: '/b' }),
        tool('t3', 'Grep', { pattern: 'x' }),
        tool('t4', 'Bash', { command: 'ls' }),
      ),
    ]);
    assert.deepEqual(
      silent.map((s) => [s.key, s.tools.length]),
      [
        ['gt1', 2],
        ['gt3', 1],
        ['gt4', 1],
      ],
    );
    // A rebuild over the same tool blocks hands back the same sub-group objects.
    const blocks = [tool('t1', 'Read', {}), tool('t2', 'Grep', {})];
    const first = steps([group(...blocks)]);
    const second = steps([group(...blocks)]);
    assert.equal(first[0].items[0], second[0].items[0]);
    assert.equal(first[1].items[0], second[1].items[0]);

    const narrated = steps([
      say('a0', 'Read both config files and search them.'),
      group(tool('t1', 'Read', { file_path: '/a' }), tool('t3', 'Grep', { pattern: 'x' })),
    ]);
    assert.equal(narrated.length, 1);
    assert.equal(narrated[0].tools.length, 2);
  });

  test('thin narration loses to the tool summary', () => {
    const out = steps([say('a1', 'Now let me check.'), group(tool('t1', 'Read', { file_path: '/x/a.ts' }))]);
    assert.equal(out[0].label, 'Read a.ts');
  });

  test('a call with a description is labelled by it; file and search tools read as phrases', () => {
    const out = steps([
      group(tool('t1', 'Bash', { command: 'git ls-files | wc -l', description: 'count tracked files' })),
      think('a2'),
      group(tool('t3', 'Grep', { pattern: 'turnSteps' })),
      think('a4'),
      group(tool('t5', 'Edit', { file_path: '/repo/web/src/index.css', old_string: 'a', new_string: 'b' })),
    ]);
    assert.deepEqual(
      out.map((s) => s.label),
      ['Count tracked files', 'Search for turnSteps', 'Edit index.css'],
    );
  });

  test('a subagent spawn is labelled by its description', () => {
    const out = steps([
      think('a1'),
      group(tool('t1', 'Agent', { description: 'Survey the auth code', prompt: 'Look at…' })),
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].label, 'Survey the auth code');
  });

  test('tool errors stay on the action while the step follows turn progress', () => {
    const failed = tool('t1', 'Bash', { command: 'x' }, { isError: true });
    const retry = tool('t2', 'Bash', { command: 'y' });
    for (const actions of [group(failed), group(failed, retry)]) {
      const items = [say('a1', 'Run the unit tests for the server.'), actions];
      assert.equal(steps(items, true)[0].status, 'active');
      const [settled] = steps(items, false);
      assert.equal(settled.status, 'done');
      assert.equal(settled.tools[0].isError, true);
    }
  });

  test('the last step of a live turn is active; not live, it is done', () => {
    const items = [
      say('a1', 'Read the config loader first.'),
      group(tool('t1', 'Read', { file_path: '/a' })),
      say('a2', 'Then update the default values.'),
      group(tool('t2', 'Edit', { file_path: '/a', old_string: 'a', new_string: 'b' }, { result: undefined })),
    ];
    assert.deepEqual(
      steps(items, true).map((s) => s.status),
      ['done', 'active'],
    );
    assert.deepEqual(
      steps(items, false).map((s) => s.status),
      ['done', 'done'],
    );
  });

  test('a pending permission and a failed result are passthrough, not swallowed', () => {
    const permission = {
      kind: 'permission',
      key: 'p5',
      data: { toolName: 'Bash' },
    } as unknown as TranscriptItem;
    const failed = result('r9', true);
    const out = turnSteps(
      [say('a1', 'Run the migration script now.'), group(tool('t1', 'Bash', { command: 'x' })), permission, failed],
      false,
    );
    assert.deepEqual(
      out.map((e) => e.kind),
      ['step', 'passthrough', 'passthrough'],
    );
    const step = out[0] as TurnStep;
    assert.ok(!step.items.includes(permission));
    assert.ok(!step.items.includes(failed));
  });

  test('a successful result gets no entry at all', () => {
    const out = turnSteps([say('a1', 'Run the migration script now.'), result('r2', false)], false);
    assert.deepEqual(
      out.map((e) => e.kind),
      ['step'],
    );
    assert.equal((out[0] as TurnStep).items.length, 1);
  });

  test('a permission the user answered stays out where they answered it', () => {
    for (const data of [{ toolName: 'Bash' }, { toolName: 'Bash', resolvedBy: 'user' }, { toolName: 'Bash', resolvedBy: 'plan-reply' }]) {
      const permission = { kind: 'permission', key: 'p5', data, resolution: 'deny' } as unknown as TranscriptItem;
      const out = turnSteps([say('a1', 'Run the migration script now.'), permission], false);
      assert.deepEqual(
        out.map((e) => e.kind),
        ['step', 'passthrough'],
        JSON.stringify(data),
      );
    }
    const expired = { kind: 'permission', key: 'p6', data: { toolName: 'Bash' }, resolution: 'expired' } as unknown as TranscriptItem;
    assert.equal(turnSteps([say('a1', 'Run the migration script now.'), expired], false).at(-1)?.kind, 'passthrough');
  });

  test('a permission an automatic path decided stays inside its step', () => {
    for (const data of [
      { toolName: 'Bash', auto: true },
      { toolName: 'Bash', resolvedBy: 'plan-readonly' },
      { toolName: 'Bash', resolvedBy: 'ai-judge' },
    ]) {
      const permission = { kind: 'permission', key: 'p5', data, resolution: 'deny' } as unknown as TranscriptItem;
      const out = turnSteps([say('a1', 'Run the migration script now.'), permission], false);
      assert.equal(out.length, 1, JSON.stringify(data));
      assert.equal(out[0].kind, 'step');
    }
  });

  test('step keys are stable when items are appended', () => {
    const items = [say('a1', 'Read the config loader first.'), group(tool('t1', 'Read', { file_path: '/a' }))];
    const before = steps(items, true).map((s) => s.key);
    const after = steps(
      [...items, group(tool('t2', 'Read', { file_path: '/b' })), say('a3', 'Then update the defaults here.')],
      true,
    ).map((s) => s.key);
    assert.deepEqual(before, ['a1']);
    assert.deepEqual(after, ['a1', 'a3']);
  });
});

describe('labels of shell calls', () => {
  const label = (command: string) => steps([group(tool('t1', 'Bash', { command }))])[0].label;
  const check = (cases: Record<string, string>) => {
    for (const [command, want] of Object.entries(cases)) assert.equal(label(command), want, command);
  };

  test('codex commands read without their shell wrapper', () => {
    check({
      [`/bin/zsh -lc "rg -n 'const REPLY|const SHIP' a/demo.ts; ls -la a/"`]: 'Search for const REPLY|const SHIP',
      [`/bin/zsh -lc "sed -n '1,9p' a/b.ts; cat c.ts"`]: 'Read b.ts',
      [`/bin/zsh -lc "ls -la .kubi/proposals/landing/; ls .kubi"`]: 'List landing',
      [`/bin/zsh -lc 'git status --short'`]: 'Run git status --short',
      '/bin/zsh -lc pwd': 'Run pwd',
    });
  });

  test('a search is named by its pattern, wherever the flags put it', () => {
    check({
      'rg -n -C 4 "foo bar" src': 'Search for foo bar',
      "rg -g '*.ts' -trust foo src": 'Search for foo',
      "rg -n 'foo:' -A23 src/store.ts": 'Search for foo:',
      "rg -n -- '--input-height|textarea' a.css": 'Search for --input-height|textarea',
      'grep -rnE -A 3 "a|b" src': 'Search for a|b',
      'grep -rn --include="*.ts" -e foo src': 'Search for foo',
      'egrep -c foo a.ts': 'Search for foo',
      // Lists files: there is no pattern, and the glob is not one.
      "rg --files -g 'AGENTS.md' web": "Run rg --files -g 'AGENTS.md' web",
    });
  });

  test('reading, writing and listing files', () => {
    check({
      'cat -n package.json web/package.json': 'Read package.json (+1 more)',
      'cat a/index.tsx | tail -75': 'Read index.tsx',
      'head -n 20 a/b.ts': 'Read b.ts',
      'tail -5 /tmp/build.log 2>/dev/null': 'Read build.log',
      "sed -n -e '1,5p' -e '9p' a/b.ts": 'Read b.ts',
      "sed -i '' 's/a/b/' a/b.ts": "Run sed -i '' 's/a/b/' a/b.ts",
      [`cat > /tmp/check.mjs <<'JS'\nimport fs from 'fs';\nJS\nnode /tmp/check.mjs`]: 'Write check.mjs',
      ls: 'List files',
      'ls -la web server': 'List web (+1 more)',
    });
  });

  test('a leading cd is skipped; anything else reads as a run, on one capped line', () => {
    check({
      'cd /repo && npm test': 'Run npm test',
      'cd /repo; rg foo': 'Search for foo',
      'cd /repo': 'Run cd /repo',
      "python3 - <<'PY'\nprint(1)\nPY": 'Run python3',
      "node -e 'const a = 1;\nconsole.log(a);'": "Run node -e 'const a = 1; …",
      'npm test > out.log 2>&1 && echo done': 'Run npm test > out.log 2>&1',
    });
    const long = label(`node ${'x'.repeat(200)}`);
    assert.ok(long.length === 80 && long.endsWith('…'));
  });
});

describe('codex patches and pictures', () => {
  const change = (path: string, type: string, diff = '') => ({ path, kind: { type }, diff });
  const patch = (...changes: unknown[]) => tool('p1', 'ApplyPatch', { changes });
  const label = (t: ToolBlock) => steps([group(t)])[0].label;
  const UPDATE = '@@ -1,3 +1,4 @@\n a\n-b\n---c\n+B\n+C\n+\n';

  test('a patch is named by what it does to its files', () => {
    assert.equal(label(patch(change('/r/a/demo.ts', 'update'))), 'Edit demo.ts');
    assert.equal(label(patch(change('/r/index.tsx', 'update'), change('/r/New.tsx', 'add'))), 'Edit index.tsx (+1 more)');
    assert.equal(label(patch(change('/r/A.tsx', 'add'), change('/r/a.css', 'add'))), 'Write A.tsx (+1 more)');
    assert.equal(label(patch(change('/r/old.ts', 'delete'))), 'Delete old.ts');
    assert.equal(label(patch()), 'Edit');
    assert.equal(label(tool('v1', 'ViewImage', { file_path: '/r/shots/hero.png' })), 'View hero.png');
  });

  test('its card names the files, then shows each one with its diff', () => {
    const t = patch(change('/r/index.tsx', 'update', UPDATE), change('/r/New.tsx', 'add', 'x\n'));
    assert.equal(toolSummary(t), 'index.tsx, New.tsx');
    assert.deepEqual(toolFields(t), [
      { key: 'changes.0', label: '/r/index.tsx', value: UPDATE, kind: 'code' },
      { key: 'changes.1', label: '/r/New.tsx', value: 'x\n', kind: 'code' },
    ]);
    // A list that is not a codex patch, or not one we can read, still shows.
    assert.equal(toolFields(tool('m1', 'mcp__x__y', { changes: [1] }))[0].kind, 'json');
    assert.equal(toolFields(patch(null, 1))[0].kind, 'json');
  });

  test('a command card shows the script, not the shell around it', () => {
    const t = tool('b1', 'Bash', { command: `/bin/zsh -lc "rg -n 'a' b.ts"` });
    assert.equal(toolSummary(t), "rg -n 'a' b.ts");
    assert.equal(toolFields(t)[0].value, "rg -n 'a' b.ts");
  });

  test('its lines count toward the totals', () => {
    assert.deepEqual(groupDiffTotals([patch(change('/r/a.ts', 'update', UPDATE))]), { added: 3, removed: 2 });
    assert.deepEqual(
      groupDiffTotals([
        patch(change('/r/new.ts', 'add', 'a\n\nb'), change('/r/old.ts', 'delete', 'a\nb\n'), change('/r/empty.ts', 'add')),
        tool('e1', 'Edit', { file_path: '/r/b.ts', old_string: 'x', new_string: 'y' }),
      ]),
      { added: 4, removed: 3 },
    );
    assert.equal(groupDiffTotals([tool('b1', 'Bash', { command: 'ls' })]), null);
  });

  test('the breakdown calls them Edit and View image', () => {
    const tools = [
      patch(change('/r/a.ts', 'update')),
      tool('e1', 'Edit', { file_path: '/r/b.ts' }),
      tool('v1', 'ViewImage', { file_path: '/r/a.png' }),
    ];
    assert.equal(groupSummary(tools), '3 actions · Edit ×2, View image ×1');
  });
});

describe('turnSteps with MCP calls', () => {
  test('a silent MCP call reads by provider and tool, with its server for the logo', () => {
    const out = steps([group(tool('t1', 'mcp__linear__create_issue', {}))]);
    assert.equal(out.length, 1);
    assert.equal(out[0].label, 'Linear · Create issue');
    assert.equal(out[0].mcpServer, 'linear');
  });

  test('the MCP call input summary follows the title', () => {
    const out = steps([group(tool('t1', 'mcp__vercel__get_runtime_logs', { query: 'timeout' }))]);
    assert.match(out[0].label, /^Vercel · Get runtime logs/);
    assert.equal(out[0].mcpServer, 'vercel');
  });

  test('a codex MCP call reads by its arguments, not by the server and tool its name already has', () => {
    const call = (args: unknown) =>
      steps([group(tool('t1', 'mcp__lines__read_design', { server: 'lines', tool: 'read_design', arguments: args }))])[0].label;
    assert.equal(call({ query: 'Scroll' }), 'Lines · Read design query: Scroll');
    assert.equal(call({ nodeIds: ['a'] }), 'Lines · Read design nodeIds');
    for (const none of [{}, null]) assert.equal(call(none), 'Lines · Read design');
    // Claude's own input can hold the same keys, and arguments we cannot read stay as they came.
    assert.equal(toolSummary(tool('t1', 'mcp__acme__run', { server: 'eu', arguments: { a: 1 } })), 'server: eu');
    assert.equal(call('{"a":1}'), 'Lines · Read design server: lines');
  });

  test('a narrated step keeps its narration and gets no logo', () => {
    const out = steps([
      say('a1', 'Let me file the bug in the tracker now.'),
      group(tool('t1', 'mcp__linear__create_issue', {})),
    ]);
    assert.equal(out[0].label, 'File the bug in the tracker now');
    assert.equal(out[0].mcpServer, undefined);
  });

  test('a ToolSearch that loads MCP tools reads as a load, with the provider logo', () => {
    const out = steps([group(tool('t1', 'ToolSearch', { query: 'select:mcp__lines__render_design', max_results: 1 }))]);
    assert.equal(out[0].label, 'Load Lines · Render design');
    assert.equal(out[0].mcpServer, 'lines');
  });

  test('a keyword ToolSearch reads as a search, with no logo', () => {
    const out = steps([group(tool('t1', 'ToolSearch', { query: 'notebook jupyter' }))]);
    assert.equal(out[0].label, 'Search tools for "notebook jupyter"');
    assert.equal(out[0].mcpServer, undefined);
  });

  test('a built-in tool step has no mcpServer', () => {
    assert.equal(steps([group(tool('t1', 'Bash', { command: 'ls' }))])[0].mcpServer, undefined);
  });
});

describe('action counts', () => {
  const read = tool('t1', 'Read', { file_path: '/a' });
  const issue = tool('t2', 'mcp__linear__create_issue', {});

  test('a row shows how many calls, without naming them', () => {
    assert.equal(actionCount([read]), '1 action');
    assert.equal(actionCount([read, issue]), '2 actions');
    assert.equal(turnToolStats([group(read, issue)]).summary, '2 actions');
    assert.equal(turnToolStats([say('a1', 'Nothing to run.')]).summary, null);
  });

  test('a step whose calls say nothing about themselves is named after the tool', () => {
    const [step] = steps([group(tool('t1', 'ViewImage', {}), tool('t2', 'ViewImage', {}))]);
    assert.equal(step.label, 'View image');
  });
});

describe('narrationLabel', () => {
  test('strips markdown, lead-ins, and keeps a file name whole', () => {
    assert.equal(narrationLabel("Now I'll update **`config.ts`** to merge defaults. Then test."), 'Update config.ts to merge defaults');
  });

  test('caps long sentences', () => {
    const label = narrationLabel('Check ' + 'very '.repeat(40) + 'long thing');
    assert.ok(label && label.length <= 80 && label.endsWith('…'));
  });

  test('null for thin text', () => {
    assert.equal(narrationLabel('Let me look.'), null);
  });
});

function create(id: string, n: number, subject: string, activeForm?: string): ToolBlock {
  return tool(id, 'TaskCreate', { subject, description: subject, activeForm }, {
    result: `Task #${n} created successfully: ${subject}`,
  });
}

function update(id: string, taskId: string, status: string): ToolBlock {
  return tool(id, 'TaskUpdate', { taskId, status }, { result: `Updated task #${taskId} status` });
}

describe('turnSteps with a task list', () => {
  const planned = [
    say('a1', 'Look at the upload client and its retry logic.'),
    group(tool('r1', 'Read', { file_path: '/up.ts' })),
    group(create('c1', 1, 'Add retry', 'Adding retry'), create('c2', 2, 'Write tests', 'Writing tests')),
    group(update('u1', '1', 'in_progress')),
    group(tool('e1', 'Edit', { file_path: '/up.ts', old_string: 'a', new_string: 'b' })),
  ];

  test('rows are the tasks, with the work under the one in progress', () => {
    const out = steps(planned, true);
    assert.deepEqual(
      out.map((s) => [s.label, s.status]),
      [
        ['Look at the upload client and its retry logic', 'done'],
        ['Adding retry', 'active'],
        ['Write tests', 'pending'],
      ],
    );
    assert.deepEqual(
      out[1].tools.map((t) => t.id),
      ['e1'],
    );
    assert.equal(out[2].items.length, 0);
  });

  test('task bookkeeping calls get no row of their own', () => {
    const ids = steps(planned, true).flatMap((s) => s.tools.map((t) => t.id));
    assert.ok(!ids.includes('c1') && !ids.includes('u1'));
  });

  test('completing a task moves it to done; a finished turn leaves open tasks pending', () => {
    const out = steps([...planned, group(update('u2', '1', 'completed'))], false);
    assert.deepEqual(
      out.slice(1).map((s) => s.status),
      ['done', 'pending'],
    );
  });

  test('open tasks carry into the next turn', () => {
    const turnA = { kind: 'agent-turn', key: 'tA', items: planned } as TranscriptItem;
    const turnB = {
      kind: 'agent-turn',
      key: 'tB',
      items: [group(update('u3', '1', 'completed'), update('u4', '2', 'in_progress'))],
    } as TranscriptItem;
    const turns = [turnA, { kind: 'user', key: 'u', text: 'go on' } as TranscriptItem, turnB];
    const carries = taskCarries(turns);
    assert.equal(carries.has('tA'), false);
    const carry = carries.get('tB')!;
    assert.deepEqual(
      carry.tasks.map((t) => [t.subject, t.status]),
      [
        ['Add retry', 'in_progress'],
        ['Write tests', 'pending'],
      ],
    );
    // An unchanged carry is handed back as the same array.
    assert.equal(taskCarries(turns, carries).get('tB'), carry);
    const out = steps((turnB as { items: TranscriptItem[] }).items, true).length;
    assert.equal(out, 0, 'without its carry, updates to unknown tasks make no rows');
    const rows = turnSteps((turnB as { items: TranscriptItem[] }).items, true, carry) as TurnStep[];
    assert.deepEqual(
      rows.map((s) => [s.label, s.status]),
      [
        ['Add retry', 'done'],
        ['Writing tests', 'active'],
      ],
    );
  });
});

describe('foldAgentTurns for the checklist', () => {
  const prompt = { kind: 'user', key: 'u1', text: 'go', source: 'web' } as unknown as TranscriptItem;

  test('a lone tool group still gets a turn card', () => {
    const out = foldAgentTurns([prompt, group(tool('t1', 'Read', { file_path: '/a' }))]);
    assert.deepEqual(
      out.map((i) => i.kind),
      ['user', 'agent-turn'],
    );
  });

  test('text still streaming renders after the card, where the answer will be', () => {
    const streaming = { kind: 'streaming', key: 'streaming', text: 'The answer is' } as TranscriptItem;
    const out = foldAgentTurns([prompt, group(tool('t1', 'Read', { file_path: '/a' })), streaming]);
    assert.deepEqual(
      out.map((i) => i.kind),
      ['user', 'agent-turn', 'streaming'],
    );
  });
});

describe('a turn the bridge re-sent', () => {
  const ERROR = 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.';
  const events = (...data: Record<string, unknown>[]): TranscriptEvent[] => [
    { seq: 1, ts: 1, kind: 'user', data: { text: 'go on', source: 'user' } } as TranscriptEvent,
    ...data.map((d, i) => ({ seq: i + 2, ts: i + 2, kind: 'sdk', data: d }) as TranscriptEvent),
  ];
  const message = (text: string, model: string, parent: string | null = null) => ({
    type: 'assistant',
    parent_tool_use_id: parent,
    message: { model, content: [{ type: 'text', text }] },
  });
  const failed = (extra: Record<string, unknown> = {}) => ({
    type: 'result',
    subtype: 'success',
    is_error: true,
    result: ERROR,
    ...extra,
  });
  const kinds = (list: TranscriptEvent[]) => buildTranscript(list).items.map((i) => i.kind);

  test('a lost attempt gets no checklist entry', () => {
    const work = group(tool('t1', 'Read', { file_path: '/x/a.ts' }));
    const entries = turnSteps([work, lost('r1'), group(tool('t2', 'Bash', { command: 'ls' }))], true);
    assert.deepEqual(entries.map((e) => e.kind), ['step', 'step']);
  });

  test('the CLI message repeating the error is dropped, for a lost attempt and a failure', () => {
    assert.deepEqual(kinds(events(message(ERROR, '<synthetic>'), failed({ recovering: true }))), ['user', 'result']);
    const { items } = buildTranscript(events(message(ERROR, '<synthetic>'), failed()));
    assert.deepEqual(items.map((i) => i.kind), ['user', 'result']);
    const last = items.at(-1)!;
    assert.equal(last.kind === 'result' && last.error, ERROR);
  });

  test('anything else before a failure is kept', () => {
    // The agent's own words, even the same ones.
    assert.deepEqual(kinds(events(message(ERROR, 'claude-opus-5-6'), failed())), ['user', 'assistant', 'result']);
    // A stand-in that says something the result does not.
    assert.deepEqual(kinds(events(message('No response requested.', '<synthetic>'), failed())), [
      'user',
      'assistant',
      'result',
    ]);
    // A stand-in on a turn that ended well, or that the user stopped.
    for (const end of [{ is_error: false }, { stopped: true }]) {
      assert.deepEqual(kinds(events(message(ERROR, '<synthetic>'), failed(end))), ['user', 'assistant', 'result']);
    }
  });

  test('lost attempts alone do not make a turn card', () => {
    const user = { kind: 'user', key: 'u1', text: 'go on' } as TranscriptItem;
    const kindsOf = (items: TranscriptItem[]) => foldAgentTurns(items).map((i) => i.kind);
    assert.deepEqual(kindsOf([user, lost('r1'), lost('r2')]), ['user', 'result', 'result']);
    assert.deepEqual(kindsOf([user, lost('r1'), result('r2', true)]), ['user', 'result', 'result']);
    assert.deepEqual(kindsOf([user, lost('r1'), group(tool('t1', 'Read', {}))]), ['user', 'agent-turn']);
  });

  test('the turn costs what all its attempts cost, and is unsettled until one lands', () => {
    const work = group(tool('t1', 'Read', {}));
    const ok = { ...result('r2', false), costUsd: 0.5 } as TranscriptItem;
    assert.deepEqual(turnToolStats([work, lost('r1', 0.25)]).result, {
      costUsd: 0.25,
      durationMs: undefined,
      settled: false,
    });
    assert.deepEqual(turnToolStats([work, lost('r1', 0.25), ok]).result, {
      costUsd: 0.75,
      durationMs: undefined,
      settled: true,
    });
  });
});

describe('a compaction in the middle of a turn', () => {
  const prompt = { kind: 'user', key: 'u1', text: 'go', source: 'web' } as unknown as TranscriptItem;
  const compact = (key: string, trigger: 'auto' | 'manual' = 'auto') =>
    ({ kind: 'context-compact', key, data: { phase: 'done', trigger, preTokens: 900, postTokens: 90 } }) as TranscriptItem;
  const work = (id: string) => group(tool(id, 'Bash', { command: `echo ${id}` }));
  const kinds = (items: TranscriptItem[]) => items.map((i) => i.kind);
  /** The one turn card of `items`, as its rows: a step's label, status and calls, or a marker's key. */
  const rows = (items: TranscriptItem[], live = true) => {
    const cards = foldAgentTurns([prompt, ...items]).filter((i) => i.kind === 'agent-turn');
    assert.equal(cards.length, 1);
    return turnSteps(cards[0].items, live).map((e) =>
      e.kind === 'step' ? [e.label, e.status, e.tools.map((t) => t.id).join()] : e.item.key,
    );
  };
  const started = [
    group(create('k1', 1, 'Read'), create('k2', 2, 'Build'), create('k3', 3, 'Ship'), update('u1', '1', 'in_progress')),
    work('t1'),
  ];

  test('one list with current statuses, the marker after the task that was running', () => {
    const items = [
      ...started,
      compact('c1'),
      work('t2'),
      group(update('u2', '1', 'completed'), update('u3', '2', 'in_progress')),
      work('t3'),
    ];
    assert.deepEqual(rows(items), [['Read', 'done', 't1,t2'], 'c1', ['Build', 'active', 't3'], ['Ship', 'pending', '']]);
  });

  test('work after it stays under the running task when no task call follows', () => {
    assert.deepEqual(rows([...started, compact('c1'), work('t2'), work('t3')]), [
      ['Read', 'active', 't1,t2,t3'],
      'c1',
      ['Build', 'pending', ''],
      ['Ship', 'pending', ''],
    ]);
  });

  test('each of two markers follows its own task', () => {
    const next = group(update('u2', '1', 'completed'), update('u3', '2', 'in_progress'));
    const items = [...started, compact('c1'), next, work('t2'), compact('c2'), work('t3')];
    assert.deepEqual(rows(items), [['Read', 'done', 't1'], 'c1', ['Build', 'active', 't2,t3'], 'c2', ['Ship', 'pending', '']]);
  });

  test('with no task running it keeps its place above or below the list', () => {
    const plan = group(create('k1', 1, 'Read'), update('u1', '1', 'in_progress'));
    const end = group(update('u2', '1', 'completed'));
    assert.deepEqual(rows([work('t1'), compact('c1'), plan, work('t2'), end, compact('c2'), work('t3')], false), [
      ['Run echo t1', 'done', 't1'],
      'c1',
      ['Read', 'done', 't2'],
      'c2',
      ['Run echo t3', 'done', 't3'],
    ]);
  });

  test('it is kept when its task is deleted, and so is the work', () => {
    assert.deepEqual(rows([...started, compact('c1'), group(update('u2', '1', 'deleted'))]), [
      ['Run echo t1', 'done', 't1'],
      ['Build', 'pending', ''],
      ['Ship', 'pending', ''],
      'c1',
    ]);
  });

  test('between inferred steps it sits where it happened', () => {
    assert.deepEqual(rows([work('t1'), compact('c1'), work('t2')]), [
      ['Run echo t1', 'done', 't1'],
      'c1',
      ['Run echo t2', 'active', 't2'],
    ]);
  });

  test('a turn of text alone gets no empty card', () => {
    const fold = (...items: TranscriptItem[]) => kinds(foldAgentTurns([prompt, ...items]));
    assert.deepEqual(fold(say('a1', 'Half.'), compact('c1'), say('a2', 'The answer.'), result('r1', false)), [
      'user', 'agent-turn', 'assistant',
    ]);
    assert.deepEqual(fold(say('a1', 'Half.'), compact('c1'), say('a2', 'The answer.')), [
      'user', 'assistant', 'context-compact', 'assistant',
    ]);
    assert.deepEqual(fold(say('a1', 'The answer.'), compact('c1'), result('r1', false)), [
      'user', 'context-compact', 'result', 'assistant',
    ]);
  });

  test('between turns, or asked for by hand, it stands on its own', () => {
    const fold = (...items: TranscriptItem[]) => kinds(foldAgentTurns([prompt, ...items]));
    assert.deepEqual(fold(work('t1'), result('r1', false), compact('c1')), ['user', 'agent-turn', 'context-compact']);
    assert.deepEqual(fold(work('t1'), compact('c1', 'manual'), work('t2')), [
      'user', 'agent-turn', 'context-compact', 'agent-turn',
    ]);
    assert.deepEqual(fold(compact('c1'), work('t1')), ['user', 'context-compact', 'agent-turn']);
    // An attempt the bridge re-sent has not settled the turn.
    assert.deepEqual(fold(work('t1'), lost('r1'), compact('c1'), work('t2')), ['user', 'agent-turn']);
  });

  test('calls after it start a group of their own', () => {
    const call = (seq: number, id: string) =>
      ({ seq, ts: seq, kind: 'sdk', data: { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input: {} }] } } }) as TranscriptEvent;
    const marker = { seq: 2, ts: 2, kind: 'context-compact', data: { phase: 'done', trigger: 'auto' } } as TranscriptEvent;
    const { items } = buildTranscript([call(1, 't1'), marker, call(3, 't2')], true);
    assert.deepEqual(kinds(items), ['tool-group', 'context-compact', 'tool-group']);
  });
});

describe('a turn cut by a question, a plan card or a message', () => {
  const prompt = (key: string) => ({ kind: 'user', key, text: 'go', source: 'web' }) as unknown as TranscriptItem;
  const message = (key: string) => ({ kind: 'interject', key, text: 'also this' }) as unknown as TranscriptItem;
  const question = (key: string) =>
    ({ kind: 'permission', key, data: { requestId: key, toolName: 'AskUserQuestion', input: {} }, resolution: 'allow' }) as unknown as TranscriptItem;
  const work = (id: string) => group(tool(id, 'Bash', { command: `echo ${id}` }));
  const list = (id: string, ...all: [string, string][]) =>
    group(tool(id, 'update_steps', { steps: all.map(([title, status]) => ({ title, status })) }));
  /** What is on screen: each card's rows, and the key of every other item. */
  const screen = (items: TranscriptItem[], live = false) => {
    const folded = foldAgentTurns(items);
    const carries = taskCarries(folded);
    return folded.map((i) =>
      i.kind === 'agent-turn'
        ? turnSteps(i.items, live && i === folded.at(-1), carries.get(i.key)).map((e) =>
            e.kind === 'step' ? [e.label, e.status, e.tools.map((t) => t.id).join()] : e.item.key,
          )
        : i.key,
    );
  };
  const started = [
    prompt('u1'),
    group(create('k1', 1, 'Read'), create('k2', 2, 'Build'), create('k3', 3, 'Ship'), update('s1', '1', 'in_progress')),
    work('t1'),
    group(update('s2', '1', 'completed'), update('s3', '2', 'in_progress')),
    work('t2'),
  ];
  const finish = group(update('s4', '2', 'completed'), update('s5', '3', 'in_progress'));

  test('each task has one row: finished ones above, open ones below with all their work', () => {
    for (const cut of [message('m1'), question('m1')]) {
      assert.deepEqual(screen([...started, cut, work('t3'), finish, work('t4')], true), [
        'u1',
        [['Read', 'done', 't1']],
        'm1',
        [['Build', 'done', 't2,t3'], ['Ship', 'active', 't4']],
      ]);
    }
  });

  test('the list goes on below when no task call follows', () => {
    assert.deepEqual(screen([...started, message('m1'), work('t3')], true).at(-1), [
      ['Build', 'active', 't2,t3'],
      ['Ship', 'pending', ''],
    ]);
  });

  test('until work goes on below, and when only words follow, the list stays above', () => {
    const above = [['Read', 'done', 't1'], ['Build', 'pending', 't2'], ['Ship', 'pending', '']];
    assert.deepEqual(screen([...started, question('q1')], true), ['u1', above, 'q1']);
    assert.deepEqual(screen([...started, message('m1'), say('a1', 'Fine.')]), ['u1', above, 'm1', 'a1']);
  });

  test('work moves on through every cut, and an emptied card has no rows', () => {
    const plan = [prompt('u1'), group(create('k1', 1, 'Read'), update('s1', '1', 'in_progress')), work('t1')];
    assert.deepEqual(screen([...plan, message('m1'), work('t2'), message('m2'), work('t3')]), [
      'u1', [], 'm1', [], 'm2', [['Read', 'pending', 't1,t2,t3']],
    ]);
  });

  test('a call that moved is found in the card that shows it', () => {
    const folded = foldAgentTurns([...started, message('m1'), work('t3')]);
    const has = (id: string) => (items: TranscriptItem[]) => items.some((i) => i.kind === 'tool-group' && i.tools.some((t) => t.id === id));
    assert.equal(movedTo(taskCarries(folded), has('t2')), folded.at(-1)!.key);
    assert.equal(movedTo(taskCarries(folded), has('t1')), undefined);
  });

  test('the next prompt starts a list of its own, and leaves the one above alone', () => {
    const next = [prompt('u2'), group(update('s4', '2', 'completed'))];
    const out = screen([...started, result('r1', false), ...next]);
    assert.deepEqual(out[1], [['Read', 'done', 't1'], ['Build', 'pending', 't2'], ['Ship', 'pending', '']]);
    assert.deepEqual(out.at(-1), [['Build', 'done', ''], ['Ship', 'pending', '']]);
  });

  test('a rebuild hands back the same entries, and new work makes a new one', () => {
    const items = [...started, message('m1'), work('t3')];
    const folded = foldAgentTurns(items);
    const carries = taskCarries(folded);
    for (const [key, carry] of taskCarries(folded, carries)) assert.equal(carry, carries.get(key));
  });

  test("Gemini's whole list sent again repeats nothing", () => {
    const first = list('s1', ['Read', 'done'], ['Build', 'in_progress'], ['Ship', 'pending']);
    const then = list('s2', ['Read', 'done'], ['Build', 'done'], ['Ship', 'in_progress']);
    const last = list('s3', ['Read', 'done'], ['Build', 'done'], ['Ship', 'done']);
    assert.deepEqual(screen([prompt('u1'), first, work('t1'), message('m1'), then, work('t2'), last, message('m2'), last, work('t3')]), [
      'u1',
      [['Read', 'done', '']],
      'm1',
      [['Build', 'done', 't1'], ['Ship', 'done', 't2']],
      'm2',
      [['Run echo t3', 'done', 't3']],
    ]);
  });
});

describe("Gemini's checklist", () => {
  const list = (id: string, ...steps: [string, string][]) => tool(id, 'update_steps', { steps: steps.map(([title, status]) => ({ title, status })) });

  test('each change sends the whole list, and the work goes under the step it was done in', () => {
    const items = [
      group(list('u1', ['Look', 'in_progress'], ['Build', 'pending'], ['Ship', 'pending'])),
      group(tool('t1', 'Read', { file_path: '/x/a.ts' })),
      group(list('u2', ['Look', 'done'], ['Build', 'in_progress'], ['Ship', 'skipped'])),
      group(tool('t2', 'Edit', { file_path: '/x/a.ts' })),
    ];
    const out = steps(items, true);
    assert.deepEqual(out.map((s) => [s.label, s.status, s.tools.map((t) => t.id)]), [
      ['Look', 'done', ['t1']],
      ['Build', 'active', ['t2']],
      ['Ship', 'done', []],
    ]);
  });
});
