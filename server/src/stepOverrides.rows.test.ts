import assert from 'node:assert/strict';
import { test } from 'node:test';
import { equivalentModel, type WorkflowStep, type WorkflowStepOverride } from '@lines/shared';
import {
  type StepRowChoice,
  crossingRows,
  remapRows,
  sameForAll,
  sameStepOrder,
  seedStepRows,
  stepOverridesFromRows,
  stepRowDefaults,
  stepWas,
  switchTarget,
} from '../../web/src/lib/stepOverrides.ts';

/**
 * The run picker's pure row helpers (web/src/lib/stepOverrides.ts) and the tier
 * table they map through. Here rather than in web/, which has no test runner.
 */

const row = (model: string, effort = 'auto'): StepRowChoice => ({ model, effort });

test('equivalentModel maps by tier both ways, resolving retired ids first', () => {
  assert.equal(equivalentModel('claude-opus-5-6', 'openai'), 'gpt-6.3-astra');
  assert.equal(equivalentModel('claude-fable-5-2', 'openai'), 'gpt-6.3-astra');
  assert.equal(equivalentModel('claude-sonnet-5-6', 'openai'), 'gpt-6.2-sol');
  assert.equal(equivalentModel('claude-haiku-5-5', 'openai'), 'gpt-6-luna');
  assert.equal(equivalentModel('gpt-6.3-astra', 'anthropic'), 'claude-opus-5-6');
  assert.equal(equivalentModel('gpt-6.1-terra', 'anthropic'), 'claude-sonnet-5-6');
  assert.equal(equivalentModel('gpt-6-luna', 'anthropic'), 'claude-haiku-5-5');
  // Retired ids resolve before the lookup.
  assert.equal(equivalentModel('claude-opus-4-8', 'openai'), 'gpt-6.3-astra');
  assert.equal(equivalentModel('claude-opus-5-5', 'openai'), 'gpt-6.3-astra');
  assert.equal(equivalentModel('claude-sonnet-5-5', 'anthropic'), 'claude-sonnet-5-6');
  assert.equal(equivalentModel('gpt-6-astra', 'anthropic'), 'claude-opus-5-6');
  // Already on the provider: unchanged (resolved).
  assert.equal(equivalentModel('gpt-6.2-sol', 'openai'), 'gpt-6.2-sol');
  // Unmapped: left as it was.
  assert.equal(equivalentModel('claude-sonnet-5-6-20261201', 'openai'), 'claude-sonnet-5-6-20261201');
});

test('crossingRows flags each provider change, except on a step that starts fresh anyway', () => {
  const rows = [row('claude-opus-5-6'), row('gpt-6.3-astra'), row('gpt-6.2-sol'), row('claude-sonnet-5-6')];
  assert.deepEqual(crossingRows(rows, []), [1, 3]);
  assert.deepEqual(crossingRows(rows, [null, { freshStart: true }]), [3]);
  // Unresolved rows (blank model) neither cross nor reset the comparison.
  assert.deepEqual(crossingRows([row('claude-opus-5-6'), row(''), row('gpt-6-luna')], []), [2]);
  assert.deepEqual(crossingRows([row('gpt-6-luna'), row('gpt-6.3-astra')], []), []);
});

test('remapRows moves unlocked rows by tier, keeping effort when offered', () => {
  const rows = [row('claude-opus-5-6', 'high'), row('claude-haiku-5-5', 'max'), row('claude-sonnet-5-6'), row('')];
  const out = remapRows(rows, 'openai', new Set([0]));
  assert.deepEqual(out[0], rows[0], 'locked row untouched');
  assert.deepEqual(out[1], row('gpt-6-luna', 'max'));
  assert.deepEqual(out[2], row('gpt-6.2-sol', 'auto'));
  assert.deepEqual(out[3], row(''), 'unresolved row untouched');
  assert.deepEqual(remapRows(out, 'anthropic', new Set()).map((r) => r.model), [
    'claude-opus-5-6',
    'claude-haiku-5-5',
    'claude-sonnet-5-6',
    '',
  ]);
});

test('remapRows resets an effort the new model does not offer to Auto', () => {
  const out = remapRows([row('claude-opus-5-6', 'bogus')], 'openai', new Set());
  assert.deepEqual(out[0], row('gpt-6.3-astra', 'auto'));
});

test('sameForAll puts every unlocked row on one model', () => {
  const rows = [row('claude-opus-5-6', 'low'), row('claude-sonnet-5-6', 'xhigh'), row('claude-haiku-5-5')];
  const out = sameForAll(rows, 'gpt-6.3-astra', new Set([0]));
  assert.deepEqual(out, [rows[0], row('gpt-6.3-astra', 'xhigh'), row('gpt-6.3-astra', 'auto')]);
});

test('switchTarget offers the provider the user moved a row to, not the one a later row crosses back to', () => {
  const defaults = [row('claude-haiku-5-5'), row('claude-haiku-5-5'), row('claude-haiku-5-5')];
  const rows = [row('claude-haiku-5-5'), row('gpt-6.3-astra'), row('claude-haiku-5-5')];
  // Warning sits under row 2 (crosses back to Claude); the offer is still Astra.
  assert.equal(switchTarget(rows, defaults, new Set(), 'claude-haiku-5-5'), 'gpt-6.3-astra');
  // A locked pick does not count; nothing else moved, so the crossing row's model.
  assert.equal(switchTarget(rows, defaults, new Set([1]), 'claude-haiku-5-5'), 'claude-haiku-5-5');
  // A same-provider change is not a switch.
  assert.equal(switchTarget([row('claude-opus-5-6')], [row('claude-haiku-5-5')], new Set(), 'x'), 'x');
});

test('overrides opened as rows and applied again are the same overrides', () => {
  const defaults = stepRowDefaults([
    { model: 'claude-opus-5-6', reasoningEffort: 'high' },
    { model: 'claude-sonnet-5-6', reasoningEffort: 'max' },
    { model: 'claude-haiku-5-5' },
    { model: 'claude-haiku-5-5' },
  ]);
  const overrides: (WorkflowStepOverride | null)[] = [
    { model: 'gpt-6.3-astra' },
    // Auto, on a step with an effort of its own.
    { reasoningEffort: null },
    { reasoningEffort: 'low', goal: { condition: 'Tests pass', maxTurns: 5, onMet: 'wait' } },
    null,
  ];
  assert.deepEqual(stepOverridesFromRows(seedStepRows(defaults, overrides), defaults), overrides);
});

test('stepWas names what a row had before, and leaves its goal out', () => {
  const base = row('claude-opus-5-6', 'high');
  assert.deepEqual(stepWas(row('gpt-6.3-astra', 'high'), base), { model: 'claude-opus-5-6' });
  assert.deepEqual(stepWas(row('claude-opus-5-6'), base), { effort: 'high' });
  assert.deepEqual(stepWas(row('gpt-6.3-astra', 'low'), base), { model: 'claude-opus-5-6', effort: 'high' });
  assert.equal(stepWas(base, base), null);
  assert.equal(stepWas({ ...base, goal: { condition: 'Tests pass', maxTurns: 5, onMet: 'wait' } }, base), null);
  assert.equal(stepWas(base, undefined), null);
});

test('sameStepOrder compares which step sits where, not what is in it', () => {
  const ref = (stepId: string, version = 1): WorkflowStep => ({ kind: 'ref', ownerId: 'u1', stepId, version });
  const inline = (name: string): WorkflowStep => ({
    name,
    promptTemplate: name,
    model: 'claude-opus-5-6',
    permissionMode: 'default',
    autoAdvance: true,
    freshStart: false,
  });
  const steps = [ref('a'), ref('b')];
  assert.equal(sameStepOrder({ steps }, { steps: [ref('a', 2), ref('b')] }), true, 'a newer version is the same step');
  assert.equal(sameStepOrder({ steps }, { steps: [ref('b'), ref('a')] }), false);
  assert.equal(sameStepOrder({ steps }, { steps: [ref('a'), ref('c'), ref('b')] }), false);
  assert.equal(sameStepOrder({ steps: [inline('x'), ref('a')] }, { steps: [inline('y'), ref('a')] }), true);
  assert.equal(sameStepOrder({ steps: [inline('x'), ref('a')] }, { steps: [ref('a'), inline('x')] }), false);
});
