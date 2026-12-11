import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlyVersionLines, setLockVersion } from './lock-version.mjs';

const lock = `{
  "name": "lines",
  "packages": {
    "desktop": {
      "name": "@lines/desktop",
      "version": "0.2.69",
      "license": "AGPL-3.0-only"
    },
    "node_modules/foo": {
      "version": "0.2.69"
    },
    "web": {
      "name": "@lines/web",
      "version": "0.1.51"
    }
  }
}
`;

test('sets only the named workspace entry', () => {
  const out = setLockVersion(lock, 'desktop', '@lines/desktop', '0.2.73');
  assert.match(out, /"name": "@lines\/desktop",\n      "version": "0.2.73"/);
  assert.match(out, /"node_modules\/foo": \{\n      "version": "0.2.69"/);
  assert.match(out, /"version": "0.1.51"/);
  assert.equal(setLockVersion(lock, 'web', '@lines/web', '0.1.57').includes('"version": "0.1.57"'), true);
});

test('leaves the text as it is when the workspace is missing', () => {
  assert.equal(setLockVersion(lock, 'storage', '@lines/storage', '1.0.0'), lock);
});

test('a diff of version lines only is a bump; anything else is not', () => {
  const bump = `--- a/package-lock.json
+++ b/package-lock.json
@@ -24,7 +24,7 @@
-      "version": "0.2.69",
+      "version": "0.2.73",
`;
  assert.equal(onlyVersionLines(bump), true);
  assert.equal(onlyVersionLines(bump + '+      "resolved": "https://x",\n'), false);
  assert.equal(onlyVersionLines(''), false);
});
