/**
 * Runs a command in a temp folder of its own, and deletes that folder afterwards:
 *   node scripts/own-temp.mjs <command> [args…]
 *
 * Most server tests make a folder per test and leave it there. In the shared temp folder they pile up by the
 * thousand per run, until everything that lists it crawls: at a quarter of a million, builds of other projects
 * under it took ten times as long, because esbuild reads every folder above the files it bundles.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [command, ...args] = process.argv.slice(2);
// Short on purpose: tests put Unix sockets in here, and the whole path of one has to fit in 104 characters.
const own = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-'));
const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, TMPDIR: own } });

const done = (code) => {
  fs.rmSync(own, { recursive: true, force: true, maxRetries: 3 });
  process.exit(code);
};

// Stopped halfway, it is still tidied up: the command gets the signal, and its end is waited for.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('error', (err) => {
  console.error(`${command}: ${err.message}`);
  done(1);
});
child.on('close', (code) => done(code ?? 1));
