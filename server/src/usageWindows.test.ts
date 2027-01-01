import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ModelOption, ModelProvider, UsageSnapshot, UsageWindow } from '@lines/shared';
import { formatSpendUsd, formatTimeLeft, formatTokens, modelName } from '../../web/src/lib/format.ts';
import { barWindows, bindingWindows, openaiDisplay, windowTone } from '../../web/src/lib/usageWindows.ts';

/** How the web UI reads plan limits: which ones get a bar, and when they get a colour. */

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
  test('is yellow from 85% and red at 100%', () => {
    assert.equal(claudeTone(window('five_hour', 84)), null);
    assert.equal(claudeTone(window('five_hour', 85)), 'yellow');
    assert.equal(claudeTone(window('five_hour', 99)), 'yellow');
    assert.equal(claudeTone(window('five_hour', 100)), 'red');
  });

  test('stays neutral for an elapsed or soft window', () => {
    assert.equal(claudeTone(window('five_hour', 100, { resetsAt: inHours(-1) })), null);
    assert.equal(claudeTone(window('five_hour', 100, { soft: true })), null);
  });

  test('keeps its colour when the reset time is unknown', () => {
    assert.equal(claudeTone(window('five_hour', 85, { resetsAt: null })), 'yellow');
  });

  test('stays neutral past the limit only while OpenAI still allows work', () => {
    const w = window('primary', 100);
    assert.equal(windowTone(w, 'openai', usage([w])), null);
    assert.equal(windowTone(w, 'openai', usage([w], { limitReached: true })), 'red');
  });
});

describe('openaiDisplay', () => {
  const primary = window('openai_primary', 100);
  const week = window('openai_secondary', 16);
  const snapshot = usage([primary, week], { limitReached: true, credits: { enabled: true } });

  test('credit-backed usage puts the week first on the card, phone and trigger', () => {
    for (const allowed of [true, undefined]) {
      const display = openaiDisplay({ ...snapshot, allowed });
      assert.equal(display.notice, 'Using credits');
      const reading = display.usage!;
      assert.equal(reading.limitReached, false);
      assert.equal(reading.windows[0], week);
      assert.equal(reading.windows[1].soft, true);
      assert.equal(windowTone(reading.windows[1], 'openai', reading), null);
      assert.deepEqual(bindingWindows(reading), [week]);
      assert.deepEqual(barWindows(reading, 'openai'), [{ window: week, tone: null, current: true }]);
      assert.equal(primary.soft, undefined);
    }
  });

  test('preserves actual blocks and missing or stale weekly readings', () => {
    for (const reading of [
      { ...snapshot, allowed: false },
      { ...snapshot, credits: { enabled: true, exhausted: true } },
      { ...snapshot, windows: [primary, { ...week, utilization: 100 }] },
      { ...snapshot, windows: [primary] },
      { ...snapshot, windows: [primary, { ...week, resetsAt: inHours(-1) }] },
    ]) {
      assert.equal(openaiDisplay(reading).usage, reading);
      assert.ok(barWindows(reading, 'openai')?.some(bar => bar.tone === 'red'));
    }
  });

  test('a learned soft window moves behind the week even after reset', () => {
    const reading = usage([{ ...primary, utilization: 10, soft: true }, week]);
    assert.equal(openaiDisplay(reading).usage?.windows[0], week);
  });
});

describe('barWindows', () => {
  const elapsed = { resetsAt: inHours(-1) };
  /** Front to back: id, tone, and `empty` for one with no current reading. */
  const rows = (snapshot: UsageSnapshot, provider: ModelProvider = 'anthropic') =>
    barWindows(snapshot, provider)?.map((b) => [b.window.id, b.tone, ...(b.current ? [] : ['empty'])]);
  const bars = (...windows: UsageWindow[]) => rows(usage(windows));

  test('puts the 5-hour window in front of the week, whatever their order', () => {
    const expected = [['five_hour', null], ['seven_day', null]];
    assert.deepEqual(bars(window('five_hour', 32), window('seven_day', 79)), expected);
    assert.deepEqual(bars(window('seven_day', 79), window('five_hour', 32)), expected);
  });

  test('colours each by its own window', () => {
    assert.deepEqual(bars(window('five_hour', 34), window('seven_day', 88)), [['five_hour', null], ['seven_day', 'yellow']]);
    assert.deepEqual(bars(window('five_hour', 90), window('seven_day', 100)), [['five_hour', 'yellow'], ['seven_day', 'red']]);
  });

  test('lets a fuller weekly window stand in for the week only once that one has a tone', () => {
    const base = [window('five_hour', 20), window('seven_day', 50)];
    assert.deepEqual(bars(...base, window('seven_day_opus', 90)), [['five_hour', null], ['seven_day_opus', 'yellow']]);
    assert.deepEqual(bars(...base, window('seven_day_sonnet', 100)), [['five_hour', null], ['seven_day_sonnet', 'red']]);
    assert.deepEqual(bars(...base, window('seven_day_opus', 84)), [['five_hour', null], ['seven_day', null]]);
  });

  test('keeps a soft or elapsed 5-hour window in front, empty', () => {
    const expected = [['five_hour', null, 'empty'], ['seven_day', null]];
    assert.deepEqual(bars(window('five_hour', 100, { soft: true }), window('seven_day', 40)), expected);
    assert.deepEqual(bars(window('five_hour', 100, elapsed), window('seven_day', 40)), expected);
  });

  test('leaves out an elapsed week', () => {
    assert.deepEqual(bars(window('five_hour', 20), window('seven_day', 100, elapsed)), [['five_hour', null]]);
  });

  test('falls back to every window when none binds', () => {
    const all = [window('five_hour', 90, elapsed), window('seven_day', 95, elapsed)];
    assert.deepEqual(bindingWindows(usage(all)), all);
    assert.deepEqual(bars(...all), [['five_hour', null], ['seven_day', null]]);
  });

  test('is one fill for a single window', () => {
    assert.deepEqual(rows(usage([window('primary', 40)]), 'openai'), [['primary', null]]);
  });

  test('always shows red when the provider says the limit is reached', () => {
    const reached = (...windows: UsageWindow[]) => rows(usage(windows, { limitReached: true }), 'openai');
    assert.deepEqual(reached(window('primary', 40), window('secondary', 50)), [['primary', 'red'], ['secondary', null]]);
    assert.deepEqual(reached(window('primary', 100, { soft: true }), window('secondary', 50)), [
      ['primary', null, 'empty'],
      ['secondary', 'red'],
    ]);
    assert.deepEqual(reached(window('primary', 40), window('secondary', 100)), [['primary', null], ['secondary', 'red']]);
  });

  test('is null without a reading', () => {
    assert.equal(barWindows(null, 'anthropic'), null);
    assert.equal(barWindows(usage([]), 'anthropic'), null);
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
