import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { QuickReply, TranscriptEvent } from '@lines/shared';
import { quickTurns, replyText } from '../../web/src/lib/quickView.ts';
import {
  buildTranscript,
  findItemIndexForSeq,
  foldAgentTurns,
  reconcileItems,
  type QuickTurnItem,
  type TranscriptItem,
} from '../../web/src/lib/transcript.ts';
import { sessionPlans, shortPlan } from '../../web/src/lib/sessionPlans.ts';
import { selectSpeech, spokenView } from '../../web/src/lib/speechSelector.ts';
import { taskCarries, turnSteps } from '../../web/src/lib/turnSteps.ts';

/** Quick view's rows (web/src/lib/quickView.ts), and the readers of a transcript that look inside them. */

const QUICK: QuickReply = { title: 'It works now' };
let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: seq, kind, data }) as TranscriptEvent;
const user = (text = 'go', extra = {}) => ev('user', { text, ...extra });
const says = (text: string, quick?: QuickReply) =>
  ev('sdk', { type: 'assistant', message: { content: [{ type: 'text', text }] }, ...(quick ? { quick } : {}) });
const uses = (id: string, name = 'Read', input: unknown = {}) =>
  ev('sdk', { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (extra = {}) => ev('sdk', { type: 'result', subtype: 'success', ...extra });
const streams = (text: string) => [
  ev('sdk', { type: 'stream_event', event: { type: 'message_start' } }),
  ev('sdk', { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } }),
];
const asks = (requestId: string, toolName: string, extra = {}) => ev('permission', { requestId, toolName, input: {}, ...extra });
const build = (...events: TranscriptEvent[]) => buildTranscript(events).items;
const settled = (items: TranscriptItem[]) => quickTurns(items, { live: false });
const kinds = (items: TranscriptItem[]) => items.map((i) => i.kind);
const wrapped = (items: TranscriptItem[]) => items.find((i): i is QuickTurnItem => i.kind === 'quick-turn');

describe('quickTurns', () => {
  test('legacy turn summaries leave full and short replies intact', () => {
    const end = result({ duration_ms: 420 });
    const events = [user(), uses('t1'), says('Long answer.', QUICK), end];
    const old = ev('turn-summary', { resultSeq: end.seq, summary: 'Old activity summary.' });
    const replay = build(...events, old);
    assert.deepEqual(replay, build(...events));
    assert.deepEqual(settled(replay), settled(build(...events)));
    assert.equal(replyText(wrapped(settled(replay))!.items), 'Long answer.');
  });

  test('a finished turn becomes one row, its work and full reply inside', () => {
    const items = settled(build(user(), says('Looking.'), uses('t1'), says('Long answer.', QUICK), result()));
    assert.deepEqual(kinds(items), ['user', 'quick-turn']);
    assert.deepEqual(kinds(wrapped(items)!.items), ['assistant', 'tool-group', 'assistant', 'result']);
    assert.deepEqual(wrapped(items)!.quick, QUICK);
    assert.equal(replyText(wrapped(items)!.items), 'Long answer.');
  });

  test('without a short version, or with one on an earlier message only, the turn stays full', () => {
    const none = build(user(), uses('t1'), says('Answer.'), result());
    assert.equal(settled(none), none);
    const early = build(user(), says('Half way.', QUICK), uses('t1'), says('Answer.'), result());
    assert.deepEqual(settled(early), early);
  });

  test('turning Quick replies off keeps saved replies in full and activity expandable', () => {
    const saved = build(user(), says('Looking.'), uses('t1'), says('Long answer.', QUICK), result());
    for (const items of [saved, spokenView(saved, 0)]) {
      const full = quickTurns(items, { live: false, enabled: false });
      assert.equal(full, items);
      assert.equal(replyText(full), 'Long answer.');
      assert.ok(foldAgentTurns(full).some((item) => item.kind === 'agent-turn' && item.items.some((i) => i.kind === 'tool-group')));
      assert.deepEqual(wrapped(settled(items))?.quick, QUICK);
    }
  });

  test('an unreadable saved short version leaves the full reply visible', () => {
    const items = build(user(), says('Answer.', { title: '   ' }), result());
    assert.equal(settled(items), items);
    assert.equal(replyText(items), 'Answer.');
  });

  test('a failed or stopped turn stays full', () => {
    for (const end of [result({ is_error: true, subtype: 'error' }), result({ is_error: true, stopped: true })]) {
      const items = build(user(), uses('t1'), says('Answer.', QUICK), end);
      assert.deepEqual(settled(items), items);
    }
  });

  test('permission requests put to the user stay outside, the automatic ones do not', () => {
    const items = settled(
      build(
        user(),
        uses('t1', 'Bash'),
        asks('p1', 'Bash'),
        ev('permission', { requestId: 'p1', toolName: '', input: {}, resolution: 'allow', resolvedBy: 'user' }),
        asks('p2', 'Bash', { auto: true, resolution: 'deny', resolvedBy: 'plan-readonly' }),
        says('Answer.', QUICK),
        asks('p3', 'Bash'),
        result(),
      ),
    );
    assert.deepEqual(items.map((i) => (i.kind === 'permission' ? i.data.requestId : i.kind)), ['user', 'p1', 'quick-turn', 'p3']);
    assert.ok(!wrapped(items)!.items.some((i) => i.kind === 'permission' && i.data.requestId !== 'p2'));
  });

  test('questions, generated media, markers and steers are never inside', () => {
    const items = settled(
      build(
        user(),
        uses('q', 'AskUserQuestion', { questions: [] }),
        asks('a1', 'AskUserQuestion'),
        ev('gen', { phase: 'start', jobId: 'j1' }),
        ev('workflow', { event: 'started', stepIndex: 0, stepName: 'one' }),
        ev('interject', { text: 'and this' }),
        ev('parallel-overlap', { siblingId: 's2', files: ['a.ts'] }),
        ev('lines', {}),
        says('Answer.', QUICK),
        result(),
      ),
    );
    assert.deepEqual(kinds(items), [
      'user', 'tool-group', 'permission', 'gen', 'workflow', 'interject', 'parallel-overlap', 'lines', 'quick-turn',
    ]);
    assert.deepEqual(kinds(wrapped(items)!.items), ['assistant', 'result']);
  });

  test('a compaction in the middle of a turn stays visible, the work on both sides is one row', () => {
    const compact = ev('context-compact', { phase: 'done', trigger: 'auto' });
    const items = settled(build(user(), uses('t1'), compact, uses('t2'), says('Answer.', QUICK), result()));
    assert.deepEqual(kinds(items), ['user', 'context-compact', 'quick-turn']);
    assert.deepEqual(kinds(wrapped(items)!.items), ['tool-group', 'tool-group', 'assistant', 'result']);
    assert.deepEqual(kinds(foldAgentTurns(items)), ['user', 'context-compact', 'quick-turn']);
  });

  test('two turns with no message between them are two rows', () => {
    const items = settled(build(user(), says('One.', QUICK), result(), uses('t1'), says('Two.', { title: 'Then this' }), result()));
    assert.deepEqual(items.map((i) => (i.kind === 'quick-turn' ? i.quick.title : i.kind)), ['user', 'It works now', 'Then this']);
    assert.equal(new Set(items.map((i) => i.key)).size, items.length);
  });

  test('while the turn runs only its last reply is wrapped', () => {
    const items = quickTurns(build(user(), says('Looking.'), uses('t1'), says('Answer.', QUICK)), { live: true });
    assert.deepEqual(kinds(items), ['user', 'assistant', 'tool-group', 'quick-turn']);
    assert.deepEqual(kinds(wrapped(items)!.items), ['assistant']);
    // The work under way still folds as it does without Quick view.
    assert.deepEqual(kinds(foldAgentTurns(items)), ['user', 'agent-turn', 'quick-turn']);
  });

  test('the row keeps its key while the reply streams, lands and the turn ends', () => {
    const block = '```quick\n{"title":"It works now"}\n```\n';
    const before = [user(), uses('t1')];
    const streaming = quickTurns(build(...before, ...streams(`${block}Long`)), { live: true });
    const answer = says('Long answer.', QUICK);
    const landed = quickTurns(build(...before, answer), { live: true });
    const ended = settled(build(...before, answer, result()));
    assert.equal(wrapped(streaming)!.key, `qu${before[0]!.seq}`);
    assert.equal(wrapped(landed)!.key, wrapped(streaming)!.key);
    assert.equal(wrapped(ended)!.key, wrapped(streaming)!.key);
  });

  test('a reply that leads to a plan says so, on Claude and on Codex, and whether it is answered', () => {
    const led = (...after: TranscriptEvent[]) => wrapped(settled(build(user(), says('The plan.', QUICK), ...after)))!.plan;
    const plan = asks('p1', 'ExitPlanMode', { quick: { ...QUICK, facts: [{ title: 'What changes', text: 'A lot.' }] } });
    assert.equal(led(uses('x', 'ExitPlanMode'), plan), 'open');
    assert.equal(led(result(), plan), 'open');
    const yes = ev('permission', { requestId: 'p1', toolName: '', input: {}, resolution: 'allow', resolvedBy: 'user' });
    assert.equal(led(uses('x', 'ExitPlanMode'), plan, yes), 'answered');
    assert.equal(led(result()), undefined);
    // Where the plan has nothing to show but its own text, the reply keeps what it says.
    assert.equal(led(result(), asks('p1', 'ExitPlanMode', { quick: QUICK })), undefined);
  });
});

test('a half-written block never shows, the row comes when it is whole', () => {
  assert.deepEqual(kinds(build(user(), ...streams('```quick\n{"title":"It'))), ['user']);
  const tail = build(user(), ...streams('```quick\n{"title":"It works now"}\n```\nLong')).at(-1)!;
  assert.deepEqual(tail, { kind: 'streaming', key: 'streaming', text: 'Long', quick: QUICK });
});

test('a rebuild reuses an unchanged row, and shows a changed one', () => {
  const events = [user(), uses('t1'), says('Answer.', QUICK), result()];
  const first = settled(build(...events));
  assert.equal(reconcileItems(first, settled(build(...events))), first);
  const other = settled(build(events[0]!, events[1]!, { ...events[2]!, data: { ...(events[2]!.data as object), quick: { title: 'Else' } } }, events[3]!));
  assert.equal(wrapped(reconcileItems(first, other))!.quick.title, 'Else');
  // A streaming one is read anew each time: the same words are the same object.
  const stream = (text: string) => quickTurns(build(events[0]!, ...streams(`\`\`\`quick\n{"title":"Hi"}\n\`\`\`\n${text}`)), { live: true });
  const a = stream('One');
  const b = reconcileItems(a, stream('One two'));
  assert.equal(wrapped(b)!.quick, wrapped(a)!.quick);
  assert.equal(replyText(wrapped(b)!.items), 'One two');
});

test('an event inside the fold is found by its number', () => {
  const call = uses('t1');
  const answer = says('Answer.', QUICK);
  const items = settled(build(user(), call, answer, result()));
  assert.equal(findItemIndexForSeq(items, answer.seq), 1);
  assert.equal(findItemIndexForSeq(items, call.seq, 't1'), 1);
});

test('open tasks carry past a wrapped turn', () => {
  const events = [
    user(),
    uses('c1', 'TaskCreate', { subject: 'Add retry' }),
    says('Half done.', QUICK),
    result(),
    user('go on'),
    uses('t2', 'Bash', { command: 'ls' }),
    uses('t3', 'Read', { file_path: 'a' }),
    says('More.'),
    result(),
  ];
  const plain = foldAgentTurns(build(...events));
  const quick = foldAgentTurns(settled(build(...events)));
  const carried = (items: TranscriptItem[]) => {
    const turn = items.filter((i) => i.kind === 'agent-turn').at(-1)!;
    return taskCarries(items).get(turn.key);
  };
  assert.equal(carried(quick)?.tasks.length, 1);
  assert.deepEqual(carried(quick), carried(plain));
  // What a turn's steps are does not change with how it is wrapped.
  const inside = wrapped(quick)!.items;
  const steps = (items: TranscriptItem[]) => turnSteps(items, false).map((s) => (s.kind === 'step' ? s.key : s.kind));
  assert.deepEqual(steps(inside), steps(build(...events.slice(1, 4))));
});

describe('a plan', () => {
  const PLAN = '/x/.claude/plans/p.md';
  const write = (id: string, content: string) => uses(id, 'Write', { file_path: PLAN, content });
  const planning = { permissionMode: 'plan' as const };

  test('keeps its short version until it is edited', () => {
    const quick = { ...QUICK, facts: [{ title: 'What changes', text: 'It works.', state: 'change' as const }] };
    const events = [user(), write('w1', '# One'), asks('p1', 'ExitPlanMode', { quick })];
    const [plan] = sessionPlans(build(...events), planning);
    assert.deepEqual(plan!.quick, quick);
    assert.deepEqual(shortPlan(plan, '# One\n'), quick);
    assert.equal(shortPlan(plan, '# One, by hand'), undefined);
    const [edited] = sessionPlans(build(...events, write('w2', '# Two')), planning);
    assert.equal(edited!.quick, undefined);
  });

  test('is not approved from a title alone', () => {
    const [plan] = sessionPlans(build(user(), write('w1', '# One'), asks('p1', 'ExitPlanMode', { quick: QUICK })), planning);
    assert.equal(shortPlan(plan, '# One'), undefined);
  });

  test('is read out from its short version, once', () => {
    const lines = (...events: TranscriptEvent[]) =>
      selectSpeech({ items: build(...events), turnKey: 'u', live: false, checklist: 'off' }).map((l) => l.text);
    const told = lines(user(), says('The plan.', QUICK), asks('p1', 'ExitPlanMode', { quick: QUICK }));
    assert.deepEqual(told, ['It works now.', 'The plan is ready. Say approve, or tell me what to change.']);
    assert.deepEqual(lines(user(), asks('p1', 'ExitPlanMode', { quick: QUICK })), [
      'The plan is ready. It works now. Say approve, or tell me what to change.',
    ]);
  });
});

describe('conversation mode', () => {
  test('reads the short version, with one key while it streams and after', () => {
    const at = (...events: TranscriptEvent[]) => selectSpeech({ items: build(...events), turnKey: 'u', live: true, checklist: 'off' });
    const start = user();
    const streaming = at(start, ...streams('```quick\n{"title":"It works now"}\n```\n> 🔊 It works.\n\nLong'));
    const landed = at(start, says('> 🔊 It works.\n\nLong answer.', QUICK));
    assert.deepEqual(streaming.map((l) => l.text), ['It works now.']);
    assert.deepEqual(landed.map((l) => l.key), streaming.map((l) => l.key));
  });

  test('the whole reply stays, behind the card; older replies show what was read', () => {
    const items = spokenView(build(user('go', { voice: true }), says('🔊 Found it.'), uses('t1'), says('Long answer.', QUICK), result()));
    assert.deepEqual(wrapped(settled(items))!.quick, QUICK);
    assert.equal(replyText(items), 'Long answer.');
    const old = spokenView(build(user('go', { voice: true }), says('> 🔊 Fixed.\n\nLong answer.'), result()));
    assert.equal(replyText(old), 'Fixed.');
  });
});
