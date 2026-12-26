import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { createServer, type Server, type Socket } from 'node:net';
import { after, test } from 'node:test';
import { WebSocketServer } from 'ws';

// Compressed so the hung-dial case below finishes quickly. Set before the import:
// the constant is read at module load (same pattern as relayClient.supersede.test.ts).
process.env.LINES_RELAY_DIAL_TIMEOUT_MS = '1500';
process.env.LINES_RELAY_STABLE_MS = '300';
process.env.LINES_RELAY_FAST_CAP_MS = '400';
const { RelayClient } = await import('./relayClient.ts');

/**
 * How the bridge presents its device secret when it dials the relay.
 *
 * In a header, never the URL. A URL is what reverse proxies and access logs write
 * down, and this secret is the machine's long-lived credential: anyone who reads
 * it can attach as this machine. The relay still reads the old query form for
 * bridges released before the header (relay/src/agentHeartbeat.test.ts).
 */

const SECRET = 'SECRET-canary-never-in-a-url';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clients: InstanceType<typeof RelayClient>[] = [];
const servers: WebSocketServer[] = [];
const tcpServers: Server[] = [];
const tcpSockets: Socket[] = [];

after(async () => {
  for (const c of clients) c.dispose();
  for (const s of servers) s.close();
  for (const sock of tcpSockets) sock.destroy();
  for (const s of tcpServers) s.close();
  await sleep(50);
});

test('the device secret rides a header, and neither the URL nor the log carries it', async (t) => {
  const printed: string[] = [];
  const original = { log: console.log, warn: console.warn };
  const record = (...args: unknown[]) => void printed.push(args.map(String).join(' '));
  console.log = record;
  console.warn = record;
  t.after(() => Object.assign(console, original));

  const wss = new WebSocketServer({ port: 0 });
  servers.push(wss);
  const dialed = new Promise<IncomingMessage>((resolve) =>
    wss.on('connection', (ws, req) => {
      ws.on('error', () => {});
      resolve(req);
      // And hang up, so the close path — which names the URL it re-dials — runs too.
      ws.close(1011, 'test over');
    }),
  );
  await new Promise<void>((resolve) => wss.on('listening', resolve));
  const { port } = wss.address() as { port: number };

  const client = new RelayClient(`ws://127.0.0.1:${port}`, 'dev-device', SECRET, {
    onChannel: () => {},
    onToken: () => {},
  });
  clients.push(client);
  const req = await dialed;

  assert.equal(req.headers['x-lines-device-secret'], SECRET);
  const url = new URL(req.url ?? '/', 'http://relay');
  assert.equal(url.pathname, '/agent');
  assert.equal(url.searchParams.get('device'), 'dev-device');
  assert.equal(url.searchParams.has('secret'), false, 'the deprecated query form is no longer sent');
  assert.equal(req.url?.includes(SECRET), false);

  await sleep(100);
  assert.ok(printed.some((line) => line.includes('/agent')), 'the dial was logged at all');
  assert.equal(printed.some((line) => line.includes(SECRET)), false, 'the secret is never printed');
});

test('a dial the relay never answers is abandoned and dialled again', async (t) => {
  const original = { log: console.log, warn: console.warn };
  console.log = () => {};
  console.warn = () => {};
  t.after(() => Object.assign(console, original));

  // Accepts TCP and then says nothing: the upgrade request is never answered, which
  // is what a dial caught mid network-switch looks like from the bridge. Before the
  // dial timeout this socket sat in CONNECTING forever and nothing re-dialled.
  let connections = 0;
  const server = createServer((sock) => {
    connections++;
    tcpSockets.push(sock);
    sock.on('error', () => {});
  });
  tcpServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  const client = new RelayClient(`ws://127.0.0.1:${port}`, 'dev-device', SECRET, {
    onChannel: () => {},
    onToken: () => {},
  });
  clients.push(client);

  const deadline = Date.now() + 10_000;
  while (connections < 2 && Date.now() < deadline) await sleep(20);
  assert.ok(connections >= 2, `expected a re-dial after the hung one, saw ${connections} connection(s)`);
  assert.equal(client.connected, false);
});

/** Close times and dial times of a relay whose first socket lives `holdMs`, then hangs up on every dial. */
async function restartingRelay(t: { after(fn: () => void): void }, holdMs: number, dials: number) {
  const original = { log: console.log, warn: console.warn };
  console.log = () => {};
  console.warn = () => {};
  t.after(() => Object.assign(console, original));

  const wss = new WebSocketServer({ port: 0 });
  servers.push(wss);
  const at: number[] = [];
  let lostAt = 0;
  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    at.push(Date.now());
    const hangUp = () => {
      if (at.length === 1) lostAt = Date.now();
      ws.close(1001, 'going away');
    };
    if (at.length === 1 && holdMs) setTimeout(hangUp, holdMs);
    else hangUp();
  });
  await new Promise<void>((resolve) => wss.on('listening', resolve));
  const { port } = wss.address() as { port: number };
  clients.push(
    new RelayClient(`ws://127.0.0.1:${port}`, 'dev-device', SECRET, { onChannel: () => {}, onToken: () => {} }),
  );
  const deadline = Date.now() + 15_000;
  while (at.length < dials && Date.now() < deadline) await sleep(10);
  assert.ok(at.length >= dials, `expected ${dials} dials, saw ${at.length}`);
  return { elapsed: at[dials - 1] - lostAt };
}

test('after losing a stable link the bridge re-dials at the fast cap', async (t) => {
  // Five waits of at most 400ms. Backing off as usual they would add up to 15s at least.
  const { elapsed } = await restartingRelay(t, 500, 6);
  assert.ok(elapsed < 4_000, `took ${elapsed}ms`);
});

test('a link that was never stable backs off as usual', async (t) => {
  // Three waits, drawn from [500,1000], [1000,2000] and [2000,4000].
  const { elapsed } = await restartingRelay(t, 0, 4);
  assert.ok(elapsed >= 3_400, `took only ${elapsed}ms`);
});
