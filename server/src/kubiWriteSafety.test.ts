import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { contentAfterWrite, kubiWriteSafety } from './kubiWriteSafety.ts';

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
