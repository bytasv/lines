import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  DECLINE_PLAN_MESSAGE,
  KEEP_PLANNING_MESSAGE,
  declinePlanReason,
  formatPlanComments,
  keepPlanningReason,
  type PermissionRequestData,
} from '@lines/shared';
import {
  answersFromResult,
  approvalCommentCount,
  clockTime,
  permissionVerdict,
  planSections,
  permissionRisk,
  planVerdict,
  resolutionNote,
} from '../../web/src/lib/askLog.ts';

describe('askLog', () => {
  test('permissionVerdict', () => {
    assert.deepEqual(permissionVerdict('allow'), { label: 'Allowed', tone: 'ok' });
    assert.deepEqual(permissionVerdict('deny'), { label: 'Denied', tone: 'no' });
    assert.deepEqual(permissionVerdict('expired'), { label: 'Expired', tone: 'muted' });
  });

  test('planVerdict: approved, kept planning, declined, expired', () => {
    assert.equal(planVerdict('allow'), 'approved');
    assert.equal(planVerdict('deny', KEEP_PLANNING_MESSAGE), 'kept-planning');
    assert.equal(planVerdict('deny', keepPlanningReason('tighten step 2')), 'kept-planning');
    assert.equal(planVerdict('deny'), 'kept-planning');
    assert.equal(planVerdict('deny', DECLINE_PLAN_MESSAGE), 'declined');
    assert.equal(planVerdict('deny', declinePlanReason('just fix the bug')), 'declined');
    assert.equal(planVerdict('expired'), 'expired');
  });

  test('resolutionNote: none for a click, the source otherwise, the AI judge by verdict', () => {
    assert.equal(resolutionNote({ resolvedBy: 'user' }), undefined);
    assert.equal(resolutionNote({}), undefined);
    assert.equal(resolutionNote({ resolvedBy: 'stop' }), 'closed when the turn was stopped');
    assert.equal(resolutionNote({ resolvedBy: 'ai-judge', resolution: 'deny' }), 'blocked by AI judge');
    assert.equal(
      resolutionNote({ resolvedBy: 'ai-judge', resolution: 'allow', guardReason: 'read-only' }),
      'approved automatically — AI judge: read-only',
    );
    assert.equal(
      resolutionNote({ resolvedBy: 'allow-all', resolution: 'allow', guardReason: 'step' }),
      'approved automatically — you allowed all in this step',
    );
    assert.equal(
      resolutionNote({ resolvedBy: 'allow-all', resolution: 'allow' }),
      'approved automatically — you allowed all in this step or session',
    );
  });

  test('answersFromResult recovers an old transcript’s answers in question order', () => {
    const input = { questions: [{ question: 'Which "store"?' }, { question: 'Ship?' }, { question: 'Unanswered?' }] };
    const result = 'Your questions have been answered: "Which "store"?"="Postgres, Redis", "Ship?"="Now". You can now continue.';
    assert.deepEqual(answersFromResult(input, result), { 'Which "store"?': 'Postgres, Redis', 'Ship?': 'Now' });
    assert.deepEqual(answersFromResult(input, undefined), {});
    assert.deepEqual(answersFromResult({}, result), {});
  });

  test('approvalCommentCount reads the approval note', () => {
    const comment = { id: 'c', quote: 'step 2', note: 'use a map' };
    assert.equal(approvalCommentCount(formatPlanComments([comment], 'approve')), 1);
    assert.equal(approvalCommentCount(formatPlanComments([comment, { ...comment, id: 'd' }], 'approve')), 2);
    assert.equal(approvalCommentCount(formatPlanComments([comment], 'refine')), null);
    assert.equal(approvalCommentCount('hello'), null);
  });

  test('planSections and clockTime', () => {
    assert.equal(planSections('# Title\n\n## One\ntext\n## Two\n### sub'), 2);
    assert.equal(planSections('# One\n# Two'), 2);
    assert.equal(planSections('no headings'), 0);
    const ts = new Date(2026, 11, 22, 9, 5).getTime();
    assert.equal(clockTime(ts), '09:05');
    assert.equal(clockTime(undefined), '');
  });

  test('permissionRisk: what the bridge says, and the same facts on a card from one that does not', () => {
    const card = (extra: Partial<PermissionRequestData>) => ({ toolName: 'Bash', ...extra });
    assert.equal(permissionRisk(card({ risk: 'destructive' })), 'destructive');
    assert.equal(permissionRisk(card({ risk: 'caution' })), 'caution');
    assert.equal(permissionRisk(card({ risk: null, guardReason: 'sudo' })), null, 'the bridge has the last word');

    assert.equal(permissionRisk(card({ toolName: 'mcp__lines__delete_step' })), 'destructive');
    assert.equal(permissionRisk(card({ toolName: 'mcp__lines__save_step' })), null);
    assert.equal(permissionRisk(card({ askReason: 'Manual mode: this waits for you.' })), null);
    assert.equal(permissionRisk(card({ guardReason: 'Writes to the database' })), 'caution');
    assert.equal(permissionRisk(card({ planRead: { reason: 'unknown command' } })), 'caution');
    assert.equal(permissionRisk(card({ vetting: { level: 'known', reason: 'vendor domain' } })), null);
    assert.equal(permissionRisk(card({ vetting: { level: 'unknown', reason: 'new domain' } })), 'caution');
  });
});
