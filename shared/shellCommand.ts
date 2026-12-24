/**
 * What a shell command runs: the script inside a `zsh -lc "…"` wrapper, and the
 * simple commands in a script. For row labels, and for telling a search that
 * matched nothing from a failure. Not a shell: enough of the grammar to read what
 * agents write. Never use it to decide a permission; those judge the command as
 * it was sent.
 *
 * Pure and free of imports, so the bridge and the web app can both use it.
 */

/** One simple command of a script. */
export interface ShellCommand {
  /** What joins it to the one before: `;`, `&&`, `||`, `|`, `&` or a newline. Empty for the first. */
  separator: string;
  /** Its source, with unquoted blanks collapsed and heredocs left out. */
  text: string;
  /** Its words with the quoting undone, redirections left out. */
  words: string[];
  /** Its redirections, a file number included: `2>/dev/null` is `{ operator: '2>', target: '/dev/null' }`. */
  redirects: { operator: string; target: string }[];
}

/** Runs of characters that mean nothing to the scanner: outside quotes, and inside a group. */
const PLAIN = /[^\s\\'"`$()<>&|;#]+/y;
const PLAIN_IN_GROUP = /[^\\'"`$()]+/y;
const REDIRECT = /&>>?|<<<|<<-?|<>|<&|>>|>&|>\||[<>]/y;
const SEPARATOR = /&&|\|\||\|&|[;|&\n]/y;
const HEREDOC = /^\d*<<-?$/;

/** The match of a sticky regex at `at`, or an empty string. */
function matchAt(re: RegExp, text: string, at: number): string {
  re.lastIndex = at;
  return re.exec(text)?.[0] ?? '';
}

/**
 * Index just past the quoted text or parentheses that open at `start`, whatever
 * they nest (`"$(cat "a b")"`). The end of the text when they never close.
 */
function endOfGroup(text: string, start: number): number {
  const open: string[] = [];
  let i = start;
  do {
    const inside = open[open.length - 1];
    if (inside === "'") {
      // Nothing is special in single quotes but the closing one.
      const close = text.indexOf("'", i);
      if (close < 0) return text.length;
      open.pop();
      i = close + 1;
      continue;
    }
    i += matchAt(PLAIN_IN_GROUP, text, i).length;
    const c = text[i];
    if (c === '\\') {
      i++;
    } else if (c === (inside === '(' ? ')' : inside)) {
      open.pop();
    } else if (c === '$' && text[i + 1] === '(') {
      open.push('(');
      i++;
    } else if (c === '"' || c === '`' || (inside !== '"' && (c === "'" || c === '('))) {
      open.push(c);
    }
    i++;
  } while (open.length > 0 && i < text.length);
  return Math.min(i, text.length);
}

/** Quoted text without its quotes and escapes. */
function unquote(quoted: string): string {
  const closed = quoted.length > 1 && quoted.endsWith(quoted[0]);
  const inner = quoted.slice(1, closed ? -1 : undefined);
  return quoted[0] === "'" ? inner : inner.replace(/\\([$`"\\\n])/g, (_, c: string) => (c === '\n' ? '' : c));
}

/** Index of the line after a heredoc's body, which starts at `start`. */
function endOfHeredoc(text: string, start: number, { operator, target }: ShellCommand['redirects'][number]): number {
  let i = start;
  while (i < text.length) {
    const newline = text.indexOf('\n', i);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(i, end);
    i = Math.min(end + 1, text.length);
    if ((operator.endsWith('-') ? line.replace(/^\t+/, '') : line) === target) break;
  }
  return i;
}

/**
 * A script as its simple commands, in order. Quotes, `$(…)`, `(…)`, comments and
 * heredoc bodies are never split. A loop or an `if` comes out as its parts
 * (`for x in a`, `do rm $x`, `done`).
 */
export function splitCommands(script: string): ShellCommand[] {
  const commands: ShellCommand[] = [];
  const start = (separator: string): ShellCommand => ({ separator, text: '', words: [], redirects: [] });
  let command = start('');
  let word: string | undefined;
  /** The redirection the next word is the target of. */
  let redirect: string | undefined;
  /** Heredocs whose bodies start after this line. */
  let heredocs: ShellCommand['redirects'] = [];

  const add = (source: string, value = source) => {
    word = (word ?? '') + value;
    if (!redirect || !HEREDOC.test(redirect)) command.text += source;
  };
  const endWord = () => {
    if (word === undefined) return;
    if (redirect) {
      const entry = { operator: redirect, target: word };
      command.redirects.push(entry);
      if (HEREDOC.test(redirect)) heredocs.push(entry);
    } else {
      command.words.push(word);
    }
    word = undefined;
    redirect = undefined;
  };
  const endCommand = (separator: string) => {
    endWord();
    redirect = undefined;
    command.text = command.text.trim();
    // Nothing there yet (a blank line, the newline after `&&`): the first separator holds.
    if (command.text === '') return;
    commands.push(command);
    command = start(separator);
  };

  for (let i = 0; i < script.length; ) {
    const c = script[i];
    const plain = matchAt(PLAIN, script, i);
    if (plain) {
      add(plain);
      i += plain.length;
    } else if (c === '\\') {
      if (script[i + 1] !== '\n') add(script.slice(i, i + 2), script[i + 1] ?? '');
      i += 2;
    } else if (c === "'" || c === '"' || c === '`') {
      const end = endOfGroup(script, i);
      const quoted = script.slice(i, end);
      add(quoted, c === '`' ? quoted : unquote(quoted));
      i = end;
    } else if (c === '(' || (/[$<>]/.test(c) && script[i + 1] === '(')) {
      const end = endOfGroup(script, c === '(' ? i : i + 1);
      add(script.slice(i, end));
      i = end;
    } else if (c === '#' && word === undefined) {
      const newline = script.indexOf('\n', i);
      i = newline < 0 ? script.length : newline;
    } else if (matchAt(REDIRECT, script, i)) {
      let operator = matchAt(REDIRECT, script, i);
      i += operator.length;
      if (!HEREDOC.test(operator)) command.text += operator;
      if (word !== undefined && /^\d+$/.test(word)) {
        operator = word + operator;
        word = undefined;
      }
      endWord();
      redirect = operator;
    } else if (matchAt(SEPARATOR, script, i)) {
      const separator = matchAt(SEPARATOR, script, i);
      i += separator.length;
      endCommand(separator === '|&' ? '|' : separator);
      if (separator === '\n') {
        for (const heredoc of heredocs) i = endOfHeredoc(script, i, heredoc);
        heredocs = [];
      }
    } else if (/\s/.test(c)) {
      endWord();
      if (command.text && !command.text.endsWith(' ')) command.text += ' ';
      i++;
    } else {
      add(c);
      i++;
    }
  }
  endCommand('');
  return commands;
}

/**
 * The script a shell was handed: `/bin/zsh -lc "ls -la"` is `ls -la`. Codex wraps
 * every command so, in whichever quotes the script needs, sometimes several kinds
 * in one argument. Anything but exactly that shape comes back unchanged.
 */
export function unwrapShell(command: string): string {
  if (!/^\s*(?:\S*\/)?(?:zsh|bash|sh)\s+-l?c\s/.test(command)) return command;
  const [call, ...rest] = splitCommands(command);
  if (rest.length > 0 || call.words.length !== 3 || call.redirects.length > 0) return command;
  return call.words[2] || command;
}
