import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TranscriptItem } from '../../web/src/lib/transcript.ts';
import {
  dismissReply,
  matchOptions,
  pendingAsk,
  permissionReply,
  planReply,
  questionLine,
  type AskQuestion,
} from '../../web/src/lib/conversationAsk.ts';

const perm = (toolName: string, input: Record<string, unknown>, over: Partial<{ requestId: string; resolution: 'allow' }> = {}) =>
  ({
    kind: 'permission',
    key: `p${over.requestId ?? toolName}`,
    data: { requestId: over.requestId ?? `r-${toolName}`, toolName, input },
    ...(over.resolution ? { resolution: over.resolution } : {}),
  }) as TranscriptItem;

const db: AskQuestion = {
  question: 'Which store should the cache use?',
  multiSelect: false,
  options: [{ label: 'Postgres (Recommended)' }, { label: 'SQLite' }, { label: 'Redis' }],
};

describe('pendingAsk', () => {
  test('a question, with its options', () => {
    const ask = pendingAsk([perm('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A', description: 'first' }] }] })]);
    assert.deepEqual(ask?.kind, 'question');
    assert.deepEqual(ask?.kind === 'question' && ask.questions, [
      { question: 'Which?', multiSelect: false, options: [{ label: 'A', description: 'first' }] },
    ]);
  });

  test('a command, a file edit, a plan', () => {
    assert.deepEqual(pendingAsk([perm('Bash', { command: 'npm test\n# more' })]), {
      kind: 'permission',
      requestId: 'r-Bash',
      title: 'Run this command?',
      detail: 'npm test',
    });
    assert.equal((pendingAsk([perm('Edit', { file_path: '/a/b.ts' })]) as { title: string }).title, 'Edit this file?');
    assert.deepEqual(pendingAsk([perm('ExitPlanMode', { plan: '# Add an LRU cache\n\n1. ...' })]), {
      kind: 'plan',
      requestId: 'r-ExitPlanMode',
      headline: 'Add an LRU cache',
    });
  });

  test('nothing when answered, resolved, or a UI proposal', () => {
    assert.equal(pendingAsk([perm('Bash', { command: 'ls' }, { resolution: 'allow' })]), null);
    assert.equal(pendingAsk([perm('Bash', { command: 'ls' })], new Set(['r-Bash'])), null);
    assert.equal(pendingAsk([perm('mcp__lines__propose_ui', {})]), null);
  });
});

describe('matchOptions', () => {
  test('an ordinal picks by position', () => {
    for (const said of ['two', 'Two.', 'the second one', 'option 2', "let's go with the second one", 'number two']) {
      assert.deepEqual(matchOptions(said, db), ['SQLite'], said);
    }
    assert.deepEqual(matchOptions('one', db), ['Postgres (Recommended)']);
    assert.deepEqual(matchOptions('the first one', db), ['Postgres (Recommended)']);
    assert.equal(matchOptions('five', db), null);
  });

  test('a label said, its aside optional', () => {
    assert.deepEqual(matchOptions('SQLite.', db), ['SQLite']);
    assert.deepEqual(matchOptions("Let's go with Postgres", db), ['Postgres (Recommended)']);
  });

  test('most of a longer label is enough', () => {
    const q: AskQuestion = {
      question: 'Where?',
      multiSelect: false,
      options: [{ label: 'Reuse the existing session view' }, { label: 'Write a new panel component' }],
    };
    assert.deepEqual(matchOptions('existing session view', q), ['Reuse the existing session view']);
  });

  test('not clear: two picks on a single choice, or more said around the pick', () => {
    assert.equal(matchOptions('Postgres or Redis', db), null);
    assert.equal(matchOptions('Postgres, but only for reads and keep the TTL short', db), null);
    assert.equal(matchOptions('something else entirely', db), null);
  });

  test('several picks on a multi-select question', () => {
    assert.deepEqual(matchOptions('Postgres and Redis', { ...db, multiSelect: true }), ['Postgres (Recommended)', 'Redis']);
  });
});

describe('spoken replies', () => {
  test('permission: yes, no, anything else', () => {
    for (const t of ['Yes.', 'Yeah go ahead', 'Allow it', 'Sure.', 'Run it']) assert.equal(permissionReply(t), 'allow', t);
    for (const t of ['No.', "Don't.", 'Deny', 'Skip it']) assert.equal(permissionReply(t), 'deny', t);
    assert.equal(permissionReply('use the other folder instead'), null);
  });

  test('plan: approve, keep planning, or feedback', () => {
    for (const t of ['Approve.', 'Looks good', 'Yes, go ahead', 'Ship it']) assert.equal(planReply(t), 'approve', t);
    for (const t of ['No.', 'Keep planning', 'Not yet']) assert.equal(planReply(t), 'keep-planning', t);
    assert.equal(planReply('split step two into two steps'), null);
  });

  test('skip a question', () => {
    assert.equal(dismissReply('Never mind.'), true);
    assert.equal(dismissReply('SQLite'), false);
  });

  test('a question read aloud', () => {
    assert.equal(questionLine(db), 'Which store should the cache use? Options: Postgres (Recommended), SQLite, Redis.');
  });
});
