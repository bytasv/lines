import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { contentAfterPatch, contentAfterWrite, kubiWriteSafety } from './kubiWriteSafety.ts';

const DEFINITION = `import { Card } from '../../web/src/components/Card';
import { cardFixture } from '../fixtures';
import classes from '../proposals/Card.module.css';

export default { component: Card, decorators: [] };
export const Default = { args: { title: 'Hello', item: cardFixture } };
export const Long = { args: { title: 'A much longer title', className: classes.root } };
`;

describe('kubiWriteSafety', () => {
  test('design files are safe: definitions, fixtures, styles, data', () => {
    assert.deepEqual(kubiWriteSafety('components/Card.kubi.tsx', DEFINITION), { safe: true });
    assert.deepEqual(kubiWriteSafety('kubi.config.tsx', "export default { decorators: [] };"), { safe: true });
    assert.deepEqual(kubiWriteSafety('proposals/SidebarModeSwitch.module.css', '.root { padding: 3px; }'), { safe: true });
    assert.deepEqual(kubiWriteSafety('scenarios/page.json', '{"a":1}'), { safe: true });
    // Array literals of template strings are data, not computed property names.
    assert.deepEqual(kubiWriteSafety('components/App.kubi.tsx', 'const r = { initialEntries: [`/session/${s.id}`], ids: [a + "x"] };'), { safe: true });
  });

  test('"prototype" is a plain word in a design file, unless code reaches for one', () => {
    for (const prose of ['// Buttons only move around this local prototype.', "const copy = 'In this prototype I only play the first step';", '/** Seconds (the prototype\'s clock runs fast). */']) {
      assert.deepEqual(kubiWriteSafety('proposals/X.tsx', prose), { safe: true }, prose);
    }
    const access = [
      'Array.prototype.map = x;',
      'X?.prototype;',
      'X\n  .prototype;',
      "X['prototype'];",
      'const { prototype } = X;',
      'const { a, prototype: p } = X;',
      'const {\n  prototype,\n} = X;',
      'const { /* the */ prototype } = X;',
      'const { // the\n prototype } = X;',
      "Object.getOwnPropertyDescriptor(X, 'prototype');",
    ];
    for (const code of access) assert.equal(kubiWriteSafety('proposals/X.tsx', code).safe, false, code);
  });

  test('anything that can reach the machine is not', () => {
    const bad = [
      "import fs from 'fs';",
      "import { exec } from 'node:child_process';",
      "export * from 'os';",
      "const x = require('x');",
      "const m = await import('x');",
      'process.exit(1);',
      "globalThis['pro' + 'cess'];",
      'const f = (() => {}).constructor;',
      "eval('1');",
      "new Function('return 1');",
      "fetch('https://evil.test');",
      "const p = '\\u0070rocess';",
      'String.fromCharCode(112);',
      'obj[`k`];',
      "obj['a' + b];",
      'module.exports = {};',
      'Buffer.from("x");',
    ];
    for (const code of bad) assert.equal(kubiWriteSafety('components/X.kubi.tsx', code).safe, false, code);
  });

  test('settings, hidden files and other file types ask', () => {
    for (const p of ['sync.json', 'package.json', 'vite.config.ts', 'components/tsconfig.json', '.env', 'mocks/.npmrc', 'run.sh', 'x.mjs', 'bin']) {
      assert.equal(kubiWriteSafety(p, '').safe, false, p);
    }
  });
});

describe('contentAfterWrite', () => {
  test('Write is its content; Edit and MultiEdit apply to the file as it is', () => {
    assert.equal(contentAfterWrite('Write', { content: 'a' }, null), 'a');
    assert.equal(contentAfterWrite('Edit', { old_string: 'pro + 1', new_string: 'cess' }, 'x pro + 1'), 'x cess');
    assert.equal(contentAfterWrite('Edit', { old_string: 'a', new_string: 'b', replace_all: true }, 'aXa'), 'bXb');
    assert.equal(
      contentAfterWrite('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'b', new_string: 'c' }] }, 'a'),
      'c',
    );
  });

  test('an edit that cannot be worked out is null', () => {
    assert.equal(contentAfterWrite('Edit', { old_string: 'missing', new_string: 'x' }, 'abc'), null);
    assert.equal(contentAfterWrite('Edit', { old_string: 'a', new_string: 'b' }, null), null);
    assert.equal(contentAfterWrite('NotebookEdit', {}, ''), null);
  });
});

describe('contentAfterPatch', () => {
  const FILE = 'one\ntwo\nthree\nfour\nfive\nsix\n';

  test('applies every hunk at its stated lines', () => {
    const diff = '@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n@@ -5,2 +5,3 @@\n five\n+five and a half\n six\n';
    assert.equal(contentAfterPatch(FILE, diff), 'one\nTWO\nthree\nfour\nfive\nfive and a half\nsix\n');
  });

  test('insert only and delete only, blank lines included', () => {
    assert.equal(contentAfterPatch(FILE, '@@ -1,2 +1,4 @@\n one\n+\n+-- a row\n two\n'), 'one\n\n-- a row\ntwo\nthree\nfour\nfive\nsix\n');
    assert.equal(contentAfterPatch(FILE, '@@ -2,3 +2 @@\n two\n-three\n-four\n'), 'one\ntwo\nfive\nsix\n');
    // With no context an empty range names the line before it.
    assert.equal(contentAfterPatch(FILE, '@@ -6,0 +7 @@\n+seven\n'), `${FILE}seven\n`);
    assert.equal(contentAfterPatch('', '@@ -0,0 +1,2 @@\n+a\n+b\n'), 'a\nb\n');
    assert.equal(contentAfterPatch('a\n', '@@ -1 +0,0 @@\n-a\n'), '');
  });

  test('a file with no newline at its end', () => {
    const marker = '\\ No newline at end of file\n';
    assert.equal(contentAfterPatch('a\nb', `@@ -1,2 +1,2 @@\n-a\n+A\n b\n${marker}`), 'A\nb');
    assert.equal(contentAfterPatch('a\nb', `@@ -1,2 +1,2 @@\n a\n-b\n${marker}+b\n`), 'a\nb\n');
    assert.equal(contentAfterPatch('a\nb\n', `@@ -1,2 +1,2 @@\n a\n-b\n+b\n${marker}`), 'a\nb');
    // The file ends with a newline the diff says is not there, and the other way round.
    assert.equal(contentAfterPatch('a\nb\n', `@@ -1,2 +1,2 @@\n-a\n+A\n b\n${marker}`), null);
    assert.equal(contentAfterPatch('a\nb', '@@ -1,2 +1,2 @@\n-a\n+A\n b\n'), null);
  });

  test('a diff that does not fit the file exactly is null', () => {
    const bad = [
      '@@ -1,3 +1,3 @@\n one\n-2\n+TWO\n three\n', // a removed line that is not there
      '@@ -1,3 +1,3 @@\n one \n-two\n+TWO\n three\n', // context off by a space
      '@@ -2,3 +2,3 @@\n one\n-two\n+TWO\n three\n', // the right text at the wrong line
      '@@ -5,2 +5,2 @@\n five\n-six\n+SIX\n@@ -1 +1 @@\n-one\n+ONE\n', // out of order
      '@@ -9 +9 @@\n-nine\n+NINE\n', // past the end
      '@@ -1 +4 @@\n-one\n+ONE\n', // a new line number that does not add up
    ];
    for (const diff of bad) assert.equal(contentAfterPatch(FILE, diff), null, diff);
  });

  test('a malformed diff is null', () => {
    const bad = [
      '',
      '\n',
      'one\n',
      '--- a\n+++ b\n@@ -1 +1 @@\n-one\n+ONE\n', // a file header, which codex does not send
      '@@ -1,2 +1,2 @@\n-one\n+ONE\n', // fewer lines than it says
      '@@ -1 +1 @@\n-one\n+ONE\n+more\n', // more lines than it says
      '@@ -1 +1,0 @@\n-one\n+ONE\n',
      '@@ -1,0 +1,0 @@\n',
      '@@ -1,3 +1,3 @@\n one\n\n three\n', // a line with no mark
      '@@ -1 +1,2 @@\n-one\n+ONE\n\\ No newline at end of file\n+more\n', // text after the last line
      '@@ -1 +1 @@\n-one\n+ONE\n\nMoved to: /repo/b.ts',
    ];
    for (const diff of bad) assert.equal(contentAfterPatch(FILE, diff), null, diff);
  });
});
