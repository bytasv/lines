import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import {
  desktopJoinUrl,
  invitesToAnnounce,
  parseJoinLinkAt,
  pruneDismissed,
  type PendingJoinGrant,
} from '../../web/src/lib/joinLink.ts';
import { deepLinkFromArgv, joinDeepLinkTarget } from '../../desktop/src/joinDeepLink.ts';

// e2ee.ts reads DOM globals, which the server typecheck has no lib for: loaded
// through a non-literal specifier so tsc does not compile it, and typed by hand.
const E2EE = '../../web/src/lib/e2ee.ts';
const { adoptJoinGrant, peekJoinGrant, pinKey, stashJoinGrant } = (await import(E2EE)) as {
  adoptJoinGrant: (deviceId: string, code?: string) => boolean;
  peekJoinGrant: () => PendingJoinGrant | null;
  pinKey: (deviceId: string, key: string) => void;
  stashJoinGrant: (grant: PendingJoinGrant) => void;
};

/**
 * Joining a shared machine from anywhere: the link forms an invite arrives in
 * (https, a bare path, the desktop app's `lines://`), the desktop shell's
 * translation of `lines://join/…` to the app's own `/join`, and the grant's
 * pin check. The grant in the fragment is a bearer secret; none of this may
 * lose a part of it or carry anything else along.
 */

const GRANT: PendingJoinGrant = { code: 'Ab_c-12', device: 'dev-1', token: 'tok+/=', bridgeKey: 'key/+=' };
const fragment = 'grant=tok%2B%2F%3D&key=key%2F%2B%3D&device=dev-1';
const BASE = 'https://heylines.com';

describe('parseJoinLinkAt', () => {
  test('reads an https link', () => {
    assert.deepEqual(parseJoinLinkAt(`https://heylines.com/join/Ab_c-12#${fragment}`, BASE), GRANT);
  });

  test('reads a bare path against the base', () => {
    assert.deepEqual(parseJoinLinkAt(`  /join/Ab_c-12/#${fragment} `, BASE), GRANT);
  });

  test('reads the desktop form, dev scheme included', () => {
    assert.deepEqual(parseJoinLinkAt(`lines://join/Ab_c-12#${fragment}`, BASE), GRANT);
    assert.deepEqual(parseJoinLinkAt(`lines-dev://join/Ab_c-12#${fragment}`, BASE), GRANT);
  });

  test('refuses a link missing any part of the grant', () => {
    assert.equal(parseJoinLinkAt('https://heylines.com/join/Ab_c-12#grant=t&key=k', BASE), null);
    assert.equal(parseJoinLinkAt('lines://join/Ab_c-12#grant=t&device=d', BASE), null);
    assert.equal(parseJoinLinkAt('https://heylines.com/join/Ab_c-12', BASE), null);
  });

  test('refuses other paths and schemes', () => {
    assert.equal(parseJoinLinkAt(`https://heylines.com/other/Ab_c-12#${fragment}`, BASE), null);
    assert.equal(parseJoinLinkAt(`lines://open/Ab_c-12#${fragment}`, BASE), null);
    assert.equal(parseJoinLinkAt(`javascript://join/Ab_c-12#${fragment}`, BASE), null);
    assert.equal(parseJoinLinkAt('not a link', BASE), null);
  });
});

describe('desktopJoinUrl', () => {
  test('round-trips through parseJoinLinkAt', () => {
    const url = desktopJoinUrl(GRANT);
    assert.ok(url.startsWith('lines://join/Ab_c-12#'));
    assert.deepEqual(parseJoinLinkAt(url, BASE), GRANT);
    assert.deepEqual(parseJoinLinkAt(desktopJoinUrl(GRANT, 'lines-dev'), BASE), GRANT);
  });
});

describe('joinDeepLinkTarget', () => {
  const origin = 'https://heylines.com';

  test('maps a good link onto the app origin with only the grant', () => {
    const r = joinDeepLinkTarget(`lines://join/Ab_c-12#${fragment}&extra=1`, origin, 'lines');
    assert.deepEqual(r, { ok: true, url: `https://heylines.com/join/Ab_c-12#${fragment}` });
    // The resulting page link still parses as the same invite.
    assert.ok(r.ok);
    assert.deepEqual(parseJoinLinkAt(r.url, BASE), GRANT);
  });

  test('drops a query', () => {
    const r = joinDeepLinkTarget(`lines://join/Ab_c-12?next=https://evil.example#${fragment}`, origin, 'lines');
    assert.deepEqual(r, { ok: true, url: `https://heylines.com/join/Ab_c-12#${fragment}` });
  });

  test('refuses a bad path', () => {
    assert.equal(joinDeepLinkTarget(`lines://join/a/b#${fragment}`, origin, 'lines').ok, false);
    assert.equal(joinDeepLinkTarget(`lines://join/#${fragment}`, origin, 'lines').ok, false);
    assert.equal(joinDeepLinkTarget(`lines://join/%2E%2E#${fragment}`, origin, 'lines').ok, false);
  });

  test('refuses a foreign host or scheme', () => {
    assert.equal(joinDeepLinkTarget(`lines://evil.example/Ab_c-12#${fragment}`, origin, 'lines').ok, false);
    assert.equal(joinDeepLinkTarget(`lines-dev://join/Ab_c-12#${fragment}`, origin, 'lines').ok, false);
    assert.equal(joinDeepLinkTarget(`https://join/Ab_c-12#${fragment}`, origin, 'lines').ok, false);
  });

  test('refuses a missing fragment', () => {
    assert.equal(joinDeepLinkTarget('lines://join/Ab_c-12', origin, 'lines').ok, false);
    assert.equal(joinDeepLinkTarget('lines://join/Ab_c-12#grant=t&key=k', origin, 'lines').ok, false);
  });

  test('refuses with no usable app origin', () => {
    assert.equal(joinDeepLinkTarget(`lines://join/Ab_c-12#${fragment}`, '', 'lines').ok, false);
    assert.equal(joinDeepLinkTarget(`lines://join/Ab_c-12#${fragment}`, 'data:text/html,x', 'lines').ok, false);
  });

  test('never quotes the link in a refusal', () => {
    const r = joinDeepLinkTarget('lines://join/a/b#grant=SECRET&key=k&device=d', origin, 'lines');
    assert.equal(r.ok, false);
    assert.ok(!r.ok && !r.reason.includes('SECRET'));
  });

  test('finds a link in argv', () => {
    assert.equal(deepLinkFromArgv(['/app', '--flag', 'lines://join/x#a'], 'lines'), 'lines://join/x#a');
    assert.equal(deepLinkFromArgv(['/app', 'lines-dev://join/x'], 'lines'), null);
  });
});

describe('invite prompt dedup', () => {
  const invites = [{ code: 'a' }, { code: 'b' }, { code: 'c' }];

  test('skips dismissed and already-handled invites, in order', () => {
    assert.deepEqual(invitesToAnnounce(invites, new Set(['a']), new Set(['c'])), [{ code: 'b' }]);
    assert.deepEqual(invitesToAnnounce(invites, new Set(), new Set()), invites);
  });

  test('forgets dismissals for invites no longer pending', () => {
    assert.deepEqual(pruneDismissed(['a', 'gone', 'c'], invites), ['a', 'c']);
  });
});

/** Just enough Web Storage for e2ee.ts's grant stash and pins. */
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

describe('adoptJoinGrant', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).sessionStorage = new MemoryStorage();
    (globalThis as Record<string, unknown>).localStorage = new MemoryStorage();
  });

  test('refuses a link that would repoint a pinned machine key, and keeps the stash', () => {
    pinKey('dev-1', 'trusted-key');
    stashJoinGrant(GRANT);
    assert.equal(adoptJoinGrant('dev-1', GRANT.code), false);
    // Still there, which is how the join helper tells a pin mismatch from "no grant".
    assert.deepEqual(peekJoinGrant(), GRANT);
  });

  test('adopts a grant for the machine it names, and consumes it', () => {
    stashJoinGrant(GRANT);
    assert.equal(adoptJoinGrant('dev-1', GRANT.code), true);
    assert.equal(peekJoinGrant(), null);
  });

  test('refuses a grant for another machine or invite', () => {
    stashJoinGrant(GRANT);
    assert.equal(adoptJoinGrant('dev-2', GRANT.code), false);
    assert.equal(adoptJoinGrant('dev-1', 'other-code'), false);
  });
});
