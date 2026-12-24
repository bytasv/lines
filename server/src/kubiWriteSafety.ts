/**
 * Whether a write into a repo's `.kubi/` (Kubi's design files: component
 * definitions, fixtures, mocks, proposals) is safe to let through with no
 * permission card. The caller has already checked the path really lands inside
 * `.kubi/` (no `..`, no links out); this checks what the file is and what it says.
 *
 * Why content matters: kubi-connect evaluates `.kubi/` definitions, and what they
 * import from `.kubi/`, in Node with a real `require` ("not a sandbox"), on every
 * rebuild. A definition that reaches `process`, a Node built-in or the network
 * would run on the user's machine the moment it is written. Design files never
 * need any of that: they import React components and fixtures and describe
 * stories. So a write that could do more is not "safe" here and goes through the
 * usual permission card instead.
 *
 * Deliberately conservative: anything unusual (an escape sequence, a string-built
 * property name, a file type a design does not need) also asks. A false alarm
 * costs one card; a miss runs code.
 */
import { builtinModules } from 'node:module';
import path from 'node:path';

export type KubiWriteVerdict = { safe: true } | { safe: false; reason: string };

/** File types a design needs. Code types get the content check below. */
const CODE_EXT = new Set(['.tsx', '.ts', '.jsx', '.js']);
const DATA_EXT = new Set(['.css', '.scss', '.json', '.svg', '.md']);

/**
 * Files kubi-connect (or a tool it runs) reads as settings, not design: `sync.json`
 * names the vite config to run in Node, and build tool configs run in Node too.
 */
const SETTINGS_FILE =
  /^(sync\.json|package\.json|tsconfig(\..+)?\.json|(vite|vitest|postcss|tailwind|babel|webpack|rollup|esbuild|eslint|prettier)\.config(\..+)?|\.babelrc.*)$/i;

/** What a design file never needs at evaluation time, each a way to reach the machine. */
const FORBIDDEN: { re: RegExp; what: string }[] = [
  { re: /\brequire\b/, what: 'require' },
  { re: /\bimport\s*\(/, what: 'a dynamic import()' },
  { re: /\bprocess\b/, what: 'process' },
  { re: /\bglobalThis\b|\bglobal\b|\bwindow\s*\[|\bself\s*\[/, what: 'the global object' },
  { re: /\beval\b|\bFunction\b|\bconstructor\b|__proto__|\bReflect\b|\bProxy\b/, what: 'eval, Function or prototype access' },
  // Design files say "the prototype" in prose all the time. Reaching a real one takes a dot, a quote, a brace
  // or a comma before the name, never another word on the same line.
  { re: /(?<![A-Za-z][ \t]+)\bprototype\b/, what: 'eval, Function or prototype access' },
  { re: /__dirname|__filename|__kubiStub|(?<![.\w])module\s*[.[]|(?<![.\w])exports\s*[.[]|\bimport\.meta\b/, what: 'module internals' },
  { re: /\bBuffer\b|\bWebAssembly\b|\bWorker\b|\bSharedArrayBuffer\b|\bAtomics\b/, what: 'Buffer, WebAssembly or workers' },
  { re: /\bfetch\b|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b/, what: 'network access' },
  { re: /\bfromCharCode\b|\bfromCodePoint\b|\batob\b|\bbtoa\b|\bdecodeURI(Component)?\b|\bunescape\b/, what: 'decoded strings' },
  { re: /\\u[0-9a-fA-F{]|\\x[0-9a-fA-F]/, what: 'escape sequences' },
  // Member access only (`obj[…]`, `f()[…]`, `a[0][…]`): an array literal (`[`/x/${id}`]`) builds no name.
  {
    re: /[\w$)\]]\s*\[\s*`|[\w$)\]]\s*\[[^\]\n]*['"`][^\]\n]*\+|[\w$)\]]\s*\[[^\]\n]*\+[^\]\n]*['"`]/,
    what: 'a property name built from strings',
  },
  { re: /\bwith\s*\(/, what: 'a with statement' },
];

/** `from '…'`, `import '…'`, `export … from '…'`: every static import specifier. */
const IMPORT_SPEC = /(?:\bfrom\s*|\bimport\s*)(['"])([^'"\n]+)\1/g;

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, m.split('/')[0]]));

function isBuiltin(spec: string): boolean {
  return spec.startsWith('node:') || BUILTINS.has(spec) || BUILTINS.has(spec.split('/')[0]);
}

/**
 * `relPath`: the file's path inside `.kubi/` (any separator). `next`: the whole
 * file as it would be after the write (for an edit, with the edit applied).
 */
export function kubiWriteSafety(relPath: string, next: string): KubiWriteVerdict {
  const parts = relPath.split(/[\\/]+/).filter(Boolean);
  const base = parts.at(-1) ?? '';
  if (!base || parts.some((p) => p === '..' || p === '.')) return { safe: false, reason: 'not a plain path inside .kubi/' };
  if (parts.some((p) => p.startsWith('.'))) return { safe: false, reason: 'a hidden file or folder' };
  if (SETTINGS_FILE.test(base)) return { safe: false, reason: `${base} is a settings file kubi-connect or a build tool reads` };
  const ext = path.extname(base).toLowerCase();
  if (!CODE_EXT.has(ext) && !DATA_EXT.has(ext)) return { safe: false, reason: `${ext || 'no extension'} is not a design file type` };
  if (!CODE_EXT.has(ext)) return { safe: true };
  for (const { re, what } of FORBIDDEN) {
    if (re.test(next)) return { safe: false, reason: `it uses ${what}, which a design file never needs` };
  }
  for (const m of next.matchAll(IMPORT_SPEC)) {
    if (isBuiltin(m[2])) return { safe: false, reason: `it imports the Node module ${m[2]}` };
  }
  return { safe: true };
}

/**
 * The file as a Write, Edit or MultiEdit would leave it, so an edit cannot
 * assemble a forbidden word from text already there. Null when it cannot be
 * worked out (an old_string that is not in the file, an unknown tool): not safe.
 */
export function contentAfterWrite(toolName: string, input: Record<string, unknown>, current: string | null): string | null {
  if (toolName === 'Write') return typeof input.content === 'string' ? input.content : null;
  const apply = (text: string, edit: Record<string, unknown>): string | null => {
    const from = edit.old_string;
    const to = edit.new_string;
    if (typeof from !== 'string' || typeof to !== 'string') return null;
    if (from === '') return text === '' ? to : null;
    if (!text.includes(from)) return null;
    return edit.replace_all === true ? text.split(from).join(to) : text.replace(from, () => to);
  };
  if (toolName === 'Edit') return current === null ? null : apply(current, input);
  if (toolName === 'MultiEdit') {
    if (current === null && !Array.isArray(input.edits)) return null;
    let text: string | null = current ?? '';
    for (const edit of Array.isArray(input.edits) ? input.edits : []) {
      if (text === null || !edit || typeof edit !== 'object') return null;
      text = apply(text, edit as Record<string, unknown>);
    }
    return text;
  }
  return null;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * The file as a codex `update` would leave it. Codex sends a plain unified diff:
 * `@@` hunks, no `---`/`+++` header. Strict, because the result decides whether
 * anyone is asked: every hunk applies at its stated lines and in order, with each
 * context and removed line exactly as it is in the file. Null for anything else,
 * an empty diff included: not safe.
 */
export function contentAfterPatch(current: string, diff: string): string | null {
  // Lines keep their newline, so a missing one at the end of the file counts as a difference.
  const before: string[] = current.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const after: string[] = [];
  const rows = diff.split('\n');
  if (rows.at(-1) === '') rows.pop();
  if (rows.length === 0) return null;
  /** Lines of `before` already accounted for. */
  let read = 0;
  /** Lines above a hunk. An empty range names the line before it, not its first line. */
  const above = (start: string, count: number) => (count === 0 ? Number(start) : Number(start) - 1);
  for (let i = 0; i < rows.length; ) {
    const header = HUNK_HEADER.exec(rows[i++]);
    if (!header) return null;
    let oldLeft = Number(header[2] ?? 1);
    let newLeft = Number(header[4] ?? 1);
    if (oldLeft === 0 && newLeft === 0) return null;
    const at = above(header[1], oldLeft);
    if (at < read || at > before.length) return null;
    while (read < at) after.push(before[read++]);
    if (after.length !== above(header[3], newLeft)) return null;
    while (oldLeft > 0 || newLeft > 0) {
      const row = rows[i++] ?? '';
      const mark = row[0];
      if (mark !== ' ' && mark !== '-' && mark !== '+') return null;
      const unterminated = rows[i]?.startsWith('\\ ') === true;
      if (unterminated) i++;
      const line = row.slice(1) + (unterminated ? '' : '\n');
      if (mark !== '+' && (oldLeft-- <= 0 || before[read++] !== line)) return null;
      if (mark !== '-') {
        if (newLeft-- <= 0) return null;
        after.push(line);
      }
    }
  }
  while (read < before.length) after.push(before[read++]);
  // Only the last line may go without its newline.
  return after.slice(0, -1).every((line) => line.endsWith('\n')) ? after.join('') : null;
}
