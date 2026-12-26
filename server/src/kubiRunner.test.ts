import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { KubiRunnerStatus } from '@lines/shared';
import { initialRunnerStatus, KubiRunnerManager, kubiSetupMissingText, parseRunnerLine, productionRunner } from './kubiRunner.ts';

/**
 * Kubi's runner as the pane sees it: its status read off what kubi-connect
 * prints, and a process the bridge starts once, stops with one SIGINT, and never
 * leaves behind.
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-runner-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const feed = (lines: string[], from: KubiRunnerStatus = initialRunnerStatus('/repo')) =>
  lines.reduce((s, l) => parseRunnerLine(s, l), from);

describe('parseRunnerLine', () => {
  test('a first start: login, approval, then running with live components', () => {
    const login = feed([
      '',
      '  To connect this machine to Kubi, open:',
      '    http://localhost:3002/connect?code=ABCD-EFGH',
      '  and check the code shows ABCD-EFGH.',
      '',
    ]);
    assert.equal(login.state, 'login');
    assert.equal(login.loginUrl, 'http://localhost:3002/connect?code=ABCD-EFGH');
    assert.equal(login.loginCode, 'ABCD-EFGH');

    // Approved: linkable at once, while the preview still builds (no "Waiting for jobs" yet).
    const connected = feed(['Connected as "MacBook · onboarding" for me@example.com, serving 0 project(s).'], login);
    assert.equal(connected.state, 'running');
    assert.equal(connected.loginCode, undefined);

    const running = feed(
      [
        'Connected as "MacBook · onboarding" for me@example.com, serving 0 project(s).',
        'kubi-connect 0.1.0 · http://localhost:8080',
        'Repo   /repo',
        'Preview building…, served to your Kubi editor only',
        'Runner "MacBook · onboarding" (me@example.com)',
        'Agent  claude 2.1.0 ready',
        'Agent  codex  — not installed',
        'Waiting for jobs from Kubi. Ctrl-C to stop.',
        '12:00:01 Preview: 7 component(s) live, 1 failed (vite, 3.2s)',
      ],
      login,
    );
    assert.equal(running.state, 'running');
    assert.equal(running.loginUrl, undefined, 'the approval is done');
    assert.equal(running.runnerName, 'MacBook · onboarding');
    assert.deepEqual(running.agents, { claude: 'ready', codex: 'not installed' });
    assert.equal(running.components, 7);
    assert.equal(running.failed, 1);
  });

  test('offline and back, build failures, jobs and fatal errors', () => {
    const off = feed(['Waiting for jobs from Kubi. Ctrl-C to stop.', '12:00:02 Kubi is unreachable (fetch failed); retrying in 5s']);
    assert.equal(off.state, 'offline');
    assert.match(off.message ?? '', /fetch failed/);
    const back = feed(['12:00:09 [job 1a2b3c4d] plan claimed'], off);
    assert.equal(back.state, 'running');
    assert.equal(back.lastJob, '1a2b3c4d: plan claimed');
    const broken = feed(['12:00:10 Preview build failed: Cannot find module x'], back);
    assert.equal(broken.previewError, 'Cannot find module x');
    const fatal = feed(['kubi-connect: No agent can run here. Install Claude Code or Codex, then run kubi-connect again.'], broken);
    assert.match(fatal.message ?? '', /No agent can run here/);
  });

  test('colour codes are stripped and the log keeps the last 60 lines', () => {
    const s = feed(Array.from({ length: 70 }, (_, i) => `\u001b[32mline ${i}\u001b[0m`));
    assert.equal(s.log.length, 60);
    assert.equal(s.log.at(-1), 'line 69');
  });
});

/** A stand-in kubi-connect: prints a login and a running banner, exits on SIGINT (or with MODE=fail). */
const FAKE = path.join(tmp, 'fake-connect.mjs');
fs.writeFileSync(
  FAKE,
  `if (process.env.FAKE_RUNNER === 'fail') { console.error('kubi-connect: not a git repository'); process.exit(1); }
console.log('  To connect this machine to Kubi, open:');
console.log('    http://localhost:3002/connect?code=WXYZ-1234');
console.log('  and check the code shows WXYZ-1234.');
setTimeout(() => {
  console.log('Connected as "Test", serving 0 project(s).');
  console.log('Waiting for jobs from Kubi. Ctrl-C to stop.');
}, 100);
process.on('SIGINT', () => { console.log('stopping'); process.exit(0); });
setInterval(() => {}, 1000);`,
);

const waitFor = async (get: () => KubiRunnerStatus, ok: (s: KubiRunnerStatus) => boolean, ms = 5000) => {
  const hold = setInterval(() => {}, 50);
  try {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (ok(get())) return get();
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(`timed out; last state ${JSON.stringify(get())}`);
  } finally {
    clearInterval(hold);
  }
};

describe('KubiRunnerManager', () => {
  const opts = { kubiRepo: tmp, web: 'http://localhost:3002', command: { cmd: process.execPath, args: [FAKE] } };

  test('starts once, reports login then running, and stops cleanly with SIGINT', async () => {
    process.env.FAKE_RUNNER = 'ok';
    const seen: string[] = [];
    // The login URL is cleared once the runner connects, so a poll can miss it:
    // record what each update showed instead of waiting for it to still be there.
    const urls: string[] = [];
    const pids = path.join(tmp, 'pids-1.json');
    const m = new KubiRunnerManager((s) => {
      seen.push(s.state);
      if (s.loginUrl) urls.push(s.loginUrl);
    }, pids);
    const first = m.start(tmp, opts);
    assert.equal(first.state, 'starting');
    assert.equal(m.start(tmp, opts).pid, first.pid, 'a second start is a no-op');
    assert.equal(JSON.parse(fs.readFileSync(pids, 'utf8'))[tmp], first.pid);
    await waitFor(() => m.status(tmp), (s) => s.state === 'running');
    assert.ok(urls.includes('http://localhost:3002/connect?code=WXYZ-1234'), JSON.stringify(urls));
    m.stop(tmp);
    const stopped = await waitFor(() => m.status(tmp), (s) => s.state === 'stopped');
    assert.equal(stopped.pid, undefined);
    assert.deepEqual(JSON.parse(fs.readFileSync(pids, 'utf8')), {}, 'pid forgotten');
    assert.ok(seen.includes('login') && seen.includes('running') && seen.at(-1) === 'stopped');
  });

  test('a runner that fails says why', async () => {
    process.env.FAKE_RUNNER = 'fail';
    const m = new KubiRunnerManager(() => {}, path.join(tmp, 'pids-2.json'));
    m.start(tmp, opts);
    const failed = await waitFor(() => m.status(tmp), (s) => s.state === 'failed');
    assert.match(failed.message ?? '', /not a git repository/);
  });
});

describe('kubiSetupMissingText', () => {
  test('a repo with no .kubi/ gets the setup to write, never a button to press', () => {
    const text = kubiSetupMissingText('/repo', null);
    assert.match(text, /no \.kubi\/ folder in \/repo/);
    assert.match(text, /\.kubi\/components\/<Name>\.kubi\.tsx/);
    assert.match(text, /list_components with wait: true/);
    assert.match(text, /never ask the user to press Connect/);
  });

  test("points at Kubi's discovery brief when the checkout has it", () => {
    const kubi = fs.mkdtempSync(path.join(os.tmpdir(), 'kubi-checkout-'));
    const brief = path.join(kubi, 'packages', 'sync-protocol', 'src', 'brief', 'discover-3.md');
    fs.mkdirSync(path.dirname(brief), { recursive: true });
    fs.writeFileSync(brief, '# brief');
    try {
      assert.ok(kubiSetupMissingText('/repo', kubi).includes(brief));
    } finally {
      fs.rmSync(kubi, { recursive: true, force: true });
    }
  });
});

describe('productionRunner', () => {
  test('the published kubi-connect against Kubi production, unless the env says otherwise', () => {
    const r = productionRunner({});
    assert.equal(r.web, 'https://kubi.design');
    assert.equal(r.api, 'https://api.kubi.design');
    assert.deepEqual(r.command?.args, ['--yes', 'kubi-connect@latest']);
    const o = productionRunner({ LINES_KUBI_WEB: 'https://k.test', LINES_KUBI_API: 'https://api.k.test', LINES_KUBI_CONNECT: 'kubi-connect@0.2.0' });
    assert.equal(o.web, 'https://k.test');
    assert.equal(o.api, 'https://api.k.test');
    assert.deepEqual(o.command?.args, ['--yes', 'kubi-connect@0.2.0']);
  });

  test("serves the Kubi the pane shows", () => {
    assert.equal(productionRunner({}, 'https://kubi.design').web, 'https://kubi.design');
    assert.equal(productionRunner({}, 'https://staging.kubi.test').web, 'https://staging.kubi.test');
  });
});
