import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { McpConnection } from '@lines/shared';
import { oauthClientsSettled, syncOAuthClient } from './mcpOAuthSecret.ts';

/** The secret goes to the CLI by environment only, and an edit clears what the CLI remembered before. */

const SECRET = 'cs-CANARY';

const connection = (clientId?: string, extra: Partial<McpConnection> = {}): McpConnection => ({
  id: 'c1',
  name: 'figma',
  transport: 'http',
  url: 'https://mcp.figma.com/mcp',
  enabled: true,
  ...(clientId ? { oauth: { clientId, callbackPort: 3118 } } : {}),
  ...extra,
});

/** A stand-in `claude` that logs each call, and fails the one named by `failOn`. */
function fakeCli(failOn = 'nothing') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-oauth-secret-'));
  const log = path.join(root, 'calls.jsonl');
  const cliPath = path.join(root, 'claude');
  fs.writeFileSync(
    cliPath,
    `#!${process.execPath}
const args = process.argv.slice(2);
const secret = process.env.MCP_CLIENT_SECRET;
require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, secret, cwd: process.cwd() }) + '\\n');
if (args.includes(${JSON.stringify(failOn)})) { console.error('first line\\nkeychain locked for ' + secret); process.exit(1); }
`,
    { mode: 0o755 },
  );
  const dir = path.join(root, 'work');
  const calls = (): { args: string[]; secret?: string; cwd: string }[] =>
    fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      : [];
  return { deps: { cliPath, dir }, dir, calls, verbs: () => calls().map((c) => c.args[1]) };
}

test('a secret is saved after a clear, through the environment and never argv', async () => {
  const cli = fakeCli();
  assert.equal(await syncOAuthClient({ next: connection('app'), secret: ` ${SECRET} ` }, cli.deps), null);

  assert.deepEqual(cli.verbs(), ['remove', 'add', 'remove', 'add']);
  const calls = cli.calls();
  assert.equal(JSON.stringify(calls.map((c) => c.args)).includes(SECRET), false);
  assert.deepEqual(calls.map((c) => c.secret), [undefined, undefined, undefined, SECRET]);
  assert.deepEqual(calls[3].args, [
    'mcp', 'add', '-s', 'local', '--transport', 'http',
    '--client-id=app', '--callback-port=3118', '--client-secret',
    'figma', 'https://mcp.figma.com/mcp',
  ]);
  // Its own directory, so the local-scope entry loads into no real session.
  assert.ok(calls.every((c) => c.cwd === fs.realpathSync(cli.dir)));
});

test('a changed client ID clears the old sign-in even with no secret', async () => {
  const cli = fakeCli();
  assert.equal(await syncOAuthClient({ previous: connection('old'), next: connection('new') }, cli.deps), null);
  assert.deepEqual(cli.verbs(), ['remove', 'add', 'remove']);
});

test('removing the connection, or just its client, clears the CLI entry', async () => {
  for (const next of [undefined, connection()]) {
    const cli = fakeCli();
    assert.equal(await syncOAuthClient({ previous: connection('app'), next }, cli.deps), null);
    assert.equal(cli.verbs().at(-1), 'remove');
  }
});

test('an edit that leaves the client alone runs no CLI, so an empty secret keeps the saved one', async () => {
  const cli = fakeCli();
  const cases = [
    { previous: connection('app'), next: connection('app', { enabled: false }), secret: '' },
    { previous: connection(), next: connection(), secret: SECRET },
    { previous: connection() },
  ];
  for (const change of cases) assert.equal(await syncOAuthClient(change, cli.deps), null);
  assert.deepEqual(cli.calls(), []);
});

test('a failure is reported with the CLI’s reason and without the secret', async () => {
  const cli = fakeCli('--client-secret');
  const error = await syncOAuthClient({ next: connection('app'), secret: SECRET }, cli.deps);
  assert.match(error ?? '', /Could not save the client secret for figma: keychain locked/);
  assert.equal(error!.includes(SECRET), false);
});

test('changes run one at a time, and settling waits for all of them', async () => {
  const cli = fakeCli();
  void syncOAuthClient({ next: connection('a') }, cli.deps);
  void syncOAuthClient({ previous: connection('a'), next: connection('b') }, cli.deps);
  await oauthClientsSettled();
  const ids = cli.calls().filter((c) => c.args[1] === 'add').map((c) => c.args.find((a) => a.startsWith('--client-id')));
  assert.deepEqual(ids, ['--client-id=a', '--client-id=b']);
});
