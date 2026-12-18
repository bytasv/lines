import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import type { KubiGuardResult, SessionMeta, SocketAccess } from '@lines/shared';
import { OWNER_ACCESS, capsForPreset } from '@lines/shared';
import { handleFileRequest } from './fileRoutes.ts';
import { checkKubiGuard, resetKubiGuardBaselines } from './kubiGuard.ts';
import type { UserContext } from './userContext.ts';

/**
 * The design pane's "No file changes" badge. The property that matters most is
 * the negative one: nothing that failed or could not be compared reads as clean.
 */

const tmp = (prefix: string) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

beforeEach(() => resetKubiGuardBaselines());

function folder(): string {
  const dir = tmp('lines-kubiguard-folder-');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'App.tsx'), 'export const App = () => null;\n');
  fs.writeFileSync(path.join(dir, 'README.md'), '# demo\n');
  return dir;
}

function repo(): string {
  const dir = tmp('lines-kubiguard-repo-');
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      stdio: 'ignore',
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    });
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  return dir;
}

test('manifest: clean after a baseline, changed on edit, add and delete', () => {
  const dir = folder();
  assert.equal(checkKubiGuard(dir, true).state, 'clean');
  assert.deepEqual(checkKubiGuard(dir, false), { state: 'clean', method: 'manifest', files: [] });
  fs.writeFileSync(path.join(dir, 'src', 'App.tsx'), 'changed\n');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'x');
  fs.rmSync(path.join(dir, 'README.md'));
  const r = checkKubiGuard(dir, false);
  assert.equal(r.state, 'changed');
  assert.deepEqual(r.files, ['README.md', 'new.txt', path.join('src', 'App.tsx')].sort());
});

test('manifest: node_modules is not part of the proof', () => {
  const dir = folder();
  checkKubiGuard(dir, true);
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), '1');
  assert.equal(checkKubiGuard(dir, false).state, 'clean');
});

test('no baseline yet reads unknown, never clean', () => {
  const dir = folder();
  const r = checkKubiGuard(dir, false);
  assert.equal(r.state, 'unknown');
  assert.equal(r.reason, 'no baseline taken');
});

test('a missing target is unknown', () => {
  const r = checkKubiGuard(path.join(os.tmpdir(), 'lines-kubiguard-nope-' + Date.now()), true);
  assert.equal(r.state, 'unknown');
});

test('git: a file dirty before the pane opened counts only once it moves again', () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, 'a.txt'), 'dirty before\n');
  assert.equal(checkKubiGuard(dir, true).method, 'git');
  assert.equal(checkKubiGuard(dir, false).state, 'clean');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'dirty after\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'untracked\n');
  const r = checkKubiGuard(dir, false);
  assert.equal(r.state, 'changed');
  assert.deepEqual(r.files, ['a.txt', 'b.txt']);
});

test('git: checking leaves the work tree and index untouched', () => {
  const dir = repo();
  const index = path.join(dir, '.git', 'index');
  const before = fs.statSync(index).mtimeMs;
  checkKubiGuard(dir, true);
  checkKubiGuard(dir, false);
  assert.equal(fs.statSync(index).mtimeMs, before);
});

test('git: a git failure maps to unknown, not clean', () => {
  const dir = folder();
  // A `.git` file that points nowhere: inside a "work tree" git cannot read.
  fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /nonexistent/lines-kubiguard\n');
  const base = checkKubiGuard(dir, true);
  assert.equal(base.state, 'unknown');
  assert.equal(base.method, 'git');
  assert.match(base.reason ?? '', /git .* failed/);
  assert.equal(checkKubiGuard(dir, false).state, 'unknown');
});

function ctxWith(root: string): UserContext {
  return {
    store: { loadProjects: () => [{ path: root }], attachmentsRoot: root },
    sessions: { list: () => [{ id: 's-root', cwd: root }] as SessionMeta[] },
  } as unknown as UserContext;
}

test('route: owner baselines and checks through fileRequest', async () => {
  const dir = folder();
  const ctx = ctxWith(dir);
  const base = await handleFileRequest(ctx, 'kubiGuard', { paths: [dir], baseline: true }, OWNER_ACCESS);
  assert.equal(base.status, 200);
  fs.writeFileSync(path.join(dir, 'README.md'), 'edited');
  const res = await handleFileRequest(ctx, 'kubiGuard', { paths: [dir] }, OWNER_ACCESS);
  assert.equal(res.status, 200);
  assert.equal((res.body as KubiGuardResult).state, 'changed');
});

test('route: clamped to the grant (soleTarget)', async () => {
  const dir = folder();
  const outside = folder();
  const guest: SocketAccess = { scope: 'session', caps: capsForPreset('full', 'session'), sessionIds: ['s-root'] };
  const res = await handleFileRequest(ctxWith(dir), 'kubiGuard', { paths: [outside] }, guest);
  assert.equal(res.status, 403);
  const owner = await handleFileRequest(ctxWith(dir), 'kubiGuard', { paths: [outside] }, OWNER_ACCESS);
  assert.equal(owner.status, 403, 'outside every project root even for the owner');
});

test('route: a guest may check but not re-baseline', async () => {
  const dir = folder();
  const guest: SocketAccess = { scope: 'machine', caps: capsForPreset('full', 'machine') };
  const ctx = ctxWith(dir);
  assert.equal((await handleFileRequest(ctx, 'kubiGuard', { paths: [dir], baseline: true }, guest)).status, 403);
  assert.equal((await handleFileRequest(ctx, 'kubiGuard', { paths: [dir] }, guest)).status, 200);
});

test('Kubi definitions under .kubi/ are design scaffolding: listed apart, never "changed"', () => {
  const dir = folder();
  checkKubiGuard(dir, true);
  fs.mkdirSync(path.join(dir, '.kubi', 'components'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.kubi', 'components', 'Card.kubi.tsx'), 'export default {}');
  const r = checkKubiGuard(dir, false);
  assert.equal(r.state, 'clean');
  assert.deepEqual(r.designFiles, [path.join('.kubi', 'components', 'Card.kubi.tsx')]);
  fs.writeFileSync(path.join(dir, 'README.md'), 'edited');
  const r2 = checkKubiGuard(dir, false);
  assert.equal(r2.state, 'changed');
  assert.deepEqual(r2.files, ['README.md']);
});
