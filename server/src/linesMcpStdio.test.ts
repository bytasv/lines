import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { callingThreadId, linesMcpServerConfig } from './linesMcpStdio.ts';

const THIS_FILE = fileURLToPath(new URL('./linesMcpStdio.ts', import.meta.url));

/**
 * The spawn recipe codex is given for Lines' own tools.
 *
 * Asserted here rather than left to the live probe because a wrong entry fails
 * the way a missing feature does — codex reports a server that would not start,
 * and the session simply has no `mcp__lines__*` tools, with nothing saying why.
 */

test('the config runs this module through the node that is running the bridge', () => {
  const config = linesMcpServerConfig('u1');
  // Not the string "node": the desktop build's node is the Electron binary, and a
  // bare `node` may not be on the PATH codex inherits at all.
  assert.equal(config.command, process.execPath);
  const args = config.args as string[];
  assert.ok(
    args.some((a) => a.endsWith('linesMcpStdio.ts') || a.endsWith('linesMcpStdio.mjs')),
    'the server module is the script being run',
  );
  assert.ok(path.isAbsolute(args.find((a) => a.includes('linesMcpStdio'))!), 'absolute path');
});

test('the config never points at the bridge or worker bundle', () => {
  // The bundler folds this file into bridge.mjs as a dependency; if the spawn
  // recipe ever again derived its script from import.meta.url unconditionally,
  // codex would be told to spawn the bridge's own entrypoint a second time.
  const config = linesMcpServerConfig('u1');
  const args = config.args as string[];
  const script = args.find((a) => a.includes('linesMcpStdio'))!;
  assert.ok(!script.endsWith('bridge.mjs') && !script.endsWith('worker.mjs'));
});

test('the config always carries the sentinel that gates self-run', () => {
  // Path identity (argv[1] === this file) used to be the guard, and broke the
  // moment a bundler folded this file into bridge.mjs — import.meta.url then
  // equalled the bridge's own argv[1]. The sentinel is what the guard reads now.
  const config = linesMcpServerConfig('u1');
  assert.ok((config.args as string[]).includes('--lines-mcp-stdio'));
});

test('the config names the user and the run file, rather than letting the child guess', () => {
  const config = linesMcpServerConfig('u1');
  const args = config.args as string[];
  assert.equal(args[args.indexOf('--user') + 1], 'u1');
  const runFile = args[args.indexOf('--run-file') + 1];
  assert.ok(path.isAbsolute(runFile), 'run file is absolute');
  assert.ok(runFile.endsWith('bridge.json'), 'points at the bridge run file');
});

test('under tsx the script is loaded through it, since node cannot run a .ts file alone', () => {
  const config = linesMcpServerConfig('u1');
  const args = config.args as string[];
  const script = args.find((a) => a.includes('linesMcpStdio'))!;
  if (script.endsWith('.ts')) {
    assert.equal(args[0], '--import');
    assert.match(args[1]!, /^file:.*\/tsx\//, 'found from any folder');
  } else {
    assert.equal(args[0], script, 'a built .js file is run directly');
  }
});

test('the child is told to run Electron as plain node', () => {
  // Harmless under tsx and Tilt; load-bearing in the packaged app, where
  // process.execPath is Electron and would otherwise boot a browser window.
  const config = linesMcpServerConfig('u1');
  assert.deepEqual(config.env, { ELECTRON_RUN_AS_NODE: '1' });
});

/**
 * The actual crash loop: this file executed directly (argv[1] === its own
 * path, the exact condition a bundler recreates by folding it into bridge.mjs)
 * must not, by itself, start an MCP server on stdio. Only the sentinel flag may.
 */
test('running this file directly, without the sentinel, does not self-run', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', THIS_FILE], {
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.doesNotMatch(result.stderr, /\[lines-mcp\]/);
});

test('running this file directly, with the sentinel, does self-run', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      THIS_FILE,
      '--lines-mcp-stdio',
      '--run-file',
      '/nonexistent/lines-mcp-stdio-test/bridge.json',
    ],
    { encoding: 'utf8', timeout: 10_000 },
  );
  // Fails fast on the missing run file rather than hanging on a network call —
  // proof it reached main(), not proof of a healthy server.
  assert.match(result.stderr, /\[lines-mcp\] failed to start/);
});

test('codex runs these tools without asking, and waits longer than any of them takes', () => {
  // Without the approval key codex asks through an elicitation Lines refuses.
  const config = linesMcpServerConfig('u1');
  assert.equal(config.default_tools_approval_mode, 'approve');
  assert.ok((config.tool_timeout_sec as number) * 1000 > 12 * 60_000, 'longer than KUBI_CONNECT_WAIT_MS');
});

test('the calling thread is read from either place codex puts it', () => {
  assert.equal(callingThreadId({ threadId: 'th_1' }), 'th_1');
  assert.equal(callingThreadId({ 'x-codex-turn-metadata': { thread_id: 'th_2' } }), 'th_2');
  for (const meta of [undefined, {}, { threadId: 7 }, { threadId: '' }, { 'x-codex-turn-metadata': null }]) {
    assert.equal(callingThreadId(meta as never), undefined);
  }
});

test('a call carries its thread to the bridge, and a cancelled one closes the request', async () => {
  const bodies: Record<string, unknown>[] = [];
  let closedEarly: () => void;
  const closed = new Promise<void>((resolve) => (closedEarly = resolve));
  let slowArrived: () => void;
  const slow = new Promise<void>((resolve) => (slowArrived = resolve));
  const bridge = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      bodies.push(body);
      if (body.op === 'manifest') {
        res.end(JSON.stringify({ serverName: 'lines', tools: [{ name: 'draw', description: 'd', inputSchema: { type: 'object' } }] }));
      } else if ((body.args as { slow?: boolean }).slow) {
        res.on('close', () => closedEarly());
        slowArrived();
      } else {
        res.end(JSON.stringify({ content: [{ type: 'text', text: 'drawn' }] }));
      }
    });
  });
  await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-mcp-stdio-'));
  const runFile = path.join(dir, 'bridge.json');
  fs.writeFileSync(runFile, JSON.stringify({ port: (bridge.address() as AddressInfo).port, token: 't' }));
  const child = spawn(process.execPath, ['--import', 'tsx', THIS_FILE, '--lines-mcp-stdio', '--run-file', runFile, '--user', 'u1']);
  try {
    const answers = new Map<number, (m: Record<string, unknown>) => void>();
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = JSON.parse(line) as Record<string, unknown>;
      answers.get(msg.id as number)?.(msg);
    });
    const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
    const request = (id: number, method: string, params: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve) => {
        answers.set(id, resolve);
        send({ id, method, params });
      });
    await request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    send({ method: 'notifications/initialized' });
    const answer = await request(2, 'tools/call', { name: 'draw', arguments: {}, _meta: { threadId: 'th_1' } });
    assert.match(JSON.stringify(answer), /drawn/);
    assert.deepEqual(bodies.at(-1), { op: 'call', tool: 'draw', args: {}, threadId: 'th_1', userId: 'u1' });

    void request(3, 'tools/call', { name: 'draw', arguments: { slow: true }, _meta: { threadId: 'th_1' } });
    await slow;
    send({ method: 'notifications/cancelled', params: { requestId: 3 } });
    await closed;
  } finally {
    child.kill();
    bridge.closeAllConnections();
    bridge.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
