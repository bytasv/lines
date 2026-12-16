import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWhisperServer, type ServerChild } from './whisperServer.ts';
import { createTranscriber, type ExecFileFn } from './transcribe.ts';
import type { WhisperStatus } from '@lines/shared';

/** A fake server: spawns are recorded, `/` answers once `up`, `/inference` answers `reply`. */
function fake(reply: Record<string, unknown> = { text: ' hello\n' }) {
  const spawns: string[][] = [];
  const kills: number[] = [];
  const posts: FormData[] = [];
  let exit: (() => void) | null = null;
  const spawn = (bin: string, args: string[]): ServerChild => {
    spawns.push([bin, ...args]);
    const n = spawns.length;
    return { kill: () => kills.push(n), onExit: (cb) => (exit = cb) };
  };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/inference')) {
      posts.push(init!.body as FormData);
      return new Response(JSON.stringify(reply), { status: 200 });
    }
    return new Response('ok', { status: 200 });
  }) as typeof fetch;
  let port = 50000;
  const server = createWhisperServer({ spawn, fetch: fetchImpl, freePort: async () => ++port, idleMs: 60_000 });
  return { server, spawns, kills, posts, exit: () => exit?.() };
}

const wav = Buffer.from('RIFF....WAVE');
const opts = { language: 'auto', translate: false, detect: false, timeoutMs: 5_000 };

test('one server per model, kept loaded across requests', async () => {
  const f = fake();
  assert.deepEqual(await f.server.transcribe('/bin/ws', '/m/a.bin', wav, opts), { text: ' hello\n' });
  await f.server.transcribe('/bin/ws', '/m/a.bin', wav, opts);
  assert.equal(f.spawns.length, 1);
  assert.deepEqual(f.spawns[0].slice(0, 3), ['/bin/ws', '-m', '/m/a.bin']);
  // One whisper state serves every request: without -nc a request's text becomes the
  // next one's prompt, and a dictation commit drops what its preview already heard.
  assert.ok(f.spawns[0].includes('-nc'));
  // Another model replaces it.
  await f.server.transcribe('/bin/ws', '/m/b.bin', wav, opts);
  assert.equal(f.spawns.length, 2);
  assert.deepEqual(f.kills, [1]);
  f.server.shutdown();
});

test('language and translation ride the request; a detected language comes back as a code', async () => {
  const f = fake({ text: ' labas', language: 'lithuanian' });
  const r = await f.server.transcribe('/bin/ws', '/m/a.bin', wav, { ...opts, language: 'auto', detect: true });
  assert.deepEqual(r, { text: ' labas', language: 'lt' });
  const form = f.posts[0];
  assert.equal(form.get('language'), 'auto');
  assert.equal(form.get('response_format'), 'verbose_json');
  await f.server.transcribe('/bin/ws', '/m/a.bin', wav, { ...opts, language: 'de', translate: true });
  assert.equal(f.posts[1].get('translate'), 'true');
  assert.equal(f.posts[1].get('response_format'), 'json');
  f.server.shutdown();
});

test('a server that exits is started again on the next request', async () => {
  const f = fake();
  await f.server.transcribe('/bin/ws', '/m/a.bin', wav, opts);
  f.exit();
  await f.server.transcribe('/bin/ws', '/m/a.bin', wav, opts);
  assert.equal(f.spawns.length, 2);
  f.server.shutdown();
});

const READY: WhisperStatus = {
  state: 'ready',
  path: '/opt/homebrew/bin/whisper-cli',
  models: ['ggml-large-v3-turbo-q5_0.bin'],
  modelPaths: { 'ggml-large-v3-turbo-q5_0.bin': '/models/turbo.bin' },
  minVersion: '1.7.4',
};
const wavB64 = (() => { const b = Buffer.alloc(60); b.write('RIFF', 0, 'ascii'); b.write('WAVE', 8, 'ascii'); return b.toString('base64'); })();

test('the transcriber uses the server, and falls back to whisper-cli when it fails', async () => {
  let cli = 0;
  const execFile: ExecFileFn = async () => {
    cli++;
    return { stdout: 'from cli', stderr: '' };
  };
  let serverCalls = 0;
  let failing = false;
  const manager = {
    transcribe: async () => {
      serverCalls++;
      if (failing) throw new Error('boom');
      return { text: ' from server\n', language: 'en' };
    },
    shutdown: () => {},
  };
  const run = createTranscriber({ status: () => READY, execFile, server: { manager, binary: () => '/opt/homebrew/bin/whisper-server' } });
  let lang: string | undefined;
  assert.equal(await run(wavB64, { onLanguage: (l) => (lang = l) }), 'from server');
  assert.equal(lang, 'en');
  assert.equal(cli, 0);
  failing = true;
  assert.equal(await run(wavB64), 'from cli', 'a failed server request is answered by whisper-cli');
  assert.equal(await run(wavB64), 'from cli', 'and the server is left alone for a while');
  assert.equal(serverCalls, 2);
  assert.equal(cli, 2);
});

test('no server beside whisper-cli: whisper-cli as before', async () => {
  const execFile: ExecFileFn = async () => ({ stdout: 'cli only', stderr: '' });
  const manager = { transcribe: async () => assert.fail('no server'), shutdown: () => {} };
  const run = createTranscriber({ status: () => READY, execFile, server: { manager, binary: () => null } });
  assert.equal(await run(wavB64), 'cli only');
});
