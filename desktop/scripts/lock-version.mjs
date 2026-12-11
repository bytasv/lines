/**
 * Keeps package-lock.json's record of a workspace's own version in step with
 * its manifest, so a version bump commits the lock with it instead of leaving
 * a stray diff for the next `npm install` (Tilt's) to produce.
 *
 * Targeted text edits rather than JSON.parse + stringify, which would rewrite
 * the whole file's formatting.
 */
import fs from 'node:fs';
import path from 'node:path';

export const LOCK = 'package-lock.json';

/**
 * `text` with the `version` of `packages[<workspace>]` set to `version`. The
 * entry is found by its key and package name, so a dependency that happens to
 * share the version is never touched. Unchanged when the entry is missing.
 */
export function setLockVersion(text, workspace, name, version) {
  const key = JSON.stringify(workspace);
  const entry = new RegExp(
    `(\\n    ${escape(key)}: \\{\\n      "name": ${escape(JSON.stringify(name))},\\n      "version": )"[^"]*"`,
  );
  return text.replace(entry, `$1"${version}"`);
}

function escape(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * True when a `git diff` of the lock changes nothing but `"version"` lines:
 * the workspace versions a bump (or Tilt's install after one) writes. Anything
 * else (a dependency change from other work) keeps the lock out of the commit.
 */
export function onlyVersionLines(diff) {
  const changed = diff
    .split('\n')
    .filter((l) => (l.startsWith('+') || l.startsWith('-')) && !l.startsWith('+++') && !l.startsWith('---'));
  return changed.length > 0 && changed.every((l) => /^[+-]\s*"version": "[^"]*",?$/.test(l));
}

/** Sync the lock file in `repo` for `workspace`; returns whether it changed. */
export function syncLockFile(repo, workspace, name, version) {
  const file = path.join(repo, LOCK);
  const text = fs.readFileSync(file, 'utf8');
  const next = setLockVersion(text, workspace, name, version);
  if (next === text) return false;
  fs.writeFileSync(file, next);
  return true;
}
