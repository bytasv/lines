import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MCP_NEEDS_CLIENT_ID_TEXT, type ServerMessage, type SessionMeta, type SessionStatus } from '@lines/shared';
import { refreshCodexCli } from './codexCli.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { McpConnections } from './mcpConnections.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';

/**
 * The two halves of "a connection the user just added can actually be used".
 *
 * `ensureSession` freezes `mcpServers` into a query when it is created, so
 * without `applyMcpServers` a new connection exists for no running session —
 * reports no status, and can never be authorized. And without `warmQuery` a
 * session that has never run a turn has no query to authorize *through*, which
 * left the Authorize button reachable only by accident.
 */

const meta = (id: string, status: SessionStatus = 'done'): SessionMeta =>
  ({
    id,
    name: id,
    cwd: '/tmp',
    model: 'claude-opus-5-5',
    permissionMode: 'default',
    status,
    createdAt: 1,
  }) as SessionMeta;

/** Whatever the stubbed worker should do for one ask, keyed by method. */
type Answers = {
  mcpSetServers?: (sessionId: string, servers: Record<string, unknown>) => unknown;
  mcpWarm?: (sessionId: string) => unknown;
  mcpStatus?: (sessionId: string) => unknown;
  mcpAuthStart?: (sessionId: string) => unknown;
};

function harness(metas: SessionMeta[], answers: Answers = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-mcplive-'));
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify(metas));
  const store = createStore(root);
  const broadcasts: ServerMessage[] = [];
  const mcp = new McpConnections(store);
  const sessions = new SessionManager(
    store,
    new GuardAllowlist(store),
    (msg) => broadcasts.push(msg),
    undefined,
    mcp,
  );
  // Every call the stub saw, so a test can assert on what was *not* called too.
  const calls: string[] = [];
  // Kept apart from `calls`: a warm closes a query it cannot vouch for as a
  // matter of course, and most tests are not about that.
  const closes: string[] = [];
  const answer = <K extends keyof Answers>(method: K, fallback: unknown) =>
    (async (sessionId: string, ...rest: unknown[]) => {
      calls.push(`${method}:${sessionId}`);
      const fn = answers[method] as ((...a: unknown[]) => unknown) | undefined;
      if (!fn) return fallback;
      const out = fn(sessionId, ...(rest as [never]));
      if (out instanceof Error) throw out;
      return out;
    });
  sessions.attachWorker({
    push: () => {},
    close: (sessionId: string) => closes.push(sessionId),
    mcpSetServers: answer('mcpSetServers', { result: { errors: {} }, servers: [] }),
    mcpWarm: answer('mcpWarm', []),
    mcpStatus: answer('mcpStatus', []),
    mcpAuthStart: answer('mcpAuthStart', {}),
  } as never);
  return { sessions, mcp, broadcasts, calls, closes };
}

const statuses = (...names: string[]) => names.map((name) => ({ name, status: 'needs-auth' }));

test('applyMcpServers pushes the connection list at every session and broadcasts status', async () => {
  const h = harness([meta('s1'), meta('s2')], {
    mcpSetServers: (sessionId) => ({
      result: { added: ['figma'], removed: [], errors: {} },
      servers: statuses('figma', sessionId),
    }),
  });
  const added = h.mcp.add({ name: 'figma', transport: 'http', url: 'https://mcp.figma.com/mcp', enabled: true });
  assert.ok(!('error' in added));

  await h.sessions.applyMcpServers();

  assert.deepEqual(h.calls.sort(), ['mcpSetServers:s1', 'mcpSetServers:s2']);
  // One account-wide message keyed by session, not two session-scoped ones: see
  // the `mcpStatuses` comment in shared/types.ts for why the shape matters.
  const status = h.broadcasts.filter((m) => m.type === 'mcpStatuses');
  assert.equal(status.length, 1);
  assert.deepEqual(
    Object.keys((status[0] as { statuses: Record<string, unknown> }).statuses).sort(),
    ['s1', 's2'],
  );
});

test('applyMcpServers sends the config with its header values, not the synced form', async () => {
  let sent: Record<string, unknown> | undefined;
  const h = harness([meta('s1')], {
    mcpSetServers: (_id, servers) => {
      sent = servers;
      return { result: { errors: {} }, servers: [] };
    },
  });
  const added = h.mcp.add(
    { name: 'figma', transport: 'http', url: 'https://mcp.figma.com/mcp', headerKeys: ['Authorization'], enabled: true },
    { Authorization: 'Bearer secret' },
  );
  assert.ok(!('error' in added));

  await h.sessions.applyMcpServers();

  // serverConfigs() is the one shape carrying credential values — the whole
  // point of pushing this rather than the blob the browser sees.
  assert.deepEqual(sent?.figma, {
    type: 'http',
    url: 'https://mcp.figma.com/mcp',
    headers: { Authorization: 'Bearer secret' },
  });
});

test('a session with no live query is a no-op, and does not stop the others', async () => {
  const h = harness([meta('s1'), meta('s2')], {
    mcpSetServers: (sessionId) =>
      sessionId === 's1'
        ? new Error('no-live-session')
        : { result: { errors: {} }, servers: statuses('figma') },
  });
  await h.sessions.applyMcpServers();
  const status = h.broadcasts.filter((m) => m.type === 'mcpStatuses');
  assert.equal(status.length, 1);
  assert.deepEqual(Object.keys((status[0] as { statuses: Record<string, unknown> }).statuses), ['s2']);
});

test('applyMcpServers never warms — a Settings edit must not spawn a CLI child', async () => {
  const h = harness([meta('s1')], { mcpSetServers: () => new Error('no-live-session') });
  await h.sessions.applyMcpServers();
  assert.deepEqual(h.calls, ['mcpSetServers:s1']);
});

test('a status read only warms when asked to', async () => {
  const h = harness([meta('s1')], { mcpStatus: () => statuses('figma') });
  await h.sessions.mcpServerStatus('s1');
  assert.deepEqual(h.calls, ['mcpStatus:s1']);

  const warmed = harness([meta('s1')], { mcpWarm: () => statuses('figma') });
  assert.deepEqual(await warmed.sessions.mcpServerStatus('s1', { warm: true }), statuses('figma'));
  assert.deepEqual(warmed.calls, ['mcpWarm:s1']);
});

test('a warm never closes a query mid-turn, whatever token it was spawned with', async () => {
  // No token on record for a running query (a bridge restart mid-turn, say) reads
  // as a mismatch, and closing on it killed the turn on a Refresh click.
  const h = harness([meta('s1', 'running')], { mcpWarm: () => statuses('figma') });
  assert.deepEqual(await h.sessions.mcpServerStatus('s1', { warm: true }), statuses('figma'));
  assert.deepEqual(h.closes, [], 'the running turn kept its CLI child');

  // Nor was the current token recorded for it, so once the turn is over the
  // mismatch still recycles the query onto that token.
  h.sessions.get('s1')!.status = 'done';
  await h.sessions.mcpServerStatus('s1', { warm: true });
  assert.deepEqual(h.closes, ['s1']);
});

test('startMcpAuth warms a session with no query, then completes on the retry', async () => {
  // The case the feature exists for: the user added a connection and has not run
  // a turn, so leg 1 has no query to run against until one is brought up.
  let attempts = 0;
  const h = harness([meta('s1')], {
    mcpWarm: () => statuses('figma'),
    mcpAuthStart: () =>
      ++attempts === 1
        ? new Error('no-live-session')
        : { authUrl: 'https://www.figma.com/oauth/mcp?state=abc', state: 'abc', callbackExpected: true },
  });

  const started = await h.sessions.startMcpAuth('s1', 'figma', 'http://127.0.0.1:8787/mcp-oauth/callback');

  assert.deepEqual(started, { authUrl: 'https://www.figma.com/oauth/mcp?state=abc', state: 'abc' });
  assert.deepEqual(h.calls, ['mcpAuthStart:s1', 'mcpWarm:s1', 'mcpAuthStart:s1']);
});

test('a worker too old to warm falls back to the pre-warm copy, not a broken-feature error', async () => {
  // An older worker has no `mcpWarm` case, so it answers for a session it holds
  // no query for — which is exactly the situation the old copy described.
  const h = harness([meta('s1')], {
    mcpWarm: () => new Error('no-live-session'),
    mcpAuthStart: () => new Error('no-live-session'),
  });
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'figma', 'http://127.0.0.1:8787/mcp-oauth/callback'), {
    error: 'Start a turn in this session first — authorizing needs a running query.',
  });
});

test('an already-authorized server is a success, not a missing-URL failure', async () => {
  const h = harness([meta('s1')], { mcpAuthStart: () => ({ callbackExpected: false }) });
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'figma', 'http://127.0.0.1:8787/mcp-oauth/callback'), {
    alreadyAuthorized: true,
  });
});

test('a dead worker is reported as such rather than retried through a warm', async () => {
  const h = harness([meta('s1')], { mcpAuthStart: () => new Error('worker-unavailable') });
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'figma', 'http://127.0.0.1:8787/mcp-oauth/callback'), {
    error: 'The Lines worker is not reachable right now.',
  });
  assert.deepEqual(h.calls, ['mcpAuthStart:s1']);
});

test('nothing is broadcast when no session had a live query to update', async () => {
  const h = harness([meta('s1')], { mcpSetServers: () => new Error('no-live-session') });
  await h.sessions.applyMcpServers();
  assert.deepEqual(h.broadcasts.filter((m) => m.type === 'mcpStatuses'), []);
});

const CALLBACK = 'http://127.0.0.1:8787/mcp-oauth/callback';
const NO_REGISTRATION = 'SDK auth failed: Incompatible auth server: does not support dynamic client registration';
const cliAuth = (clientId: string) => ({
  authUrl: `https://login.test/authorize?client_id=${clientId}&state=abc`,
  redirectScheme: 'localhost',
  callbackExpected: true,
  state: 'abc',
});
const connect = (h: ReturnType<typeof harness>, clientId?: string) =>
  h.mcp.add({
    name: 'figma',
    transport: 'http',
    url: 'https://mcp.figma.com/mcp',
    ...(clientId ? { oauth: { clientId } } : {}),
  });

test('a server that refuses registration says to add a client ID, on the first try and the retry', async () => {
  const first = harness([meta('s1')], { mcpAuthStart: () => new Error(NO_REGISTRATION) });
  connect(first);
  assert.deepEqual(await first.sessions.startMcpAuth('s1', 'figma', CALLBACK), { error: MCP_NEEDS_CLIENT_ID_TEXT });

  let attempts = 0;
  const retry = harness([meta('s1')], {
    mcpAuthStart: () => new Error(++attempts === 1 ? 'no-live-session' : NO_REGISTRATION),
  });
  connect(retry);
  assert.deepEqual(await retry.sessions.startMcpAuth('s1', 'figma', CALLBACK), { error: MCP_NEEDS_CLIENT_ID_TEXT });
  assert.equal(attempts, 2);
});

test('the raw registration error is replaced in a status reading too', async () => {
  const h = harness([meta('s1')], {
    mcpStatus: () => [{ name: 'figma', status: 'failed', error: NO_REGISTRATION }],
  });
  assert.equal((await h.sessions.mcpServerStatus('s1'))[0].error, MCP_NEEDS_CLIENT_ID_TEXT);
});

test('a sign-in the CLI completes is marked, along with whether it can be confirmed', async () => {
  let status = 'needs-auth';
  const h = harness([meta('s1')], {
    mcpAuthStart: () => cliAuth('app'),
    mcpStatus: () => [{ name: 'figma', status }],
  });
  connect(h, 'app');
  const started = { authUrl: cliAuth('app').authUrl, state: 'abc', cliCallback: true };
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'figma', CALLBACK), started);
  status = 'connected';
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'figma', CALLBACK), { ...started, wasConnected: true });
});

test('a query created before the client ID was entered is replaced, not trusted', async () => {
  // CLI 2.1.211 keeps signing in with the config its query started with.
  for (const stale of [new Error(NO_REGISTRATION), cliAuth('old-app')]) {
    let attempts = 0;
    const h = harness([meta('s1')], { mcpAuthStart: () => (++attempts === 1 ? stale : cliAuth('app')) });
    connect(h, 'app');
    const started = await h.sessions.startMcpAuth('s1', 'figma', CALLBACK);
    assert.ok('authUrl' in started && started.authUrl.includes('client_id=app'));
    assert.deepEqual(h.closes, ['s1']);
  }
});

test('a stale client ID never costs a running turn its query', async () => {
  const h = harness([meta('s1', 'running')], { mcpAuthStart: () => new Error(NO_REGISTRATION) });
  connect(h, 'app');
  const started = await h.sessions.startMcpAuth('s1', 'figma', CALLBACK);
  assert.ok('error' in started && /Let it finish/.test(started.error));
  assert.deepEqual(h.closes, []);
});

const FAST = { intervalMs: 5, timeoutMs: 2_000 };

test('waitForMcpAuth polls until the server reads as connected', async () => {
  let reads = 0;
  const h = harness([meta('s1')], {
    mcpStatus: () => (++reads < 3 ? statuses('figma') : [{ name: 'figma', status: 'connected' }]),
  });
  const result = await h.sessions.waitForMcpAuth('s1', 'figma', FAST);
  assert.deepEqual(result, { ok: true, latest: true, servers: [{ name: 'figma', status: 'connected' }] });
  assert.equal(reads, 3);
});

test('waitForMcpAuth gives up when the query ends, and after its timeout', async () => {
  const dead = harness([meta('s1')], { mcpStatus: () => new Error('no-live-session') });
  const ended = await dead.sessions.waitForMcpAuth('s1', 'figma', FAST);
  assert.ok(!ended.ok && /session .* ended/.test(ended.error ?? ''));

  // An unreachable worker may come back, so it only ever runs out the clock.
  const idle = harness([meta('s1')], { mcpStatus: () => new Error('worker-unavailable') });
  const timedOut = await idle.sessions.waitForMcpAuth('s1', 'figma', { intervalMs: 5, timeoutMs: 40 });
  assert.ok(!timedOut.ok && /not signed in/.test(timedOut.error ?? ''));
});

test('an older wait knows a newer one has taken over', async () => {
  const h = harness([meta('s1')], { mcpStatus: () => statuses('figma') });
  const older = h.sessions.waitForMcpAuth('s1', 'figma', { intervalMs: 5, timeoutMs: 30 });
  const newer = h.sessions.waitForMcpAuth('s1', 'figma', { intervalMs: 5, timeoutMs: 60 });
  assert.equal((await older).latest, false);
  assert.equal((await newer).latest, true);
});

test('a GPT session signs in through codex, which finishes by itself; Gemini through Lines', async () => {
  const codex = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-mcplive-cli-')), 'codex');
  fs.writeFileSync(codex, '#!/bin/sh\necho "codex-cli 99.0.0"\n', { mode: 0o755 });
  process.env.LINES_CODEX_PATH = codex;
  refreshCodexCli();
  const h = harness([{ ...meta('s1'), model: 'gpt-6.3-astra' }, { ...meta('s2'), model: 'agy:gemini-helium' }]);
  h.mcp.add({ name: 'linear', transport: 'http', url: 'https://mcp.linear.app/mcp', enabled: true });
  let signedIn = false;
  const logins: string[] = [];
  h.sessions.attachWorker({
    codexMcpStatus: async () => [{ name: 'linear', runtimeStatus: null, toolsError: signedIn ? null : 'Auth required', authStatus: signedIn ? 'oAuth' : 'notLoggedIn', tools: signedIn ? { list: {} } : {} }],
    codexMcpLogin: async (_: string, name: string) => (logins.push(name), 'https://mcp.linear.app/authorize?state=x'),
  } as never);
  assert.deepEqual(await h.sessions.mcpServerStatus('s1'), [{ name: 'linear', status: 'needs-auth' }]);
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'linear', 'http://127.0.0.1/cb'), { authUrl: 'https://mcp.linear.app/authorize?state=x', cliCallback: true });
  const wait = h.sessions.waitForMcpAuth('s1', 'linear', { intervalMs: 5, timeoutMs: 1000 });
  signedIn = true;
  assert.equal((await wait).ok, true);
  assert.deepEqual(await h.sessions.startMcpAuth('s1', 'linear', 'http://127.0.0.1/cb'), { alreadyAuthorized: true });
  assert.deepEqual(logins, ['linear']);
  // Merely opening the pane asks no server anything.
  assert.deepEqual(await h.sessions.mcpServerStatus('s2'), []);
  assert.match(((await h.sessions.completeMcpAuth('s2', 'linear', 'http://127.0.0.1/cb?code=x&state=y')) as { error: string }).error, /no longer waited for/);
});
