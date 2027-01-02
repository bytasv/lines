import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { McpSignIns, OWN_CLIENT_NOT_HERE, SSE_NOT_HERE } from './mcpClient.ts';
import { McpConnections } from './mcpConnections.ts';
import { createStore } from './store.ts';

/**
 * Status and sign-in against a server of our own that asks for one: the protocol's discovery,
 * registration, code exchange and renewal, for real.
 */
const BACK = 'http://127.0.0.1:9/mcp-oauth/callback';
let base = '';
let access = 'access-1';
let registered = 0;
let challenge = '';
const granted: string[] = [];
let renewable = true;

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString();
  const json = (code: number, value: unknown, headers: Record<string, string> = {}) => res.writeHead(code, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value));
  const url = new URL(req.url!, base);
  if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return void json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
  if (url.pathname.startsWith('/.well-known/')) {
    return void json(200, {
      issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`,
      response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'],
    });
  }
  if (url.pathname === '/register') return void json(201, { ...JSON.parse(body), client_id: `client-${++registered}` });
  if (url.pathname === '/token') {
    const form = new URLSearchParams(body);
    granted.push(form.get('grant_type')!);
    if (form.get('grant_type') === 'authorization_code') {
      const proof = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
      if (form.get('code') !== 'the-code' || proof !== challenge) return void json(400, { error: 'invalid_grant' });
      return void json(200, { access_token: access, token_type: 'bearer', expires_in: 3600, refresh_token: 'lasting' });
    }
    if (!renewable || form.get('refresh_token') !== 'lasting') return void json(400, { error: 'invalid_grant' });
    access = 'access-2';
    return void json(200, { access_token: access, token_type: 'bearer', expires_in: 3600 });
  }
  if (url.pathname !== '/mcp' && url.pathname !== '/open') return void json(404, {});
  if (url.pathname === '/mcp' && req.headers.authorization !== `Bearer ${access}`) {
    return void json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` });
  }
  if (req.method !== 'POST') return void res.writeHead(405).end();
  const call = JSON.parse(body);
  if (call.id === undefined) return void res.writeHead(202).end();
  const result =
    call.method === 'initialize'
      ? { protocolVersion: call.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 't', version: '1' } }
      : { tools: [{ name: 'list_trees', inputSchema: { type: 'object' } }] };
  json(200, { jsonrpc: '2.0', id: call.id, result });
});
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

function make() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-mcp-client-'));
  const store = createStore(root);
  const connections = new McpConnections(store);
  const add = (input: object, headers?: Record<string, string>) => {
    const result = connections.add({ enabled: true, transport: 'http', ...input } as never, headers);
    assert.ok(result.ok, JSON.stringify(result));
    return result.connection;
  };
  return { root, store, connections, add, signIns: () => new McpSignIns(connections, store) };
}
const statusOf = async (s: McpSignIns, name: string) => (await s.check()).find((x) => x.name === name)!;

test('each connection says how it is, and one that Gemini cannot use says why', async () => {
  const h = make();
  h.add({ name: 'open', url: `${base}/open` });
  h.add({ name: 'garden', url: `${base}/mcp` });
  h.add({ name: 'old', url: `${base}/sse`, transport: 'sse' });
  h.add({ name: 'off', url: `${base}/open`, enabled: false });
  h.add({ name: 'gone', url: 'http://127.0.0.1:1/mcp' });
  const s = h.signIns();
  const all = Object.fromEntries((await s.check()).map((x) => [x.name, x]));
  assert.deepEqual(all.open, { name: 'open', status: 'connected', tools: ['list_trees'] });
  assert.equal(all.garden!.status, 'needs-auth');
  assert.deepEqual(all.old, { name: 'old', status: 'failed', error: SSE_NOT_HERE });
  assert.equal(all.off!.status, 'disabled');
  assert.equal(all.gone!.status, 'failed');
  assert.deepEqual(Object.keys(s.configs()).sort(), ['garden', 'gone', 'open'], 'one that speaks SSE would fail every turn');
});

test('a sign-in through the browser connects it, outlives a restart, is renewed in time, and stays out of sight', async () => {
  const h = make();
  const garden = h.add({ name: 'garden', url: `${base}/mcp` });
  const s = h.signIns();
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (...parts: unknown[]) => void warned.push(parts.join(' '));
  try {
    const started = await s.start('garden', BACK);
    assert.ok('authUrl' in started, JSON.stringify(started));
    const visit = new URL(started.authUrl);
    assert.equal(visit.origin + visit.pathname, `${base}/authorize`);
    assert.equal(visit.searchParams.get('redirect_uri'), BACK);
    assert.equal(visit.searchParams.get('state'), started.state);
    challenge = visit.searchParams.get('code_challenge')!;
    assert.ok('error' in (await s.complete('garden', `${BACK}?state=${started.state}`)), 'no code, no sign-in');
    assert.deepEqual(await s.complete('garden', `${BACK}?code=the-code&state=${started.state}`), { ok: true });
    assert.ok('error' in (await s.complete('garden', `${BACK}?code=the-code&state=${started.state}`)), 'good for once');
    assert.equal((await statusOf(s, 'garden')).status, 'connected');

    const file = path.join(h.root, 'mcp-tokens.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(h.connections.list()).includes('access-1'));
    const again = h.signIns();
    assert.equal(again.due, false);
    assert.deepEqual((again.configs().garden as { headers: unknown }).headers, { Authorization: 'Bearer access-1' });

    const held = JSON.parse(fs.readFileSync(file, 'utf8'));
    held[garden.id].expiresAt = Date.now() + 1000;
    fs.writeFileSync(file, JSON.stringify(held));
    const late = h.signIns();
    assert.equal(late.due, true);
    await Promise.all([late.renew(), late.renew()]);
    assert.equal(granted.filter((g) => g === 'refresh_token').length, 1, 'once, however many ask');
    assert.deepEqual((late.configs().garden as { headers: unknown }).headers, { Authorization: 'Bearer access-2' });
    assert.equal(late.due, false);

    // One the server takes back needs a new sign-in, and is not offered any more.
    renewable = false;
    const now = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(now[garden.id].tokens.refresh_token, 'lasting');
    now[garden.id].expiresAt = Date.now() - 1000;
    fs.writeFileSync(file, JSON.stringify(now));
    const spent = h.signIns();
    await spent.renew();
    assert.equal((spent.configs().garden as { headers?: unknown }).headers, undefined);
    assert.equal((await statusOf(spent, 'garden')).status, 'needs-auth');
  } finally {
    console.warn = warn;
  }
  assert.doesNotMatch(warned.join('\n'), /access-|lasting|the-code/);
});

test('a token is good for the address it was given for, and goes with its connection', async () => {
  const h = make();
  const garden = h.add({ name: 'garden', url: `${base}/mcp` });
  h.store.saveMcpTokens({ [garden.id]: { url: `${base}/mcp`, tokens: { access_token: 'a', token_type: 'bearer' } } });
  assert.ok((h.signIns().configs().garden as { headers?: object }).headers);
  h.connections.update(garden.id, { name: 'garden', transport: 'http', url: `${base}/open`, enabled: true } as never);
  assert.equal((h.signIns().configs().garden as { headers?: object }).headers, undefined);
});

test('a client ID of the user’s own, and a local command, are not signed in to here', async () => {
  const h = make();
  h.add({ name: 'own', url: `${base}/mcp`, oauth: { clientId: 'x' } });
  h.add({ name: 'local', transport: 'stdio', command: 'true' });
  const s = h.signIns();
  assert.deepEqual(await s.start('own', BACK), { error: OWN_CLIENT_NOT_HERE });
  assert.ok('error' in (await s.start('local', BACK)));
});
