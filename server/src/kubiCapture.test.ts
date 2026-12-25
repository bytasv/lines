import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, describe, test } from 'node:test';
import { OWNER_ACCESS, capsForPreset, checkCaptureInput, checkDeleteInput, narrowDeleteResult, type SocketAccess } from '@lines/shared';
import { handleFileRequest } from './fileRoutes.ts';
import { captureAllows } from '../../web/src/lib/captureAllow.ts';
import {
  captureForAgent,
  classifyCaptureUrl,
  dropCapture,
  hasCapture,
  holdCapture,
  kubiRepo,
  linesDevWebPort,
  readCaptureChunk,
  resetKubiCaptures,
  resolveCaptureUrl,
  runKubiCapture,
} from './kubiCapture.ts';
import type { KubiRelayOp } from './kubiDesignRelay.ts';
import type { UserContext } from './userContext.ts';

/**
 * `capture_ui` on the bridge: only pages on this machine, Kubi's own CLI does the
 * capture, every failure is a sentence the agent can act on, and the result is
 * handed to exactly one tab, in chunks, then deleted.
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-capture-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
afterEach(() => resetKubiCaptures());

/** A stand-in for Kubi's CLI: writes what `MODE` says to `--out`. */
const FAKE = path.join(tmp, 'fake-capture.mjs');
fs.writeFileSync(
  FAKE,
  `const out = process.argv[process.argv.indexOf('--out') + 1];
const fs = await import('node:fs');
const mode = process.env.FAKE_MODE;
if (mode === 'hang') { setInterval(() => {}, 1000); await new Promise(() => {}); }
if (mode === 'nothing') process.exit(1);
if (mode === 'big') { fs.writeFileSync(out, JSON.stringify({ ok: true, snapshot: 'x'.repeat(17 * 1024 * 1024) })); process.exit(0); }
const body = mode === 'signin'
  ? { ok: false, error: 'not-found', message: 'selector never appeared', signInSuspected: true }
  : mode === 'fail'
    ? { ok: false, error: 'navigation', message: 'net::ERR_CONNECTION_REFUSED', signInSuspected: false }
    : { ok: true, url: 'x', title: 'Onboarding', width: 1280, snapshot: { root: { tag: 'body' } }, fonts: {}, warnings: ['w1', 3] , args: process.argv.slice(2) };
fs.writeFileSync(out, JSON.stringify(body));
process.exit(mode === 'ok' ? 0 : 2);`,
);

const run = (mode: string, extra: { timeoutMs?: number; signal?: AbortSignal } = {}) => {
  process.env.FAKE_MODE = mode;
  return runKubiCapture({
    repo: tmp,
    url: 'http://localhost:4317/',
    input: { width: 390, selector: '.onboarding' },
    command: { cmd: process.execPath, args: [FAKE] },
    ...extra,
  });
};

describe('resolveCaptureUrl', () => {
  test('lines:// pages resolve to the dev app, this session by default', () => {
    assert.deepEqual(resolveCaptureUrl('lines://session', 's-1', 59725), { url: 'http://localhost:59725/session/s-1' });
    assert.deepEqual(resolveCaptureUrl('lines://session/abc-123', 's-1', 59725), { url: 'http://localhost:59725/session/abc-123' });
    assert.deepEqual(resolveCaptureUrl('lines://', 's-1', 59725), { url: 'http://localhost:59725/' });
    assert.ok('error' in resolveCaptureUrl('lines://session/../x', 's-1', 59725));
    assert.ok('error' in resolveCaptureUrl('lines://settings', 's-1', 59725));
    assert.ok('error' in resolveCaptureUrl('lines://session', 's-1', null), 'no dev app here');
  });

  test('only local http(s) pages', () => {
    assert.deepEqual(resolveCaptureUrl('http://localhost:4317/a?b=1', 's', null), { url: 'http://localhost:4317/a?b=1' });
    assert.ok('url' in resolveCaptureUrl('http://127.0.0.1:3000/', 's', null));
    assert.ok('url' in resolveCaptureUrl('http://[::1]:3000/', 's', null));
    for (const bad of ['https://example.com/', 'http://localhost.evil.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'nope']) {
      assert.ok('error' in resolveCaptureUrl(bad, 's', null), bad);
    }
  });
});

describe('finding Kubi and Lines on this machine', () => {
  test('the Kubi checkout comes from its published dev-ports, or the env', () => {
    const home = fs.mkdtempSync(path.join(tmp, 'home-'));
    const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
    assert.equal(kubiRepo({}, home), null);
    fs.mkdirSync(path.join(home, '.kubi-dev'));
    fs.writeFileSync(path.join(home, '.kubi-dev', 'dev-ports.json'), JSON.stringify({ web: 3002, repo }));
    assert.equal(kubiRepo({}, home), null, 'a checkout without the CLI is not one');
    fs.mkdirSync(path.join(repo, 'scripts'));
    fs.writeFileSync(path.join(repo, 'scripts', 'lines-capture.mjs'), '');
    assert.equal(kubiRepo({}, home), repo);
    assert.equal(kubiRepo({ LINES_KUBI_REPO: repo }, path.join(tmp, 'nowhere')), repo);
    assert.equal(kubiRepo({ LINES_KUBI_REPO: 'relative/path' }, path.join(tmp, 'nowhere')), null);
  });

  test("Lines' dev web port", () => {
    const home = fs.mkdtempSync(path.join(tmp, 'home-'));
    assert.equal(linesDevWebPort(home), null);
    fs.mkdirSync(path.join(home, '.lines-app-dev'));
    fs.writeFileSync(path.join(home, '.lines-app-dev', 'dev-ports.json'), JSON.stringify({ web: 59725 }));
    assert.equal(linesDevWebPort(home), 59725);
  });
});

describe('runKubiCapture', () => {
  test('passes the options to the CLI and holds the result for a tab to read in chunks', async () => {
    const r = await run('ok');
    assert.ok(r.ok);
    assert.equal(r.title, 'Onboarding');
    assert.deepEqual(r.warnings, ['w1']);
    const first = readCaptureChunk(r.id, 0, 10);
    assert.equal(first.status, 200);
    const all = readCaptureChunk(r.id, 0, undefined);
    const parsed = JSON.parse(Buffer.from(all.body!.data, 'base64').toString('utf8'));
    assert.deepEqual(parsed.args.slice(-6), ['--out', parsed.args[parsed.args.indexOf('--out') + 1], '--width', '390', '--selector', '.onboarding']);
    assert.equal(all.body!.size, Buffer.byteLength(JSON.stringify(parsed)));
  });

  test('a sign-in screen says how to sign the capture browser in once', async () => {
    const r = await run('signin');
    assert.ok(!r.ok);
    assert.match(r.error, /sign-in screen/);
    assert.match(r.error, /lines-capture\.mjs login http:\/\/localhost:4317\//);
  });

  test('other failures, nothing written, too big, a hang and an interrupt all come back as sentences', async () => {
    const fail = await run('fail');
    assert.ok(!fail.ok && /ERR_CONNECTION_REFUSED/.test(fail.error));
    const nothing = await run('nothing');
    assert.ok(!nothing.ok && /wrote nothing/.test(nothing.error));
    const big = await run('big');
    assert.ok(!big.ok && /over the 16 MB limit/.test(big.error));
    const hang = await run('hang', { timeoutMs: 300 });
    assert.ok(!hang.ok && /did not finish/.test(hang.error));
    const abort = new AbortController();
    const interrupted = run('hang', { signal: abort.signal });
    setTimeout(() => abort.abort(), 50);
    const i = await interrupted;
    assert.ok(!i.ok && i.error === 'Interrupted.');
  });

  test('a chunk read needs a held id and a sane offset', () => {
    assert.equal(readCaptureChunk('nope', 0, 1).status, 400);
    assert.equal(readCaptureChunk('0123456789abcdef', 0, 1).status, 404);
  });
});

describe('captureForAgent', () => {
  test("a local app is captured headlessly, relayed by id, then deleted", async () => {
    process.env.FAKE_MODE = 'ok';
    const calls: KubiRelayOp[] = [];
    let held = '';
    const outcome = await captureForAgent({
      sessionId: 's1',
      input: { url: 'http://localhost:4317/', name: 'Current — onboarding', width: 1280, target: { mode: 'new' }, selector: 'main' },
      repo: tmp,
      linesWebPort: 59725,
      run: (opts) => {
        assert.equal(opts.url, 'http://localhost:4317/');
        return runKubiCapture({ ...opts, command: { cmd: process.execPath, args: [FAKE] } });
      },
      relay: async (call) => {
        calls.push(call);
        if (call.op === 'capture') {
          held = call.input.captureId;
          assert.equal(readCaptureChunk(held, 0, 1).status, 200, 'readable while the tab works');
        }
        return { ok: true, data: { rootId: 'n1' } };
      },
    });
    assert.equal(outcome.outcome.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].op === 'capture' && { ...calls[0].input, captureId: 'x' }, {
      name: 'Current — onboarding',
      captureId: 'x',
      target: { mode: 'new' },
    });
    assert.equal(readCaptureChunk(held, 0, 1).status, 404, 'gone once the call settled');
  });

  test("Lines' own pages go to the user's signed-in tab: no headless browser, no Kubi checkout, no sign-in", async () => {
    const calls: KubiRelayOp[] = [];
    const relay = async (call: KubiRelayOp) => {
      calls.push(call);
      return { ok: true, data: {} } as const;
    };
    const run = () => assert.fail('no headless capture for Lines pages');
    await captureForAgent({ sessionId: 's1', input: { url: 'lines://session', name: 'Chat', width: 1200, target: { mode: 'new' }, selector: '[data-testid=transcript]', colorScheme: 'dark' }, repo: null, linesWebPort: null, relay, run });
    await captureForAgent({ sessionId: 's1', input: { url: 'http://localhost:59725/session/abc?x=1', name: 'Other', width: 800, height: 1200, target: { mode: 'new' } }, repo: null, linesWebPort: 59725, relay, run });
    assert.deepEqual(calls, [
      {
        op: 'captureLines',
        input: { path: '/session/s1', name: 'Chat', width: 1200, selector: '[data-testid=transcript]', colorScheme: 'dark', target: { mode: 'new' } },
      },
      { op: 'captureLines', input: { path: '/session/abc?x=1', name: 'Other', width: 800, height: 1200, target: { mode: 'new' } } },
    ]);
  });

  test('without a Kubi checkout a headless capture cannot run, and remote pages never can', async () => {
    const relay = async () => assert.fail('nothing to relay');
    const none = await captureForAgent({ sessionId: 's', input: { url: 'http://localhost:1/', name: 'x', width: 1280, target: { mode: 'new' } }, repo: null, linesWebPort: null, relay });
    assert.match(!none.outcome.ok ? none.outcome.error : '', /not available on this machine/);
    const remote = await captureForAgent({ sessionId: 's', input: { url: 'https://example.com/', name: 'x', width: 1280, target: { mode: 'new' } }, repo: tmp, linesWebPort: null, relay });
    assert.match(!remote.outcome.ok ? remote.outcome.error : '', /running on this machine/);
  });
});

describe('classifyCaptureUrl', () => {
  test('Lines pages by path, whatever the port; other local apps headless', () => {
    assert.deepEqual(classifyCaptureUrl('lines://session', 's1', null), { kind: 'lines', path: '/session/s1' });
    assert.deepEqual(classifyCaptureUrl('lines://session/abc', 's1', null), { kind: 'lines', path: '/session/abc' });
    assert.deepEqual(classifyCaptureUrl('lines://', 's1', null), { kind: 'lines', path: '/' });
    assert.deepEqual(classifyCaptureUrl('http://localhost:59725/x?y=1', 's1', 59725), { kind: 'lines', path: '/x?y=1' });
    assert.deepEqual(classifyCaptureUrl('http://localhost:4317/', 's1', 59725), { kind: 'headless', url: 'http://localhost:4317/' });
    assert.ok('error' in classifyCaptureUrl('lines://session/../x', 's1', null));
  });

  test('a sign-in page is answered with the way around it, not a chore for the user', async () => {
    const fake = path.join(tmp, 'fake-signin.mjs');
    fs.writeFileSync(
      fake,
      `const out = process.argv[process.argv.indexOf('--out') + 1];
(await import('node:fs')).writeFileSync(out, JSON.stringify({ ok: false, error: 'not-found', message: 'x', signInSuspected: true }));
process.exit(2);`,
    );
    const r = await runKubiCapture({ repo: tmp, url: 'http://localhost:4317/', input: { width: 1280 }, command: { cmd: process.execPath, args: [fake] } });
    assert.ok(!r.ok);
    assert.match(r.error, /lines:\/\/session/);
    assert.match(r.error, /should not have to/);
    assert.match(r.error, /Only if the user asks/);
  });
});

describe('capture mode (the hidden frame the tab captures in)', () => {
  test('only reads leave the frame', () => {
    const ok = (m: object) => captureAllows(JSON.stringify(m));
    assert.equal(ok({ type: 'loadTranscript', sessionId: 's' }), true);
    assert.equal(ok({ type: 'ping' }), true);
    assert.equal(ok({ type: 'fileRequest', kind: 'file' }), true);
    for (const m of [
      { type: 'prompt', sessionId: 's', text: 'go' },
      { type: 'permissionResponse', sessionId: 's', requestId: 'r', allow: true },
      { type: 'interrupt', sessionId: 's' },
      { type: 'fileRequest', kind: 'writeFile' },
      { type: 'fileRequest', kind: 'deletePath' },
      { type: 'kubiDesignClaim', sessionId: 's', requestId: 'r', tabId: 't' },
      { type: 'setSessionDesign', sessionId: 's', design: null },
      { type: 'presence', sessionId: 's' },
    ]) {
      assert.equal(ok(m), false, m.type + ('kind' in m ? `:${m.kind}` : ''));
    }
    assert.equal(captureAllows('not json'), false);
  });
});

describe('the kubiCapture file route', () => {
  test('owner only', async () => {
    process.env.FAKE_MODE = 'ok';
    const r = await run('ok');
    assert.ok(r.ok);
    const ctx = { store: { loadProjects: () => [] }, sessions: { list: () => [] } } as unknown as UserContext;
    assert.equal((await handleFileRequest(ctx, 'kubiCapture', { rel: r.id }, OWNER_ACCESS)).status, 200);
    const guest: SocketAccess = { scope: 'machine', caps: capsForPreset('full', 'machine') };
    assert.equal((await handleFileRequest(ctx, 'kubiCapture', { rel: r.id }, guest)).status, 403);
  });
});

describe('capture states', () => {
  test('steps and the colour scheme reach the CLI as checked arguments', async () => {
    process.env.FAKE_MODE = 'ok';
    const steps = [
      { action: 'click' as const, selector: 'button.menu' },
      { action: 'type' as const, selector: 'input', text: 'hello "there"' },
      { action: 'wait' as const, ms: 300 },
    ];
    const r = await runKubiCapture({
      repo: tmp,
      url: 'http://localhost:4317/',
      input: { width: 1280, steps, colorScheme: 'dark' },
      command: { cmd: process.execPath, args: [FAKE] },
    });
    assert.ok(r.ok);
    const all = readCaptureChunk(r.id, 0, undefined);
    const args: string[] = JSON.parse(Buffer.from(all.body!.data, 'base64').toString('utf8')).args;
    assert.deepEqual(JSON.parse(args[args.indexOf('--steps') + 1]), steps);
    assert.equal(args[args.indexOf('--color-scheme') + 1], 'dark');
  });

  test('a step that failed says so, and how to fix it', async () => {
    const fake = path.join(tmp, 'fake-steps.mjs');
    fs.writeFileSync(
      fake,
      `const out = process.argv[process.argv.indexOf('--out') + 1];
(await import('node:fs')).writeFileSync(out, JSON.stringify({ ok: false, error: 'steps', message: 'step 2 (click "button.x"): not found', signInSuspected: false }));
process.exit(2);`,
    );
    const r = await runKubiCapture({ repo: tmp, url: 'http://localhost:4317/', input: { width: 1280 }, command: { cmd: process.execPath, args: [fake] } });
    assert.ok(!r.ok);
    assert.match(r.error, /A step failed before the capture/);
    assert.match(r.error, /step 2 \(click "button\.x"\)/);
  });

  test('steps are checked: each action with exactly what it needs', () => {
    const ok = checkCaptureInput({
      url: 'http://localhost:1/',
      name: 'x',
      colorScheme: 'dark',
      steps: [
        { action: 'click', selector: 'a' },
        { action: 'hover', selector: 'b' },
        { action: 'type', selector: 'input', text: '' },
        { action: 'press', key: 'Meta+K' },
        { action: 'press', key: 'Enter', selector: 'input' },
        { action: 'wait', selector: '.ready' },
        { action: 'wait', ms: 10000 },
        { action: 'scroll', selector: 'footer' },
      ],
    });
    assert.ok('input' in ok, JSON.stringify(ok));
    assert.equal(ok.input.steps?.length, 8);
    assert.equal(ok.input.colorScheme, 'dark');
    for (const steps of [
      [{ action: 'click' }],
      [{ action: 'type', selector: 'i' }],
      [{ action: 'press', key: 'Enter; rm -rf' }],
      [{ action: 'wait' }],
      [{ action: 'wait', ms: 10001 }],
      [{ action: 'wait', selector: '.ready', ms: 100 }],
      [{ action: 'eval', selector: 'x' }],
      Array.from({ length: 21 }, () => ({ action: 'click', selector: 'a' })),
      'click',
    ]) {
      assert.ok('error' in checkCaptureInput({ url: 'http://localhost:1/', name: 'x', steps }), JSON.stringify(steps).slice(0, 60));
    }
    assert.ok('error' in checkCaptureInput({ url: 'http://localhost:1/', name: 'x', colorScheme: 'sepia' }));
    const tall = checkCaptureInput({ url: 'lines://session', name: 'x', height: 1600 });
    assert.ok('input' in tall && tall.input.height === 1600);
    assert.ok('error' in checkCaptureInput({ url: 'lines://session', name: 'x', height: 100 }));
    assert.ok('error' in checkCaptureInput({ url: 'lines://session', name: 'x', height: 700.5 }));
  });
});

describe('a picture held beside the captures', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(1_500_000, 7)]);

  test('is read in chunks as what it is, by the owner alone, and is gone once dropped', async () => {
    const id = holdCapture(PNG, 'image/png');
    const parts: Buffer[] = [];
    for (let offset = 0; offset < PNG.length; ) {
      const { status, body } = readCaptureChunk(id, offset, 1024 * 1024);
      assert.equal(status, 200);
      assert.equal(body!.mediaType, 'image/png');
      assert.equal(body!.size, PNG.length);
      parts.push(Buffer.from(body!.data, 'base64'));
      offset += parts.at(-1)!.length;
    }
    assert.equal(parts.length, 2);
    assert.ok(Buffer.concat(parts).equals(PNG));

    const params = { rel: id, offset: 0, length: 10 };
    const guest: SocketAccess = { scope: 'machine', caps: capsForPreset('full', 'machine') };
    assert.equal((await handleFileRequest({} as UserContext, 'kubiCapture', params, guest)).status, 403);
    assert.equal((await handleFileRequest({} as UserContext, 'kubiCapture', params, OWNER_ACCESS)).status, 200);

    assert.equal(hasCapture(id), true);
    dropCapture(id);
    assert.equal(hasCapture(id), false);
    assert.equal(readCaptureChunk(id, 0, 10).status, 404);
  });

  test('a capture is still JSON', async () => {
    const r = await run('ok');
    assert.ok(r.ok);
    assert.equal(readCaptureChunk(r.id, 0, 10).body!.mediaType, 'application/json');
  });
});

describe('capture and delete inputs', () => {
  test('a capture call is checked and defaulted', () => {
    assert.deepEqual(checkCaptureInput({ url: ' lines://session ', name: 'Current — chat' }), {
      input: { url: 'lines://session', name: 'Current — chat', target: { mode: 'new' } },
    });
    const full = checkCaptureInput({ url: 'http://localhost:1/', name: 'x', selector: 'main', waitFor: '.ready', width: 390, document: 'Doc', target: { mode: 'append', nodeId: 'n1' } });
    assert.ok('input' in full && full.input.selector === 'main' && full.input.waitFor === '.ready' && full.input.width === 390);
    for (const bad of [
      { name: 'x' },
      { url: 'http://localhost:1/' },
      { url: 'http://localhost:1/', name: 'x', width: 100 },
      { url: 'http://localhost:1/', name: 'x', selector: '' },
      { url: 'http://localhost:1/', name: 'x', selector: 'a'.repeat(501) },
      { url: 'http://localhost:1/', name: 'x', target: { mode: 'replace' } },
    ]) {
      assert.ok('error' in checkCaptureInput(bad), JSON.stringify(bad));
    }
  });

  test('a delete call needs 1–100 layer ids, deduplicated', () => {
    assert.deepEqual(checkDeleteInput({ nodeIds: ['a', 'b', 'a'] }), { nodeIds: ['a', 'b'] });
    assert.ok('error' in checkDeleteInput({ nodeIds: [] }));
    assert.ok('error' in checkDeleteInput({ nodeIds: Array.from({ length: 101 }, (_, i) => `n${i}`) }));
    assert.ok('error' in checkDeleteInput({ nodeIds: ['a', 5] }));
  });

  test('a delete report is narrowed', () => {
    const r = narrowDeleteResult({
      projectId: '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04',
      documentName: 'Doc',
      pageId: 'page-1',
      deleted: ['n1', 7],
      missing: ['n9'],
      outline: '',
    });
    assert.deepEqual(r && { deleted: r.deleted, missing: r.missing }, { deleted: ['n1'], missing: ['n9'] });
    assert.equal(narrowDeleteResult({ projectId: 'new', pageId: 'p', deleted: [] }), null);
  });
});
