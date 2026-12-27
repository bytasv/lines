import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { pushPrompt } from '../../web/src/lib/pushPrompt.ts';

/** Tested from the server's runner, like `pointer.test.ts`: `web/` has none. */
describe('pushPrompt', () => {
  const fresh = { alertsEnabled: true, permission: 'default', supported: true, needsHomeScreen: false } as const;

  test('alerts that are off need nothing', () => {
    assert.equal(pushPrompt({ ...fresh, alertsEnabled: false }), null);
    assert.equal(pushPrompt({ ...fresh, alertsEnabled: false, permission: 'denied', needsHomeScreen: true }), null);
  });

  test('a granted permission needs nothing', () => {
    assert.equal(pushPrompt({ ...fresh, permission: 'granted' }), null);
  });

  test('a device that was never asked can be asked', () => {
    assert.equal(pushPrompt(fresh), 'ask');
  });

  test('a refusal is blocked', () => {
    assert.equal(pushPrompt({ ...fresh, permission: 'denied' }), 'blocked');
  });

  test('an iOS Safari tab needs the home screen, though it reads as denied', () => {
    assert.equal(
      pushPrompt({ ...fresh, permission: 'denied', supported: false, needsHomeScreen: true }),
      'home-screen',
    );
  });

  test('a browser without push is not asked', () => {
    assert.equal(pushPrompt({ ...fresh, supported: false }), 'blocked');
  });
});
