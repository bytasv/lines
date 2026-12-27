import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOURS, clockTime, hasHalfDays, hoursOf, untilNextMinute } from '../../web/src/components/landing/clock.ts';

/** The end of the landing page asks by the reader's own clock (web/src/components/landing/clock.ts). */

const at = (hour: number, minute = 0, second = 0) => new Date(2026, 11, 27, hour, minute, second);

test('each hour of the day has its question, and the small hours are still last night’s', () => {
  const asks = (hour: number, minute?: number) => HOURS.indexOf(hoursOf(at(hour, minute)));
  const [morning, day, evening, night] = [0, 1, 2, 3];
  for (const [hour, expected] of [
    [0, night],
    [4, night],
    [5, morning],
    [10, morning],
    [11, day],
    [17, day],
    [18, evening],
    [21, evening],
    [22, night],
    [23, night],
  ] as const) {
    assert.equal(asks(hour), expected, `${hour}:00`);
    assert.equal(asks(hour, 59), expected, `${hour}:59`);
  }
});

test('every question has an idea to go on from "Hey Lines, "', () => {
  for (const { asks, idea } of HOURS) {
    assert.match(asks, /[.?]$/);
    assert.match(idea, /^[a-z]/);
  }
});

test('the time is told by the kind of clock the reader has', () => {
  assert.equal(clockTime(at(8, 15), false), '08:15');
  assert.equal(clockTime(at(14, 5), false), '14:05');
  assert.equal(clockTime(at(0, 0), false), '00:00');
  assert.equal(clockTime(at(8, 15), true), '8:15 AM');
  assert.equal(clockTime(at(14, 5), true), '2:05 PM');
  assert.equal(clockTime(at(0, 0), true), '12:00 AM');
  assert.equal(clockTime(at(12, 0), true), '12:00 PM');
});

test('which kind that is comes from their own settings', () => {
  assert.equal(hasHalfDays('en-US'), true);
  assert.equal(hasHalfDays('en-GB'), false);
  assert.equal(hasHalfDays('lt-LT'), false);
});

test('it changes with the minute', () => {
  assert.equal(untilNextMinute(at(8, 15, 0)), 60_000);
  assert.equal(untilNextMinute(at(8, 15, 45)), 15_000);
});
