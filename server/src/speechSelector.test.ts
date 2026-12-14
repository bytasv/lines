import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TranscriptItem, ToolBlock } from '../../web/src/lib/transcript.ts';
import { currentTurn, selectSpeech, spokenPieces, spokenView } from '../../web/src/lib/speechSelector.ts';

const user = (key = 'u1'): TranscriptItem => ({ kind: 'user', key, text: 'do it', source: 'user', ts: 1 });
const say = (key: string, text: string): TranscriptItem => ({ kind: 'assistant', key, blocks: [{ type: 'text', text }] });
const tool = (id: string, name: string, input: Record<string, unknown> = {}, result?: string): ToolBlock => ({
  type: 'tool',
  id,
  name,
  input,
  result,
});
const group = (tools: ToolBlock[]): TranscriptItem => ({ kind: 'tool-group', key: `g${tools[0].id}`, tools });
const done = (over: Partial<Extract<TranscriptItem, { kind: 'result' }>> = {}): TranscriptItem => ({
  kind: 'result',
  key: 'r1',
  isError: false,
  stopped: false,
  recovering: false,
  ...over,
});

const base = { turnKey: 'u1', checklist: 'all' as const };

describe('spokenPieces', () => {
  test('a 🔊 blockquote counts once a non-quote line follows it mid-stream', () => {
    const streaming = '> 🔊 Fixed the bug.\n> Tests pass.\n';
    assert.deepEqual(spokenPieces(streaming, false), []);
    const closed = `${streaming}\nDetails follow`;
    assert.deepEqual(spokenPieces(closed, false), [{ text: '🔊 Fixed the bug.\nTests pass.', quote: true }]);
  });
  test('a plain 🔊 line counts once its newline arrives', () => {
    assert.deepEqual(spokenPieces('🔊 Blocked on a key', false), []);
    assert.deepEqual(spokenPieces('🔊 Blocked on a key.\n', false), [{ text: '🔊 Blocked on a key.', quote: false }]);
  });
});

describe('selectSpeech', () => {
  test('the summary is spoken as soon as it closes in the stream, keyed the same once final', () => {
    const items: TranscriptItem[] = [user(), { kind: 'streaming', key: 'streaming', text: '> 🔊 All done, two files changed.\n\n## Details' }];
    const mid = selectSpeech({ ...base, items, live: true });
    assert.deepEqual(
      mid.map((l) => [l.kind, l.text]),
      [['summary', 'All done, two files changed.']],
    );
    const final = selectSpeech({
      ...base,
      items: [user(), say('a5', '> 🔊 All done, two files changed.\n\n## Details\n\nMore.'), done()],
      live: false,
    });
    assert.equal(final[0].key, mid[0].key, 'a replay or the final message must not speak it twice');
    assert.equal(final.length, 1, 'no fallback once a 🔊 line was spoken');
  });

  test('tool inputs and results, MCP output, thinking and subagent output are never spoken', () => {
    // Checklist off: what a step says about a tool ("Using Linear.") is the checklist's, tested below.
    const items: TranscriptItem[] = [
      user(),
      { kind: 'assistant', key: 'a1', blocks: [{ type: 'thinking', text: '🔊 secret thought' }] },
      group([tool('t1', 'Bash', { command: 'ls' }, '🔊 output')]),
      group([tool('t2', 'mcp__linear__list_issues', {}, 'x')]),
    ];
    assert.deepEqual(selectSpeech({ ...base, checklist: 'off', items, live: true }), []);
  });

  test('checklist: the task list intro, then the active step; tool-derived steps skipped', () => {
    const items: TranscriptItem[] = [
      user(),
      group([
        tool('c1', 'TaskCreate', { subject: 'Read the code', activeForm: 'Reading the code' }, 'Task #1 created'),
        tool('c2', 'TaskCreate', { subject: 'Fix the bug' }, 'Task #2 created'),
        tool('c3', 'TaskCreate', { subject: 'Run tests' }, 'Task #3 created'),
        tool('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }, 'ok'),
      ]),
    ];
    const lines = selectSpeech({ ...base, items, live: true });
    assert.deepEqual(
      lines.map((l) => l.text),
      ['Three steps: Read the code, Fix the bug, Run tests.', 'Reading the code.'],
    );
    assert.ok(lines.every((l) => l.kind === 'checklist'));
    // Turned off by the setting.
    assert.deepEqual(selectSpeech({ ...base, checklist: 'off', items, live: true }), []);

    // "Plan only": a step that began with a tool call (no narration) says nothing.
    const toolOnly = [user(), group([tool('t1', 'Read', { file_path: '/a/b.ts' })])];
    assert.deepEqual(selectSpeech({ ...base, checklist: 'tasks', items: toolOnly, live: true }), []);
    // "Every step": it is read, from what the tool does.
    assert.deepEqual(
      selectSpeech({ ...base, items: toolOnly, live: true }).map((l) => l.text),
      ['Reading b.'],
    );
  });

  test('every step, read as what is happening now', () => {
    const now = (items: TranscriptItem[]) => selectSpeech({ ...base, items: [user(), ...items], live: true }).map((l) => l.text);
    assert.deepEqual(now([group([tool('b1', 'Bash', { command: 'npm test -w server', description: 'Run the server unit tests' })])]), [
      'Running the server unit tests.',
    ]);
    assert.deepEqual(now([group([tool('b2', 'Bash', { command: 'cd x && ls -la' })])]), ['Running a command.']);
    assert.deepEqual(now([group([tool('g1', 'Grep', { pattern: 'use[A-Z]\\w+' })])]), ['Searching the code.']);
    assert.deepEqual(now([group([tool('e1', 'Edit', { file_path: '/repo/web/src/components/Composer.tsx' })])]), ['Editing Composer.']);
    assert.deepEqual(now([group([tool('m1', 'mcp__linear__list_issues', {})])]), ['Using Linear.']);
    assert.deepEqual(now([say('a1', 'Let me look at the session view first.')]), ['Looking at the session view first.']);
    assert.deepEqual(now([group([tool('b5', 'Bash', { command: 'x', description: 'Skim header comments of voice files' })])]), [
      'Skimming header comments of voice files.',
    ]);
    assert.deepEqual(now([group([tool('b6', 'Bash', { command: 'x', description: 'Map the routes' })])]), ['Mapping the routes.']);
    assert.deepEqual(now([group([tool('b7', 'Bash', { command: 'x', description: 'Edit the config' })])]), ['Editing the config.']);
    // Kept short: eight words, cut at a clause break when there is one.
    assert.deepEqual(
      now([group([tool('b8', 'Bash', { command: 'x', description: 'Find route matching patterns in server, relay, desktop' })])]),
      ['Finding route matching patterns in server, relay, desktop.'],
    );
    assert.deepEqual(
      now([
        group([
          tool('b9', 'Bash', {
            command: 'x',
            description: 'Count distinct Tabler icons imported across web components and the landing page',
          }),
        ]),
      ]),
      ['Counting distinct Tabler icons imported across web components.'],
    );
    // A statement (or the start of an answer) is not a step.
    assert.deepEqual(now([say('a3', 'Prisma count done (17 models).')]), []);
    // Within a step under way, its newest call.
    assert.deepEqual(
      now([
        say('a4', 'Let me check the tests.'),
        group([
          tool('r1', 'Read', { file_path: '/x/a.test.ts' }),
          tool('b4', 'Bash', { command: 'npm test', description: 'Run the unit tests' }),
        ]),
      ]),
      ['Checking the tests.', 'Running the unit tests.'],
    );
    // Only the step going on now, once: a finished one is not read again.
    const two = now([
      group([tool('b3', 'Bash', { command: 'x', description: 'Install dependencies' })]),
      say('a2', 'Now I will update the store.'),
    ]);
    assert.deepEqual(two, ['Updating the store.']);
  });

  test('cues: permission, question with options, plan ready, parked step', () => {
    const perm = (toolName: string, input: Record<string, unknown> = {}): TranscriptItem => ({
      kind: 'permission',
      key: `p${toolName}`,
      data: { requestId: `r-${toolName}`, toolName, input },
    });
    const lines = selectSpeech({
      ...base,
      items: [
        user(),
        perm('Bash'),
        perm('AskUserQuestion', { questions: [{ question: 'Which DB?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] }),
        perm('ExitPlanMode'),
      ],
      live: true,
      parked: true,
    });
    assert.deepEqual(
      lines.map((l) => l.text),
      [
        'Needs your OK to run a command. Say yes or no.',
        'Which DB? Options: Postgres, SQLite.',
        'The plan is ready. Say approve, or tell me what to change.',
        'This step is done. Approve it on screen, or tell me what to change.',
      ],
    );
    assert.equal(lines[0].key, 'u1:perm:r-Bash');
  });

  test('outcomes: failure names the first sentence, a stop says so', () => {
    const failed = selectSpeech({ ...base, items: [user(), done({ isError: true, error: 'Rate limited. Try later.' })], live: false });
    assert.deepEqual(
      failed.map((l) => l.text),
      ['The turn failed: Rate limited.'],
    );
    const stopped = selectSpeech({ ...base, items: [user(), done({ stopped: true })], live: false });
    assert.deepEqual(
      stopped.map((l) => l.text),
      ['Stopped.'],
    );
  });

  test('fallback: no 🔊 block, the first two sentences and a pointer to the rest', () => {
    const lines = selectSpeech({
      ...base,
      items: [user(), say('a1', 'Fixed the parser. It now handles tabs. Also updated `docs/x.md`.'), done()],
      live: false,
    });
    assert.deepEqual(
      lines.map((l) => [l.kind, l.text]),
      [['fallback', "Fixed the parser. It now handles tabs. There's more in the written answer."]],
    );
  });

  test('each line knows what it reads on screen: the reply block, or the checklist step', () => {
    const working = selectSpeech({
      ...base,
      items: [user(), group([tool('t1', 'Bash', { command: 'ls', description: 'Count the components' })])],
      live: true,
    });
    assert.deepEqual(
      working.map((l) => [l.text, l.step, l.tool]),
      [['Counting the components.', 'gt1', 't1']],
      'a checklist line names its step and the call it reads about',
    );
    // Narrated: the step is keyed by its narration, which the spoken transcript drops,
    // so its newest call is what the transcript's row is found by.
    const narrated = selectSpeech({
      ...base,
      items: [
        user(),
        say('a0', 'Let me check the build.'),
        group([tool('t2', 'Read', { file_path: '/a/vite.config.ts' }), tool('t3', 'Bash', { command: 'ls', description: 'List the build output' })]),
      ],
      live: true,
    });
    assert.deepEqual(
      narrated.map((l) => [l.text, l.tool]),
      [
        ['Checking the build.', 't2'],
        ['Listing the build output.', 't3'],
      ],
    );
    const items: TranscriptItem[] = [user(), say('a1', '🔊 There are 104 components.\n')];
    const news = selectSpeech({ ...base, items, live: true }).find((l) => l.kind === 'news');
    assert.equal(news?.piece, 'There are 104 components.');
    // The block spokenView shows for it is that same text, so the transcript can find it.
    const shown = spokenView([{ ...items[0], voice: true } as TranscriptItem, ...items.slice(1)]).at(-1);
    assert.deepEqual(shown?.kind === 'assistant' && shown.blocks, [{ type: 'text', text: news?.piece }]);
  });

  test('currentTurn starts at the last user row', () => {
    const turn = currentTurn([user('u1'), say('a1', 'x'), user('u9'), say('a2', 'y')]);
    assert.equal(turn?.turnKey, 'u9');
    assert.equal(turn?.items.length, 2);
    assert.equal(currentTurn([]), null);
  });
});

describe('spokenView', () => {
  const voiced = (key = 'u1'): TranscriptItem => ({ kind: 'user', key, text: 'fix it', source: 'user', ts: 1, voice: true });
  const texts = (items: TranscriptItem[]) =>
    items.map((i) =>
      i.kind === 'assistant' ? i.blocks.map((b) => b.text).join('|') : i.kind === 'streaming' ? `~${i.text}` : i.kind,
    );

  test('a spoken turn shows only what was read aloud, as plain reply text', () => {
    const items: TranscriptItem[] = [
      voiced(),
      say('a1', 'Let me look at the parser first.'),
      group([tool('t1', 'Read', { file_path: '/a/parser.ts' })]),
      say('a2', '> 🔊 Fixed the parser, tests pass.\n\n## Details\n\nThe tokenizer `split` was wrong.'),
      done(),
    ];
    assert.deepEqual(texts(spokenView(items)), ['user', 'tool-group', 'Fixed the parser, tests pass.', 'result']);
  });

  test('mid-turn 🔊 news is kept; narration around it is not', () => {
    const items: TranscriptItem[] = [voiced(), say('a1', 'Checking the config.\n🔊 I need the API key to continue.\n')];
    assert.deepEqual(texts(spokenView(items)), ['user', 'I need the API key to continue.']);
  });

  test('each line read gets its own block, so the one being read can be marked', () => {
    const items: TranscriptItem[] = [voiced(), say('a1', '🔊 Found the bug.\nSome narration.\n🔊 Fixing it now.\n')];
    const out = spokenView(items).at(-1);
    assert.deepEqual(out?.kind === 'assistant' && out.blocks.map((b) => b.text), ['Found the bug.', 'Fixing it now.']);
  });

  test('no 🔊 line: the two sentences read in its place', () => {
    const items: TranscriptItem[] = [voiced(), say('a1', 'Fixed it. Tests pass. Also renamed a helper.'), done()];
    assert.deepEqual(texts(spokenView(items)), ['user', 'Fixed it. Tests pass.', 'result']);
  });

  test('streaming: nothing until the summary closes, then just the summary', () => {
    const open: TranscriptItem = { kind: 'streaming', key: 'streaming', text: '> 🔊 Done, two files' };
    assert.deepEqual(texts(spokenView([voiced(), open])), ['user']);
    const closed: TranscriptItem = { kind: 'streaming', key: 'streaming', text: '> 🔊 Done, two files.\n\nDetails' };
    assert.deepEqual(texts(spokenView([voiced(), closed])), ['user', '~Done, two files.']);
  });

  test('thinking stays; typed turns are untouched', () => {
    const thinking: TranscriptItem = {
      kind: 'assistant',
      key: 'a1',
      blocks: [
        { type: 'thinking', text: 'hmm' },
        { type: 'text', text: 'Written answer.' },
      ],
    };
    const typed = [user('u0'), say('a0', 'A long written answer.'), done({ key: 'r0' })];
    const out = spokenView([...typed, voiced('u1'), thinking]);
    assert.deepEqual(out.slice(0, 3), typed, 'a typed turn is passed through as is');
    assert.deepEqual((out[4] as Extract<TranscriptItem, { kind: 'assistant' }>).blocks, [{ type: 'thinking', text: 'hmm' }]);
  });

  test('a turn sent after the mode was entered counts as spoken, even without the flag', () => {
    const before: TranscriptItem = { kind: 'user', key: 'u0', text: 'typed earlier', source: 'user', ts: 100 };
    const during: TranscriptItem = { kind: 'user', key: 'u1', text: 'said now', source: 'user', ts: 500 };
    const items: TranscriptItem[] = [
      before,
      say('a0', 'Written answer.'),
      during,
      say('a1', '> 🔊 Short version.\n\nLong version.'),
      done(),
    ];
    assert.deepEqual(texts(spokenView(items, 400)), ['user', 'Written answer.', 'user', 'Short version.', 'result']);
    // Outside the window and with no flag: untouched.
    assert.deepEqual(texts(spokenView(items)), ['user', 'Written answer.', 'user', '> 🔊 Short version.\n\nLong version.', 'result']);
  });

  test('a typed turn with a spoken steer counts as spoken', () => {
    const items: TranscriptItem[] = [
      user(),
      { kind: 'interject', key: 'i1', text: 'and the tests', ts: 2, voice: true },
      say('a1', '> 🔊 Both done.\n\nMore detail.'),
      done(),
    ];
    assert.deepEqual(texts(spokenView(items)), ['user', 'interject', 'Both done.', 'result']);
  });
});
