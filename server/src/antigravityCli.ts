import { compareVersions } from './claudeCli.ts';
import { execFileSync, execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, delimiter } from 'node:path';

export function agyPath() {
  const override = process.env.LINES_AGY_PATH;
  if (override) return existsSync(override) ? override : undefined;
  return [join(homedir(), '.local/bin'), ...(process.env.PATH ?? '').split(delimiter)]
    .filter(Boolean)
    .map((dir) => join(dir, process.platform === 'win32' ? 'agy.exe' : 'agy'))
    .find((p) => existsSync(p));
}

let cached: { version: string; reason: string; path?: string; until: number } | undefined;
export function agyStatus(model?: string) {
  if (!model && cached && cached.path === agyPath() && cached.until > Date.now()) return cached;
  const status = probe(model);
  if (!model) cached = { ...status, until: Date.now() + 15000 };
  return status;
}

function probe(model?: string) {
  const path = agyPath();
  const run = (...args: string[]) =>
    execFileSync(path!, args, {
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  let version = '';
  let reason = 'Install Antigravity CLI 1.6.7 or later.';
  try {
    if (!path) throw Error();
    version = run('--version');
    if (!/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, '1.6.7') < 0) throw Error();
    reason = 'Run agy login in Terminal to connect Antigravity.';
    run('login', '--status');
    if (model) {
      reason = 'Antigravity strict approval settings unavailable.';
      strictProfile();
      reason = 'Antigravity model unavailable. Check agy models.';
      const models = knownModels();
      if (!models?.includes(model)) throw Error();
    }
    return { path, version, reason: '' };
  } catch {
    return { path, version, reason };
  }
}

export function strictProfile() {
  const dir = join(homedir(), '.gemini', 'lines-agy');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'settings.json');
  const expected = '{"toolPermission":"strict","agentMode":""}';
  if (!existsSync(file)) writeFileSync(file, expected, { flag: 'wx', mode: 0o600 });
  if (readFileSync(file, 'utf8').trim() !== expected)
    throw Error('Antigravity strict approval settings changed. Turn refused.');
  return ['acp', '--app-data-dir', 'lines-agy', '--include-default-customizations=false'];
}

import { promisify } from 'node:util';
import type { UsageSnapshot } from '@lines/shared';

/** The quota as `agy usage --json` gives it: its data where there is any, else the table in words. */
export function readAgyQuota(json: string): UsageSnapshot | undefined {
  const { response, command } = JSON.parse(json) as {
    response?: unknown;
    command?: { data?: { groups?: { name?: unknown; buckets?: { id?: unknown; name?: unknown; remaining_fraction?: unknown; reset_time?: unknown }[] }[] } };
  };
  const windows = (command?.data?.groups ?? []).flatMap((group) =>
    (group.buckets ?? []).flatMap((b) => {
      const left = b.remaining_fraction;
      if (typeof left !== 'number' || left < 0 || left > 1 || typeof b.reset_time !== 'string' || !Number.isFinite(Date.parse(b.reset_time))) return [];
      const label = `${String(group.name ?? 'Gemini')} ${String(b.name ?? '').replace(' Limit Remaining', '')}`.trim();
      return [{ id: String(b.id ?? label), label, utilization: Math.round((1 - left) * 100), resetsAt: b.reset_time }];
    }),
  );
  return windows.length ? { windows, fetchedAt: Date.now() } : parseAgyQuota(String(response ?? ''));
}

export function parseAgyQuota(value: string): UsageSnapshot | undefined {
  const windows = value
    .trim()
    .split('\n')
    .flatMap((line) => {
      const [group, period, remaining, reset] = line.split('\t');
      if (
        !group ||
        !period?.endsWith('Limit Remaining') ||
        !/^\d{1,3}%$/.test(remaining) ||
        !Number.isFinite(Date.parse(reset))
      )
        return [];
      const utilization = 100 - parseInt(remaining, 10);
      if (utilization < 0) return [];
      return [
        {
          id: group + period,
          label: group + ' ' + period.replace(' Limit Remaining', ''),
          utilization,
          resetsAt: reset,
        },
      ];
    });
  return windows.length ? { windows, fetchedAt: Date.now() } : undefined;
}

let quota: Promise<UsageSnapshot | undefined> | undefined;
let nextCheck = 0;
export function agyQuota(force = false) {
  const path = agyPath();
  if (!path) return Promise.resolve(undefined);
  if (force || !quota || Date.now() >= nextCheck) {
    nextCheck = Date.now() + 120000;
    quota = promisify(execFile)(path, ['usage', '--json'], { timeout: 10000 })
      .then(({ stdout }) => readAgyQuota(stdout))
      .catch(() => undefined);
  }
  return quota;
}

let discovered: string[] | undefined;
let discovery: Promise<void> | undefined;
let lastDiscovery = 0;
export function knownModels() {
  return discovered;
}

export async function discoverAgyModels(force = false) {
  if (discovery) return discovery;
  if (!force && Date.now() - lastDiscovery < 60000) return;
  const path = agyPath();
  if (!path) return;
  discovery = promisify(execFile)(path, ['models'], { timeout: 10000 })
    .then(({ stdout }) => {
      discovered = [
        ...new Set(
          stdout.split('\n').flatMap((line) => {
            const match = /^(gemini-[\w-]+)-(?:low|medium|high|xhigh)\s/.exec(line);
            return match ? ['agy:' + match[1]] : [];
          })
        ),
      ];
      lastDiscovery = Date.now();
    })
    .catch(() => {
      discovered = undefined;
    })
    .finally(() => {
      discovery = undefined;
    });
  return discovery;
}

// An explicit check must see a CLI installed or signed in since hello.
// Keep slow CLI calls off the bridge event loop.
let checking: Promise<{ version: string; reason: string }> | undefined;
export function checkAntigravity() {
  checking ??= freshStatus().finally(() => { checking = undefined; });
  return checking;
}

async function freshStatus() {
  const path = agyPath();
  let version = '';
  let reason = 'Install Antigravity CLI 1.6.7 or later.';
  if (path) {
    const run = (args: string[]) => promisify(execFile)(path, args, { timeout: 10000 });
    try {
      version = (await run(['--version'])).stdout.trim();
      if (/^\d+\.\d+\.\d+$/.test(version) && compareVersions(version, '1.6.7') >= 0) {
        reason = 'Run agy login in Terminal to connect Antigravity.';
        await run(['login', '--status']);
        reason = '';
      }
    } catch {
      // Keep the instruction for the step that failed.
    }
  }
  lastDiscovery = 0;
  cached = { path, version, reason, until: Date.now() + 15000 };
  return { version, reason };
}
