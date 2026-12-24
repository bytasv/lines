import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dirtyFiles, lastCommitAt } from './git.ts';

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-dirty-')));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root });
  git('init', '-q');
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  };
  return { root, git, write };
}

test('lists modified, untracked and renamed files as absolute paths', async () => {
  const { root, git, write } = repo();
  write('clean.ts', 'clean');
  write('a file.ts', 'one');
  write('old.ts', 'a long enough body to be seen as a rename\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  write('a file.ts', 'two');
  write('new/dir/x.ts', 'x');
  git('mv', 'old.ts', 'renamed.ts');

  const files = await dirtyFiles(root);
  assert.deepEqual(
    [...files!].map((f) => path.relative(root, f)).sort(),
    ['a file.ts', 'new/dir/x.ts', 'old.ts', 'renamed.ts'],
  );
});

test('a folder git cannot read is unknown, not clean', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-norepo-'));
  assert.equal(await dirtyFiles(dir), null);
});

test('lastCommitAt is 0 for a file never committed', async () => {
  const { root, git, write } = repo();
  write('a.ts', 'a');
  git('add', '.');
  git('commit', '-qm', 'init');
  write('b.ts', 'b');
  assert.ok((await lastCommitAt(path.join(root, 'a.ts'))) > 0);
  assert.equal(await lastCommitAt(path.join(root, 'b.ts')), 0);
});
