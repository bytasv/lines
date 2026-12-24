import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ParallelOverlapData, ServerMessage, SessionMeta, UserUiSettings } from '@lines/shared';
import type { AuthManager } from './auth.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { createMcpDispatcher, isReadOnlyLinesTool, LINES_READ_ONLY_MANIFEST } from './mcpWorkflowTools.ts';
import { renderParallel } from './parallelSessions.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { UserContext } from './userContext.ts';
import type { WorkerClient } from './workerClient.ts';
import { buildTranscript } from '../../web/src/lib/transcript.ts';

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd });

function harness(sessions: Partial<SessionMeta>[], settings: UserUiSettings = {}) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-parallel-')));
  gitIn(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, 'a.ts'), 'a');
  fs.writeFileSync(path.join(repo, 'b.ts'), 'b');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-qm', 'init');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-parallel-store-'));
  fs.writeFileSync(
    path.join(root, 'sessions.json'),
    JSON.stringify(
      sessions.map((s) => ({
        name: s.id,
        cwd: repo,
        model: 'claude-opus-5-6',
        permissionMode: 'default',
        status: 'done',
        createdAt: Date.now(),
        ...s,
      })),
    ),
  );
  const store = createStore(root);
  store.saveSettings(settings);
  const auth = {
    getAccessTokenSync: () => 'tok',
    ensureFreshToken: async () => 'tok',
    handleTokenRejected: async () => ({ outcome: 'refreshed' }),
  } as unknown as AuthManager;
  const pushes: string[] = [];
  const newManager = () => {
    const m = new SessionManager(store, new GuardAllowlist(store), (_: ServerMessage) => {}, auth);
    m.attachWorker({
      push: (_id: string, message: unknown) => pushes.push(JSON.stringify(message)),
      close: () => {},
    } as unknown as WorkerClient);
    return m;
  };
  const manager = newManager();
  // Set after load: startup recovery settles a persisted 'running'.
  for (const s of sessions) if (s.status) manager.get(s.id!)!.status = s.status;

  let n = 0;
  /** One Edit call, as the hook and the CLI report it. */
  const edit = (sessionId: string, file: string, opts: { denied?: boolean } = {}) => {
    const id = `tool_${n++}`;
    const filePath = path.resolve(manager.get(sessionId)!.cwd, file);
    if (!opts.denied) fs.writeFileSync(filePath, `edit ${id}`);
    manager.emitEvent(sessionId, 'file-snapshot', { toolUseId: id, toolName: 'Edit', filePath, before: '' });
    manager.emitEvent(sessionId, 'sdk', {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, ...(opts.denied ? { is_error: true } : {}) }] },
    });
  };
  const overlaps = (id: string) =>
    store
      .loadTranscript(id)
      .filter((e) => e.kind === 'parallel-overlap')
      .map((e) => e.data as ParallelOverlapData);
  return { repo, store, manager, newManager, pushes, edit, overlaps };
}

/** The overlap report runs git, so it lands some time after the edit. */
async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check(), 'timed out');
}
const pause = () => new Promise((r) => setTimeout(r, 200));

test('sessions in one repo see each other’s uncommitted files, and only those', async () => {
  const h = harness([{ id: 'me' }, { id: 'other' }, { id: 'gone', archived: true }]);
  h.edit('other', 'a.ts');
  h.edit('other', 'b.ts', { denied: true });
  h.edit('gone', 'b.ts');

  const found = await h.manager.parallelSessions({ sessionId: 'me' });
  assert.deepEqual(found.map((s) => [s.id, s.files, s.live, s.link]), [
    ['other', [path.join(h.repo, 'a.ts')], false, '/session/other'],
  ]);

  gitIn(h.repo, 'commit', '-qam', 'done');
  assert.deepEqual(await h.manager.parallelSessions({ sessionId: 'me' }), []);
});

test('edits are read back from the transcript after a restart', async () => {
  const h = harness([{ id: 'me' }, { id: 'other' }]);
  h.edit('other', 'a.ts');
  const found = await h.newManager().parallelSessions({ sessionId: 'me' });
  assert.deepEqual(found.map((s) => s.files), [[path.join(h.repo, 'a.ts')]]);
});

test('a session in its own worktree is not a parallel session', async () => {
  const h = harness([{ id: 'me' }, { id: 'tree' }]);
  const tree = `${h.repo}-tree`;
  gitIn(h.repo, 'worktree', 'add', '-q', tree);
  h.manager.get('tree')!.cwd = tree;
  h.edit('tree', 'a.ts');
  assert.deepEqual(await h.manager.parallelSessions({ sessionId: 'me' }), []);
});

test('codex patches count, declined ones do not', async () => {
  const h = harness([{ id: 'me' }, { id: 'codex' }]);
  const patch = (id: string, file: string, status: string) => {
    fs.writeFileSync(path.join(h.repo, file), id);
    h.manager.emitEvent('codex', 'sdk', {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name: 'ApplyPatch', input: { changes: [{ path: file }] } }] },
    });
    h.manager.emitEvent('codex', 'sdk', {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id }] },
      _codex: { status },
    });
  };
  patch('p1', 'a.ts', 'completed');
  patch('p2', 'b.ts', 'declined');
  const found = await h.manager.parallelSessions({ sessionId: 'me' });
  assert.deepEqual(found.map((s) => s.files), [[path.join(h.repo, 'a.ts')]]);
});

test('two running sessions editing one file are both told, once', async () => {
  const h = harness([{ id: 'one', status: 'running' }, { id: 'two', status: 'running', name: 'Fix [login] bug' }]);
  h.edit('two', 'a.ts');
  h.edit('one', 'a.ts');
  await until(() => h.overlaps('one').length > 0 && h.overlaps('two').length > 0);
  h.edit('one', 'a.ts');
  h.edit('two', 'a.ts');
  await pause();
  const file = path.join(h.repo, 'a.ts');
  assert.deepEqual(h.overlaps('one'), [{ siblingId: 'two', files: [file] }]);
  assert.deepEqual(h.overlaps('two'), [{ siblingId: 'one', files: [file] }]);

  // The agent hears about it with the next prompt, and not again after that.
  h.manager.get('one')!.status = 'done';
  h.manager.prompt('one', 'go on');
  await until(() => h.pushes.length === 1);
  assert.match(h.pushes[0]!, /\[Fix login bug\]\(\/session\/two\) also edited `a\.ts`/);
  h.manager.get('one')!.status = 'done';
  h.manager.prompt('one', 'and on');
  await until(() => h.pushes.length === 2);
  assert.doesNotMatch(h.pushes[1]!, /also edited/);
});

test('no overlap is reported for a finished session, a committed edit, or with the setting off', async () => {
  const finished = harness([{ id: 'one', status: 'running' }, { id: 'two' }]);
  finished.edit('two', 'a.ts');
  finished.edit('one', 'a.ts');

  const off = harness([{ id: 'one', status: 'running' }, { id: 'two', status: 'running' }], { parallelAwareness: false });
  off.edit('two', 'a.ts');
  off.edit('one', 'a.ts');

  const committed = harness([{ id: 'one', status: 'running' }, { id: 'two', status: 'running' }]);
  committed.edit('two', 'a.ts');
  // Commit times are whole seconds.
  await new Promise((r) => setTimeout(r, 1100));
  gitIn(committed.repo, 'commit', '-qam', 'two is done');
  committed.edit('one', 'a.ts');

  await pause();
  for (const h of [finished, off, committed]) assert.deepEqual(h.overlaps('one'), []);
});

test('list_parallel_sessions is read-only, offered to codex, and filters by file', async () => {
  assert.ok(isReadOnlyLinesTool('mcp__lines__list_parallel_sessions'));
  assert.ok(LINES_READ_ONLY_MANIFEST.tools.some((t) => t.name === 'list_parallel_sessions'));

  const h = harness([{ id: 'me' }, { id: 'other' }]);
  h.edit('other', 'a.ts');
  const ctx = { userId: 'u', store: h.store, sessions: h.manager } as unknown as UserContext;
  const inSession = createMcpDispatcher(ctx, { sessionId: 'me', authorize: async () => ({ authorized: true }) }, { allowWrites: false });
  const text = async (call: typeof inSession, args: Record<string, unknown>) =>
    JSON.stringify(await call('list_parallel_sessions', args));
  assert.match(await text(inSession, { files: ['a.ts'] }), /\/session\/other/);
  assert.doesNotMatch(await text(inSession, { files: ['b.ts'] }), /\/session\/other/);

  // Codex: no session id, so it has to say where it is.
  const codex = createMcpDispatcher(ctx, undefined, { allowWrites: false });
  assert.match(await text(codex, {}), /isError/);
  assert.match(await text(codex, { cwd: h.repo }), /\/session\/other/);
});

test('{parallel} names each session with a link and its files', () => {
  const base = { status: 'running' as const, live: true };
  const text = renderParallel(
    [
      { ...base, id: 's1', name: 'Fix login', link: '/session/s1', files: ['/repo/src/a.ts'] },
      { ...base, id: 's2', name: 'Only reading', link: '/session/s2', files: [] },
    ],
    '/repo',
  );
  assert.match(text, /\[Fix login\]\(\/session\/s1\)/);
  assert.match(text, /`src\/a\.ts`/);
  assert.doesNotMatch(text, /Only reading/);
  assert.equal(renderParallel([], '/repo'), 'No other sessions have uncommitted changes in this repo.');
});

test('the transcript shows one row per session and turn, however many files', () => {
  const event = (seq: number, kind: string, data: unknown) => ({ seq, ts: seq, kind, data }) as never;
  const { items } = buildTranscript([
    event(1, 'user', { text: 'go' }),
    event(2, 'parallel-overlap', { siblingId: 's2', files: ['/r/a.ts'] }),
    event(3, 'parallel-overlap', { siblingId: 's2', files: ['/r/b.ts'] }),
    event(4, 'user', { text: 'again' }),
    event(5, 'parallel-overlap', { siblingId: 's2', files: ['/r/c.ts'] }),
  ]);
  const rows = items.flatMap((i) => (i.kind === 'parallel-overlap' ? [i.data.files] : []));
  assert.deepEqual(rows, [['/r/a.ts', '/r/b.ts'], ['/r/c.ts']]);
});
