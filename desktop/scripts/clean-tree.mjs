/**
 * Which uncommitted changes would end up inside a desktop build.
 *
 * `ship.mjs` builds from the working tree, not from a commit. 0.2.78 was cut
 * from a checkout that also held another session's unfinished work. That work
 * bumped the wire protocol, so every updated app spoke a protocol the hosted
 * web app did not. A real publish therefore refuses while any build input has
 * changes that are not committed.
 *
 * Pure, so it is unit tested (clean-tree.test.mjs).
 */

/** Paths whose contents are bundled into the app: the bridge and worker (server, shared), the shell, and the local fallback page (web). */
const BUILD_ROOTS = ['desktop/', 'server/', 'shared/', 'web/'];

/** Release bookkeeping a ship run itself writes or expects to be pending: the version, its lock record, the notes. */
const RELEASE_FILES = new Set(['desktop/package.json', 'package-lock.json', 'changelog.json']);

/** Not bundled: release notes images, docs inside a build root. */
const IGNORED = [/^web\/public\/changelog-media\//, /\.md$/];

/**
 * The paths in `git status --porcelain` output that would change what the
 * build contains. Renames count under both names.
 */
export function dirtyBuildInputs(porcelain) {
  const paths = [];
  for (const line of porcelain.split('\n')) {
    if (line.length < 4) continue;
    for (const raw of line.slice(3).split(' -> ')) {
      const file = raw.replace(/^"|"$/g, '');
      if (RELEASE_FILES.has(file)) continue;
      if (IGNORED.some((re) => re.test(file))) continue;
      if (file === 'package.json' || BUILD_ROOTS.some((root) => file.startsWith(root))) paths.push(file);
    }
  }
  return paths;
}
