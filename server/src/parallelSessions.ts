/**
 * How parallel sessions are described to an agent. Finding them is
 * SessionManager.parallelSessions; this only turns the answer into text.
 */
import path from 'node:path';
import type { ParallelSession, SessionMeta } from '@lines/shared';

/** The web app's own route. Relative: the bridge does not know which host serves the app. */
export const sessionLink = (id: string) => `/session/${encodeURIComponent(id)}`;

const NAME_MAX = 80;
const FILES_MAX = 40;
const HINT_SESSIONS_MAX = 3;
const HINT_FILES_MAX = 5;

/** A markdown link naming the session. A name is free text, so it is kept to one line without brackets. */
function sessionRef(session: { id: string; name: string }): string {
  const name = session.name.replace(/[[\]\s]+/g, ' ').trim().slice(0, NAME_MAX) || 'Untitled session';
  return `[${name}](${sessionLink(session.id)})`;
}

/** Relative to the session's folder when inside it, else absolute. */
function shown(file: string, cwd: string): string {
  const rel = path.relative(cwd, file);
  return rel && !rel.startsWith('..') ? rel : file;
}

function capped(files: string[], max: number, cwd: string): string[] {
  const list = files.slice(0, max).map((f) => `\`${shown(f, cwd)}\``);
  if (files.length > max) list.push(`and ${files.length - max} more`);
  return list;
}

/** The `{parallel}` block of a step prompt. */
export function renderParallel(sessions: ParallelSession[], cwd: string): string {
  const editing = sessions.filter((s) => s.files.length);
  if (!editing.length) return 'No other sessions have uncommitted changes in this repo.';
  const lines = ['# Other sessions with uncommitted changes in this repo', ''];
  for (const s of editing) {
    lines.push(`- ${sessionRef(s)} (${s.live ? 'in progress' : 'not running'})`);
    for (const file of capped(s.files, FILES_MAX, cwd)) lines.push(`  - ${file}`);
  }
  lines.push(
    '',
    'Files changed from a shell command are not tracked, so this list can miss some.',
    'Name a session to the user with its markdown link, exactly as written above.',
  );
  return lines.join('\n');
}

/** The note a prompt carries when another running session edited the same files. */
export function overlapHint(
  overlaps: { session: Pick<SessionMeta, 'id' | 'name'>; files: string[] }[],
  cwd: string,
): string | null {
  if (!overlaps.length) return null;
  const lines = overlaps
    .slice(0, HINT_SESSIONS_MAX)
    .map((o) => `- ${sessionRef(o.session)} also edited ${capped(o.files, HINT_FILES_MAX, cwd).join(', ')}`);
  return [
    '(Lines: another session of this user is working on the same files.',
    ...lines,
    'Re-read these files before editing them and keep its changes. If it affects your work, tell the user, naming the session with its markdown link.)',
  ].join('\n');
}

/** Sessions editing at least one of `files` (absolute, or relative to `cwd`), narrowed to those files. */
export function editingAny(sessions: ParallelSession[], files: string[], cwd: string): ParallelSession[] {
  const wanted = new Set(files.map((f) => path.resolve(cwd, f)));
  return sessions
    .map((s) => ({ ...s, files: s.files.filter((f) => wanted.has(f)) }))
    .filter((s) => s.files.length);
}
