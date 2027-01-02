import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { claudeNotes } from './claudeNotes.ts';
import { slugForPath } from './memory.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-notes-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** A project with a work tree beside it, and a `~/.claude` of its own. */
function setup() {
  const root = fs.mkdtempSync(path.join(TMP, 'p-'));
  const [project, tree, claude] = ['project', 'tree', 'claude'].map((n) => path.join(root, n)) as [string, string, string];
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  write(path.join(tree, '.git'), `gitdir: ${project}/.git/worktrees/tree\n`);
  const notes = (dir: string) => path.join(claude, 'projects', slugForPath(dir), 'memory');
  return { project, tree, claude, notes };
}

test('nothing saved gives nothing', () => {
  const s = setup();
  assert.deepEqual(claudeNotes(s.project, s.claude), { text: '', folders: [] });
  assert.deepEqual(claudeNotes(path.join(s.project, 'gone'), s.claude), { text: '', folders: [] });
});

test('the index and the user’s rules are given, and where the rest is', () => {
  const s = setup();
  write(path.join(s.claude, 'CLAUDE.md'), 'Answer in English.');
  write(path.join(s.notes(s.project), 'MEMORY.md'), '- [Ponds](ponds.md) — how deep');
  write(path.join(s.notes(s.project), 'ponds.md'), 'Two metres.');
  const { text, folders } = claudeNotes(s.project, s.claude);
  for (const part of ['Answer in English.', '[Ponds](ponds.md) — how deep', s.notes(s.project)]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('Two metres'));
  assert.deepEqual(folders, [s.notes(s.project)]);
});

test('a work tree or a folder inside has its project’s notes, unless it has its own', () => {
  const s = setup();
  write(path.join(s.notes(s.project), 'MEMORY.md'), 'main notes');
  const inner = path.join(s.project, 'web');
  fs.mkdirSync(inner);
  for (const dir of [s.tree, inner]) assert.ok(claudeNotes(dir, s.claude).text.includes('main notes'), dir);
  write(path.join(s.notes(s.tree), 'MEMORY.md'), 'tree notes');
  assert.ok(claudeNotes(s.tree, s.claude).text.includes('tree notes'));
});

test('a long index is cut where Claude cuts it, and says so', () => {
  const s = setup();
  write(path.join(s.notes(s.project), 'MEMORY.md'), 'a line of the index\n'.repeat(3000));
  const { text } = claudeNotes(s.project, s.claude);
  assert.ok(text.length < 27_000);
  assert.match(text, /\[Cut here\. The rest is in .*MEMORY\.md\]/);
});
