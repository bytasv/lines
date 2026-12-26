import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ModelOption, UsageSnapshot, UsageWindow } from '@lines/shared';
import { formatSpendUsd, formatTimeLeft, formatTokens, modelName } from '../../web/src/lib/format.ts';
import { bindingWindows, leadingWindow, windowTone } from '../../web/src/lib/usageWindows.ts';

/** How the web UI reads plan limits: which one leads, and when it gets a colour. */

const HOUR = 60 * 60 * 1000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

const window = (id: string, utilization: number, extra: Partial<UsageWindow> = {}): UsageWindow => ({
  id,
  utilization,
  resetsAt: inHours(2),
  ...extra,
});
const usage = (windows: UsageWindow[], extra: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  windows,
  fetchedAt: Date.now(),
  ...extra,
});
const claudeTone = (w: UsageWindow) => windowTone(w, 'anthropic', usage([w]));

describe('windowTone', () => {
  test('is yellow above 75% and red at 100%', () => {
    assert.equal(claudeTone(window('five_hour', 75)), null);
    assert.equal(claudeTone(window('five_hour', 76)), 'yellow');
    assert.equal(claudeTone(window('five_hour', 99)), 'yellow');
    assert.equal(claudeTone(window('five_hour', 100)), 'red');
  });

  test('stays neutral for an elapsed or soft window', () => {
    assert.equal(claudeTone(window('five_hour', 100, { resetsAt: inHours(-1) })), null);
    assert.equal(claudeTone(window('five_hour', 100, { soft: true })), null);
  });

  test('keeps its colour when the reset time is unknown', () => {
    assert.equal(claudeTone(window('five_hour', 80, { resetsAt: null })), 'yellow');
  });

  test('stays neutral past the limit only while OpenAI still allows work', () => {
    const w = window('primary', 100);
    assert.equal(windowTone(w, 'openai', usage([w])), null);
    assert.equal(windowTone(w, 'openai', usage([w], { limitReached: true })), 'red');
  });
});

describe('leadingWindow', () => {
  const lead = (...windows: UsageWindow[]) => {
    const found = leadingWindow(usage(windows), 'anthropic');
    return found && [found.window.id, found.tone];
  };

  test('is the 5-hour window by default, whatever its place', () => {
    assert.deepEqual(lead(window('seven_day', 61), window('five_hour', 34)), ['five_hour', null]);
  });

  test('gives way to a fuller window only once that one has a tone', () => {
    assert.deepEqual(lead(window('five_hour', 34), window('seven_day', 75)), ['five_hour', null]);
    assert.deepEqual(lead(window('five_hour', 34), window('seven_day', 76)), ['seven_day', 'yellow']);
    assert.deepEqual(lead(window('five_hour', 90), window('seven_day', 80)), ['five_hour', 'yellow']);
  });

  test('skips soft and elapsed windows', () => {
    assert.deepEqual(lead(window('five_hour', 100, { soft: true }), window('seven_day', 40)), ['seven_day', null]);
    assert.deepEqual(
      lead(window('five_hour', 20), window('seven_day', 100, { resetsAt: inHours(-1) })),
      ['five_hour', null],
    );
  });

  test('falls back to every window when none binds', () => {
    const all = [window('five_hour', 90, { resetsAt: inHours(-1) }), window('seven_day', 95, { resetsAt: inHours(-1) })];
    assert.deepEqual(bindingWindows(usage(all)), all);
    assert.deepEqual(lead(...all), ['five_hour', null]);
  });

  test('is red whenever the provider says the limit is reached', () => {
    const found = leadingWindow(usage([window('primary', 40)], { limitReached: true }), 'openai');
    assert.equal(found?.tone, 'red');
  });

  test('is null without a reading', () => {
    assert.equal(leadingWindow(null, 'anthropic'), null);
    assert.equal(leadingWindow(usage([]), 'anthropic'), null);
  });
});

describe('usage figures', () => {
  test('formatTokens reaches billions', () => {
    assert.equal(formatTokens(840), '840');
    assert.equal(formatTokens(12_300), '12.3k');
    assert.equal(formatTokens(1_050_000), '1.05M');
    assert.equal(formatTokens(29_975_430_000), '29.98B');
  });

  test('formatSpendUsd groups thousands, with and without the estimate mark', () => {
    assert.equal(formatSpendUsd(1.2, false), '$1.20');
    assert.equal(formatSpendUsd(13_216.27, false), '$13,216.27');
    assert.equal(formatSpendUsd(13_216.27, true), '~$13,216.27');
  });

  test('formatTimeLeft shows the two largest units', () => {
    assert.equal(formatTimeLeft(20_000), '1m');
    assert.equal(formatTimeLeft(40 * 60_000), '40m');
    assert.equal(formatTimeLeft(3.2 * HOUR), '3h 12m');
    assert.equal(formatTimeLeft(24 * HOUR), '1d 0h');
    assert.equal(formatTimeLeft(167 * HOUR + 22 * 60_000), '6d 23h');
  });

  test('modelName reads the list first, then the id', () => {
    const models: ModelOption[] = [{ id: 'claude-opus-5-6', label: 'Opus 5.6 (listed)' }];
    assert.equal(modelName('claude-opus-5-6', models), 'Opus 5.6 (listed)');
    assert.equal(modelName('claude-opus-5-6-20261201', models), 'Opus 5.6 (listed)');
    assert.equal(modelName('claude-opus-5-5', models), 'Opus 5.5');
    assert.equal(modelName('claude-sonnet-5', models), 'Sonnet 5');
    assert.equal(modelName('claude-haiku-4-5-20251001', models), 'Haiku 4.5');
    assert.equal(modelName('gpt-6.2-sol', models), 'GPT-6.2 Sol');
    assert.equal(modelName('gpt-6-luna', models), 'GPT-6 Luna');
    assert.equal(modelName('some-local-model', models), 'some-local-model');
  });
});
