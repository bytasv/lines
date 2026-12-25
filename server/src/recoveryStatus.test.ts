import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionMeta } from '@lines/shared';
import { claudeConnection, recoveryText, sessionRecoveryText } from '../../web/src/lib/recoveryStatus.ts';
import { isAuthFailureMessage } from './auth.ts';

/**
 * What the status line and the usage popover say about the Claude connection
 * (web/src/lib/recoveryStatus.ts), tested here because this is the repo's runner.
 */

const session = (id: string, extra: Partial<SessionMeta>): SessionMeta =>
  ({ id, name: id, model: 'claude-opus-5-6', status: 'running', ...extra }) as SessionMeta;

const connection = (
  list: SessionMeta[],
  extra: Partial<Parameters<typeof claudeConnection>[0]> = {},
) =>
  claudeConnection({
    sessions: Object.fromEntries(list.map((s) => [s.id, s])),
    sessionMachine: {},
    primaryDeviceId: 'here',
    isGuest: false,
    loginNeeded: false,
    ...extra,
  });

const FAILED: Partial<SessionMeta> = { status: 'error', errorKind: 'auth' };

test('nothing is said while all is well', () => {
  assert.equal(connection([session('a', {}), session('b', { status: 'idle' })]), null);
  assert.equal(sessionRecoveryText(session('a', {})), null);
  assert.equal(sessionRecoveryText(undefined), null);
});

test('the state that needs the user most is named first', () => {
  const all = [
    session('a', { recovering: 'overloaded' }),
    session('b', { recovering: 'auth' }),
    session('c', { recovering: 'offline' }),
    session('d', FAILED),
  ];
  assert.equal(connection(all, { loginNeeded: true })?.state, 'signed-out');
  assert.equal(connection(all.slice(0, 3))?.state, 'offline');
  assert.equal(connection(all.slice(0, 2))?.state, 'auth');
  assert.equal(connection(all.slice(0, 1))?.state, 'overloaded');
});

test('more than one session in that state is counted', () => {
  assert.equal(connection([session('a', { recovering: 'auth' })])?.text, 'Renewing Claude login…');
  const two = [
    session('a', { recovering: 'auth' }),
    session('b', { recovering: 'auth' }),
    session('c', { recovering: 'overloaded' }),
  ];
  assert.equal(connection(two)?.text, 'Renewing Claude login… · 2 sessions');
});

test('a sign-out shows only while a session is stopped by it and the login is missing', () => {
  assert.equal(connection([session('a', FAILED)], { loginNeeded: true })?.text, 'Signed out of Claude');
  assert.equal(connection([session('a', FAILED)]), null, 'signed in again');
  assert.equal(connection([session('a', { status: 'idle' })], { loginNeeded: true }), null);
  assert.equal(connection([session('a', { ...FAILED, archived: true })], { loginNeeded: true }), null);
});

test('sessions on another machine and a guest view do not count', () => {
  const list = [session('a', { recovering: 'auth' })];
  assert.equal(connection(list, { sessionMachine: { a: 'there' } }), null);
  assert.equal(connection(list, { sessionMachine: { a: 'here' } })?.state, 'auth');
  assert.equal(connection(list, { isGuest: true }), null);
});

test('an OpenAI session names OpenAI, and says nothing about Claude', () => {
  const codex = session('a', { model: 'gpt-6.2-sol', recovering: 'overloaded' });
  assert.equal(sessionRecoveryText(codex), 'OpenAI is overloaded, retrying…');
  assert.equal(connection([codex]), null);
});

test('a stale reason on a session that is not running is not shown', () => {
  const stale = session('a', { status: 'idle', recovering: 'auth' });
  assert.equal(sessionRecoveryText(stale), null);
  assert.equal(connection([stale]), null);
});

test('our own words never read as an auth failure', () => {
  for (const reason of ['auth', 'overloaded', 'offline'] as const) {
    assert.equal(isAuthFailureMessage(recoveryText(reason)), false);
  }
  const out = connection([session('a', FAILED)], { loginNeeded: true })!;
  assert.equal(isAuthFailureMessage(`${out.text} ${out.hint}`), false);
});
