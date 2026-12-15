import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirtyBuildInputs } from './clean-tree.mjs';

test('a clean tree has nothing to report', () => {
  assert.deepEqual(dirtyBuildInputs(''), []);
});

test('reports modified and untracked files the build bundles', () => {
  const porcelain = [
    ' M shared/types.ts',
    '?? server/src/kubiGuard.ts',
    ' M web/src/store.ts',
    'M  desktop/src/main.ts',
  ].join('\n');
  assert.deepEqual(dirtyBuildInputs(porcelain), [
    'shared/types.ts',
    'server/src/kubiGuard.ts',
    'web/src/store.ts',
    'desktop/src/main.ts',
  ]);
});

test('ignores release bookkeeping, docs, card images and paths outside the build', () => {
  const porcelain = [
    ' M desktop/package.json',
    ' M package-lock.json',
    ' M changelog.json',
    ' M docs/codebase/index.json',
    ' M server/README.md',
    '?? web/public/changelog-media/web-0.1.65-x.png',
    '?? motion-ads/',
    ' M .env.example',
  ].join('\n');
  assert.deepEqual(dirtyBuildInputs(porcelain), []);
});

test('a rename counts under both names', () => {
  assert.deepEqual(dirtyBuildInputs('R  server/src/a.ts -> server/src/b.ts'), ['server/src/a.ts', 'server/src/b.ts']);
});
