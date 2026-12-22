// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * What the Claude CLI remembers about a connection's pre-registered OAuth client.
 *
 * The client ID travels in the server config. Its secret cannot: the config has
 * no field for one, and the CLI reads it from its own secure storage (the
 * Keychain on macOS), filed under the server's name plus a hash of its type, URL
 * and headers. `claude mcp add --client-secret` is the supported way to write
 * there, so this runs it, and Lines keeps no copy of the secret.
 *
 * The same storage also holds the client a past sign-in used, and a newer CLI
 * prefers that one over the configured client ID (seen on 2.1.325). So a changed
 * client ID has to clear the old sign-in too, secret or no secret. `mcp remove`
 * does that, but only for a server it has an entry for, hence the add before it.
 *
 * The entries are local-scoped to a directory nothing else runs in, which keeps
 * them out of every real session.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { McpConnection } from '@lines/shared';
import { claudeCliRefusalMessage, claudeCliStatus } from './claudeCli.ts';
import { APP_ROOT } from './workerProtocol.ts';

const CLI_TIMEOUT_MS = 30_000;

/** Injection seams, so a test can run a fake CLI in a temp directory. */
export interface OAuthSecretDeps {
  cliPath?: string;
  dir?: string;
}

export interface OAuthClientChange {
  /** The connection as it was, absent for a new one. */
  previous?: McpConnection;
  /** The connection as saved, absent when it was removed. */
  next?: McpConnection;
  /** A newly entered client secret; absent or blank keeps the saved one. */
  secret?: unknown;
}

/** Run one `claude mcp …` command. Rejects with the CLI's own last line, never the secret. */
function runCli(cli: string, dir: string, args: string[], secret?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      cli,
      ['mcp', ...args],
      {
        cwd: dir,
        timeout: CLI_TIMEOUT_MS,
        // The environment, because argv is readable by every process on the machine.
        env: secret ? { ...process.env, MCP_CLIENT_SECRET: secret } : process.env,
      },
      (err, _stdout, stderr) => {
        if (!err) return resolve();
        const line = stderr.trim().split('\n').at(-1) || (err.killed ? 'the CLI timed out' : 'the CLI failed');
        reject(new Error(secret ? line.replaceAll(secret, '•••') : line));
      },
    );
  });
}

function addArgs(connection: McpConnection, withSecret: boolean): string[] {
  const { oauth } = connection;
  return [
    'add',
    '-s',
    'local',
    '--transport',
    connection.transport,
    // `=` form: a client ID may start with a dash.
    ...(oauth ? [`--client-id=${oauth.clientId}`, `--callback-port=${oauth.callbackPort}`] : []),
    ...(withSecret ? ['--client-secret'] : []),
    connection.name,
    connection.url ?? '',
  ];
}

const removeArgs = (connection: McpConnection) => ['remove', '-s', 'local', connection.name];

/** Do two connections share one entry in the CLI's storage? */
function sameEntry(a: McpConnection, b: McpConnection): boolean {
  return a.name === b.name && a.transport === b.transport && a.url === b.url;
}

async function apply({ previous, next, secret }: OAuthClientChange, deps: OAuthSecretDeps): Promise<string | null> {
  const newSecret = next?.oauth && typeof secret === 'string' ? secret.trim() : '';
  const clientChanged =
    !!next?.oauth &&
    (!previous?.oauth || !sameEntry(previous, next) || previous.oauth.clientId !== next.oauth.clientId);
  const toClear: McpConnection[] = [];
  if (previous?.oauth && !(next?.oauth && sameEntry(previous, next))) toClear.push(previous);
  if (next && (clientChanged || newSecret)) toClear.push(next);
  if (!toClear.length) return null;

  const name = (next ?? previous)!.name;
  const failed = (reason: string) =>
    `Could not ${newSecret ? 'save the client secret' : 'clear the previous sign-in'} for ${name}: ${reason}`;

  let cli = deps.cliPath;
  if (!cli) {
    const status = claudeCliStatus();
    const refusal = claudeCliRefusalMessage(status);
    if (refusal || !status.path) return failed(refusal ?? 'Claude Code was not found');
    cli = status.path;
  }
  const dir = deps.dir ?? path.join(APP_ROOT, 'mcp-oauth');
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const connection of toClear) {
      // Usually "no such server"; a real problem shows up in the next two.
      await runCli(cli, dir, removeArgs(connection)).catch(() => {});
      await runCli(cli, dir, addArgs(connection, false));
      await runCli(cli, dir, removeArgs(connection));
    }
    if (next && newSecret) await runCli(cli, dir, addArgs(next, true), newSecret);
    return null;
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
}

/** One change at a time: they all edit the same CLI entries. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Bring the CLI's storage in line with an added, edited or removed connection.
 * Resolves to why it failed, or null. Does nothing, and starts no CLI, for a
 * change that touches neither the client nor its secret.
 */
export function syncOAuthClient(change: OAuthClientChange, deps: OAuthSecretDeps = {}): Promise<string | null> {
  const run = queue.then(() => apply(change, deps));
  queue = run;
  return run;
}

/** Resolves once every change so far has landed, so a sign-in does not start on the old client. */
export async function oauthClientsSettled(): Promise<void> {
  await queue;
}
