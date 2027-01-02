/**
 * What Claude Code keeps for itself about the user and a project, for the other engines:
 * the user's own rules and the saved notes. Claude's CLI loads both by itself; `codex` and
 * `agy` look for neither. They are given what Claude is: the rules and the notes' index in
 * full, and the notes to open when needed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugForPath } from './memory.ts';

/** What Claude Code loads of the index (code.claude.com/docs/en/memory). */
const INDEX_MAX = 25 * 1024;
const RULES_MAX = 32 * 1024;

/** The start of a text file, whole lines only when it is cut; empty when it cannot be read. */
export function readHead(file: string, max: number): string {
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    return text.length <= max ? text : `${text.slice(0, text.lastIndexOf('\n', max))}\n\n[Cut here. The rest is in ${file}]`;
  } catch {
    return '';
  }
}

/** The main checkout of the repository `dir` is in, a work tree's included; `dir` itself outside one. */
export function mainCheckout(dir: string): string {
  for (let at = dir; ; at = path.dirname(at)) {
    const git = path.join(at, '.git');
    const stat = fs.statSync(git, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return at;
    if (stat) return /^gitdir: (.+)\/\.git\/worktrees\/[^/]+\s*$/.exec(readHead(git, 4096))?.[1] ?? at;
    if (path.dirname(at) === at) return dir;
  }
}

/** Where Claude keeps the notes of the project in `cwd`; undefined when it has none. */
function notesFolder(cwd: string, claudeDir: string): string | undefined {
  return [cwd, mainCheckout(cwd)]
    .map((dir) => path.join(claudeDir, 'projects', slugForPath(dir), 'memory'))
    .find((dir) => fs.existsSync(path.join(dir, 'MEMORY.md')));
}

export interface ClaudeNotes {
  /** For the agent's instructions; empty when there is nothing. */
  text: string;
  /** The folders it may read for it. */
  folders: string[];
}

export function claudeNotes(cwd: string, claudeDir = path.join(os.homedir(), '.claude')): ClaudeNotes {
  const parts: string[] = [];
  const folders: string[] = [];
  const rules = readHead(path.join(claudeDir, 'CLAUDE.md'), RULES_MAX);
  if (rules) parts.push(`## The user's own rules\n\nThey hold in every project.\n\n${rules}`);
  const notes = notesFolder(cwd, claudeDir);
  const index = notes && readHead(path.join(notes, 'MEMORY.md'), INDEX_MAX);
  if (notes && index) {
    folders.push(notes);
    parts.push(
      `## Saved notes\n\nNotes on the user and this project from earlier sessions, one file each in ${notes}. Below is their index: open a note when its line bears on the task. ` +
        'They were true when written: check a file, function or setting a note names before you build on it.\n\n' +
        'When the user asks you to remember something, or corrects you in a way that will matter in later sessions, save it there as Claude does: one fact a file, ' +
        'starting with front matter of `name`, `description` and `metadata: type: user | feedback | project | reference`, and one line for it in MEMORY.md, ' +
        '`- [Title](file.md) — what it is about`. Update a note that covers it already, rather than adding a second. Never save what the code or git already says, or a secret.\n\n' +
        index,
    );
  }
  return { text: parts.length ? ['# From Claude Code on this machine', ...parts].join('\n\n') : '', folders };
}
