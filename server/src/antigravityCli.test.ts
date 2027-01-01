import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyQuota } from './antigravityCli.ts';

test('quota uses consumed percentage and ignores unknown rows', () => {
  assert.equal(
    parseAgyQuota('Gemini Models\tWeekly Limit Remaining\t74%\t2027-01-08T12:21:22Z')?.windows[0].utilization,
    26
  );
  assert.equal(parseAgyQuota('unknown'), undefined);
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAntigravity, agyStatus } from './antigravityCli.ts';
import { disconnectedProviders } from '../../web/src/lib/disconnectedProviders.ts';

test('explicit checks see installation, upgrades and login despite cached status', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-agy-'));
  const original = process.env.LINES_AGY_PATH;
  const path = join(dir, 'agy');
  process.env.LINES_AGY_PATH = path;
  t.after(() => {
    if (original === undefined) delete process.env.LINES_AGY_PATH;
    else process.env.LINES_AGY_PATH = original;
    rmSync(dir, { recursive: true });
  });
  assert.equal((await checkAntigravity()).version, '');
  function install(version: string, exit: number) {
    writeFileSync(path, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo ' + version + '; else exit ' + exit + '; fi\n', { mode: 0o755 });
  }
  install('1.6.6', 0);
  assert.match((await checkAntigravity()).reason, /Install/);
  install('1.6.7', 1);
  assert.match((await checkAntigravity()).reason, /login/);
  install('1.6.7', 0);
  assert.equal((await checkAntigravity()).reason, '');
  assert.equal(agyStatus().reason, '');
});

test('connection actions depend on accounts independently of readings', () => {
  assert.deepEqual(disconnectedProviders(null, null, undefined, false), []);
  for (let mask = 0; mask < 8; mask++) {
    const claude = { loggedIn: !!(mask & 1) };
    const openai = { loggedIn: !!(mask & 2) };
    const agy = { reason: mask & 4 ? '' : 'Install' };
    const expected = ['anthropic', 'openai', 'antigravity'].filter((_, i) => !(mask & (1 << i)));
    assert.deepEqual(disconnectedProviders(claude, openai, agy, false), expected);
    assert.deepEqual(disconnectedProviders(claude, openai, agy, true), expected.filter(id => id !== 'anthropic'));
  }
});
