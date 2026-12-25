import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthStatus } from '@lines/shared';
import { resultErrorText } from '@lines/shared';
import { AuthManager, isAuthFailureMessage, isOfflineError } from './auth.ts';
import type { Store, StoredAuth } from './store.ts';

test('isAuthFailureMessage matches rejected-token error text', () => {
  const positives = [
    'OAuth token refresh failed: invalid_grant',
    '{"type":"authentication_error","message":"..."}',
    'Invalid bearer token',
    'API Error: 401 Unauthorized',
    'Unauthorized (401)',
    'OAuth token has expired',
    // The CLI's own wording — the words are not adjacent, and it says neither
    // "unauthorized" nor "/login", so every other pattern here misses it.
    'Failed to authenticate. API Error: 401 OAuth access token has expired. Re-authenticate to continue.',
    'OAuth authentication failed',
    'Invalid API key · Please run /login',
    // A revoked token: the reported wording, plus the 403 the CLI raises it on.
    // Says "revoked", not "expired", and carries no literal "Unauthorized".
    'Failed to authenticate. API Error: 401 OAuth access token has been revoked.',
    'API Error: 403 {"type":"error","error":{"message":"OAuth token has been revoked"}}',
    'API Error: 403 Forbidden',
    'Failed to authenticate: OAuth session expired and could not be refreshed',
    '{"type":"authentication_failed","message":"..."}',
    'Your account does not have access to Claude. Please login again to continue.',
  ];
  for (const message of positives) {
    assert.equal(isAuthFailureMessage(message), true, message);
  }
});

test('isAuthFailureMessage ignores ordinary failures', () => {
  const negatives = [
    'read ECONNRESET',
    'Claude Code process exited with code 1',
    'Request timed out',
    '{"type":"rate_limit_error"}',
    'API Error: 500 Internal Server Error',
    'API Error: 400 Bad Request',
    // A prompt or tool output quoting the word must not log the user out.
    'The endpoint returns unauthorized for anonymous callers — add a test.',
    'Error: 4011 rows written',
    // The words the revoked/403 patterns key off, but not about our token.
    'Bash tool failed: the deploy key was revoked by the admin — rotate it.',
    'The endpoint returns 403 for anonymous callers — add a test.',
    'Error: 4031 rows written',
  ];
  for (const message of negatives) {
    assert.equal(isAuthFailureMessage(message), false, message);
  }
});

const LIVE_AUTH: StoredAuth = {
  version: 1,
  accessToken: 'old-access',
  refreshToken: 'old-refresh',
  expiresAt: Date.now() + 60 * 60_000,
  scopes: [],
};

function makeManager(initial: StoredAuth | null) {
  let saved = initial;
  const store = {
    loadAuth: () => saved,
    saveAuth: (auth: StoredAuth) => {
      saved = auth;
    },
    deleteAuth: () => {
      saved = null;
    },
  } as unknown as Store;

  const manager = new AuthManager(store);
  const changes: AuthStatus[] = [];
  let refreshes = 0;
  manager.onChange = (status) => changes.push(status);
  manager.onRefresh = () => refreshes++;
  return { manager, changes, refreshCount: () => refreshes, stored: () => saved };
}

/** Swap global fetch for the duration of one test; returns the call count. */
function stubFetch(t: { after: (fn: () => void) => void }, respond: () => Response) {
  const original = globalThis.fetch;
  const calls = { count: 0 };
  globalThis.fetch = (async () => {
    calls.count++;
    return respond();
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const okToken = () =>
  new Response(
    JSON.stringify({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );

test('handleTokenRejected reports signed-out without a request when logged out', async (t) => {
  const calls = stubFetch(t, okToken);
  const { manager, changes } = makeManager(null);

  assert.deepEqual(await manager.handleTokenRejected(), { outcome: 'signed-out' });

  assert.equal(calls.count, 0);
  assert.deepEqual(changes, []);
});

test('handleTokenRejected recovers silently when the refresh token still works', async (t) => {
  const calls = stubFetch(t, okToken);
  const { manager, changes, refreshCount, stored } = makeManager({ ...LIVE_AUTH });

  assert.deepEqual(await manager.handleTokenRejected(), { outcome: 'refreshed' });

  assert.equal(calls.count, 1);
  assert.equal(manager.isLoggedIn(), true);
  assert.equal(stored()?.accessToken, 'new-access');
  assert.equal(refreshCount(), 1);
  // No logout, so no authStatus broadcast and no login modal.
  assert.deepEqual(changes, []);
});

test('handleTokenRejected logs out on invalid_grant, which opens the login modal', async (t) => {
  const calls = stubFetch(t, () => new Response('{"error":"invalid_grant"}', { status: 400 }));
  const { manager, changes, stored } = makeManager({ ...LIVE_AUTH });

  assert.deepEqual(await manager.handleTokenRejected(), { outcome: 'signed-out' });

  assert.equal(calls.count, 1);
  assert.equal(manager.isLoggedIn(), false);
  assert.equal(stored(), null);
  assert.deepEqual(changes, [{ loggedIn: false } satisfies AuthStatus]);
});

test('ensureFreshToken refreshes a token inside the refresh margin', async (t) => {
  const calls = stubFetch(t, okToken);
  // 1 minute left: inside the 5-minute refresh margin.
  const { manager, stored } = makeManager({ ...LIVE_AUTH, expiresAt: Date.now() + 60_000 });

  assert.equal(await manager.ensureFreshToken(), 'new-access');
  assert.equal(calls.count, 1);
  assert.equal(stored()?.accessToken, 'new-access');
});

test('ensureFreshToken joins a recovery refresh instead of handing back the rejected token', async (t) => {
  const calls = stubFetch(t, okToken);
  // Far from expiry — the case the margin check alone gets wrong: a token revoked
  // server-side is still "fresh" by the clock, so a Retry racing the recovery used
  // to spawn its new query on the same dead credential.
  const { manager } = makeManager({ ...LIVE_AUTH });

  const recovery = manager.handleTokenRejected();
  assert.equal(await manager.ensureFreshToken(), 'new-access');

  assert.deepEqual(await recovery, { outcome: 'refreshed' });
  assert.equal(calls.count, 1);
});

test('a failed recovery refresh still yields the token in hand, rather than refusing the turn', async (t) => {
  // A 5xx at the token endpoint says nothing about whether the access token works.
  stubFetch(t, () => new Response('boom', { status: 500 }));
  const { manager } = makeManager({ ...LIVE_AUTH });

  const recovery = manager.handleTokenRejected();
  assert.equal(await manager.ensureFreshToken(), 'old-access');
  assert.equal((await recovery).outcome, 'refresh-failed');
});

test('ensureFreshToken throws AuthRequiredError when logged out', async (t) => {
  const calls = stubFetch(t, okToken);
  const { manager } = makeManager(null);

  await assert.rejects(() => manager.ensureFreshToken(), { name: 'AuthRequiredError' });
  assert.equal(calls.count, 0);
});

test('isOfflineError tells "no route to the network" from "the endpoint said no"', () => {
  const offline = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH']) {
    assert.equal(isOfflineError(offline(code)), true, code);
  }
  // A refusal that did reach the endpoint, and everything that is not a fetch
  // failure at all: the caller must not hold the turn waiting for connectivity.
  assert.equal(isOfflineError(offline('EPERM')), false);
  assert.equal(isOfflineError(new TypeError('fetch failed')), false);
  assert.equal(isOfflineError(new Error('Token refresh failed (500)')), false);
  assert.equal(isOfflineError('ENOTFOUND'), false);
});

test('a second rejection right after a refresh reuses it instead of rotating again', async (t) => {
  // Two sessions failing on the same rotated token. Without the memo the second
  // rejection rotates the refresh token again — and a lost race there is fatal.
  const calls = stubFetch(t, okToken);
  const { manager } = makeManager({ ...LIVE_AUTH });

  assert.deepEqual(await manager.handleTokenRejected(), { outcome: 'refreshed' });
  assert.deepEqual(await manager.handleTokenRejected(), { outcome: 'refreshed' });

  assert.equal(calls.count, 1);
});

test('a rejection of a replaced token asks for no request, however late it lands', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const calls = stubFetch(t, okToken);
  const { manager, stored } = makeManager({ ...LIVE_AUTH });

  // The current token is really refreshed.
  assert.deepEqual(await manager.handleTokenRejected('old-access'), { outcome: 'refreshed' });
  assert.equal(calls.count, 1);

  // Well past the RECENT_REFRESH_MS memo, a slow session reports the old token.
  t.mock.timers.tick(60_000);
  assert.equal(manager.isSuperseded('old-access'), true);
  assert.deepEqual(await manager.handleTokenRejected('old-access'), { outcome: 'refreshed' });
  assert.equal(await manager.forceRefresh('old-access'), 'new-access');
  assert.equal(calls.count, 1, 'the token everyone moved to is left alone');
  assert.equal(stored()?.accessToken, 'new-access');

  // The current one being refused is news again.
  assert.equal(manager.isSuperseded('new-access'), false);
  await manager.handleTokenRejected('new-access');
  assert.equal(calls.count, 2);
});

test('an unknown token never counts as replaced, and signed out stays signed out', async (t) => {
  const calls = stubFetch(t, okToken);
  const { manager } = makeManager({ ...LIVE_AUTH });
  assert.equal(manager.isSuperseded(undefined), false);
  assert.equal(manager.isSuperseded(null), false);

  const out = makeManager(null).manager;
  assert.equal(out.isSuperseded('old-access'), false);
  assert.deepEqual(await out.handleTokenRejected('old-access'), { outcome: 'signed-out' });
  assert.equal(calls.count, 0);
});

test('handleTokenRejected keeps the session logged in on a 5xx', async (t) => {
  const calls = stubFetch(t, () => new Response('boom', { status: 500 }));
  const { manager, changes, stored } = makeManager({ ...LIVE_AUTH });

  const rejection = await manager.handleTokenRejected();

  assert.equal(rejection.outcome, 'refresh-failed');
  // The status code reaches the user through authRefusalMessage, so it has to survive.
  assert.match(
    String(rejection.outcome === 'refresh-failed' && (rejection.error as Error).message),
    /500/,
  );
  assert.equal(calls.count, 1);
  // The case that used to dead-end silently: still signed in, token untouched.
  assert.equal(manager.isLoggedIn(), true);
  assert.equal(stored()?.accessToken, 'old-access');
  assert.deepEqual(changes, []);
});

test('handleTokenRejected keeps the session logged in on a network error', async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('getaddrinfo ENOTFOUND');
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const { manager, changes, stored } = makeManager({ ...LIVE_AUTH });

  assert.equal((await manager.handleTokenRejected()).outcome, 'refresh-failed');

  assert.equal(manager.isLoggedIn(), true);
  assert.equal(stored()?.accessToken, 'old-access');
  assert.deepEqual(changes, []);
});

test('a failed proactive refresh schedules a retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = stubFetch(t, () => new Response('boom', { status: 500 }));
  // Already past the proactive margin, so the timer is scheduled at delay 0.
  makeManager({ ...LIVE_AUTH, expiresAt: Date.now() + 10 * 60_000 });

  t.mock.timers.tick(1);
  // Drain microtasks so the rejected refresh settles and reschedules; real
  // timers are mocked, so there is nothing else to wait on.
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(calls.count, 1);

  t.mock.timers.tick(60_000); // first backoff step
  assert.equal(calls.count, 2);
});

test('concurrent rejections share one refresh', async (t) => {
  const calls = stubFetch(t, okToken);
  const { manager } = makeManager({ ...LIVE_AUTH });

  const outcomes = await Promise.all([
    manager.handleTokenRejected(),
    manager.handleTokenRejected(),
    manager.handleTokenRejected(),
  ]);

  assert.equal(calls.count, 1);
  // All three sessions get to say "renewed — Retry", not just the one that raced first.
  assert.deepEqual(outcomes, [
    { outcome: 'refreshed' },
    { outcome: 'refreshed' },
    { outcome: 'refreshed' },
  ]);
});

test('resultErrorText prefers result, then joins errors', () => {
  assert.equal(resultErrorText({ result: 'done', errors: ['ignored'] }), 'done');
  assert.equal(resultErrorText({ errors: ['first', 'second'] }), 'first\nsecond');
  assert.equal(resultErrorText({ errors: ['kept', 42, null, ''] }), 'kept');
  assert.equal(resultErrorText({}), '');
});
