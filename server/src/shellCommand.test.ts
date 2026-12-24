import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { splitCommands, unwrapShell } from '@lines/shared';

/**
 * Reading shell commands for row labels and the exit-code rule
 * (shared/shellCommand.ts). The wrapped commands are the shapes codex sends.
 */

describe('unwrapShell', () => {
  test('takes the script out of either quote style', () => {
    assert.equal(unwrapShell(`/bin/zsh -lc "sed -n '1,9p' a/b.ts"`), `sed -n '1,9p' a/b.ts`);
    assert.equal(unwrapShell(`/bin/zsh -lc 'git status --short'`), 'git status --short');
    assert.equal(unwrapShell('bash -c "ls"'), 'ls');
    assert.equal(unwrapShell(`/bin/sh -c 'ls'`), 'ls');
    assert.equal(unwrapShell('/bin/zsh -lc pwd'), 'pwd', 'a single word needs no quotes');
  });

  test('undoes the escapes, and quotes of several kinds in one argument', () => {
    assert.equal(unwrapShell('/bin/zsh -lc "echo \\"a\\" \\$HOME \\\\n \\x"'), 'echo "a" $HOME \\n \\x');
    // `!` and `$` are not safe in double quotes, so codex switches style around them.
    assert.equal(
      unwrapShell(`/bin/zsh -lc "rg --files -g '"'!node_modules'"' | rg '\\\\.ts"'$'"'"`),
      `rg --files -g '!node_modules' | rg '\\.ts$'`,
    );
    assert.equal(unwrapShell(`/bin/zsh -lc "python3 - <<'PY'\nprint(1)\nPY"`), `python3 - <<'PY'\nprint(1)\nPY`);
  });

  test('anything but exactly that shape comes back unchanged', () => {
    for (const command of [
      'npm test',
      'echo zsh -lc "ls"',
      'bash script.sh',
      'bash -x -c "ls"',
      'bash -c "ls" name',
      'bash -c "ls" | head',
      'bash -c "ls" > out.txt',
      'bash -c ""',
      'zsh -lc',
      '',
    ]) {
      assert.equal(unwrapShell(command), command);
    }
  });
});

describe('splitCommands', () => {
  const parts = (script: string) => splitCommands(script).map((c) => [c.separator, c.text]);

  test('splits on every separator, and says which one', () => {
    assert.deepEqual(parts('a 1; b && c || d | e & f\ng |& h'), [
      ['', 'a 1'],
      [';', 'b'],
      ['&&', 'c'],
      ['||', 'd'],
      ['|', 'e'],
      ['&', 'f'],
      ['\n', 'g'],
      ['|', 'h'],
    ]);
    // A line break after an operator continues it; blank lines and comments are nothing.
    assert.deepEqual(parts('\n# first\na &&\n\n  b; # then\nc \\\n  -x\n'), [
      ['', 'a'],
      ['&&', 'b'],
      [';', 'c -x'],
    ]);
    assert.deepEqual(splitCommands('  \n'), []);
  });

  test('separators inside quotes, escapes and parentheses do not split', () => {
    for (const script of [
      `rg 'a|b;c && d'`,
      `rg "a|b;c && d"`,
      'echo a\\;b\\|c',
      'echo "$(cat "a; b" | sort)" x#y',
      'echo `ls; pwd`',
      '(cd web && npm test; ls)',
      'diff <(sort a; ls) b',
      `echo "cost: \\$(5; 6"`,
    ]) {
      assert.deepEqual(parts(script), [['', script]]);
    }
  });

  test('words come without quoting or redirections', () => {
    const [command] = splitCommands(`rg -n "it's \\"x\\"" 'a b'/c 2>/dev/null >out.txt 2>&1`);
    assert.deepEqual(command.words, ['rg', '-n', `it's "x"`, 'a b/c']);
    assert.deepEqual(command.redirects, [
      { operator: '2>', target: '/dev/null' },
      { operator: '>', target: 'out.txt' },
      { operator: '2>&', target: '1' },
    ]);
  });

  test('a heredoc is not commands', () => {
    const script = [`cat > a.mjs <<'JS'`, `don't; rg "x" && done`, 'JS', `cat <<-EOF | rg y`, 'one', '\tEOF', 'node a.mjs'].join('\n');
    assert.deepEqual(parts(script), [
      ['', 'cat > a.mjs'],
      ['\n', 'cat'],
      ['|', 'rg y'],
      ['\n', 'node a.mjs'],
    ]);
    assert.deepEqual(parts(`python3 - <<'PY'\nnever closed; ls`), [['', 'python3 -']]);
  });

  test('an unclosed quote takes the rest', () => {
    assert.deepEqual(parts(`echo 'a; b`), [['', `echo 'a; b`]]);
    assert.deepEqual(parts('echo $(ls; pwd'), [['', 'echo $(ls; pwd']]);
  });
});
