import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { VoiceRuntimeStatus } from '@lines/shared';
import { createVoiceRuntime, integrityMatches, packagesFor, type RunFn } from './voiceRuntime.ts';
import { VOICE_RUNTIME_PACKAGES } from './voiceRuntimeLock.ts';

const sri = (b: Buffer) => `sha512-${createHash('sha512').update(b).digest('base64')}`;
const tgz = (name: string) => Buffer.from(`tarball of ${name}`);

/** Two tiny packages and a fake uv, served by URL; `tar` and `uv` faked by what they leave behind. */
function harness(opts: { platform?: string; arch?: string; corrupt?: string } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-runtime-'));
  const packages = [
    { path: 'node_modules/kokoro-js', version: '1.2.1', resolved: 'https://reg/kokoro-js.tgz', integrity: sri(tgz('kokoro-js')) },
    { path: 'node_modules/sherpa-onnx-darwin-arm64', version: '2.0.4', resolved: 'https://reg/sherpa-mac.tgz', integrity: sri(tgz('sherpa-mac')), os: ['darwin'], cpu: ['arm64'], optional: true },
    { path: 'node_modules/sherpa-onnx-linux-x64', version: '2.0.4', resolved: 'https://reg/sherpa-linux.tgz', integrity: sri(tgz('sherpa-linux')), os: ['linux'], cpu: ['x64'], optional: true },
  ];
  const uvBytes = Buffer.from('uv archive');
  const uvRelease = { version: '0.0.1', url: 'https://gh/uv.tar.gz', sha256: createHash('sha256').update(uvBytes).digest('hex') };
  const bodies: Record<string, Buffer> = {
    'https://reg/kokoro-js.tgz': opts.corrupt === 'kokoro-js' ? Buffer.from('tampered') : tgz('kokoro-js'),
    'https://reg/sherpa-mac.tgz': tgz('sherpa-mac'),
    'https://reg/sherpa-linux.tgz': tgz('sherpa-linux'),
    'https://gh/uv.tar.gz': opts.corrupt === 'uv' ? Buffer.from('tampered') : uvBytes,
  };
  const fetched: string[] = [];
  const fakeFetch = (async (url: string) => {
    fetched.push(url);
    return new Response(new Uint8Array(bodies[url]));
  }) as unknown as typeof fetch;
  const runs: string[][] = [];
  const run: RunFn = async (cmd, args) => {
    runs.push([path.basename(cmd), ...args]);
    if (cmd === 'tar') {
      const dest = args[args.indexOf('-C') + 1];
      fs.writeFileSync(path.join(dest, 'package.json'), '{}');
    } else if (args[0] === 'venv') {
      fs.mkdirSync(path.join(args.at(-1)!, 'bin'), { recursive: true });
      fs.writeFileSync(path.join(args.at(-1)!, 'bin', 'python'), '');
    }
  };
  const statuses: VoiceRuntimeStatus[] = [];
  let installed = 0;
  const rt = createVoiceRuntime({
    appRoot: root,
    fetch: fakeFetch,
    run,
    platform: opts.platform ?? 'darwin',
    arch: opts.arch ?? 'arm64',
    packages,
    uvRelease,
    requirements: 'mlx-audio==0.6.10 --hash=sha256:abc\n',
    onStatus: (s) => statuses.push(s),
    onInstalled: () => installed++,
  });
  const settle = async () => {
    for (let i = 0; i < 50 && rt.status().state === 'installing'; i++) await new Promise((r) => setTimeout(r, 10));
  };
  return { root, rt, fetched, runs, statuses, installed: () => installed, settle };
}

describe('voice runtime install', () => {
  test('only this platform’s packages; everything verified, unpacked, marked, swapped in', async () => {
    const h = harness();
    assert.equal(h.rt.status().state, 'missing');
    h.rt.install();
    await h.settle();
    assert.equal(h.rt.status().state, 'ready', JSON.stringify(h.rt.status()));
    assert.ok(!h.fetched.includes('https://reg/sherpa-linux.tgz'), 'another platform’s binary is not downloaded');
    assert.ok(fs.existsSync(path.join(h.root, 'tts', 'node_modules', 'kokoro-js', 'package.json')));
    assert.ok(fs.existsSync(path.join(h.root, 'tts', '.lines-runtime')));
    assert.ok(!fs.existsSync(path.join(h.root, 'tts-next')));
    // Apple Silicon: the MLX environment through the pinned uv, hashes required, wheels only.
    const uvInstall = h.runs.find((r) => r[0] === 'uv' && r[1] === 'pip')!;
    assert.ok(uvInstall.includes('--require-hashes') && uvInstall.includes('--only-binary'));
    assert.ok(fs.existsSync(path.join(h.root, 'tts-mlx', '.lines-complete')));
    assert.equal(h.installed(), 1);
    assert.equal(h.statuses.at(-1)?.state, 'ready');
  });

  test('elsewhere: no GPU voice, no uv', async () => {
    const h = harness({ platform: 'linux', arch: 'x64' });
    h.rt.install();
    await h.settle();
    assert.deepEqual(h.rt.status(), { state: 'ready', gpu: false });
    assert.ok(!h.fetched.includes('https://gh/uv.tar.gz'));
    assert.ok(h.fetched.includes('https://reg/sherpa-linux.tgz'));
  });

  test('a tampered package fails the install and leaves nothing half-installed', async () => {
    const h = harness({ corrupt: 'kokoro-js' });
    h.rt.install();
    await h.settle();
    const st = h.rt.status();
    assert.equal(st.state, 'error');
    assert.match(st.message ?? '', /checksum/);
    assert.ok(!fs.existsSync(path.join(h.root, 'tts', '.lines-runtime')));
    assert.equal(h.installed(), 0);
  });

  test('a tampered uv is refused', async () => {
    const h = harness({ corrupt: 'uv' });
    h.rt.install();
    await h.settle();
    assert.match(h.rt.status().message ?? '', /uv did not match/);
  });

  test('an older install reads as outdated', () => {
    const h = harness();
    fs.mkdirSync(path.join(h.root, 'tts'), { recursive: true });
    fs.writeFileSync(path.join(h.root, 'tts', '.lines-runtime'), 'old-fingerprint');
    assert.deepEqual(h.rt.status(), { state: 'missing', gpu: true, outdated: true });
  });
});

describe('the pinned lock', () => {
  test('every package has a tarball and a sha512 integrity', () => {
    for (const p of VOICE_RUNTIME_PACKAGES) {
      assert.match(p.resolved, /^https:\/\/registry\.npmjs\.org\//, p.path);
      assert.match(p.integrity, /sha512-/, p.path);
    }
  });

  test('platform filtering keeps exactly one sherpa-onnx binary per machine', () => {
    const mac = packagesFor('darwin', 'arm64').map((p) => p.path).filter((p) => /sherpa-onnx-(?!node)/.test(p));
    assert.deepEqual(mac, ['node_modules/sherpa-onnx-darwin-arm64']);
  });

  test('integrity check', () => {
    const b = Buffer.from('x');
    assert.equal(integrityMatches(b, sri(b)), true);
    assert.equal(integrityMatches(Buffer.from('y'), sri(b)), false);
    assert.equal(integrityMatches(b, 'sha1-abc'), false);
  });
});
