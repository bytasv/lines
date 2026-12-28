import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, mock, test } from 'node:test';
import type { SessionMeta, SocketAccess } from '@lines/shared';
import { OWNER_ACCESS, capsForPreset } from '@lines/shared';
import { handleFileRequest, MAX_MEDIA_BYTES, MEDIA_CHUNK_BYTES, trash } from './fileRoutes.ts';
import { studioPackage } from './studioCompatibility.ts';
import type { UserContext } from './userContext.ts';

/**
 * These used to be HTTP GETs with the Clerk token in the query string. The
 * behaviour they encode — root containment, the size and binary rejections, the
 * all-or-nothing find — is unchanged; only the transport moved.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-fileroutes-'));
const attachments = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-attach-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(attachments, { recursive: true, force: true });
});

fs.writeFileSync(path.join(root, 'hello.txt'), 'hi there');
fs.writeFileSync(path.join(root, 'binary.bin'), Buffer.from([0x41, 0x00, 0x42]));
fs.mkdirSync(path.join(root, 'sub'));
fs.mkdirSync(path.join(root, 'node_modules'));
fs.writeFileSync(path.join(root, '.hidden'), 'x');
// Media fixtures: a NUL byte the `file` kind would 415 on, and a clip spanning
// several chunks with a short last one.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d]);
fs.writeFileSync(path.join(root, 'pic.png'), PNG);
const CLIP = Buffer.alloc(Math.floor(2.5 * 1024 * 1024), 0xab);
CLIP.writeUInt32BE(0xdeadbeef, CLIP.length - 4);
fs.writeFileSync(path.join(root, 'clip.mp4'), CLIP);
fs.writeFileSync(path.join(attachments, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

/** Only the members the routes actually read. */
function ctx(sessions: Partial<UserContext['sessions']> = {}): UserContext {
  return {
    store: { loadProjects: () => [{ path: root }], attachmentsRoot: attachments },
    sessions: {
      list: () => [] as SessionMeta[],
      get: () => undefined,
      ...sessions,
    },
  } as unknown as UserContext;
}

/** These cases are the owner's, whose access is unrestricted — the guest clamp
 *  has its own tests in guestAccess.test.ts. */
const call = (kind: Parameters<typeof handleFileRequest>[1], params = {}) =>
  handleFileRequest(ctx(), kind, params, OWNER_ACCESS);

/** Guests holding a session whose cwd is `root`: the clamp, from inside a root. */
const guestCtx = () => ctx({ list: () => [{ id: 's-root', cwd: root }] as SessionMeta[] });
const GUESTS: SocketAccess[] = [
  { scope: 'session', caps: capsForPreset('full', 'session'), sessionIds: ['s-root'] },
  { scope: 'machine', caps: capsForPreset('full', 'machine') },
];
const guestCalls = (kind: Parameters<typeof handleFileRequest>[1], params = {}) =>
  Promise.all(GUESTS.map(async (access) => (await handleFileRequest(guestCtx(), kind, params, access)).status));

/** A directory outside every root, for the owner's reach beyond the project. */
function outsideDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-beyond-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('file: reads a file inside a project root', async () => {
  const res = await call('file', { paths: [path.join(root, 'hello.txt')] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    content: 'hi there',
    mtimeMs: fs.statSync(path.join(root, 'hello.txt')).mtimeMs,
  });
});

test('file: the owner reads outside every root, a guest gets 403; 404 when missing', async () => {
  const beyond = outsideDir();
  const p = path.join(beyond, 'out.csv');
  fs.writeFileSync(p, 'a,b\n');
  const res = await call('file', { paths: [p] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { content: 'a,b\n', mtimeMs: fs.statSync(p).mtimeMs });
  assert.deepEqual(await guestCalls('file', { paths: [p] }), [403, 403]);
  assert.equal((await call('file', { paths: [path.join(beyond, 'nope.txt')] })).status, 404);
  assert.equal((await call('file', { paths: [path.join(root, 'nope.txt')] })).status, 404);
  // A directory has what is in it (see the last tests), and to a guest is no file.
  assert.deepEqual(await guestCalls('file', { paths: [path.join(root, 'sub')] }), [404, 404]);
});

test('file: 415 on binary content', async () => {
  // NUL in the first 8KB — the same probe the HTTP route used.
  assert.equal((await call('file', { paths: [path.join(root, 'binary.bin')] })).status, 415);
});

test('file: a missing path is 403, not a crash', async () => {
  assert.equal((await call('file', {})).status, 403);
});

test('file: the owner opens a `~/` path outside every root', async () => {
  const home = outsideDir();
  fs.writeFileSync(path.join(home, 'report.md'), '# report');
  const homedir = mock.method(os, 'homedir', () => home);
  try {
    const res = await call('file', { paths: ['~/report.md'] });
    assert.equal(res.status, 200);
    assert.equal((res.body as { content: string }).content, '# report');
  } finally {
    homedir.mock.restore();
  }
});

test('tree: lists entries including dotfiles, hiding node_modules', async () => {
  const res = await call('tree', { paths: [root] });
  assert.equal(res.status, 200);
  const names = (res.body as { entries: { name: string }[] }).entries.map((e) => e.name);
  assert.deepEqual(names, ['sub', '.hidden', 'binary.bin', 'clip.mp4', 'hello.txt', 'pic.png']); // dirs first, then alpha
  assert.ok(!names.includes('node_modules'));
});

test('tree: 403 outside every root', async () => {
  assert.equal((await call('tree', { paths: ['/etc'] })).status, 403);
});

test('find: searches across roots', async () => {
  const res = await call('find', { paths: [root], q: 'hello' });
  assert.equal(res.status, 200);
  const files = (res.body as { files: { rel: string }[] }).files;
  assert.ok(files.some((f) => f.rel === 'hello.txt'));
});

test('find: one bad root fails the whole request', async () => {
  // All-or-nothing on purpose: a partial result reads as "no match here" and
  // would silently hide a whole folder from the mention list.
  assert.equal((await call('find', { paths: [root, '/etc'], q: 'hello' })).status, 403);
  assert.equal((await call('find', { paths: [], q: 'hello' })).status, 403);
});

test('find: limit is capped regardless of what the client asks for', async () => {
  const res = await call('find', { paths: [root], q: '', limit: 10_000 });
  assert.equal(res.status, 200);
  assert.ok((res.body as { files: unknown[] }).files.length <= 25);
});

test('attachment: returns base64 plus a media type', async () => {
  const res = await call('attachment', { rel: 'pic.png' });
  assert.equal(res.status, 200);
  const body = res.body as { data: string; mediaType: string };
  assert.equal(body.mediaType, 'image/png');
  assert.deepEqual([...Buffer.from(body.data, 'base64')], [0x89, 0x50, 0x4e, 0x47]);
});

test('attachment: path traversal is refused', async () => {
  // The attachments root is the only thing this route may read, so escaping it
  // must fail even though the target exists and is readable.
  assert.equal((await call('attachment', { rel: '../../etc/hosts' })).status, 403);
  assert.equal((await call('attachment', { rel: 'missing.png' })).status, 404);
});

test('attachment: a session-scope guest reads its own sessions’ attachments and no others’', async () => {
  // Attachments sit under `<sessionId>/`; `readFiles` alone would hand a guest
  // every session's uploads on the machine.
  fs.mkdirSync(path.join(attachments, 'mine'));
  fs.mkdirSync(path.join(attachments, 'theirs'));
  fs.writeFileSync(path.join(attachments, 'mine', 'a.png'), PNG);
  fs.writeFileSync(path.join(attachments, 'theirs', 'b.png'), PNG);
  const attachment = (rel: string, access: Parameters<typeof handleFileRequest>[3]) =>
    handleFileRequest(ctx(), 'attachment', { rel }, access);
  const guest = { scope: 'session' as const, caps: OWNER_ACCESS.caps, sessionIds: ['mine'] };
  assert.equal((await attachment('mine/a.png', guest)).status, 200);
  assert.equal((await attachment('theirs/b.png', guest)).status, 403);
  // Not by climbing out of its own folder, nor through a link planted in it.
  assert.equal((await attachment('mine/../theirs/b.png', guest)).status, 403);
  fs.symlinkSync(path.join(attachments, 'theirs', 'b.png'), path.join(attachments, 'mine', 'link.png'));
  assert.equal((await attachment('mine/link.png', guest)).status, 403);
  // An ordinary session is visible to a machine guest.
  const machine = { scope: 'machine' as const, caps: OWNER_ACCESS.caps };
  assert.equal((await attachment('theirs/b.png', machine)).status, 200);
  assert.equal((await attachment('theirs/b.png', OWNER_ACCESS)).status, 200);
});

test('a guest cannot read attachments or search the transcript of a private film run', async () => {
  const session = {
    id: 'film',
    workflow: { def: { packages: [studioPackage] } },
  } as SessionMeta;
  const context = ctx({ get: () => session, list: () => [session] });
  fs.mkdirSync(path.join(attachments, session.id));
  fs.writeFileSync(path.join(attachments, session.id, 'reference.png'), PNG);
  const file = { rel: 'film/reference.png' };
  assert.equal((await handleFileRequest(context, 'attachment', file, OWNER_ACCESS)).status, 200);
  for (const scope of ['session', 'machine'] as const) {
    const guest = { scope, caps: OWNER_ACCESS.caps, sessionIds: [session.id] };
    assert.equal((await handleFileRequest(context, 'attachment', file, guest)).status, 403);
    const search = await handleFileRequest(context, 'sessionSearch', { q: 'private', sessionIds: [session.id] }, guest);
    assert.deepEqual(search, { status: 200, body: { sessions: [] } });
  }
});

type MediaBody = { data: string; mediaType: string; size: number };

test('media: returns base64, the media type, and the whole file size', async () => {
  const res = await call('media', { paths: [path.join(root, 'pic.png')] });
  assert.equal(res.status, 200);
  const body = res.body as MediaBody;
  assert.equal(body.mediaType, 'image/png');
  assert.equal(body.size, PNG.length);
  assert.deepEqual(Buffer.from(body.data, 'base64'), PNG);
});

test('media: chunks are clamped, the last is the remainder, and they rebuild the file', async () => {
  const clip = path.join(root, 'clip.mp4');
  const first = await call('media', { paths: [clip], offset: 0, length: 50 * 1024 * 1024 });
  assert.equal(first.status, 200);
  assert.equal(Buffer.from((first.body as MediaBody).data, 'base64').length, MEDIA_CHUNK_BYTES);

  const parts: Buffer[] = [];
  let offset = 0;
  while (offset < CLIP.length) {
    const res = await call('media', { paths: [clip], offset, length: MEDIA_CHUNK_BYTES });
    assert.equal(res.status, 200);
    const body = res.body as MediaBody;
    assert.equal(body.mediaType, 'video/mp4');
    assert.equal(body.size, CLIP.length);
    const part = Buffer.from(body.data, 'base64');
    parts.push(part);
    offset += part.length;
  }
  assert.equal(parts.length, 3);
  assert.equal(parts[2].length, CLIP.length - 2 * MEDIA_CHUNK_BYTES);
  assert.ok(Buffer.concat(parts).equals(CLIP));
});

test('media: the owner reads outside every root, a guest gets 403; 404 when missing or a directory', async () => {
  const beyond = outsideDir();
  const p = path.join(beyond, 'shot.png');
  fs.writeFileSync(p, PNG);
  assert.equal((await call('media', { paths: [p] })).status, 200);
  assert.deepEqual(await guestCalls('media', { paths: [p] }), [403, 403]);
  assert.equal((await call('media', { paths: [path.join(beyond, 'nope.png')] })).status, 404);
  assert.equal((await call('media', { paths: [path.join(root, 'nope.png')] })).status, 404);
  fs.mkdirSync(path.join(root, 'dir.png'));
  try {
    assert.equal((await call('media', { paths: [path.join(root, 'dir.png')] })).status, 404);
  } finally {
    fs.rmdirSync(path.join(root, 'dir.png'));
  }
});

test('media: 415 for an extension the browser cannot preview', async () => {
  assert.equal((await call('media', { paths: [path.join(root, 'binary.bin')] })).status, 415);
});

test('media: 413 over the size cap', async () => {
  // Sparse, so the oversized file costs no real disk.
  const big = path.join(root, 'big.mp4');
  fs.writeFileSync(big, '');
  fs.truncateSync(big, MAX_MEDIA_BYTES + 1);
  try {
    assert.equal((await call('media', { paths: [big] })).status, 413);
  } finally {
    fs.rmSync(big);
  }
});

test('media: 400 for an offset outside the file', async () => {
  const pic = path.join(root, 'pic.png');
  assert.equal((await call('media', { paths: [pic], offset: -1 })).status, 400);
  assert.equal((await call('media', { paths: [pic], offset: PNG.length + 1 })).status, 400);
});

test('an unknown kind is refused rather than served', async () => {
  assert.equal((await handleFileRequest(ctx(), 'nope' as never, {}, OWNER_ACCESS)).status, 400);
});

test('grep: searches file contents, all-or-nothing on roots', async () => {
  const res = await call('grep', { paths: [root], q: 'hi there' });
  assert.equal(res.status, 200);
  const files = (res.body as { files: { rel: string }[] }).files;
  assert.deepEqual(files.map((f) => f.rel), ['hello.txt']);
  assert.equal((await call('grep', { paths: [root, '/etc'], q: 'hi' })).status, 403);
  assert.equal((await call('grep', { paths: [], q: 'hi' })).status, 403);
});

test('grep and sessionSearch: an invalid regex is a 400', async () => {
  // The body is what tells this apart from the bare 400 an unknown kind gets.
  for (const kind of ['grep', 'sessionSearch'] as const) {
    const res = await call(kind, { paths: [root], q: '(', regex: true });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'invalidRegex' });
  }
});

/** Three sessions: two in the project, one elsewhere, each saying "needle". */
const SEARCH_SESSIONS: SessionMeta[] = [
  { id: 'inA', cwd: root, createdAt: 1, updatedAt: 10 },
  { id: 'inB', cwd: path.join(root, 'sub'), createdAt: 2, updatedAt: 20 },
  { id: 'away', cwd: '/elsewhere', createdAt: 3, updatedAt: 30 },
] as SessionMeta[];

function searchCtx(): UserContext {
  const base = ctx({
    list: () => SEARCH_SESSIONS,
    get: (id: string) => SEARCH_SESSIONS.find((s) => s.id === id),
  });
  return {
    ...base,
    store: {
      ...base.store,
      loadTranscript: (id: string) => [
        { seq: 1, ts: 1, kind: 'user', data: { text: `needle from ${id}` } },
      ],
    },
  } as unknown as UserContext;
}

const sessionIdsOf = (res: { body?: unknown }) =>
  (res.body as { sessions: { sessionId: string }[] }).sessions.map((s) => s.sessionId);

test('sessionSearch: the owner sees every session under the project, newest first', async () => {
  const res = await handleFileRequest(searchCtx(), 'sessionSearch', { paths: [root], q: 'needle' }, OWNER_ACCESS);
  assert.equal(res.status, 200);
  assert.deepEqual(sessionIdsOf(res), ['inB', 'inA']);
  assert.equal(
    (await handleFileRequest(searchCtx(), 'sessionSearch', { paths: ['/etc'], q: 'needle' }, OWNER_ACCESS))
      .status,
    403,
  );
});

test('sessionSearch: explicit sessionIds scope the search to exactly those', async () => {
  const res = await handleFileRequest(
    searchCtx(),
    'sessionSearch',
    { sessionIds: ['inA', 'missing'], q: 'needle' },
    OWNER_ACCESS,
  );
  assert.deepEqual(sessionIdsOf(res), ['inA']);
});

test('sessionSearch: a session-scope grant never reaches a session outside it', async () => {
  const guest = { scope: 'session' as const, caps: OWNER_ACCESS.caps, sessionIds: ['inA'] };
  const all = await handleFileRequest(searchCtx(), 'sessionSearch', { paths: [root], q: 'needle' }, guest);
  assert.deepEqual(sessionIdsOf(all), ['inA']);
  const asked = await handleFileRequest(
    searchCtx(),
    'sessionSearch',
    { sessionIds: ['inB', 'away'], q: 'needle' },
    guest,
  );
  assert.deepEqual(sessionIdsOf(asked), []);
});

// ---------------------------------------------------------------------------
// writeFile

const editDir = path.join(root, 'sub', 'edit');
fs.mkdirSync(editDir);
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-outside-'));
after(() => fs.rmSync(outside, { recursive: true, force: true }));

/** A fresh file per test, so no case sees another's write. */
function editable(name: string, content = 'before\n'): string {
  const p = path.join(editDir, name);
  fs.writeFileSync(p, content);
  return p;
}

/** Sibling temp files a write may have left behind. */
const leftovers = () => fs.readdirSync(editDir).filter((n) => n.includes('.lines-'));

test('writeFile: writes inside a root, returns the new mtime, and a later read sees it', async () => {
  const p = editable('w1.txt');
  const res = await call('writeFile', { paths: [p], content: 'after\n' });
  assert.equal(res.status, 200);
  const { mtimeMs } = res.body as { mtimeMs: number };
  assert.equal(mtimeMs, fs.statSync(p).mtimeMs);
  const read = await call('file', { paths: [p] });
  assert.deepEqual(read.body, { content: 'after\n', mtimeMs });
  assert.deepEqual(leftovers(), []);
});

test('writeFile: the owner writes outside every root and through a link that leaves it; a guest gets 403', async () => {
  const target = path.join(outside, 'secret.txt');
  fs.writeFileSync(target, 'untouched');
  const link = path.join(editDir, 'escape.txt');
  fs.symlinkSync(target, link);
  assert.deepEqual(await guestCalls('writeFile', { paths: [target], content: 'x' }), [403, 403]);
  assert.deepEqual(await guestCalls('writeFile', { paths: [link], content: 'x' }), [403, 403]);
  assert.equal(fs.readFileSync(target, 'utf8'), 'untouched');

  assert.equal((await call('writeFile', { paths: [target], content: 'direct' })).status, 200);
  assert.equal(fs.readFileSync(target, 'utf8'), 'direct');
  // The write lands on the link's real target, and the link stays a link.
  assert.equal((await call('writeFile', { paths: [link], content: 'via link' })).status, 200);
  assert.equal(fs.readFileSync(target, 'utf8'), 'via link');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(outside).filter((n) => n.includes('.lines-')), []);
});

test('writeFile: a symlink inside the root is written through and stays a symlink', async () => {
  const target = editable('w-target.txt');
  const link = path.join(editDir, 'w-link.txt');
  fs.symlinkSync(target, link);
  assert.equal((await call('writeFile', { paths: [link], content: 'via link' })).status, 200);
  assert.equal(fs.readFileSync(target, 'utf8'), 'via link');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});

test('writeFile: 404 when missing or a directory', async () => {
  assert.equal((await call('writeFile', { paths: [path.join(editDir, 'nope.txt')], content: 'x' })).status, 404);
  assert.equal((await call('writeFile', { paths: [path.join(root, 'sub')], content: 'x' })).status, 404);
});

test('writeFile: 400 without content, 413 over the cap, 415 on a NUL byte', async () => {
  const p = editable('w2.txt');
  assert.equal((await call('writeFile', { paths: [p] })).status, 400);
  const huge = 'a'.repeat(2 * 1024 * 1024 + 1);
  assert.equal((await call('writeFile', { paths: [p], content: huge })).status, 413);
  assert.equal((await call('writeFile', { paths: [p], content: 'a\0b' })).status, 415);
  assert.equal(fs.readFileSync(p, 'utf8'), 'before\n');
});

test('writeFile: 409 on a stale mtime leaves the file alone; no mtime writes anyway', async () => {
  const p = editable('w3.txt');
  const stale = fs.statSync(p).mtimeMs - 1000;
  const res = await call('writeFile', { paths: [p], content: 'mine', expectedMtimeMs: stale });
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, { mtimeMs: fs.statSync(p).mtimeMs });
  assert.equal(fs.readFileSync(p, 'utf8'), 'before\n');

  const current = fs.statSync(p).mtimeMs;
  assert.equal((await call('writeFile', { paths: [p], content: 'ok', expectedMtimeMs: current })).status, 200);
  assert.equal((await call('writeFile', { paths: [p], content: 'forced' })).status, 200);
  assert.equal(fs.readFileSync(p, 'utf8'), 'forced');
});

test('writeFile: preserves the file mode', async () => {
  const p = editable('w4.sh');
  fs.chmodSync(p, 0o755);
  assert.equal((await call('writeFile', { paths: [p], content: '#!/bin/sh\n' })).status, 200);
  assert.equal(fs.statSync(p).mode & 0o777, 0o755);
});

test('writeFile: a failed write removes its temp file and leaves the original', async () => {
  const p = editable('w5.txt');
  const rename = mock.method(fs, 'renameSync', () => {
    throw new Error('disk full');
  });
  try {
    assert.equal((await call('writeFile', { paths: [p], content: 'lost' })).status, 500);
  } finally {
    rename.mock.restore();
  }
  assert.equal(fs.readFileSync(p, 'utf8'), 'before\n');
  assert.deepEqual(leftovers(), []);
});

// ---------------------------------------------------------------------------
// Symlinks inside a granted root: every kind is served from where a path really
// lands, not from where it appears to be. For a guest that keeps a link from
// leaving the root; the owner's single-file kinds reach anywhere, but listing
// and search stay root-scoped for everyone.

const links = path.join(root, 'sub', 'links');
fs.mkdirSync(links);
fs.writeFileSync(path.join(outside, 'leak.txt'), 'not yours');
fs.writeFileSync(path.join(outside, 'leak.png'), PNG);
fs.writeFileSync(path.join(root, 'sub', 'kept.txt'), 'inside');

test('file and media: a symlink that leaves the root is refused to a guest, served to the owner', async () => {
  const leak = path.join(links, 'leak.txt');
  fs.symlinkSync(path.join(outside, 'leak.txt'), leak);
  assert.deepEqual(await guestCalls('file', { paths: [leak] }), [403, 403]);
  assert.deepEqual((await call('file', { paths: [leak] })).body, {
    content: 'not yours',
    mtimeMs: fs.statSync(path.join(outside, 'leak.txt')).mtimeMs,
  });
  const leakPng = path.join(links, 'leak.png');
  fs.symlinkSync(path.join(outside, 'leak.png'), leakPng);
  assert.deepEqual(await guestCalls('media', { paths: [leakPng] }), [403, 403]);
  assert.equal((await call('media', { paths: [leakPng] })).status, 200);
  const kept = path.join(links, 'kept.txt');
  fs.symlinkSync(path.join(root, 'sub', 'kept.txt'), kept);
  assert.deepEqual(await guestCalls('file', { paths: [kept] }), [200, 200]);
  assert.deepEqual((await call('file', { paths: [kept] })).body, {
    content: 'inside',
    mtimeMs: fs.statSync(kept).mtimeMs,
  });
});

test('a linked directory that leaves the root: no listing for anyone, no read or write for a guest', async () => {
  const dir = path.join(links, 'outdir');
  fs.symlinkSync(outside, dir);
  const leak = path.join(dir, 'leak.txt');
  assert.equal((await call('tree', { paths: [dir] })).status, 403);
  assert.deepEqual(await guestCalls('tree', { paths: [dir] }), [403, 403]);
  assert.deepEqual(await guestCalls('file', { paths: [leak] }), [403, 403]);
  assert.deepEqual(await guestCalls('media', { paths: [path.join(dir, 'leak.png')] }), [403, 403]);
  assert.deepEqual(await guestCalls('writeFile', { paths: [leak], content: 'x' }), [403, 403]);
  assert.equal(fs.readFileSync(path.join(outside, 'leak.txt'), 'utf8'), 'not yours');

  // The owner's single-file kinds are served through it.
  assert.equal((await call('file', { paths: [leak] })).status, 200);
  assert.equal((await call('media', { paths: [path.join(dir, 'leak.png')] })).status, 200);
  const scratch = path.join(outside, 'scratch.txt');
  fs.writeFileSync(scratch, 'before');
  assert.equal((await call('writeFile', { paths: [path.join(dir, 'scratch.txt')], content: 'owner' })).status, 200);
  assert.equal(fs.readFileSync(scratch, 'utf8'), 'owner');
});

test('a read touches only the path it checked, never the link a second time', async () => {
  // Following the link again after the check is what would let a link swapped in
  // between redirect the read.
  const target = path.join(root, 'sub', 'kept.txt');
  const link = path.join(links, 'reread.txt');
  fs.symlinkSync(target, link);
  const touched: string[] = [];
  const read = fs.readFileSync as (...args: unknown[]) => unknown;
  const spy = mock.method(fs, 'readFileSync', (file: unknown, ...rest: unknown[]) => {
    touched.push(String(file));
    return read(file, ...rest);
  });
  try {
    assert.equal((await call('file', { paths: [link] })).status, 200);
  } finally {
    spy.mock.restore();
  }
  assert.deepEqual(touched, [fs.realpathSync.native(target)]);
});

test('grep: a symlink git lists, or a tracked file whose directory became one, is not searched', async () => {
  // The non-repo walk never lists a link; git does, by the link's own path — and
  // its index can name a file under a directory since swapped for a link.
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-grep-links-'));
  try {
    execFileSync('git', ['-C', repo, 'init', '--quiet'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(repo, 'inside.txt'), 'needle inside');
    fs.writeFileSync(path.join(outside, 'needle.txt'), 'needle outside');
    fs.symlinkSync(path.join(outside, 'needle.txt'), path.join(repo, 'link.txt'));
    fs.mkdirSync(path.join(repo, 'dir'));
    fs.writeFileSync(path.join(repo, 'dir', 'needle.txt'), 'tracked');
    execFileSync('git', ['-C', repo, 'add', 'dir/needle.txt'], { stdio: 'ignore' });
    fs.rmSync(path.join(repo, 'dir'), { recursive: true });
    fs.symlinkSync(outside, path.join(repo, 'dir'));
    const repoCtx = {
      store: { loadProjects: () => [{ path: repo }], attachmentsRoot: attachments },
      sessions: { list: () => [] as SessionMeta[] },
    } as unknown as UserContext;
    const res = await handleFileRequest(repoCtx, 'grep', { paths: [repo], q: 'needle' }, OWNER_ACCESS);
    assert.equal(res.status, 200);
    assert.deepEqual((res.body as { files: { rel: string }[] }).files.map((f) => f.rel), ['inside.txt']);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('attachment: a symlink that leaves its root is refused', async () => {
  fs.symlinkSync(path.join(outside, 'leak.txt'), path.join(attachments, 'leak.txt'));
  assert.equal((await call('attachment', { rel: 'leak.txt' })).status, 403);
});

// ---------------------------------------------------------------------------
// createPath

const createDir = path.join(root, 'sub', 'create');
fs.mkdirSync(createDir);

test('createPath: an empty file answers 201 with its mtime', async () => {
  const p = path.join(createDir, 'new.ts');
  const res = await call('createPath', { paths: [p], type: 'file' });
  assert.equal(res.status, 201);
  assert.equal(fs.readFileSync(p, 'utf8'), '');
  assert.equal((res.body as { mtimeMs: number }).mtimeMs, fs.statSync(p).mtimeMs);
});

test('createPath: a directory answers 201', async () => {
  const p = path.join(createDir, 'folder');
  assert.equal((await call('createPath', { paths: [p], type: 'dir' })).status, 201);
  assert.ok(fs.statSync(p).isDirectory());
});

test('createPath: a nested name creates its missing parents', async () => {
  const p = path.join(createDir, 'a', 'b', 'c.txt');
  assert.equal((await call('createPath', { paths: [p], type: 'file' })).status, 201);
  assert.ok(fs.statSync(p).isFile());
  const d = path.join(createDir, 'x', 'y');
  assert.equal((await call('createPath', { paths: [d], type: 'dir' })).status, 201);
  assert.ok(fs.statSync(d).isDirectory());
});

test('createPath: 409 when something exists there, which is left untouched', async () => {
  const p = path.join(createDir, 'taken.txt');
  fs.writeFileSync(p, 'keep');
  assert.equal((await call('createPath', { paths: [p], type: 'file' })).status, 409);
  assert.equal((await call('createPath', { paths: [p], type: 'dir' })).status, 409);
  assert.equal(fs.readFileSync(p, 'utf8'), 'keep');
  assert.equal((await call('createPath', { paths: [createDir], type: 'dir' })).status, 409);
});

test('createPath: 409 when a parent component is a file', async () => {
  const file = path.join(createDir, 'plain.txt');
  fs.writeFileSync(file, 'x');
  assert.equal((await call('createPath', { paths: [path.join(file, 'child.ts')], type: 'file' })).status, 409);
  assert.equal(fs.readFileSync(file, 'utf8'), 'x');
});

test('createPath: root-scoped — 403 outside every root, even for the owner', async () => {
  const beyond = outsideDir();
  const p = path.join(beyond, 'nope.txt');
  assert.equal((await call('createPath', { paths: [p], type: 'file' })).status, 403);
  assert.ok(!fs.existsSync(p));
});

test('createPath: 403 through a symlinked directory that leaves the root', async () => {
  const beyond = outsideDir();
  const link = path.join(createDir, 'escape');
  fs.symlinkSync(beyond, link);
  assert.equal((await call('createPath', { paths: [path.join(link, 'x.txt')], type: 'file' })).status, 403);
  assert.equal((await call('createPath', { paths: [path.join(link, 'd')], type: 'dir' })).status, 403);
  assert.deepEqual(fs.readdirSync(beyond), []);
});

test('createPath: 400 on a bad name or a missing type; guests get 403', async () => {
  assert.equal((await call('createPath', { paths: [`${createDir}/../sneaky.txt`], type: 'file' })).status, 400);
  assert.equal((await call('createPath', { paths: [`${createDir}/.`], type: 'dir' })).status, 400);
  assert.equal((await call('createPath', { paths: [`${createDir}/nul\0.txt`], type: 'file' })).status, 400);
  assert.equal((await call('createPath', { paths: [path.join(createDir, 'untyped')] })).status, 400);
  assert.equal((await call('createPath', { type: 'file' })).status, 400);
  assert.ok(!fs.existsSync(path.join(root, 'sub', 'sneaky.txt')));
  assert.ok(!fs.existsSync(path.join(createDir, 'untyped')));

  const p = path.join(createDir, 'guest.txt');
  assert.deepEqual(await guestCalls('createPath', { paths: [p], type: 'file' }), [403, 403]);
  assert.ok(!fs.existsSync(p));
});

// ---------------------------------------------------------------------------
// movePath / copyPath / deletePath

const opsDir = path.join(root, 'sub', 'ops');
fs.mkdirSync(opsDir);

/** A fresh folder per test with the given files (`name: content`). */
function opsCase(name: string, files: Record<string, string> = {}): string {
  const dir = path.join(opsDir, name);
  fs.mkdirSync(dir);
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

test('movePath: renames a file and moves a folder with its contents', async () => {
  const dir = opsCase('m1', { 'a.txt': 'A', 'f/inner.txt': 'I' });
  const res = await call('movePath', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'b.txt')] });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, { path: path.join(dir, 'b.txt') });
  assert.equal(fs.readFileSync(path.join(dir, 'b.txt'), 'utf8'), 'A');
  assert.ok(!fs.existsSync(path.join(dir, 'a.txt')));
  assert.equal((await call('movePath', { paths: [path.join(dir, 'f'), path.join(dir, 'g', 'f')] })).status, 201);
  assert.equal(fs.readFileSync(path.join(dir, 'g', 'f', 'inner.txt'), 'utf8'), 'I');
});

test('movePath: 409 onto something, 400 into its own subtree or onto itself, 404 missing', async () => {
  const dir = opsCase('m2', { 'a.txt': 'A', 'b.txt': 'B', 'f/x.txt': 'X' });
  assert.equal((await call('movePath', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'b.txt')] })).status, 409);
  assert.equal(fs.readFileSync(path.join(dir, 'b.txt'), 'utf8'), 'B');
  assert.equal((await call('movePath', { paths: [path.join(dir, 'f'), path.join(dir, 'f', 'g')] })).status, 400);
  assert.equal((await call('movePath', { paths: [path.join(dir, 'f'), path.join(dir, 'f')] })).status, 400);
  assert.equal((await call('movePath', { paths: [path.join(dir, 'nope'), path.join(dir, 'x')] })).status, 404);
  assert.equal((await call('movePath', { paths: [path.join(dir, 'a.txt')] })).status, 400);
  assert.ok(fs.existsSync(path.join(dir, 'f', 'x.txt')));
});

test('movePath: a symlink moves as a link; out of the root, or the root itself, is 403', async () => {
  const dir = opsCase('m3', { 'a.txt': 'A' });
  const beyond = outsideDir();
  fs.symlinkSync(path.join(dir, 'a.txt'), path.join(dir, 'link'));
  assert.equal((await call('movePath', { paths: [path.join(dir, 'link'), path.join(dir, 'link2')] })).status, 201);
  assert.ok(fs.lstatSync(path.join(dir, 'link2')).isSymbolicLink());
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));

  assert.equal((await call('movePath', { paths: [path.join(dir, 'a.txt'), path.join(beyond, 'a.txt')] })).status, 403);
  fs.symlinkSync(beyond, path.join(dir, 'escape'));
  assert.equal((await call('movePath', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'escape', 'a.txt')] })).status, 403);
  assert.equal((await call('movePath', { paths: [root, path.join(dir, 'moved-root')] })).status, 403);
  assert.deepEqual(fs.readdirSync(beyond), []);
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
});

test('copyPath: copies a file and a folder; links stay links', async () => {
  const dir = opsCase('c1', { 'a.txt': 'A', 'f/inner.txt': 'I' });
  fs.symlinkSync('inner.txt', path.join(dir, 'f', 'rel-link'));
  const res = await call('copyPath', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'g', 'b.txt')] });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body, { path: path.join(dir, 'g', 'b.txt') });
  assert.equal(fs.readFileSync(path.join(dir, 'g', 'b.txt'), 'utf8'), 'A');
  assert.equal((await call('copyPath', { paths: [path.join(dir, 'f'), path.join(dir, 'f2')] })).status, 201);
  assert.equal(fs.readFileSync(path.join(dir, 'f2', 'inner.txt'), 'utf8'), 'I');
  assert.equal(fs.readlinkSync(path.join(dir, 'f2', 'rel-link')), 'inner.txt');
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'A');
});

test('copyPath: 409 onto something unless unique, which picks the next copy name', async () => {
  const dir = opsCase('c2', { 'a.ts': 'A', 'v1.2/x': 'X' });
  const a = path.join(dir, 'a.ts');
  assert.equal((await call('copyPath', { paths: [a, a] })).status, 409);
  const first = await call('copyPath', { paths: [a, a], unique: true });
  assert.deepEqual(first.body, { path: path.join(dir, 'a copy.ts') });
  const second = await call('copyPath', { paths: [a, a], unique: true });
  assert.deepEqual(second.body, { path: path.join(dir, 'a copy 2.ts') });
  assert.equal(fs.readFileSync(path.join(dir, 'a copy 2.ts'), 'utf8'), 'A');
  const folder = await call('copyPath', { paths: [path.join(dir, 'v1.2'), path.join(dir, 'v1.2')], unique: true });
  assert.deepEqual(folder.body, { path: path.join(dir, 'v1.2 copy') });
  assert.ok(fs.existsSync(path.join(dir, 'v1.2 copy', 'x')));
});

test('copyPath: 400 into its own subtree, 403 out of the root', async () => {
  const dir = opsCase('c3', { 'f/x.txt': 'X' });
  const beyond = outsideDir();
  assert.equal((await call('copyPath', { paths: [path.join(dir, 'f'), path.join(dir, 'f', 'sub')] })).status, 400);
  assert.equal((await call('copyPath', { paths: [path.join(dir, 'f'), path.join(beyond, 'f')] })).status, 403);
  assert.deepEqual(fs.readdirSync(beyond), []);
});

test('deletePath: to the trash by default, outermost entries only', async (t) => {
  const dir = opsCase('d1', { 'a.txt': 'A', 'f/x.txt': 'X' });
  const moved: string[][] = [];
  t.mock.method(trash, 'move', (paths: string[]) => {
    moved.push(paths);
    return true;
  });
  const res = await call('deletePath', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'f'), path.join(dir, 'f', 'x.txt')] });
  assert.equal(res.status, 200);
  assert.deepEqual(moved, [[fs.realpathSync(path.join(dir, 'a.txt')), fs.realpathSync(path.join(dir, 'f'))]]);
});

test('deletePath: 501 noTrash without a trash tool; permanent removes', async (t) => {
  const dir = opsCase('d2', { 'a.txt': 'A', 'f/x.txt': 'X' });
  t.mock.method(trash, 'move', () => false);
  const res = await call('deletePath', { paths: [path.join(dir, 'a.txt')] });
  assert.equal(res.status, 501);
  assert.deepEqual(res.body, { error: 'noTrash' });
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
  assert.equal((await call('deletePath', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'f')], permanent: true })).status, 200);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('deletePath: one bad path deletes nothing; the root itself and outside are 403', async (t) => {
  const dir = opsCase('d3', { 'a.txt': 'A' });
  const beyond = outsideDir();
  fs.writeFileSync(path.join(beyond, 'keep.txt'), 'K');
  const move = t.mock.method(trash, 'move', () => true);
  const a = path.join(dir, 'a.txt');
  assert.equal((await call('deletePath', { paths: [a, path.join(beyond, 'keep.txt')], permanent: true })).status, 403);
  assert.equal((await call('deletePath', { paths: [a, path.join(dir, 'missing')], permanent: true })).status, 404);
  assert.equal((await call('deletePath', { paths: [root], permanent: true })).status, 403);
  assert.equal((await call('deletePath', { paths: [] })).status, 400);
  assert.equal((await call('deletePath', { paths: [`${dir}/../d3/a.txt`] })).status, 400);
  assert.equal(move.mock.callCount(), 0);
  assert.ok(fs.existsSync(a));
  assert.ok(fs.existsSync(path.join(beyond, 'keep.txt')));
});

test('move/copy/delete: guests get 403 and nothing changes', async () => {
  const dir = opsCase('g1', { 'a.txt': 'A' });
  const a = path.join(dir, 'a.txt');
  assert.deepEqual(await guestCalls('movePath', { paths: [a, path.join(dir, 'b.txt')] }), [403, 403]);
  assert.deepEqual(await guestCalls('copyPath', { paths: [a, path.join(dir, 'c.txt')] }), [403, 403]);
  assert.deepEqual(await guestCalls('deletePath', { paths: [a], permanent: true }), [403, 403]);
  assert.deepEqual(fs.readdirSync(dir), ['a.txt']);
});

test('a folder a link names is listed to its owner, and to nobody else', async () => {
  const dir = opsCase('listed', { 'b.txt': 'B', 'sub/c.txt': 'C' });
  const { status, body } = await call('file', { paths: [`${dir}/`] });
  assert.deepEqual([status, (body as { entries: unknown }).entries], [200, [{ name: 'sub', type: 'dir' }, { name: 'b.txt', type: 'file' }]]);
  assert.deepEqual(await guestCalls('file', { paths: [dir] }), [404, 404]);
});

test('addAsset: the file and its session, or why not; never for a guest', async () => {
  const asked: unknown[] = [];
  const genAi = { addFile: async (file: string, session?: string) => { asked.push([file, session]); if (file.endsWith('clip.mp4')) throw new Error('Too large'); return { id: 'made-1' }; } };
  const own = { ...ctx(), genAi, broadcast: () => {} } as unknown as UserContext;
  const real = fs.realpathSync(root);
  const add = (name: string) => handleFileRequest(own, 'addAsset', { paths: [path.join(root, name)], sessionIds: ['s1'] }, OWNER_ACCESS);
  assert.deepEqual(await add('pic.png'), { status: 200, body: { asset: { id: 'made-1' } } });
  assert.deepEqual(await add('clip.mp4'), { status: 422, body: { error: 'Too large' } });
  assert.deepEqual(asked, [[path.join(real, 'pic.png'), 's1'], [path.join(real, 'clip.mp4'), 's1']]);
  assert.deepEqual(await guestCalls('addAsset', { paths: [path.join(root, 'pic.png')] }), [403, 403]);
});
